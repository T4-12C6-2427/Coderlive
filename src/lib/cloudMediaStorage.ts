/**
 * Dịch vụ lưu trữ media đám mây (chính: Google Drive miễn phí 15 GB / tài khoản Google, không cần thẻ thanh toán;
 * tương thích đọc ngược với tệp cloud_* legacy nếu tồn tại).
 * - Tải lên resumable theo phân đoạn 4 MiB: tạm dừng / tiếp tục / hủy / thử lại.
 * - Lưu đệm Blob vào IndexedDB trên máy để xem lại tức thì và hoạt động mượt trong iframe sandbox.
 */
import {
  deleteGoogleDriveFile,
  downloadGoogleDriveBlob,
  DriveApiError,
  DriveResumeState,
  DriveResumableUploadController,
  extractDriveFileId,
  GDRIVE_ASSET_PREFIX,
  GDRIVE_PENDING_PREFIX,
  generatePendingGDriveAssetId,
  getDriveAccessToken,
  isGDriveAssetId,
  isGDrivePendingAssetId,
  isGDriveRealAssetId,
  makeGDriveAssetId,
  mapDriveErrorVi,
  startGoogleDriveResumableUpload,
} from './googleDriveMedia';
import {
  acquireLocalAssetUrl,
  getLocalMediaRecord,
  isLocalAssetId,
  saveLocalMediaBlob,
} from './localMediaStorage';

export const CLOUD_ASSET_PREFIX = 'cloud_';
export {
  GDRIVE_ASSET_PREFIX,
  GDRIVE_PENDING_PREFIX,
  extractDriveFileId,
  generatePendingGDriveAssetId,
  getDriveAccessToken,
  isGDriveAssetId,
  isGDrivePendingAssetId,
  isGDriveRealAssetId,
  makeGDriveAssetId,
};

export type MediaStorageKind = 'cloud' | 'local' | 'inline' | 'none';

export type CloudUploadStatus = 'uploading' | 'paused' | 'done' | 'error' | 'canceled';

export interface CloudUploadTask {
  assetId: string;
  pendingAssetId: string;
  name: string;
  mime: string;
  totalBytes: number;
  bytesTransferred: number;
  progress: number; // 0..100
  status: CloudUploadStatus;
  error?: string;
  errorCode?: string;
  downloadUrl?: string;
  storagePath: string;
  isCollab: boolean;
  userId?: string;
  projectId: string;
  updatedAt: number;
}

export interface StartCloudUploadParams {
  assetId?: string;
  blob: Blob;
  name: string;
  mime: string;
  isCollab: boolean;
  userId?: string;
  projectId: string;
  onComplete?: (result: {
    assetId: string;
    pendingAssetId: string;
    downloadUrl: string;
    storagePath: string;
  }) => void;
  onError?: (errorMessage: string, errorCode?: string) => void;
}

export interface CloudStoragePathParams {
  isCollab: boolean;
  userId?: string;
  projectId: string;
  assetId: string;
}

export function isCloudAssetId(assetId?: string | null): boolean {
  return Boolean(
    assetId && (assetId.startsWith(CLOUD_ASSET_PREFIX) || isGDriveAssetId(assetId))
  );
}

export function generateCloudAssetId(): string {
  return generatePendingGDriveAssetId();
}

export function isFirebaseStorageDownloadUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  return (
    trimmed.startsWith('https://firebasestorage.googleapis.com/') ||
    trimmed.startsWith('https://storage.googleapis.com/')
  );
}

export function getMediaStorageKind(node?: {
  assetId?: string | null;
  data?: string | null;
} | null): MediaStorageKind {
  if (!node) return 'none';
  if (isCloudAssetId(node.assetId)) return 'cloud';
  if (isLocalAssetId(node.assetId)) return 'local';
  if (node.data && node.data.length > 0) return 'inline';
  return 'none';
}

export function buildCloudMediaStoragePath(params: CloudStoragePathParams): string {
  if (isGDriveRealAssetId(params.assetId)) {
    const fileId = extractDriveFileId(params.assetId);
    return `gdrive://${fileId || ''}`;
  }
  const cleanAssetId = String(params.assetId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const cleanProjectId = String(params.projectId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (params.isCollab) {
    return `collabProjects/${cleanProjectId}/media/${cleanAssetId}`;
  }
  const cleanUserId = String(params.userId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  return `users/${cleanUserId}/projects/${cleanProjectId}/media/${cleanAssetId}`;
}

export function mapStorageErrorVi(err: unknown): { message: string; code: string } {
  return mapDriveErrorVi(err);
}

// =========================================================
// TẢI XUỐNG & XÓA TỆP TRÊN GOOGLE DRIVE
// =========================================================

const inFlightBlobLookups = new Map<string, Promise<string | null>>();

export async function resolveCloudMediaBlob(params: {
  assetId: string;
  projectId?: string;
}): Promise<Blob | null> {
  if (!isGDriveRealAssetId(params.assetId)) return null;
  const cachedRecord = await getLocalMediaRecord(params.assetId);
  if (cachedRecord?.blob) return cachedRecord.blob;

  const token = getDriveAccessToken();
  const fileId = extractDriveFileId(params.assetId);
  if (!token || !fileId) return null;

  try {
    const blob = await downloadGoogleDriveBlob(fileId, token);
    await saveLocalMediaBlob(params.assetId, blob, {
      name: params.assetId,
      mime: blob.type || 'application/octet-stream',
      projectId: params.projectId,
    });
    return blob;
  } catch {
    return null;
  }
}

export async function resolveCloudMediaUrl(params: {
  assetId: string;
  inlineDataUrl?: string | null;
  isCollab: boolean;
  userId?: string;
  projectId?: string;
}): Promise<string | null> {
  if (!isCloudAssetId(params.assetId)) return null;

  // Hỗ trợ đọc ngược legacy Firebase Storage URL nếu có
  if (params.inlineDataUrl && isFirebaseStorageDownloadUrl(params.inlineDataUrl)) {
    return params.inlineDataUrl.trim();
  }

  // Kiểm tra bộ đệm cục bộ IndexedDB trước
  const localCachedUrl = await acquireLocalAssetUrl(params.assetId);
  if (localCachedUrl) return localCachedUrl;

  if (!isGDriveRealAssetId(params.assetId)) return null;
  const token = getDriveAccessToken();
  const fileId = extractDriveFileId(params.assetId);
  if (!token || !fileId) return null;

  const existing = inFlightBlobLookups.get(params.assetId);
  if (existing) return existing;

  const promise = downloadGoogleDriveBlob(fileId, token)
    .then(async (blob) => {
      await saveLocalMediaBlob(params.assetId, blob, {
        name: params.assetId,
        mime: blob.type || 'application/octet-stream',
        projectId: params.projectId,
      });
      return await acquireLocalAssetUrl(params.assetId);
    })
    .catch(() => null)
    .finally(() => {
      inFlightBlobLookups.delete(params.assetId);
    });

  inFlightBlobLookups.set(params.assetId, promise);
  return promise;
}

export async function deleteCloudMediaObject(params: {
  assetId: string;
  isCollab: boolean;
  userId?: string;
  projectId?: string;
  confirmedByUser?: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  if (!isCloudAssetId(params.assetId)) return { ok: true };
  cancelCloudUpload(params.assetId);

  if (!isGDriveRealAssetId(params.assetId)) {
    return { ok: true };
  }
  if (!params.confirmedByUser) {
    return {
      ok: false,
      error: 'Cần xác nhận của người dùng trước khi xóa tệp trên Google Drive.',
    };
  }
  const token = getDriveAccessToken();
  const fileId = extractDriveFileId(params.assetId);
  if (!token || !fileId) {
    return {
      ok: false,
      error: 'Chưa kết nối Google Drive nên mới xóa khỏi dự án (tệp gốc vẫn nằm trên Drive).',
    };
  }
  try {
    await deleteGoogleDriveFile(fileId, token, { confirmedByUser: true });
    return { ok: true };
  } catch (err) {
    const mapped = mapDriveErrorVi(err);
    return { ok: false, error: mapped.message };
  }
}

// =========================================================
// HÀNG ĐỢI & TRÌNH QUẢN LÝ TIẾN TRÌNH TẢI LÊN (GOOGLE DRIVE RESUMABLE)
// =========================================================

interface InternalUploadEntry {
  task: CloudUploadTask;
  controller: DriveResumableUploadController | null;
  resumeState: DriveResumeState;
  blob: Blob | null;
  onComplete?: StartCloudUploadParams['onComplete'];
  onError?: StartCloudUploadParams['onError'];
}

const uploadEntries = new Map<string, InternalUploadEntry>();
const listeners = new Set<() => void>();
let cachedSnapshot: CloudUploadTask[] = [];
let snapshotDirty = true;

function emitUploadChange(): void {
  snapshotDirty = true;
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {}
  });
}

export function subscribeCloudUploads(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getCloudUploadsSnapshot(): CloudUploadTask[] {
  if (snapshotDirty) {
    cachedSnapshot = Array.from(uploadEntries.values())
      .map((e) => e.task)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    snapshotDirty = false;
  }
  return cachedSnapshot;
}

export function getCloudUploadTask(assetId?: string | null): CloudUploadTask | null {
  if (!assetId) return null;
  return uploadEntries.get(assetId)?.task || null;
}

export function isCloudStorageAvailable(): boolean {
  return true;
}

function runUploadTask(entry: InternalUploadEntry): void {
  const { task, blob } = entry;
  const token = getDriveAccessToken();
  if (!token) {
    const msg = 'Vui lòng kết nối Google Drive để tải tệp lên đám mây.';
    entry.task = {
      ...task,
      status: 'error',
      error: msg,
      errorCode: 'drive/needs-auth',
      updatedAt: Date.now(),
    };
    emitUploadChange();
    entry.onError?.(msg, 'drive/needs-auth');
    return;
  }
  if (!blob) {
    const msg = 'Không tìm thấy dữ liệu tệp để tải lên lại. Vui lòng chọn lại tệp gốc.';
    entry.task = {
      ...task,
      status: 'error',
      error: msg,
      errorCode: 'missing-blob',
      updatedAt: Date.now(),
    };
    emitUploadChange();
    entry.onError?.(msg, 'missing-blob');
    return;
  }

  let lastEmitTs = 0;
  const controller = startGoogleDriveResumableUpload({
    blob,
    name: task.name,
    mime: task.mime || blob.type || 'application/octet-stream',
    accessToken: token,
    initialResumeState: entry.resumeState,
    onProgress: (bytesTransferred, totalBytes) => {
      const now = Date.now();
      const total = totalBytes || task.totalBytes || blob.size || 1;
      const progress = Math.min(100, Math.round((bytesTransferred / total) * 100));
      if (progress === 100 || now - lastEmitTs >= 120) {
        lastEmitTs = now;
        entry.task = {
          ...entry.task,
          totalBytes: total,
          bytesTransferred,
          progress,
          status: 'uploading',
          updatedAt: now,
        };
        emitUploadChange();
      }
    },
  });

  entry.controller = controller;
  entry.task = {
    ...task,
    status: 'uploading',
    error: undefined,
    errorCode: undefined,
    updatedAt: Date.now(),
  };
  emitUploadChange();

  controller.promise
    .then(async (result) => {
      entry.controller = null;
      entry.resumeState = controller.getResumeState();
      const pendingAssetId = entry.task.pendingAssetId;
      const realAssetId = makeGDriveAssetId(result.fileId);
      const storagePath = `gdrive://${result.fileId}`;

      // Lưu đệm Blob dưới ID Google Drive chính thức để xem lại tức thì
      if (entry.blob) {
        try {
          await saveLocalMediaBlob(realAssetId, entry.blob, {
            name: entry.task.name,
            mime: result.mimeType || entry.task.mime,
            projectId: entry.task.projectId,
          });
        } catch {}
      }

      entry.blob = null;
      entry.task = {
        ...entry.task,
        assetId: realAssetId,
        bytesTransferred: entry.task.totalBytes,
        progress: 100,
        status: 'done',
        storagePath,
        error: undefined,
        errorCode: undefined,
        updatedAt: Date.now(),
      };
      emitUploadChange();
      entry.onComplete?.({
        assetId: realAssetId,
        pendingAssetId,
        downloadUrl: '',
        storagePath,
      });
    })
    .catch((err) => {
      entry.controller = null;
      entry.resumeState = controller.getResumeState();
      if (err instanceof DriveApiError && err.code === 'drive/paused') {
        entry.task = {
          ...entry.task,
          status: 'paused',
          updatedAt: Date.now(),
        };
        emitUploadChange();
        return;
      }
      if (err instanceof DriveApiError && err.code === 'drive/canceled') {
        entry.task = {
          ...entry.task,
          status: 'canceled',
          error: err.message,
          errorCode: err.code,
          updatedAt: Date.now(),
        };
        emitUploadChange();
        return;
      }
      const mapped = mapDriveErrorVi(err);
      entry.task = {
        ...entry.task,
        status: 'error',
        error: mapped.message,
        errorCode: mapped.code,
        updatedAt: Date.now(),
      };
      emitUploadChange();
      entry.onError?.(mapped.message, mapped.code);
    });
}

export function startCloudMediaUpload(params: StartCloudUploadParams): string {
  const pendingAssetId =
    params.assetId && isGDriveAssetId(params.assetId)
      ? params.assetId
      : generatePendingGDriveAssetId();

  const entry: InternalUploadEntry = {
    task: {
      assetId: pendingAssetId,
      pendingAssetId,
      name: params.name,
      mime: params.mime || params.blob.type || 'application/octet-stream',
      totalBytes: params.blob.size,
      bytesTransferred: 0,
      progress: 0,
      status: 'uploading',
      storagePath: '',
      isCollab: params.isCollab,
      userId: params.userId,
      projectId: params.projectId,
      updatedAt: Date.now(),
    },
    controller: null,
    resumeState: { sessionUrl: null, nextByte: 0, folderId: null },
    blob: params.blob,
    onComplete: params.onComplete,
    onError: params.onError,
  };

  uploadEntries.set(pendingAssetId, entry);
  runUploadTask(entry);
  return pendingAssetId;
}

export function pauseCloudUpload(assetIdOrPendingId: string): void {
  const entry = findEntry(assetIdOrPendingId);
  if (!entry?.controller) return;
  entry.controller.pause();
  entry.resumeState = entry.controller.getResumeState();
  entry.task = { ...entry.task, status: 'paused', updatedAt: Date.now() };
  emitUploadChange();
}

export function resumeCloudUpload(assetIdOrPendingId: string): void {
  const entry = findEntry(assetIdOrPendingId);
  if (!entry || entry.task.status !== 'paused') return;
  runUploadTask(entry);
}

export function cancelCloudUpload(assetIdOrPendingId: string): void {
  const entry = findEntry(assetIdOrPendingId);
  if (!entry) return;
  if (entry.controller) {
    entry.controller.cancel();
    entry.controller = null;
  }
  entry.resumeState = { sessionUrl: null, nextByte: 0, folderId: null };
  entry.task = { ...entry.task, status: 'canceled', error: 'Đã hủy tải lên.', updatedAt: Date.now() };
  emitUploadChange();
}

export async function retryCloudUpload(
  assetIdOrPendingId: string,
  fallbackLocalAssetId?: string
): Promise<boolean> {
  const entry = findEntry(assetIdOrPendingId);
  if (!entry) return false;
  if (!entry.blob && fallbackLocalAssetId) {
    const rec = await getLocalMediaRecord(fallbackLocalAssetId);
    if (rec?.blob) entry.blob = rec.blob;
  }
  if (!entry.blob) {
    const rec = await getLocalMediaRecord(entry.task.pendingAssetId);
    if (rec?.blob) entry.blob = rec.blob;
  }
  if (!entry.blob) return false;
  if (entry.task.errorCode === 'drive/session-expired') {
    entry.resumeState = { sessionUrl: null, nextByte: 0, folderId: null };
  }
  runUploadTask(entry);
  return true;
}

export function dismissCloudUpload(assetIdOrPendingId: string): void {
  for (const [key, entry] of uploadEntries.entries()) {
    if (key === assetIdOrPendingId || entry.task.assetId === assetIdOrPendingId) {
      if (entry.task.status === 'uploading' || entry.task.status === 'paused') return;
      uploadEntries.delete(key);
      emitUploadChange();
      return;
    }
  }
}

function findEntry(id: string): InternalUploadEntry | null {
  const direct = uploadEntries.get(id);
  if (direct) return direct;
  for (const entry of uploadEntries.values()) {
    if (entry.task.assetId === id || entry.task.pendingAssetId === id) {
      return entry;
    }
  }
  return null;
}
