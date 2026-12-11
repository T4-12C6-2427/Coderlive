import {
  collection,
  deleteDoc,
  doc,
  endAt,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  startAt,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { User } from 'firebase/auth';
import {
  AuthAccountType,
  getAccountIdentity,
  getVerifiedPublicEmail,
  isSyntheticUsernameEmail,
  maskEmail,
  UserLikeForIdentity,
  USERNAME_EMAIL_DOMAIN,
} from '../lib/usernameAuth';
import {
  PublicUserProfile,
  SearchVisibility,
  UserPrivacySettings,
  UserSearchResult,
} from '../types';

export const DEFAULT_USER_PRIVACY_SETTINGS: UserPrivacySettings = {
  searchVisibility: 'exact',
  allowProfileSearch: true,
  allowEmailSearch: true,
  acceptDirectInvites: true,
};

export interface UserDocumentData {
  userId: string;
  email: string;
  displayName: string;
  authType?: AuthAccountType;
  username?: string;
  photoURL?: string | null;
  privacy?: UserPrivacySettings;
  indexedEmailHash?: string | null;
  createdAt?: string;
  updatedAt: string;
  lastLoginAt: string;
}

export interface EnsureUserDocumentOptions {
  authType?: AuthAccountType;
  username?: string;
}

type EnsureUserInput =
  | User
  | (UserLikeForIdentity & {
      uid: string;
    })
  | string;

export class UserSearchError extends Error {
  code: string;
  firebaseMessage: string;
  indexLink: string | null;

  constructor(message: string, code: string, firebaseMessage: string, indexLink: string | null = null) {
    super(message);
    this.name = 'UserSearchError';
    this.code = code;
    this.firebaseMessage = firebaseMessage;
    this.indexLink = indexLink;
  }
}

function sanitizeErrorText(input: unknown): string {
  return String(input ?? '').replace(
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
    (matched) => {
      if (
        isSyntheticUsernameEmail(matched) ||
        matched.toLowerCase().endsWith(`@${USERNAME_EMAIL_DOMAIN}`)
      ) {
        return '@[tai-khoan]';
      }
      return maskEmail(matched) || '[email-da-che]';
    }
  );
}

function extractSearchError(err: any): { code: string; message: string; indexLink: string | null } {
  const code = typeof err?.code === 'string' && err.code ? err.code : 'unknown';
  const rawMessage = typeof err?.message === 'string' ? err.message : String(err || '');
  const urlMatch = rawMessage.match(/https:\/\/console\.firebase\.google\.com\/[^\s"'<>)]+/i);
  return {
    code,
    message: sanitizeErrorText(rawMessage),
    indexLink: urlMatch ? urlMatch[0] : null,
  };
}

// In-memory set to prevent multiple duplicate background retry loops for the same uid
const activeRetryUids = new Set<string>();

export function normalizeUserPrivacySettings(raw: any): UserPrivacySettings {
  let searchVisibility: SearchVisibility = 'exact';
  if (raw?.searchVisibility === 'everyone' || raw?.searchVisibility === 'exact' || raw?.searchVisibility === 'off') {
    searchVisibility = raw.searchVisibility;
  } else if (raw?.allowProfileSearch === true) {
    searchVisibility = 'everyone';
  } else if (raw?.allowEmailSearch === true) {
    searchVisibility = 'exact';
  } else {
    // Backfill mặc định 'exact' cho tài khoản cũ chưa cấu hình searchVisibility
    searchVisibility = 'exact';
  }

  const allowProfileSearch = searchVisibility !== 'off';
  const allowEmailSearch = searchVisibility !== 'off' && raw?.allowEmailSearch !== false;

  return {
    searchVisibility,
    allowProfileSearch,
    allowEmailSearch,
    acceptDirectInvites: raw?.acceptDirectInvites !== false,
  };
}

/**
 * Băm email chuẩn hóa (lowercase + trim) bằng SHA-256 để tra cứu chính xác 1-1 mà không lộ email thô trong document ID.
 */
export async function hashEmailForLookup(email: string): Promise<string | null> {
  const normalized = email.trim().toLowerCase();
  if (!normalized || isSyntheticUsernameEmail(normalized) || !normalized.includes('@')) {
    return null;
  }
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    return null;
  }
  const encoded = new TextEncoder().encode(normalized);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function sanitizePublicDisplayName(
  rawName: string | null | undefined,
  username?: string | null,
  publicEmail?: string | null
): string {
  const trimmed = (rawName || '').trim();
  if (trimmed && !isSyntheticUsernameEmail(trimmed) && !trimmed.includes('@users.coderlive.app')) {
    return trimmed.slice(0, 100);
  }
  if (username) return username.slice(0, 100);
  if (publicEmail) return publicEmail.split('@')[0].slice(0, 100);
  return 'Lập trình viên';
}

/**
 * Đồng bộ hồ sơ tìm kiếm công khai (`publicProfiles/{uid}`) và bảng tra cứu email xác minh (`emailLookup/{hash}`).
 * Tuyệt đối không bao giờ lưu email ảo `@users.coderlive.app`.
 */
export async function syncPublicDiscoveryProfile(
  userLike: UserLikeForIdentity & { uid: string },
  privacy: UserPrivacySettings,
  options?: {
    usernameOverride?: string;
    previousIndexedEmailHash?: string | null;
    strictEmailLookup?: boolean;
  }
): Promise<string | null> {
  if (!db) return null;

  const uid = userLike.uid;
  const now = new Date().toISOString();
  const identity = getAccountIdentity(userLike);
  const resolvedUsername = (options?.usernameOverride || identity.username || '').trim() || null;
  const verifiedEmail = getVerifiedPublicEmail(userLike);
  const safeDisplayName = sanitizePublicDisplayName(
    userLike.displayName,
    resolvedUsername,
    identity.publicEmail
  );

  const vis: SearchVisibility = privacy.searchVisibility || 'exact';
  const effectiveAllowProfileSearch = vis !== 'off';
  const effectiveAllowEmailSearch = Boolean(
    verifiedEmail && vis !== 'off' && privacy.allowEmailSearch !== false
  );

  const publicProfilePayload: PublicUserProfile = {
    uid,
    displayName: safeDisplayName,
    displayNameLower: safeDisplayName.toLowerCase(),
    username: resolvedUsername,
    usernameLower: resolvedUsername ? resolvedUsername.toLowerCase() : null,
    photoURL:
      typeof userLike.photoURL === 'string' && userLike.photoURL.length <= 1024
        ? userLike.photoURL
        : null,
    hasVerifiedEmail: Boolean(verifiedEmail),
    searchVisibility: vis,
    allowProfileSearch: effectiveAllowProfileSearch,
    allowEmailSearch: effectiveAllowEmailSearch,
    acceptDirectInvites: privacy.acceptDirectInvites !== false,
    updatedAt: now,
  };

  await setDoc(doc(db, 'publicProfiles', uid), publicProfilePayload, { merge: true });

  const nextHash =
    effectiveAllowEmailSearch && verifiedEmail
      ? await hashEmailForLookup(verifiedEmail)
      : null;

  const prevHash = options?.previousIndexedEmailHash || null;
  if (prevHash && prevHash !== nextHash) {
    await deleteDoc(doc(db, 'emailLookup', prevHash)).catch(() => {});
  }

  if (nextHash) {
    try {
      await setDoc(doc(db, 'emailLookup', nextHash), {
        uid,
        updatedAt: now,
      });
    } catch (lookupErr) {
      if (options?.strictEmailLookup) {
        throw lookupErr;
      }
      console.warn('[Firestore:emailLookup] Chưa thể đồng bộ emailLookup:', lookupErr);
      return prevHash;
    }
  } else if (verifiedEmail) {
    const currentHash = await hashEmailForLookup(verifiedEmail);
    if (currentHash) {
      await deleteDoc(doc(db, 'emailLookup', currentHash)).catch(() => {});
    }
  }

  return nextHash;
}

/**
 * Đảm bảo tài liệu người dùng (profile/defaults) & hồ sơ tìm kiếm `publicProfiles/{uid}` tồn tại trên Firestore.
 * Tự động backfill `searchVisibility: 'exact'` nếu tài khoản cũ chưa có.
 */
export async function ensureUserDocument(
  userOrUid: EnsureUserInput,
  options?: EnsureUserDocumentOptions
): Promise<void> {
  if (!db) {
    throw new Error('Firestore chưa được khởi tạo hoặc không khả dụng.');
  }

  const uid = typeof userOrUid === 'string' ? userOrUid : userOrUid.uid;
  const identity = typeof userOrUid !== 'string' ? getAccountIdentity(userOrUid) : null;
  const publicEmail = identity?.publicEmail || '';
  const resolvedUsername = options?.username || identity?.username || undefined;
  const inferredAuthType: AuthAccountType | undefined = options?.authType || identity?.primaryType;

  const displayName = sanitizePublicDisplayName(
    typeof userOrUid !== 'string' ? userOrUid.displayName : undefined,
    resolvedUsername,
    publicEmail
  );

  const userDocRef = doc(db, 'users', uid);
  const now = new Date().toISOString();

  try {
    const snap = await getDoc(userDocRef);
    let resolvedPrivacy = DEFAULT_USER_PRIVACY_SETTINGS;
    let previousIndexedEmailHash: string | null = null;
    let resolvedUsernameFromDoc = resolvedUsername;

    if (!snap.exists()) {
      const newDoc: UserDocumentData = {
        userId: uid,
        email: publicEmail,
        displayName: displayName || 'Lập trình viên',
        ...(inferredAuthType ? { authType: inferredAuthType } : {}),
        ...(resolvedUsername ? { username: resolvedUsername } : {}),
        privacy: resolvedPrivacy,
        indexedEmailHash: null,
        createdAt: now,
        updatedAt: now,
        lastLoginAt: now,
      };
      await setDoc(userDocRef, newDoc, { merge: true });
      console.log(`[Firestore:profile] Đã tạo thành công tài liệu người dùng mới cho ${uid}`);
    } else {
      const existingData = snap.data();
      resolvedPrivacy = normalizeUserPrivacySettings(existingData.privacy);
      previousIndexedEmailHash =
        typeof existingData.indexedEmailHash === 'string' ? existingData.indexedEmailHash : null;
      if (!resolvedUsernameFromDoc && typeof existingData.username === 'string') {
        resolvedUsernameFromDoc = existingData.username;
      }

      const updateData: Partial<UserDocumentData> = {
        userId: uid,
        lastLoginAt: now,
        updatedAt: now,
      };
      if (!existingData.email && publicEmail) {
        updateData.email = publicEmail;
      } else if (typeof existingData.email === 'string' && isSyntheticUsernameEmail(existingData.email)) {
        updateData.email = publicEmail;
      } else if (publicEmail && existingData.email !== publicEmail) {
        updateData.email = publicEmail;
      }
      if (!existingData.displayName && displayName) {
        updateData.displayName = displayName;
      } else if (typeof userOrUid !== 'string' && userOrUid.displayName) {
        updateData.displayName = displayName;
      }
      if (!existingData.authType && inferredAuthType) {
        updateData.authType = inferredAuthType;
      } else if (options?.authType && existingData.authType !== 'username') {
        updateData.authType = options.authType;
      }
      if (!existingData.username && resolvedUsername) {
        updateData.username = resolvedUsername;
      }
      if (!existingData.privacy || !existingData.privacy.searchVisibility) {
        updateData.privacy = resolvedPrivacy;
      }

      await setDoc(userDocRef, updateData, { merge: true });
      console.log(`[Firestore:profile] Đã xác thực và cập nhật tài liệu người dùng cho ${uid}`);
    }

    if (typeof userOrUid !== 'string') {
      const nextHash = await syncPublicDiscoveryProfile(userOrUid, resolvedPrivacy, {
        usernameOverride: resolvedUsernameFromDoc,
        previousIndexedEmailHash,
      }).catch((syncErr) => {
        console.warn('[Firestore:publicProfiles] Không thể đồng bộ hồ sơ tìm kiếm công khai:', syncErr);
        return previousIndexedEmailHash;
      });
      if (nextHash !== previousIndexedEmailHash) {
        await setDoc(userDocRef, { indexedEmailHash: nextHash ?? null }, { merge: true }).catch(() => {});
      }
    }
  } catch (error) {
    console.error(`[Firestore:profile] Lỗi khi tạo/kiểm tra tài liệu người dùng (uid: ${uid}):`, error);
    throw error;
  }
}

export async function getUserPrivacySettings(uid: string): Promise<UserPrivacySettings> {
  if (!db || !uid) return DEFAULT_USER_PRIVACY_SETTINGS;
  try {
    const userSnap = await getDoc(doc(db, 'users', uid));
    if (userSnap.exists()) {
      return normalizeUserPrivacySettings(userSnap.data().privacy);
    }
    const pubSnap = await getDoc(doc(db, 'publicProfiles', uid));
    if (pubSnap.exists()) {
      return normalizeUserPrivacySettings(pubSnap.data());
    }
    return DEFAULT_USER_PRIVACY_SETTINGS;
  } catch (error) {
    console.warn('[Firestore:privacy] Không thể đọc cài đặt quyền riêng tư:', error);
    return DEFAULT_USER_PRIVACY_SETTINGS;
  }
}

export interface DiscoveryBackfillStatus {
  publicProfileExists: boolean;
  emailLookupSynced: boolean;
  searchVisibility: SearchVisibility;
}

export async function getDiscoveryBackfillStatus(user: User): Promise<DiscoveryBackfillStatus> {
  if (!db || !user) {
    return {
      publicProfileExists: false,
      emailLookupSynced: false,
      searchVisibility: 'exact',
    };
  }
  const verifiedEmail = getVerifiedPublicEmail(user);
  let publicProfileExists = false;
  let searchVisibility: SearchVisibility = 'exact';
  let emailLookupSynced = false;

  try {
    const pubSnap = await getDoc(doc(db, 'publicProfiles', user.uid));
    if (pubSnap.exists()) {
      publicProfileExists = true;
      const normalized = normalizeUserPrivacySettings(pubSnap.data());
      searchVisibility = normalized.searchVisibility;
    }
  } catch {
    publicProfileExists = false;
  }

  if (verifiedEmail && searchVisibility !== 'off') {
    const hash = await hashEmailForLookup(verifiedEmail);
    if (hash) {
      try {
        const lookupSnap = await getDoc(doc(db, 'emailLookup', hash));
        emailLookupSynced = lookupSnap.exists() && lookupSnap.data()?.uid === user.uid;
      } catch {
        emailLookupSynced = false;
      }
    }
  }

  return {
    publicProfileExists,
    emailLookupSynced,
    searchVisibility,
  };
}

export async function updateUserPrivacySettings(
  user: User,
  nextSettings: Partial<UserPrivacySettings> & { searchVisibility?: SearchVisibility }
): Promise<UserPrivacySettings> {
  if (!db) throw new Error('Firestore chưa được khởi tạo hoặc không khả dụng.');

  const verifiedEmail = getVerifiedPublicEmail(user);
  const current = await getUserPrivacySettings(user.uid);
  const mergedVis: SearchVisibility =
    nextSettings.searchVisibility ||
    (nextSettings.allowProfileSearch === false && nextSettings.allowEmailSearch === false
      ? 'off'
      : nextSettings.allowProfileSearch === true
      ? 'everyone'
      : current.searchVisibility || 'exact');

  const sanitized: UserPrivacySettings = {
    searchVisibility: mergedVis,
    allowProfileSearch: mergedVis !== 'off',
    allowEmailSearch: Boolean(verifiedEmail && mergedVis !== 'off' && nextSettings.allowEmailSearch !== false),
    acceptDirectInvites:
      nextSettings.acceptDirectInvites !== undefined
        ? Boolean(nextSettings.acceptDirectInvites)
        : current.acceptDirectInvites,
  };

  const userDocRef = doc(db, 'users', user.uid);
  const docPath = `users/${user.uid}`;

  try {
    const snap = await getDoc(userDocRef);
    const existingData = snap.exists() ? snap.data() : {};
    const prevHash =
      typeof existingData.indexedEmailHash === 'string' ? existingData.indexedEmailHash : null;
    const usernameFromDoc =
      typeof existingData.username === 'string' ? existingData.username : undefined;

    const nextHash = await syncPublicDiscoveryProfile(user, sanitized, {
      usernameOverride: usernameFromDoc,
      previousIndexedEmailHash: prevHash,
      strictEmailLookup: true,
    });

    await setDoc(
      userDocRef,
      {
        userId: user.uid,
        privacy: sanitized,
        indexedEmailHash: nextHash ?? null,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );

    return sanitized;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }
}

function normalizePublicProfileToSearchResult(
  id: string,
  data: Record<string, any>,
  matchedBy: UserSearchResult['matchedBy']
): UserSearchResult {
  const username =
    typeof data.username === 'string' && data.username.trim() ? data.username.trim() : null;
  const displayName = sanitizePublicDisplayName(data.displayName, username, null);
  return {
    uid: String(data.uid || id),
    displayName,
    username,
    photoURL: typeof data.photoURL === 'string' ? data.photoURL : null,
    hasVerifiedEmail: Boolean(data.hasVerifiedEmail),
    acceptDirectInvites: data.acceptDirectInvites !== false,
    matchedBy,
  };
}

/**
 * Tìm kiếm người dùng hiện có để mời vào dự án nhóm:
 * - Email chính xác -> O(1) qua `emailLookup/{sha256}` + `publicProfiles/{uid}` (không bao giờ liệt kê danh sách email).
 * - `@username` hoặc tiền tố username -> `publicProfiles` với `searchVisibility in ['everyone', 'exact']` + `orderBy('usernameLower')` + `startAt` + `endAt`.
 * - Tên hiển thị -> CHỈ tìm với `searchVisibility == 'everyone'` + `orderBy('displayNameLower')` + `startAt` + `endAt`.
 * Không bao giờ nuốt lỗi `permission-denied` hoặc `failed-precondition`.
 */
export async function searchUsersForInvite(
  rawQuery: string,
  currentUid: string,
  options?: { includeSelf?: boolean }
): Promise<UserSearchResult[]> {
  if (!db) throw new Error('Firestore chưa sẵn sàng.');

  const includeSelf = Boolean(options?.includeSelf);
  const trimmed = rawQuery.trim();
  if (trimmed.length < 2) return [];

  const looksLikeEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
  if (looksLikeEmail) {
    const emailLower = trimmed.toLowerCase();
    if (isSyntheticUsernameEmail(emailLower)) {
      return [];
    }
    const emailHash = await hashEmailForLookup(emailLower);
    if (!emailHash) return [];

    try {
      const lookupSnap = await getDoc(doc(db, 'emailLookup', emailHash));
      if (!lookupSnap.exists()) return [];
      const targetUid = String(lookupSnap.data()?.uid || '');
      if (!targetUid || (!includeSelf && targetUid === currentUid)) return [];

      const profileSnap = await getDoc(doc(db, 'publicProfiles', targetUid));
      if (!profileSnap.exists()) return [];
      const pData = profileSnap.data();
      const vis = normalizeUserPrivacySettings(pData).searchVisibility;
      if (vis === 'off' || !pData.hasVerifiedEmail || !pData.allowEmailSearch) return [];

      return [normalizePublicProfileToSearchResult(profileSnap.id, pData, 'email')];
    } catch (error: any) {
      const info = extractSearchError(error);
      if (info.code === 'permission-denied') {
        throw new UserSearchError(
          'Không có quyền tra cứu email trên Firestore. Vui lòng cập nhật Firestore Rules.',
          info.code,
          info.message,
          info.indexLink
        );
      }
      throw new UserSearchError(
        'Không thể tra cứu email lúc này. Vui lòng thử lại.',
        info.code,
        info.message,
        info.indexLink
      );
    }
  }

  const hadAtPrefix = trimmed.startsWith('@');
  const qLower = (hadAtPrefix ? trimmed.slice(1) : trimmed).trim().toLowerCase();
  if (qLower.length < 2) return [];

  const resultsMap = new Map<string, UserSearchResult>();

  try {
    const qUsername = query(
      collection(db, 'publicProfiles'),
      where('searchVisibility', 'in', ['everyone', 'exact']),
      orderBy('usernameLower'),
      startAt(qLower),
      endAt(qLower + '\uf8ff'),
      limit(12)
    );
    const snapUsername = await getDocs(qUsername);
    snapUsername.forEach((d) => {
      const data = d.data();
      if ((includeSelf || d.id !== currentUid) && data.searchVisibility !== 'off') {
        resultsMap.set(d.id, normalizePublicProfileToSearchResult(d.id, data, 'username'));
      }
    });

    if (!hadAtPrefix) {
      const qName = query(
        collection(db, 'publicProfiles'),
        where('searchVisibility', '==', 'everyone'),
        orderBy('displayNameLower'),
        startAt(qLower),
        endAt(qLower + '\uf8ff'),
        limit(12)
      );
      const snapName = await getDocs(qName);
      snapName.forEach((d) => {
        const data = d.data();
        if (
          (includeSelf || d.id !== currentUid) &&
          data.searchVisibility === 'everyone' &&
          !resultsMap.has(d.id)
        ) {
          resultsMap.set(d.id, normalizePublicProfileToSearchResult(d.id, data, 'name'));
        }
      });
    }
  } catch (error: any) {
    const info = extractSearchError(error);
    if (info.code === 'failed-precondition') {
      throw new UserSearchError(
        'Thiếu Firestore Composite Index cho truy vấn tìm kiếm người dùng.',
        info.code,
        info.message,
        info.indexLink
      );
    }
    if (info.code === 'permission-denied') {
      throw new UserSearchError(
        'Bị từ chối quyền tìm kiếm hồ sơ trên Firestore (permission-denied).',
        info.code,
        info.message,
        info.indexLink
      );
    }
    throw new UserSearchError(
      'Không thể tìm kiếm người dùng lúc này. Vui lòng thử lại.',
      info.code,
      info.message,
      info.indexLink
    );
  }

  return Array.from(resultsMap.values())
    .sort((a, b) => {
      const aExact = a.username?.toLowerCase() === qLower ? 1 : 0;
      const bExact = b.username?.toLowerCase() === qLower ? 1 : 0;
      if (aExact !== bExact) return bExact - aExact;
      if (a.matchedBy !== b.matchedBy) {
        return a.matchedBy === 'username' ? -1 : 1;
      }
      return a.displayName.localeCompare(b.displayName, 'vi');
    })
    .slice(0, 15);
}

/**
 * Thử lại tự động trong nền với cơ chế Exponential Backoff (1s, 2s, 4s, tối đa 3 lần).
 * Giúp tự động hàn gắn tài khoản (self-healing) nếu quá trình lưu lên Firestore ban đầu gặp sự cố.
 */
export function retryEnsureUserDocumentInBackground(
  user: {
    uid: string;
    email?: string | null;
    emailVerified?: boolean;
    displayName?: string | null;
    photoURL?: string | null;
    providerData?: ReadonlyArray<{ providerId?: string | null; email?: string | null }>;
  },
  onSuccess?: () => void,
  onFinalFailure?: (err: unknown) => void,
  options?: EnsureUserDocumentOptions
): void {
  const uid = user.uid;
  if (activeRetryUids.has(uid)) {
    return;
  }

  activeRetryUids.add(uid);
  const delays = [1000, 2000, 4000];
  let attempt = 0;

  const attemptRetry = async () => {
    attempt++;
    console.log(`[Firestore:profile] Đang thử lại đồng bộ dữ liệu người dùng lần ${attempt}/3 cho ${uid}...`);
    try {
      await ensureUserDocument(user, options);
      activeRetryUids.delete(uid);
      console.log(`[Firestore:profile] Tự động đồng bộ tài liệu người dùng thành công ở lần ${attempt}!`);
      if (onSuccess) onSuccess();
    } catch (err) {
      console.warn(`[Firestore:profile] Lần thử lại ${attempt}/3 thất bại:`, err);
      if (attempt < delays.length) {
        setTimeout(attemptRetry, delays[attempt]);
      } else {
        activeRetryUids.delete(uid);
        console.error(
          `[Firestore:profile] Đã thử lại 3 lần nhưng chưa đồng bộ được cho ${uid}. Sẽ tự động thử lại khi đăng nhập tiếp theo.`,
          err
        );
        if (onFinalFailure) onFinalFailure(err);
      }
    }
  };

  setTimeout(attemptRetry, delays[0]);
}
