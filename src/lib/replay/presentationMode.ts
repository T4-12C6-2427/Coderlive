import { Timeline } from './timelineEngine';

export type ReplayProjectType = 'personal' | 'collab' | 'shared' | 'template';
export type ReplayMemberRole = 'owner' | 'editor' | 'viewer' | 'none';

export interface PresentationEligibilityInput {
  projectType: ReplayProjectType;
  role: ReplayMemberRole;
  projectOwnerId: string | null | undefined;
  viewerUserId: string | null | undefined;
  recorderUserId: string | null | undefined;
  isSharedOrInvitePath?: boolean;
  hasForeignAuthors?: boolean;
}

export interface PresentationEligibilityResult {
  eligible: boolean;
  reason:
    | 'eligible'
    | 'not_personal'
    | 'shared_or_invite_path'
    | 'not_owner'
    | 'missing_identity'
    | 'owner_mismatch'
    | 'recorder_mismatch'
    | 'foreign_authors';
}

export type PresentationPreferenceState = 'unset' | 'on' | 'off';

const LEGACY_PRESENTATION_PREF_PREFIX = 'coderlive_replay_presentation_v1:';
const PRESENTATION_USER_PREF_PREFIX = 'coderlive_replay_presentation_v2:';
const PRESENTATION_DEFAULT_NOTICE_SEEN_PREFIX = 'coderlive_replay_presentation_notice_seen_v1:';

interface LegacyStoredPresentationPref {
  enabled: boolean;
  ownerId: string;
  projectType: 'personal';
}

interface StoredUserPresentationPref {
  state: Exclude<PresentationPreferenceState, 'unset'>;
  updatedAt: number;
}

export interface LoadedPresentationPreference {
  state: PresentationPreferenceState;
  effectiveEnabled: boolean;
  appliedDefault: boolean;
}

/**
 * Kiểm tra quyền bật "Chế độ trình diễn" hoàn toàn dựa trên dữ liệu thực của dự án,
 * vai trò và danh tính người ghi cục bộ trên thiết bị — KHÔNG BAO GIỜ đọc URL hay cờ lưu trữ.
 */
export function evaluatePresentationEligibility(
  input: PresentationEligibilityInput
): PresentationEligibilityResult {
  if (input.isSharedOrInvitePath === true) {
    return { eligible: false, reason: 'shared_or_invite_path' };
  }
  if (input.projectType !== 'personal') {
    return { eligible: false, reason: 'not_personal' };
  }
  if (input.role !== 'owner') {
    return { eligible: false, reason: 'not_owner' };
  }
  const viewerId = typeof input.viewerUserId === 'string' ? input.viewerUserId.trim() : '';
  const ownerId = typeof input.projectOwnerId === 'string' ? input.projectOwnerId.trim() : '';
  const recorderId = typeof input.recorderUserId === 'string' ? input.recorderUserId.trim() : '';

  if (!viewerId || !ownerId || !recorderId) {
    return { eligible: false, reason: 'missing_identity' };
  }
  if (ownerId !== viewerId) {
    return { eligible: false, reason: 'owner_mismatch' };
  }
  if (recorderId !== viewerId) {
    return { eligible: false, reason: 'recorder_mismatch' };
  }
  if (input.hasForeignAuthors === true) {
    return { eligible: false, reason: 'foreign_authors' };
  }
  return { eligible: true, reason: 'eligible' };
}

/**
 * Kiểm tra xem timeline có chứa thao tác mang tên tác giả khác không.
 */
export function hasForeignAuthorsInTimeline(
  timeline: Timeline | null,
  allowedAuthorNames: readonly (string | null | undefined)[]
): boolean {
  if (!timeline || timeline.ops.length === 0) return false;
  const allowed = new Set(
    allowedAuthorNames
      .filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
      .map((n) => n.trim().toLowerCase())
  );
  for (const op of timeline.ops) {
    if (op.by && op.by.trim().length > 0) {
      if (allowed.size === 0 || !allowed.has(op.by.trim().toLowerCase())) {
        return true;
      }
    }
  }
  return false;
}

function getLegacyPresentationPrefStorageKey(viewerUserId: string, projectId: string): string {
  return `${LEGACY_PRESENTATION_PREF_PREFIX}${viewerUserId}:${projectId}`;
}

function getUserPresentationPrefStorageKey(viewerUserId: string): string {
  return `${PRESENTATION_USER_PREF_PREFIX}${viewerUserId}`;
}

function getPresentationNoticeSeenStorageKey(viewerUserId: string): string {
  return `${PRESENTATION_DEFAULT_NOTICE_SEEN_PREFIX}${viewerUserId}`;
}

function readUserPresentationPrefState(viewerId: string): PresentationPreferenceState {
  if (!viewerId || typeof localStorage === 'undefined') return 'unset';
  try {
    const raw = localStorage.getItem(getUserPresentationPrefStorageKey(viewerId));
    if (!raw) return 'unset';
    const parsed = JSON.parse(raw) as Partial<StoredUserPresentationPref>;
    if (parsed.state === 'on' || parsed.state === 'off') {
      return parsed.state;
    }
    return 'unset';
  } catch {
    return 'unset';
  }
}

export function loadPresentationPreferenceState(
  projectId: string | null | undefined,
  eligibilityInput: PresentationEligibilityInput
): LoadedPresentationPreference {
  const eligibility = evaluatePresentationEligibility(eligibilityInput);
  const viewerId =
    typeof eligibilityInput.viewerUserId === 'string'
      ? eligibilityInput.viewerUserId.trim()
      : '';
  const ownerId =
    typeof eligibilityInput.projectOwnerId === 'string'
      ? eligibilityInput.projectOwnerId.trim()
      : '';

  if (!viewerId || typeof localStorage === 'undefined') {
    return {
      state: 'unset',
      effectiveEnabled: false,
      appliedDefault: false,
    };
  }

  const userState = readUserPresentationPrefState(viewerId);
  const legacyKey = projectId ? getLegacyPresentationPrefStorageKey(viewerId, projectId) : null;

  if (!eligibility.eligible) {
    // Nếu đổi loại dự án hoặc đổi quyền sở hữu trên dự án đang mở -> dọn khóa cũ theo dự án
    if (legacyKey) {
      try {
        const existingRaw = localStorage.getItem(legacyKey);
        if (existingRaw) {
          const parsed = JSON.parse(existingRaw) as Partial<LegacyStoredPresentationPref>;
          if (
            eligibilityInput.projectType !== 'personal' ||
            (ownerId && parsed.ownerId && parsed.ownerId !== ownerId)
          ) {
            localStorage.removeItem(legacyKey);
          }
        }
      } catch {
        // Bỏ qua lỗi storage
      }
    }
    return {
      state: userState,
      effectiveEnabled: false,
      appliedDefault: false,
    };
  }

  // 1. Nếu người dùng đã từng chọn rõ ràng ('on' hoặc 'off') -> giữ nguyên lựa chọn đó
  if (userState === 'on' || userState === 'off') {
    return {
      state: userState,
      effectiveEnabled: userState === 'on',
      appliedDefault: false,
    };
  }

  // 2. Di trú tương thích nếu người dùng từng bật/tắt theo khóa cũ (v1) trên dự án này
  if (legacyKey) {
    try {
      const legacyRaw = localStorage.getItem(legacyKey);
      if (legacyRaw) {
        const parsed = JSON.parse(legacyRaw) as Partial<LegacyStoredPresentationPref>;
        if (parsed.projectType === 'personal' && parsed.ownerId === ownerId) {
          if (parsed.enabled === true) {
            return { state: 'on', effectiveEnabled: true, appliedDefault: false };
          }
          if (parsed.enabled === false) {
            return { state: 'off', effectiveEnabled: false, appliedDefault: false };
          }
        }
        localStorage.removeItem(legacyKey);
      }
    } catch {
      // Bỏ qua lỗi storage
    }
  }

  // 3. Chưa từng chọn ('unset') -> mặc định BẬT cho người dùng đủ điều kiện
  return {
    state: 'unset',
    effectiveEnabled: true,
    appliedDefault: true,
  };
}

export function loadPresentationPreference(
  projectId: string | null | undefined,
  eligibilityInput: PresentationEligibilityInput
): boolean {
  return loadPresentationPreferenceState(projectId, eligibilityInput).effectiveEnabled;
}

export function savePresentationPreferenceState(
  projectId: string | null | undefined,
  eligibilityInput: PresentationEligibilityInput,
  nextState: PresentationPreferenceState
): PresentationPreferenceState {
  const eligibility = evaluatePresentationEligibility(eligibilityInput);
  const viewerId =
    typeof eligibilityInput.viewerUserId === 'string'
      ? eligibilityInput.viewerUserId.trim()
      : '';

  if (!viewerId || !eligibility.eligible || typeof localStorage === 'undefined') {
    return 'unset';
  }

  const userKey = getUserPresentationPrefStorageKey(viewerId);
  try {
    if (nextState === 'unset') {
      localStorage.removeItem(userKey);
      if (projectId) {
        localStorage.removeItem(getLegacyPresentationPrefStorageKey(viewerId, projectId));
      }
      return 'unset';
    }

    const payload: StoredUserPresentationPref = {
      state: nextState,
      updatedAt: Date.now(),
    };
    localStorage.setItem(userKey, JSON.stringify(payload));
    if (projectId) {
      localStorage.removeItem(getLegacyPresentationPrefStorageKey(viewerId, projectId));
    }
    return nextState;
  } catch {
    return 'unset';
  }
}

export function savePresentationPreference(
  projectId: string | null | undefined,
  eligibilityInput: PresentationEligibilityInput,
  enabled: boolean
): boolean {
  const saved = savePresentationPreferenceState(
    projectId,
    eligibilityInput,
    enabled ? 'on' : 'off'
  );
  return saved === 'on';
}

export function resetPresentationPreference(
  viewerUserId: string | null | undefined,
  projectId?: string | null
): PresentationPreferenceState {
  if (!viewerUserId || typeof localStorage === 'undefined') return 'unset';
  const trimmed = viewerUserId.trim();
  if (!trimmed) return 'unset';
  try {
    localStorage.removeItem(getUserPresentationPrefStorageKey(trimmed));
    if (projectId) {
      localStorage.removeItem(getLegacyPresentationPrefStorageKey(trimmed, projectId));
    }
  } catch {
    // Bỏ qua
  }
  return 'unset';
}

export function clearPresentationPreference(
  viewerUserId: string | null | undefined,
  projectId: string | null | undefined
): void {
  if (!viewerUserId || !projectId || typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(getLegacyPresentationPrefStorageKey(viewerUserId.trim(), projectId));
  } catch {
    // Bỏ qua
  }
}

export function hasSeenPresentationDefaultNotice(
  viewerUserId: string | null | undefined
): boolean {
  if (!viewerUserId || typeof localStorage === 'undefined') return true;
  const trimmed = viewerUserId.trim();
  if (!trimmed) return true;
  try {
    return localStorage.getItem(getPresentationNoticeSeenStorageKey(trimmed)) === '1';
  } catch {
    return true;
  }
}

export function markPresentationDefaultNoticeSeen(
  viewerUserId: string | null | undefined
): void {
  if (!viewerUserId || typeof localStorage === 'undefined') return;
  const trimmed = viewerUserId.trim();
  if (!trimmed) return;
  try {
    localStorage.setItem(getPresentationNoticeSeenStorageKey(trimmed), '1');
  } catch {
    // Bỏ qua
  }
}

export function resolveEffectivePresentationMode(
  eligibility: PresentationEligibilityResult,
  preference: PresentationPreferenceState | boolean
): boolean {
  if (eligibility.eligible !== true) return false;
  if (typeof preference === 'boolean') return preference;
  return preference === 'unset' || preference === 'on';
}
