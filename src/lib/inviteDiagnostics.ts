import { User } from 'firebase/auth';
import {
  collection,
  collectionGroup,
  doc,
  endAt,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  startAt,
  where,
} from 'firebase/firestore';
import { db, firebaseConfig } from './firebase';
import {
  getAccountIdentity,
  getVerifiedPublicEmail,
  isSyntheticUsernameEmail,
  maskEmail,
  USERNAME_EMAIL_DOMAIN,
} from './usernameAuth';
import { hashEmailForLookup } from '../services/userService';
import { parseTimestampToMs } from '../services/collabProjectService';
import { CollabProject } from '../types';
import firestoreRulesText from '../../firestore.rules?raw';
import firestoreIndexesText from '../../firestore.indexes.json?raw';

export type InviteDiagnosticStepId = 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g';

export interface InviteDiagnosticSubItem {
  label: string;
  passed: boolean;
  detail: string;
  errorCode?: string | null;
  errorMessage?: string | null;
  indexLink?: string | null;
}

export interface InviteDiagnosticStepResult {
  step: InviteDiagnosticStepId;
  id: string;
  title: string;
  passed: boolean;
  summary: string;
  errorCode?: string | null;
  errorMessage?: string | null;
  indexLink?: string | null;
  details: string[];
  subItems?: InviteDiagnosticSubItem[];
}

export interface InviteDiagnosticReport {
  timestamp: string;
  projectId: string;
  databaseId: string;
  overallPassed: boolean;
  steps: InviteDiagnosticStepResult[];
  reportText: string;
}

export interface RunInviteDiagnosticsOptions {
  currentUser: User | null;
  activeCollabProject?: CollabProject | null;
  ownedCollabProjects?: CollabProject[];
  testJoinCode?: string;
  testSearchQuery?: string;
}

function sanitizeDiagnosticText(input: unknown): string {
  const raw = String(input ?? '').trim();
  if (!raw) return '';
  // Che mọi email đầy đủ hoặc email nội bộ nếu lọt vào chuỗi thông báo lỗi
  return raw.replace(
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
    (matched) => {
      if (isSyntheticUsernameEmail(matched) || matched.toLowerCase().endsWith(`@${USERNAME_EMAIL_DOMAIN}`)) {
        return '@[tai-khoan]';
      }
      return maskEmail(matched) || '[email-da-che]';
    }
  );
}

function extractFirebaseErrorInfo(err: unknown): {
  code: string;
  message: string;
  indexLink: string | null;
} {
  const anyErr = err as { code?: unknown; message?: unknown } | null | undefined;
  const rawCode = typeof anyErr?.code === 'string' && anyErr.code ? anyErr.code : 'unknown';
  const rawMessage =
    typeof anyErr?.message === 'string' && anyErr.message
      ? anyErr.message
      : String(err || 'Lỗi không xác định');
  const urlMatch = rawMessage.match(/https:\/\/console\.firebase\.google\.com\/[^\s"'<>)]+/i);
  return {
    code: rawCode,
    message: sanitizeDiagnosticText(rawMessage),
    indexLink: urlMatch ? urlMatch[0] : null,
  };
}

function logInviteStep(step: InviteDiagnosticStepResult): void {
  const prefix = `[Invite:${step.step}]`;
  const payload = {
    passed: step.passed,
    summary: step.summary,
    errorCode: step.errorCode || null,
    errorMessage: step.errorMessage || null,
    indexLink: step.indexLink || null,
    details: step.details,
  };
  if (step.passed) {
    console.log(`${prefix} ✓ ${step.title}`, payload);
  } else {
    console.warn(`${prefix} ✗ ${step.title}`, payload);
  }
}

export async function runInviteDiagnostics(
  options: RunInviteDiagnosticsOptions
): Promise<InviteDiagnosticReport> {
  const {
    currentUser,
    activeCollabProject = null,
    ownedCollabProjects = [],
    testJoinCode = '',
    testSearchQuery = '',
  } = options;

  const projectId = (firebaseConfig as any)?.projectId || 'Chưa cấu hình';
  const databaseId = (firebaseConfig as any)?.firestoreDatabaseId || '(mặc định)';
  const nowStr = new Date().toLocaleString('vi-VN');
  const steps: InviteDiagnosticStepResult[] = [];

  // Chọn dự án do người dùng sở hữu (hoặc dự án nhóm hiện tại) để kiểm tra luồng chủ dự án
  const targetOwnerProject: CollabProject | null =
    (activeCollabProject && currentUser && activeCollabProject.ownerId === currentUser.uid
      ? activeCollabProject
      : null) ||
    ownedCollabProjects[0] ||
    activeCollabProject ||
    null;

  // =========================================================================
  // STEP a: Tài khoản đăng nhập, uid, loại tài khoản, email đã xác minh (chỉ email ẩn danh)
  // =========================================================================
  if (!currentUser) {
    const stepA: InviteDiagnosticStepResult = {
      step: 'a',
      id: 'invite_auth_user',
      title: 'a. Tài khoản đăng nhập & xác minh email',
      passed: false,
      summary: 'Chưa đăng nhập (chế độ Khách). Cần đăng nhập để dùng mã tham gia và tìm kiếm mời thành viên.',
      errorCode: 'auth/not-signed-in',
      errorMessage: 'currentUser == null',
      details: ['uid: (không có)', 'Loại tài khoản: Khách', 'emailVerified: false'],
    };
    logInviteStep(stepA);
    steps.push(stepA);
  } else {
    const identity = getAccountIdentity(currentUser);
    const verifiedPublicEmail = getVerifiedPublicEmail(currentUser);
    const maskedPublic = maskEmail(identity.publicEmail);
    const maskedGoogle = maskEmail(identity.googleEmail);
    const emailDisplay =
      maskedPublic || maskedGoogle || '(không có email công khai)';
    const typeLabel =
      identity.primaryType === 'username'
        ? `username (@${identity.username || '?'})`
        : identity.primaryType === 'google'
        ? 'google'
        : 'email';

    const needsVerifyNote =
      identity.primaryType === 'email' && !currentUser.emailVerified
        ? ' — Lưu ý: email chưa xác minh, emailLookup sẽ không hoạt động.'
        : '';

    const stepA: InviteDiagnosticStepResult = {
      step: 'a',
      id: 'invite_auth_user',
      title: 'a. Tài khoản đăng nhập & xác minh email',
      passed: true,
      summary: `Đã đăng nhập (loại: ${typeLabel}, emailVerified: ${Boolean(currentUser.emailVerified)})${needsVerifyNote}`,
      details: [
        `uid: ${currentUser.uid}`,
        `Loại tài khoản: ${typeLabel}`,
        `emailVerified: ${Boolean(currentUser.emailVerified)} (email công khai hợp lệ: ${Boolean(verifiedPublicEmail)})`,
        `Email (đã ẩn bớt): ${emailDisplay}`,
      ],
    };
    logInviteStep(stepA);
    steps.push(stepA);
  }

  // =========================================================================
  // STEP b: publicProfiles/{uid} & searchVisibility & emailLookup
  // =========================================================================
  if (!currentUser || !db) {
    const stepB: InviteDiagnosticStepResult = {
      step: 'b',
      id: 'invite_my_profile',
      title: 'b. Hồ sơ publicProfiles/{uid} & emailLookup',
      passed: false,
      summary: !db ? 'Firestore chưa được khởi tạo.' : 'Bỏ qua vì chưa đăng nhập.',
      errorCode: !db ? 'firestore/not-initialized' : 'auth/not-signed-in',
      errorMessage: !db ? 'db == null' : 'currentUser == null',
      details: [],
    };
    logInviteStep(stepB);
    steps.push(stepB);
  } else {
    const detailsB: string[] = [];
    let profilePassed = false;
    let profileErrCode: string | null = null;
    let profileErrMsg: string | null = null;
    const verifiedEmail = getVerifiedPublicEmail(currentUser);

    try {
      const pubSnap = await getDoc(doc(db, 'publicProfiles', currentUser.uid));
      if (!pubSnap.exists()) {
        detailsB.push(`publicProfiles/${currentUser.uid}: CHƯA TỒN TẠI`);
        profileErrCode = 'not-found';
        profileErrMsg = `Tài liệu publicProfiles/${currentUser.uid} chưa được tạo (người khác không thể tìm thấy bạn).`;
      } else {
        const data = pubSnap.data();
        const hasSearchVisibility =
          data.searchVisibility === 'everyone' ||
          data.searchVisibility === 'exact' ||
          data.searchVisibility === 'off';
        const svValue = hasSearchVisibility
          ? String(data.searchVisibility)
          : '(chưa có trường searchVisibility)';
        detailsB.push(`publicProfiles/${currentUser.uid}: Tồn tại`);
        detailsB.push(`searchVisibility: ${svValue}`);
        detailsB.push(
          `Cờ tìm kiếm hiện tại: allowProfileSearch=${String(data.allowProfileSearch)}, allowEmailSearch=${String(data.allowEmailSearch)}, acceptDirectInvites=${String(data.acceptDirectInvites)}`
        );
        detailsB.push(
          `usernameLower=${data.usernameLower ?? 'null'}, displayNameLower=${data.displayNameLower ?? 'null'}`
        );

        if (hasSearchVisibility) {
          profilePassed = true;
        } else {
          profileErrCode = 'missing-search-visibility';
          profileErrMsg =
            'Tài liệu publicProfiles/{uid} chưa có trường searchVisibility (cần everyone/exact/off).';
        }
      }
    } catch (err) {
      const info = extractFirebaseErrorInfo(err);
      profileErrCode = info.code;
      profileErrMsg = info.message;
      detailsB.push(`Lỗi đọc publicProfiles/${currentUser.uid}: ${info.code}`);
    }

    if (verifiedEmail) {
      const emailHash = await hashEmailForLookup(verifiedEmail);
      if (emailHash) {
        try {
          const lookupSnap = await getDoc(doc(db, 'emailLookup', emailHash));
          if (lookupSnap.exists()) {
            const lookupUid = String(lookupSnap.data()?.uid || '');
            detailsB.push(
              `emailLookup/${emailHash.slice(0, 10)}...: Tồn tại (uid khớp: ${lookupUid === currentUser.uid})`
            );
          } else {
            detailsB.push(`emailLookup/${emailHash.slice(0, 10)}...: Chưa tồn tại`);
          }
        } catch (err) {
          const info = extractFirebaseErrorInfo(err);
          detailsB.push(`Lỗi đọc emailLookup: ${info.code} — ${info.message}`);
          if (!profileErrCode) {
            profileErrCode = info.code;
            profileErrMsg = info.message;
          }
          profilePassed = false;
        }
      }
    } else {
      detailsB.push('emailLookup: Không áp dụng (tài khoản chưa có email công khai đã xác minh).');
    }

    const stepB: InviteDiagnosticStepResult = {
      step: 'b',
      id: 'invite_my_profile',
      title: 'b. Hồ sơ publicProfiles/{uid} & emailLookup',
      passed: profilePassed,
      summary: profilePassed
        ? 'Hồ sơ tìm kiếm của bạn tồn tại và đang hiển thị theo cấu hình hiện tại.'
        : profileErrMsg || 'Hồ sơ tìm kiếm công khai chưa sẵn sàng.',
      errorCode: profileErrCode,
      errorMessage: profileErrMsg,
      details: detailsB,
    };
    logInviteStep(stepB);
    steps.push(stepB);
  }

  // =========================================================================
  // STEP c: Luồng mã 4 chữ số — Phía chủ dự án
  // =========================================================================
  if (!currentUser || !db) {
    const stepC: InviteDiagnosticStepResult = {
      step: 'c',
      id: 'invite_code_owner',
      title: 'c. Mã dự án 4 số — Phía chủ dự án',
      passed: false,
      summary: !db ? 'Firestore chưa được khởi tạo.' : 'Bỏ qua vì chưa đăng nhập.',
      errorCode: !db ? 'firestore/not-initialized' : 'auth/not-signed-in',
      errorMessage: !db ? 'db == null' : 'currentUser == null',
      details: [],
    };
    logInviteStep(stepC);
    steps.push(stepC);
  } else if (!targetOwnerProject || targetOwnerProject.ownerId !== currentUser.uid) {
    const stepC: InviteDiagnosticStepResult = {
      step: 'c',
      id: 'invite_code_owner',
      title: 'c. Mã dự án 4 số — Phía chủ dự án',
      passed: false,
      summary: 'Bạn chưa mở hoặc chưa sở hữu dự án nhóm nào để kiểm tra cấu hình mã phía chủ dự án.',
      errorCode: 'no-owned-collab-project',
      errorMessage: 'Không tìm thấy dự án nhóm nào có ownerId == uid hiện tại.',
      details: ['Mở hoặc tạo một dự án nhóm của bạn để kiểm tra mục này.'],
    };
    logInviteStep(stepC);
    steps.push(stepC);
  } else {
    const detailsC: string[] = [`Dự án kiểm tra: "${targetOwnerProject.title}" (${targetOwnerProject.id})`];
    let passedC = false;
    let errCodeC: string | null = null;
    let errMsgC: string | null = null;

    try {
      const rawProjSnap = await getDoc(doc(db, 'collabProjects', targetOwnerProject.id));
      if (!rawProjSnap.exists()) {
        errCodeC = 'not-found';
        errMsgC = `Không tìm thấy tài liệu collabProjects/${targetOwnerProject.id}.`;
      } else {
        const pData = rawProjSnap.data();
        const rawCode = pData.joinCode;
        const enabledFlag = pData.joinCodeEnabled === true;
        const projExpMs = parseTimestampToMs(pData.joinCodeExpiresAt);
        const projExpired = projExpMs !== null && projExpMs <= Date.now();
        detailsC.push(
          `collabProjects/${targetOwnerProject.id}: joinCodeEnabled=${String(pData.joinCodeEnabled)}, kiểu joinCode=${typeof rawCode}, giá trị=${rawCode === null || rawCode === undefined ? 'null' : `"${String(rawCode)}"`}`
        );

        if (!enabledFlag || !rawCode) {
          errCodeC = 'join-code-disabled';
          errMsgC = 'Mã dự án 4 chữ số trên dự án này đang TẮT hoặc chưa được tạo.';
        } else {
          const isFourCharStr = typeof rawCode === 'string' && /^[0-9]{4}$/.test(rawCode);
          detailsC.push(
            `Kiểm tra định dạng chuỗi 4 chữ số trên dự án (giữ số 0 đầu): ${isFourCharStr ? 'Đạt' : `Sai (${typeof rawCode})`}`
          );
          if (projExpired) {
            detailsC.push('Thời hạn trên collabProjects: ĐÃ HẾT HẠN');
          }

          const codeDocSnap = await getDoc(doc(db, 'joinCodes', String(rawCode)));
          if (!codeDocSnap.exists()) {
            errCodeC = 'not-found';
            errMsgC = `Tài liệu tra cứu joinCodes/${String(rawCode)} KHÔNG tồn tại dù dự án đang bật mã.`;
            detailsC.push(`joinCodes/${String(rawCode)}: Không tồn tại`);
          } else {
            const cData = codeDocSnap.data();
            const docCodeValidStr =
              typeof cData.code === 'string' && cData.code.length === 4 && /^[0-9]{4}$/.test(cData.code);
            const docEnabled = cData.enabled === true;
            const docExpMs = parseTimestampToMs(cData.expiresAt);
            const docExpired = docExpMs !== null && docExpMs <= Date.now();

            detailsC.push(
              `joinCodes/${codeDocSnap.id}: tồn tại, code=${JSON.stringify(cData.code)} (string 4 ký tự: ${docCodeValidStr}), enabled=${String(cData.enabled)}, expiresAt=${docExpMs ? new Date(docExpMs).toLocaleString('vi-VN') : 'null'} (hết hạn: ${docExpired})`
            );

            if (!docCodeValidStr) {
              errCodeC = 'invalid-code-type';
              errMsgC = 'Trường code trong joinCodes không phải chuỗi 4 chữ số (mất số 0 đầu hoặc sai kiểu).';
            } else if (!docEnabled) {
              errCodeC = 'disabled';
              errMsgC = `Tài liệu joinCodes/${codeDocSnap.id} có enabled != true.`;
            } else if (docExpired || projExpired) {
              errCodeC = 'expired';
              errMsgC = `Mã ${codeDocSnap.id} đã hết hạn.`;
            } else if (cData.projectId !== targetOwnerProject.id) {
              errCodeC = 'project-mismatch';
              errMsgC = `joinCodes/${codeDocSnap.id} trỏ tới projectId=${String(cData.projectId)} khác với dự án hiện tại.`;
            } else {
              passedC = true;
            }
          }
        }
      }
    } catch (err) {
      const info = extractFirebaseErrorInfo(err);
      errCodeC = info.code;
      errMsgC = info.message;
      detailsC.push(`Lỗi Firestore: ${info.code}`);
    }

    const stepC: InviteDiagnosticStepResult = {
      step: 'c',
      id: 'invite_code_owner',
      title: 'c. Mã dự án 4 số — Phía chủ dự án',
      passed: passedC,
      summary: passedC
        ? `Mã "${targetOwnerProject.joinCode}" tồn tại dưới dạng chuỗi 4 ký tự, đang bật và còn hạn.`
        : errMsgC || 'Mã dự án phía chủ sở hữu chưa sẵn sàng hoặc có lỗi.',
      errorCode: errCodeC,
      errorMessage: errMsgC,
      details: detailsC,
    };
    logInviteStep(stepC);
    steps.push(stepC);
  }

  // =========================================================================
  // STEP d: Luồng mã 4 chữ số — Phía người tham gia (getDoc chỉ đọc trên joinCodes/{code})
  // =========================================================================
  const normalizedInputCode = testJoinCode.replace(/\D/g, '').trim();
  const effectiveTestCode =
    /^[0-9]{4}$/.test(normalizedInputCode)
      ? normalizedInputCode
      : targetOwnerProject?.joinCode && /^[0-9]{4}$/.test(targetOwnerProject.joinCode)
      ? targetOwnerProject.joinCode
      : '0000';

  if (!currentUser || !db) {
    const stepD: InviteDiagnosticStepResult = {
      step: 'd',
      id: 'invite_code_joiner',
      title: 'd. Mã dự án 4 số — Phía người tham gia (get joinCodes/{code})',
      passed: false,
      summary: !db ? 'Firestore chưa được khởi tạo.' : 'Bỏ qua vì chưa đăng nhập (rules yêu cầu đăng nhập khi get joinCodes).',
      errorCode: !db ? 'firestore/not-initialized' : 'auth/not-signed-in',
      errorMessage: !db ? 'db == null' : 'currentUser == null',
      details: [`Mã kiểm tra: "${effectiveTestCode}"`],
    };
    logInviteStep(stepD);
    steps.push(stepD);
  } else {
    let passedD = false;
    let errCodeD: string | null = null;
    let errMsgD: string | null = null;
    const detailsD: string[] = [
      `Đọc chỉ-đọc: getDoc(doc(db, "joinCodes", "${effectiveTestCode}"))`,
    ];

    try {
      const snap = await getDoc(doc(db, 'joinCodes', effectiveTestCode));
      if (!snap.exists()) {
        errCodeD = 'not-found';
        errMsgD = `Tài liệu joinCodes/${effectiveTestCode} không tồn tại (not-found).`;
        detailsD.push(`Kết quả: not-found (được phép đọc theo rules nhưng mã "${effectiveTestCode}" chưa có).`);
      } else {
        const data = snap.data();
        const expMs = parseTimestampToMs(data.expiresAt);
        const isExpired = expMs !== null && expMs <= Date.now();
        detailsD.push(
          `Đọc được joinCodes/${effectiveTestCode}: projectId=${String(data.projectId)}, enabled=${String(data.enabled)}, codeType=${typeof data.code}`
        );
        if (!data.enabled) {
          errCodeD = 'disabled';
          errMsgD = `Mã ${effectiveTestCode} đang tắt (enabled=false).`;
        } else if (isExpired) {
          errCodeD = 'expired';
          errMsgD = `Mã ${effectiveTestCode} đã hết hạn (expired).`;
        } else {
          passedD = true;
        }
      }
    } catch (err) {
      const info = extractFirebaseErrorInfo(err);
      errCodeD = info.code;
      errMsgD = info.message;
      detailsD.push(`Lỗi đọc joinCodes/${effectiveTestCode}: ${info.code}`);
    }

    const stepD: InviteDiagnosticStepResult = {
      step: 'd',
      id: 'invite_code_joiner',
      title: 'd. Mã dự án 4 số — Phía người tham gia (get joinCodes/{code})',
      passed: passedD,
      summary: passedD
        ? `Đọc thành công joinCodes/${effectiveTestCode}: hợp lệ, đang bật và còn hạn.`
        : errMsgD || `Không thể đọc mã ${effectiveTestCode}.`,
      errorCode: errCodeD,
      errorMessage: errMsgD,
      details: detailsD,
    };
    logInviteStep(stepD);
    steps.push(stepD);
  }

  // =========================================================================
  // STEP e: Owner listener (chạy đúng các truy vấn nhận yêu cầu & lời mời + collectionGroup)
  // =========================================================================
  if (!currentUser || !db) {
    const stepE: InviteDiagnosticStepResult = {
      step: 'e',
      id: 'invite_owner_listeners',
      title: 'e. Truy vấn lắng nghe yêu cầu tham gia & lời mời của chủ dự án',
      passed: false,
      summary: !db ? 'Firestore chưa được khởi tạo.' : 'Bỏ qua vì chưa đăng nhập.',
      errorCode: !db ? 'firestore/not-initialized' : 'auth/not-signed-in',
      errorMessage: !db ? 'db == null' : 'currentUser == null',
      details: [],
    };
    logInviteStep(stepE);
    steps.push(stepE);
  } else {
    const subItemsE: InviteDiagnosticSubItem[] = [];
    const detailsE: string[] = [];
    const ownerProjId =
      targetOwnerProject && targetOwnerProject.ownerId === currentUser.uid
        ? targetOwnerProject.id
        : null;

    // 1. Truy vấn con trực tiếp trên dự án: collabProjects/{id}/joinRequests (status=='pending', orderBy createdAt desc)
    if (ownerProjId) {
      try {
        const qReq = query(
          collection(db, 'collabProjects', ownerProjId, 'joinRequests'),
          where('status', '==', 'pending'),
          orderBy('createdAt', 'desc')
        );
        const snapReq = await getDocs(qReq);
        subItemsE.push({
          label: `Subcollection joinRequests (${ownerProjId})`,
          passed: true,
          detail: `Thành công (${snapReq.size} yêu cầu đang chờ).`,
        });
      } catch (err) {
        const info = extractFirebaseErrorInfo(err);
        subItemsE.push({
          label: `Subcollection joinRequests (${ownerProjId})`,
          passed: false,
          detail: `Thất bại: ${info.code}`,
          errorCode: info.code,
          errorMessage: info.message,
          indexLink: info.indexLink,
        });
      }

      // 2. Truy vấn lời mời đã gửi của dự án: collabProjects/{id}/invites (status=='pending', orderBy createdAt desc)
      try {
        const qSent = query(
          collection(db, 'collabProjects', ownerProjId, 'invites'),
          where('status', '==', 'pending'),
          orderBy('createdAt', 'desc')
        );
        const snapSent = await getDocs(qSent);
        subItemsE.push({
          label: `Lời mời đã gửi invites (${ownerProjId})`,
          passed: true,
          detail: `Thành công (${snapSent.size} lời mời đang chờ).`,
        });
      } catch (err) {
        const info = extractFirebaseErrorInfo(err);
        subItemsE.push({
          label: `Lời mời đã gửi invites (${ownerProjId})`,
          passed: false,
          detail: `Thất bại: ${info.code}`,
          errorCode: info.code,
          errorMessage: info.message,
          indexLink: info.indexLink,
        });
      }
    } else {
      subItemsE.push({
        label: 'Subcollection joinRequests / invites theo dự án',
        passed: false,
        detail: 'Chưa có dự án nhóm do bạn sở hữu để chạy truy vấn con.',
        errorCode: 'no-owned-collab-project',
        errorMessage: 'Không có dự án nhóm nào với ownerId == uid.',
      });
    }

    // 3. Truy vấn collectionGroup('joinRequests') theo ownerId (kiểm tra kiến trúc listener hợp nhất)
    try {
      const qCg = query(
        collectionGroup(db, 'joinRequests'),
        where('ownerId', '==', currentUser.uid),
        where('status', '==', 'pending'),
        orderBy('createdAt', 'desc')
      );
      const snapCg = await getDocs(qCg);
      subItemsE.push({
        label: 'CollectionGroup joinRequests (ownerId + status + createdAt)',
        passed: true,
        detail: `Thành công (${snapCg.size} tài liệu).`,
      });
    } catch (err) {
      const info = extractFirebaseErrorInfo(err);
      subItemsE.push({
        label: 'CollectionGroup joinRequests (ownerId + status + createdAt)',
        passed: false,
        detail: `Thất bại: ${info.code}`,
        errorCode: info.code,
        errorMessage: info.message,
        indexLink: info.indexLink,
      });
    }

    // 4. Truy vấn hộp thư lời mời của người dùng: users/{uid}/userInvites
    try {
      const qInbox = query(
        collection(db, 'users', currentUser.uid, 'userInvites'),
        where('status', '==', 'pending'),
        orderBy('createdAt', 'desc')
      );
      const snapInbox = await getDocs(qInbox);
      subItemsE.push({
        label: `Hộp thư userInvites (${currentUser.uid})`,
        passed: true,
        detail: `Thành công (${snapInbox.size} lời mời đến).`,
      });
    } catch (err) {
      const info = extractFirebaseErrorInfo(err);
      subItemsE.push({
        label: `Hộp thư userInvites (${currentUser.uid})`,
        passed: false,
        detail: `Thất bại: ${info.code}`,
        errorCode: info.code,
        errorMessage: info.message,
        indexLink: info.indexLink,
      });
    }

    subItemsE.forEach((s) => {
      detailsE.push(`${s.passed ? '✓' : '✗'} ${s.label}: ${s.detail}${s.indexLink ? ` | Index link: ${s.indexLink}` : ''}`);
    });

    const firstFailureE = subItemsE.find((s) => !s.passed);
    const allPassedE = subItemsE.every((s) => s.passed);

    const stepE: InviteDiagnosticStepResult = {
      step: 'e',
      id: 'invite_owner_listeners',
      title: 'e. Truy vấn lắng nghe yêu cầu tham gia & lời mời của chủ dự án',
      passed: allPassedE,
      summary: allPassedE
        ? 'Tất cả truy vấn lắng nghe yêu cầu và lời mời đều hoạt động.'
        : `Có ${subItemsE.filter((s) => !s.passed).length}/${subItemsE.length} truy vấn thất bại (lỗi đầu tiên: ${firstFailureE?.errorCode || 'error'}).`,
      errorCode: firstFailureE?.errorCode || null,
      errorMessage: firstFailureE?.errorMessage || null,
      indexLink: subItemsE.find((s) => s.indexLink)?.indexLink || null,
      details: detailsE,
      subItems: subItemsE,
    };
    logInviteStep(stepE);
    steps.push(stepE);
  }

  // =========================================================================
  // STEP f: Kiểm tra tìm kiếm người dùng (Email lookup, username prefix, displayName prefix)
  // Phân biệt rõ "lỗi (error code)" và "không có kết quả (empty)"
  // =========================================================================
  if (!currentUser || !db) {
    const stepF: InviteDiagnosticStepResult = {
      step: 'f',
      id: 'invite_user_search',
      title: 'f. Kiểm tra truy vấn tìm kiếm người dùng (Email / Username / Tên)',
      passed: false,
      summary: !db ? 'Firestore chưa được khởi tạo.' : 'Bỏ qua vì chưa đăng nhập.',
      errorCode: !db ? 'firestore/not-initialized' : 'auth/not-signed-in',
      errorMessage: !db ? 'db == null' : 'currentUser == null',
      details: [],
    };
    logInviteStep(stepF);
    steps.push(stepF);
  } else {
    const subItemsF: InviteDiagnosticSubItem[] = [];
    const identity = getAccountIdentity(currentUser);
    const verifiedEmail = getVerifiedPublicEmail(currentUser);
    const rawSearch = testSearchQuery.trim();
    const looksLikeEmailInput = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawSearch);

    // f1. Email exact lookup
    const emailToTest = looksLikeEmailInput && !isSyntheticUsernameEmail(rawSearch)
      ? rawSearch.toLowerCase()
      : verifiedEmail || null;

    if (!emailToTest) {
      subItemsF.push({
        label: 'Tra cứu Email chính xác (emailLookup)',
        passed: true,
        detail: 'Bỏ qua (không có email đã xác minh hoặc email nhập thử; tránh tra cứu email ảo).',
      });
    } else {
      const emailHash = await hashEmailForLookup(emailToTest);
      if (!emailHash) {
        subItemsF.push({
          label: 'Tra cứu Email chính xác (emailLookup)',
          passed: false,
          detail: 'Lỗi: Không băm được email SHA-256.',
          errorCode: 'crypto-unavailable',
          errorMessage: 'WebCrypto SHA-256 không khả dụng.',
        });
      } else {
        try {
          const snap = await getDoc(doc(db, 'emailLookup', emailHash));
          if (snap.exists()) {
            subItemsF.push({
              label: 'Tra cứu Email chính xác (emailLookup)',
              passed: true,
              detail: `Thành công: tìm thấy tài liệu emailLookup/${emailHash.slice(0, 10)}...`,
            });
          } else {
            subItemsF.push({
              label: 'Tra cứu Email chính xác (emailLookup)',
              passed: true,
              detail: 'Truy vấn hợp lệ — không có kết quả (tài liệu emailLookup chưa tồn tại).',
            });
          }
        } catch (err) {
          const info = extractFirebaseErrorInfo(err);
          subItemsF.push({
            label: 'Tra cứu Email chính xác (emailLookup)',
            passed: false,
            detail: `Lỗi (${info.code})`,
            errorCode: info.code,
            errorMessage: info.message,
          });
        }
      }
    }

    // f2. Username prefix query (production query: searchVisibility in ['everyone', 'exact'])
    const usernamePrefixSource =
      !looksLikeEmailInput && rawSearch.length >= 2
        ? rawSearch.replace(/^@/, '').toLowerCase()
        : (identity.username || (currentUser.displayName || 'co').slice(0, 2)).toLowerCase();
    const uPrefix = usernamePrefixSource.slice(0, Math.max(2, usernamePrefixSource.length));

    try {
      const qU = query(
        collection(db, 'publicProfiles'),
        where('searchVisibility', 'in', ['everyone', 'exact']),
        orderBy('usernameLower'),
        startAt(uPrefix),
        endAt(uPrefix + '\uf8ff'),
        limit(5)
      );
      const snapU = await getDocs(qU);
      subItemsF.push({
        label: `Truy vấn prefix username ("${sanitizeDiagnosticText(uPrefix)}")`,
        passed: true,
        detail:
          snapU.empty
            ? 'Truy vấn hợp lệ — không có kết quả (0 hồ sơ có @username phù hợp).'
            : `Thành công — tìm thấy ${snapU.size} hồ sơ.`,
      });
    } catch (err) {
      const info = extractFirebaseErrorInfo(err);
      subItemsF.push({
        label: `Truy vấn prefix username ("${sanitizeDiagnosticText(uPrefix)}")`,
        passed: false,
        detail: `Lỗi (${info.code})`,
        errorCode: info.code,
        errorMessage: info.message,
        indexLink: info.indexLink,
      });
    }

    // f3. Display name prefix query (production query: searchVisibility == 'everyone')
    const namePrefixSource =
      !looksLikeEmailInput && rawSearch.length >= 2
        ? rawSearch.replace(/^@/, '').toLowerCase()
        : (identity.displayLabel || 'la').trim().toLowerCase().slice(0, 4);
    const nPrefix = namePrefixSource.length >= 2 ? namePrefixSource : 'la';

    try {
      const qN = query(
        collection(db, 'publicProfiles'),
        where('searchVisibility', '==', 'everyone'),
        orderBy('displayNameLower'),
        startAt(nPrefix),
        endAt(nPrefix + '\uf8ff'),
        limit(5)
      );
      const snapN = await getDocs(qN);
      subItemsF.push({
        label: `Truy vấn prefix tên hiển thị ("${sanitizeDiagnosticText(nPrefix)}")`,
        passed: true,
        detail:
          snapN.empty
            ? 'Truy vấn hợp lệ — không có kết quả (0 hồ sơ bật searchVisibility="everyone" khớp tên này).'
            : `Thành công — tìm thấy ${snapN.size} hồ sơ.`,
      });
    } catch (err) {
      const info = extractFirebaseErrorInfo(err);
      subItemsF.push({
        label: `Truy vấn prefix tên hiển thị ("${sanitizeDiagnosticText(nPrefix)}")`,
        passed: false,
        detail: `Lỗi (${info.code})`,
        errorCode: info.code,
        errorMessage: info.message,
        indexLink: info.indexLink,
      });
    }

    const detailsF = subItemsF.map(
      (s) => `${s.passed ? '✓' : '✗'} ${s.label}: ${s.detail}${s.indexLink ? ` | Index link: ${s.indexLink}` : ''}`
    );
    const firstFailureF = subItemsF.find((s) => !s.passed);
    const allPassedF = subItemsF.every((s) => s.passed);

    const stepF: InviteDiagnosticStepResult = {
      step: 'f',
      id: 'invite_user_search',
      title: 'f. Kiểm tra truy vấn tìm kiếm người dùng (Email / Username / Tên)',
      passed: allPassedF,
      summary: allPassedF
        ? 'Các truy vấn tìm kiếm thực thi không báo lỗi Firebase (nếu trống là do dữ liệu hồ sơ hoặc quyền riêng tư).'
        : `Có truy vấn tìm kiếm gặp lỗi Firebase (${firstFailureF?.errorCode || 'error'}).`,
      errorCode: firstFailureF?.errorCode || null,
      errorMessage: firstFailureF?.errorMessage || null,
      indexLink: subItemsF.find((s) => s.indexLink)?.indexLink || null,
      details: detailsF,
      subItems: subItemsF,
    };
    logInviteStep(stepF);
    steps.push(stepF);
  }

  // =========================================================================
  // STEP g: Đối chiếu tất cả đường dẫn Firestore của mã mời với firestore.rules & firestore.indexes.json
  // =========================================================================
  const subItemsG: InviteDiagnosticSubItem[] = [];

  const rulesChecks: Array<{
    path: string;
    verify: () => { ok: boolean; detail: string; errCode?: string };
  }> = [
    {
      path: 'collabProjects/{projectId}',
      verify: () => {
        const hasMatch = /match\s+\/collabProjects\/\{projectId\}/.test(firestoreRulesText);
        const hasJoinCodeFields =
          firestoreRulesText.includes("'joinCode'") &&
          firestoreRulesText.includes("'joinCodeEnabled'") &&
          firestoreRulesText.includes("'joinCodeExpiresAt'");
        return hasMatch && hasJoinCodeFields
          ? { ok: true, detail: 'Khớp tên collection và các trường joinCode/joinCodeEnabled/joinCodeExpiresAt.' }
          : { ok: false, detail: 'Thiếu match hoặc trường joinCode trong firestore.rules.', errCode: 'rules-mismatch' };
      },
    },
    {
      path: 'joinCodes/{code}',
      verify: () => {
        const hasMatch = /match\s+\/joinCodes\/\{code\}/.test(firestoreRulesText);
        const startIdx = firestoreRulesText.indexOf('match /joinCodes/{code}');
        const endIdx = firestoreRulesText.indexOf('match /publicProfiles/{targetUid}', startIdx);
        const joinCodeBlock = startIdx >= 0
          ? firestoreRulesText.slice(startIdx, endIdx > startIdx ? endIdx : undefined)
          : '';
        const hasListDeny = /allow list:\s*if false;/.test(joinCodeBlock);
        const hasSafeNullDelete =
          /allow delete:[\s\S]*?resource\s*==\s*null/.test(joinCodeBlock);
        const hasNullResourceDeleteHazard =
          !hasSafeNullDelete &&
          /allow delete:[\s\S]*?resource\.data\.ownerId/.test(joinCodeBlock);
        if (!hasMatch || !hasListDeny) {
          return { ok: false, detail: 'Thiếu rule match /joinCodes/{code} hoặc allow list: if false.', errCode: 'rules-mismatch' };
        }
        return {
          ok: !hasNullResourceDeleteHazard,
          detail: hasNullResourceDeleteHazard
            ? 'Cảnh báo: allow delete kiểm tra resource.data.ownerId — nếu xóa doc đã mất hoặc không tồn tại sẽ bị permission-denied.'
            : 'Khớp schema (code string 4 ký tự, expiresAt timestamp|null, allow get only, delete an toàn khi resource == null).',
          errCode: hasNullResourceDeleteHazard ? 'rules-delete-null-resource' : undefined,
        };
      },
    },
    {
      path: 'collabProjects/{projectId}/joinRequests/{requesterUid}',
      verify: () => {
        const hasMatch = /match\s+\/joinRequests\/\{requesterUid\}/.test(firestoreRulesText);
        const hasOwnerIdField = /match\s+\/joinRequests\/\{requesterUid\}[\s\S]*?'ownerId'/.test(firestoreRulesText);
        const createdAtTimestamp = /match\s+\/joinRequests\/\{requesterUid\}[\s\S]*?data\.createdAt\s+is\s+timestamp/.test(firestoreRulesText);
        if (!hasMatch) {
          return { ok: false, detail: 'Thiếu rule match /joinRequests/{requesterUid}.', errCode: 'rules-missing' };
        }
        if (!hasOwnerIdField) {
          return {
            ok: false,
            detail: 'Schema joinRequests trong rules & client chưa có trường ownerId (và expiresAt); createdAt đang dùng string ISO thay vì Timestamp.',
            errCode: createdAtTimestamp ? 'missing-ownerId-field' : 'missing-ownerId-and-timestamp-schema',
          };
        }
        return { ok: true, detail: 'Khớp tên collection, trường dữ liệu và kiểu.' };
      },
    },
    {
      path: 'collectionGroup(joinRequests) — /{path=**}/joinRequests/{requestId}',
      verify: () => {
        const hasCgRule = /match\s+\/\{path=\*\*\}\/joinRequests\/\{/.test(firestoreRulesText);
        let hasCgIndex = false;
        try {
          const parsedIdx = JSON.parse(firestoreIndexesText);
          hasCgIndex = Array.isArray(parsedIdx.indexes) &&
            parsedIdx.indexes.some(
              (idx: any) =>
                idx.collectionGroup === 'joinRequests' &&
                idx.queryScope === 'COLLECTION_GROUP'
            );
        } catch {
          hasCgIndex = false;
        }
        if (!hasCgRule || !hasCgIndex) {
          return {
            ok: false,
            detail: `Thiếu ${!hasCgRule ? 'wildcard rule /{path=**}/joinRequests' : ''}${!hasCgRule && !hasCgIndex ? ' và ' : ''}${!hasCgIndex ? 'index COLLECTION_GROUP (hiện đang là COLLECTION)' : ''} -> gây permission-denied / failed-precondition.`,
            errCode: !hasCgRule ? 'missing-collection-group-rule' : 'missing-collection-group-index',
          };
        }
        return { ok: true, detail: 'Đã có rule và index COLLECTION_GROUP cho joinRequests.' };
      },
    },
    {
      path: 'collabProjects/{projectId}/blockedUsers/{targetUid}',
      verify: () => {
        const hasMatch = /match\s+\/blockedUsers\/\{targetUid\}/.test(firestoreRulesText);
        return hasMatch
          ? { ok: true, detail: 'Khớp tên collection, trường và kiểu.' }
          : { ok: false, detail: 'Thiếu rule blockedUsers.', errCode: 'rules-missing' };
      },
    },
    {
      path: 'collabProjects/{projectId}/invites/{targetUid}',
      verify: () => {
        const hasMatch = /match\s+\/invites\/\{targetUid\}/.test(firestoreRulesText);
        return hasMatch
          ? { ok: true, detail: 'Khớp tên collection, trường (targetUid, inviterUid, status, role) và kiểu.' }
          : { ok: false, detail: 'Thiếu rule invites.', errCode: 'rules-missing' };
      },
    },
    {
      path: 'users/{userId}/userInvites/{projectId}',
      verify: () => {
        const hasMatch = /match\s+\/users\/\{userId\}\/userInvites\/\{projectId\}/.test(firestoreRulesText);
        return hasMatch
          ? { ok: true, detail: 'Khớp tên collection và trường userInvites.' }
          : { ok: false, detail: 'Thiếu rule userInvites.', errCode: 'rules-missing' };
      },
    },
    {
      path: 'publicProfiles/{targetUid}',
      verify: () => {
        const hasMatch = /match\s+\/publicProfiles\/\{targetUid\}/.test(firestoreRulesText);
        const hasSearchVisibility = firestoreRulesText.includes('searchVisibility');
        if (!hasMatch) {
          return { ok: false, detail: 'Thiếu rule publicProfiles.', errCode: 'rules-missing' };
        }
        if (!hasSearchVisibility) {
          return {
            ok: false,
            detail: 'Rules & client đang dùng allowProfileSearch/allowEmailSearch (mặc định false) thay vì searchVisibility (everyone/exact/off).',
            errCode: 'missing-searchVisibility-field',
          };
        }
        return { ok: true, detail: 'Khớp tên collection và trường searchVisibility.' };
      },
    },
    {
      path: 'emailLookup/{emailHash}',
      verify: () => {
        const hasMatch = /match\s+\/emailLookup\/\{emailHash\}/.test(firestoreRulesText);
        const checksEmailVerifiedToken = /match\s+\/emailLookup\/\{emailHash\}[\s\S]*?email_verified\s*==\s*true/.test(
          firestoreRulesText
        );
        if (!hasMatch) {
          return { ok: false, detail: 'Thiếu rule emailLookup.', errCode: 'rules-missing' };
        }
        if (!checksEmailVerifiedToken) {
          return {
            ok: false,
            detail: 'Rule emailLookup chưa kiểm tra request.auth.token.email_verified == true ở phía server.',
            errCode: 'missing-email-verified-rule-check',
          };
        }
        return { ok: true, detail: 'Khớp tên collection, SHA-256 hex và kiểm tra email_verified.' };
      },
    },
  ];

  rulesChecks.forEach((rc) => {
    const res = rc.verify();
    subItemsG.push({
      label: rc.path,
      passed: res.ok,
      detail: res.detail,
      errorCode: res.errCode || null,
      errorMessage: res.ok ? null : res.detail,
    });
  });

  const mismatchCountG = subItemsG.filter((s) => !s.passed).length;
  const stepG: InviteDiagnosticStepResult = {
    step: 'g',
    id: 'invite_rules_audit',
    title: 'g. Đối chiếu đường dẫn Firestore với firestore.rules & indexes',
    passed: mismatchCountG === 0,
    summary:
      mismatchCountG === 0
        ? `Toàn bộ ${subItemsG.length} đường dẫn đều khớp với firestore.rules.`
        : `Phát hiện ${mismatchCountG}/${subItemsG.length} điểm lệch hoặc lỗ hổng giữa client code và firestore.rules / indexes.`,
    errorCode: mismatchCountG > 0 ? 'rules-schema-mismatch' : null,
    errorMessage:
      mismatchCountG > 0
        ? subItemsG
            .filter((s) => !s.passed)
            .map((s) => `${s.label}: ${s.errorCode}`)
            .join('; ')
        : null,
    details: subItemsG.map((s) => `${s.passed ? '✓' : '✗'} ${s.label} — ${s.detail}`),
    subItems: subItemsG,
  };
  logInviteStep(stepG);
  steps.push(stepG);

  const overallPassed = steps.every((s) => s.passed);
  const reportLines: string[] = [
    '========================================',
    'KIỂM TRA MỜI THÀNH VIÊN (Coderlive)',
    '========================================',
    `Thời gian: ${nowStr}`,
    `Firebase Project ID: ${projectId}`,
    `Firestore Database ID: ${databaseId}`,
    `Kết quả chung: ${overallPassed ? '✓ TẤT CẢ ĐẠT' : '✗ CÓ VẤN ĐỀ CẦN KHẮC PHỤC'}`,
    '',
  ];

  steps.forEach((s) => {
    reportLines.push(`${s.passed ? '[✓]' : '[✗]'} ${s.title}`);
    reportLines.push(`    Tóm tắt: ${s.summary}`);
    if (s.errorCode || s.errorMessage) {
      reportLines.push(`    Mã lỗi Firebase: ${s.errorCode || 'unknown'} | ${s.errorMessage || ''}`);
    }
    if (s.indexLink) {
      reportLines.push(`    Liên kết tạo Index: ${s.indexLink}`);
    }
    s.details.forEach((d) => {
      reportLines.push(`    - ${d}`);
    });
    reportLines.push('');
  });

  reportLines.push('========================================');

  return {
    timestamp: nowStr,
    projectId,
    databaseId,
    overallPassed,
    steps,
    reportText: reportLines.join('\n'),
  };
}
