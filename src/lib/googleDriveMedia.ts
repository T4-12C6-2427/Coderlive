/**
 * Dịch vụ Google Drive API v3 (client-side OAuth, phạm vi tối thiểu drive.file).
 * - Chỉ lưu OAuth access token TRONG BỘ NHỚ (in-memory), tuyệt đối không ghi localStorage/sessionStorage.
 * - Hỗ trợ tải lên resumable theo từng phân đoạn 4 MiB (không giới hạn dung lượng tệp ngoài hạn mức 15 GB miễn phí của tài khoản Google).
 * - Hỗ trợ tạm dừng / tiếp tục (HTTP 308 + Range), hủy ngay lập tức (AbortController/XHR), tải xuống Blob để hiển thị mượt trong iframe sandbox & xuất ZIP.
 */

export const GDRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const GDRIVE_ASSET_PREFIX = 'gdrive_';
export const GDRIVE_PENDING_PREFIX = 'gdrive_pending_';
export const GDRIVE_FOLDER_NAME = 'CoderLive Media';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
// Bội số bắt buộc của 256 KiB theo chuẩn Google Drive resumable upload (16 * 256 KiB = 4 MiB)
const RESUMABLE_CHUNK_SIZE = 4 * 1024 * 1024;

export interface DriveAuthSnapshot {
  token: string | null;
  email: string | null;
  isConnected: boolean;
}

export interface DriveUploadResult {
  fileId: string;
  name: string;
  mimeType: string;
  size: number;
}

export interface DriveResumeState {
  sessionUrl: string | null;
  nextByte: number;
  folderId: string | null;
}

export interface DriveResumableUploadController {
  pause: () => void;
  cancel: () => void;
  getResumeState: () => DriveResumeState;
  promise: Promise<DriveUploadResult>;
}

// =========================================================
// BỘ NHỚ TOKEN TRONG PHIÊN (IN-MEMORY ONLY — KHÔNG LƯU STORAGE)
// =========================================================

let inMemoryToken: string | null = null;
let inMemoryEmail: string | null = null;
let cachedFolderId: string | null = null;
let cachedFolderToken: string | null = null;

const authListeners = new Set<() => void>();
let cachedAuthSnapshot: DriveAuthSnapshot = {
  token: null,
  email: null,
  isConnected: false,
};

function emitAuthChange(): void {
  cachedAuthSnapshot = {
    token: inMemoryToken,
    email: inMemoryEmail,
    isConnected: Boolean(inMemoryToken),
  };
  authListeners.forEach((fn) => {
    try {
      fn();
    } catch {}
  });
}

export function subscribeDriveAuth(listener: () => void): () => void {
  authListeners.add(listener);
  return () => {
    authListeners.delete(listener);
  };
}

export function getDriveAuthSnapshot(): DriveAuthSnapshot {
  return cachedAuthSnapshot;
}

export function getDriveAccessToken(): string | null {
  return inMemoryToken;
}

export function hasDriveAccessToken(): boolean {
  return Boolean(inMemoryToken);
}

export function setDriveAccessToken(token: string | null, email?: string | null): void {
  const clean = token && token.trim() ? token.trim() : null;
  if (clean !== inMemoryToken) {
    cachedFolderId = null;
    cachedFolderToken = null;
  }
  inMemoryToken = clean;
  if (email !== undefined) {
    inMemoryEmail = clean ? email || inMemoryEmail : null;
  } else if (!clean) {
    inMemoryEmail = null;
  }
  emitAuthChange();
}

export function clearDriveAccessToken(): void {
  if (inMemoryToken === null && inMemoryEmail === null && cachedFolderId === null) {
    return;
  }
  inMemoryToken = null;
  inMemoryEmail = null;
  cachedFolderId = null;
  cachedFolderToken = null;
  emitAuthChange();
}

export function notifyDriveTokenExpired(): void {
  clearDriveAccessToken();
}

// =========================================================
// ĐỊNH DANH ASSET GOOGLE DRIVE
// =========================================================

export function isGDrivePendingAssetId(assetId?: string | null): boolean {
  return Boolean(assetId && assetId.startsWith(GDRIVE_PENDING_PREFIX));
}

export function isGDriveAssetId(assetId?: string | null): boolean {
  return Boolean(assetId && assetId.startsWith(GDRIVE_ASSET_PREFIX));
}

export function isGDriveRealAssetId(assetId?: string | null): boolean {
  return Boolean(
    assetId &&
      assetId.startsWith(GDRIVE_ASSET_PREFIX) &&
      !assetId.startsWith(GDRIVE_PENDING_PREFIX) &&
      assetId.length > GDRIVE_ASSET_PREFIX.length
  );
}

export function generatePendingGDriveAssetId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  return `${GDRIVE_PENDING_PREFIX}${rand}`;
}

export function makeGDriveAssetId(driveFileId: string): string {
  const clean = String(driveFileId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  return `${GDRIVE_ASSET_PREFIX}${clean}`;
}

export function extractDriveFileId(assetId?: string | null): string | null {
  if (!isGDriveRealAssetId(assetId) || !assetId) return null;
  return assetId.slice(GDRIVE_ASSET_PREFIX.length);
}

// =========================================================
// PHÂN TÍCH LỖI GOOGLE DRIVE (TIẾNG VIỆT RÕ RÀNG)
// =========================================================

export class DriveApiError extends Error {
  public readonly code: string;
  public readonly status?: number;
  constructor(code: string, message: string, status?: number) {
    super(message);
    this.name = 'DriveApiError';
    this.code = code;
    this.status = status;
  }
}

export function mapDriveErrorVi(
  errOrStatus: unknown,
  bodyText?: string
): { code: string; message: string } {
  if (errOrStatus instanceof DriveApiError) {
    return { code: errOrStatus.code, message: errOrStatus.message };
  }

  const status =
    typeof errOrStatus === 'number'
      ? errOrStatus
      : typeof (errOrStatus as { status?: number })?.status === 'number'
      ? (errOrStatus as { status: number }).status
      : undefined;
  const rawMessage =
    bodyText || (errOrStatus instanceof Error ? errOrStatus.message : String(errOrStatus || ''));

  if (rawMessage === 'drive/paused' || (errOrStatus as { code?: string })?.code === 'drive/paused') {
    return { code: 'drive/paused', message: 'Đã tạm dừng tải lên.' };
  }
  if (rawMessage === 'drive/canceled' || (errOrStatus as { code?: string })?.code === 'drive/canceled') {
    return { code: 'drive/canceled', message: 'Đã hủy tải lên.' };
  }
  if (status === 401) {
    return {
      code: 'drive/needs-auth',
      message: 'Phiên kết nối Google Drive đã hết hạn. Vui lòng bấm "Kết nối Google Drive" để tiếp tục.',
    };
  }
  if (status === 403) {
    if (/storageQuotaExceeded/i.test(rawMessage)) {
      return {
        code: 'drive/quota-exceeded',
        message: 'Google Drive của bạn đã hết dung lượng trống (mặc định 15 GB miễn phí). Hãy giải phóng bớt tệp trong Drive.',
      };
    }
    if (/rateLimitExceeded|userRateLimitExceeded/i.test(rawMessage)) {
      return {
        code: 'drive/rate-limit',
        message: 'Google Drive đang giới hạn tần suất yêu cầu. Vui lòng đợi vài giây rồi thử lại.',
      };
    }
    if (/accessNotConfigured|Drive API has not been used/i.test(rawMessage)) {
      return {
        code: 'drive/api-disabled',
        message: 'Google Drive API chưa được bật trên dự án Cloud này.',
      };
    }
    return {
      code: 'drive/forbidden',
      message: 'Không có quyền truy cập Google Drive. Hãy kết nối lại và cấp quyền Google Drive.',
    };
  }
  if (status === 404) {
    return {
      code: 'drive/not-found',
      message: 'Không tìm thấy tệp trên Google Drive (có thể đã bị xóa hoặc nằm ở tài khoản Google khác).',
    };
  }
  if (status === 429) {
    return {
      code: 'drive/rate-limit',
      message: 'Gửi quá nhiều yêu cầu tới Google Drive. Vui lòng thử lại sau ít giây.',
    };
  }
  if (/network|failed to fetch|cors|abort/i.test(rawMessage)) {
    return {
      code: 'drive/network',
      message: 'Lỗi kết nối mạng tới Google Drive. Bản sao cục bộ vẫn được giữ tạm để bạn thử lại.',
    };
  }
  return {
    code: 'drive/unknown',
    message: 'Không thể hoàn tất thao tác với Google Drive. Bản sao cục bộ vẫn được giữ tạm.',
  };
}

// =========================================================
// THƯ MỤC ỨNG DỤNG "CoderLive Media"
// =========================================================

let folderInFlight: Promise<string> | null = null;

export async function ensureCoderLiveMediaFolder(accessToken: string): Promise<string> {
  if (!accessToken) {
    throw new DriveApiError(
      'drive/needs-auth',
      'Vui lòng kết nối Google Drive để tải tệp lên đám mây.',
      401
    );
  }
  if (cachedFolderId && cachedFolderToken === accessToken) {
    return cachedFolderId;
  }
  if (folderInFlight) return folderInFlight;

  folderInFlight = (async () => {
    const query = encodeURIComponent(
      `name = '${GDRIVE_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
    );
    const searchResp = await fetch(
      `${DRIVE_API_BASE}/files?q=${query}&pageSize=1&fields=files(id,name)&spaces=drive`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );

    if (!searchResp.ok) {
      const text = await searchResp.text().catch(() => '');
      if (searchResp.status === 401) notifyDriveTokenExpired();
      const mapped = mapDriveErrorVi(searchResp.status, text);
      throw new DriveApiError(mapped.code, mapped.message, searchResp.status);
    }

    const searchData = (await searchResp.json()) as { files?: Array<{ id?: string }> };
    const existingId = searchData.files?.[0]?.id;
    if (existingId) {
      cachedFolderId = existingId;
      cachedFolderToken = accessToken;
      return existingId;
    }

    const createResp = await fetch(`${DRIVE_API_BASE}/files?fields=id,name`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify({
        name: GDRIVE_FOLDER_NAME,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    });

    if (!createResp.ok) {
      const text = await createResp.text().catch(() => '');
      if (createResp.status === 401) notifyDriveTokenExpired();
      const mapped = mapDriveErrorVi(createResp.status, text);
      throw new DriveApiError(mapped.code, mapped.message, createResp.status);
    }

    const created = (await createResp.json()) as { id?: string };
    if (!created.id) {
      throw new DriveApiError('drive/unknown', 'Không nhận được mã thư mục từ Google Drive.');
    }
    cachedFolderId = created.id;
    cachedFolderToken = accessToken;
    return created.id;
  })().finally(() => {
    folderInFlight = null;
  });

  return folderInFlight;
}

// =========================================================
// TẢI LÊN RESUMABLE THEO PHÂN ĐOẠN (PAUSE / RESUME / CANCEL)
// =========================================================

function parseRangeEnd(rangeHeader: string | null): number | null {
  if (!rangeHeader) return null;
  const match = rangeHeader.match(/bytes=\d+-(\d+)/i);
  if (!match) return null;
  const end = Number.parseInt(match[1], 10);
  return Number.isFinite(end) && end >= 0 ? end + 1 : null;
}

export function startGoogleDriveResumableUpload(params: {
  blob: Blob;
  name: string;
  mime: string;
  accessToken: string;
  initialResumeState?: DriveResumeState;
  onProgress?: (bytesTransferred: number, totalBytes: number) => void;
}): DriveResumableUploadController {
  const totalBytes = params.blob.size;
  const effectiveMime = params.mime || params.blob.type || 'application/octet-stream';
  let paused = false;
  let canceled = false;
  let activeXhr: XMLHttpRequest | null = null;
  let sessionUrl: string | null = params.initialResumeState?.sessionUrl || null;
  let nextByte = params.initialResumeState?.nextByte || 0;
  let folderId: string | null = params.initialResumeState?.folderId || null;

  const pause = () => {
    if (paused || canceled) return;
    paused = true;
    if (activeXhr) {
      try {
        activeXhr.abort();
      } catch {}
    }
  };

  const cancel = () => {
    if (canceled) return;
    canceled = true;
    if (activeXhr) {
      try {
        activeXhr.abort();
      } catch {}
    }
  };

  const getResumeState = (): DriveResumeState => ({
    sessionUrl,
    nextByte,
    folderId,
  });

  const promise = (async (): Promise<DriveUploadResult> => {
    if (!params.accessToken) {
      throw new DriveApiError(
        'drive/needs-auth',
        'Vui lòng kết nối Google Drive để tải tệp lên đám mây.',
        401
      );
    }

    if (!sessionUrl) {
      folderId = await ensureCoderLiveMediaFolder(params.accessToken);
      if (canceled) throw new DriveApiError('drive/canceled', 'Đã hủy tải lên.');
      if (paused) throw new DriveApiError('drive/paused', 'Đã tạm dừng tải lên.');

      const initResp = await fetch(`${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=id,name,mimeType,size`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': effectiveMime,
          'X-Upload-Content-Length': String(totalBytes),
        },
        body: JSON.stringify({
          name: params.name,
          mimeType: effectiveMime,
          parents: [folderId],
        }),
      });

      if (!initResp.ok) {
        const text = await initResp.text().catch(() => '');
        if (initResp.status === 401) notifyDriveTokenExpired();
        const mapped = mapDriveErrorVi(initResp.status, text);
        throw new DriveApiError(mapped.code, mapped.message, initResp.status);
      }

      sessionUrl = initResp.headers.get('Location');
      if (!sessionUrl) {
        throw new DriveApiError(
          'drive/unknown',
          'Google Drive không trả về đường dẫn phiên tải lên (Location header).'
        );
      }
      nextByte = 0;
    }

    // Trường hợp tệp 0 byte
    if (totalBytes === 0) {
      const emptyResp = await fetch(sessionUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': effectiveMime,
          'Content-Range': 'bytes */0',
        },
      });
      if (!emptyResp.ok) {
        const text = await emptyResp.text().catch(() => '');
        if (emptyResp.status === 401) notifyDriveTokenExpired();
        const mapped = mapDriveErrorVi(emptyResp.status, text);
        throw new DriveApiError(mapped.code, mapped.message, emptyResp.status);
      }
      const data = (await emptyResp.json()) as { id: string; name?: string; mimeType?: string; size?: string };
      return {
        fileId: data.id,
        name: data.name || params.name,
        mimeType: data.mimeType || effectiveMime,
        size: 0,
      };
    }

    // Tải lên từng phân đoạn 4 MiB
    while (nextByte < totalBytes) {
      if (canceled) throw new DriveApiError('drive/canceled', 'Đã hủy tải lên.');
      if (paused) throw new DriveApiError('drive/paused', 'Đã tạm dừng tải lên.');

      const endByte = Math.min(totalBytes, nextByte + RESUMABLE_CHUNK_SIZE);
      const chunk = params.blob.slice(nextByte, endByte);
      const rangeHeader = `bytes ${nextByte}-${endByte - 1}/${totalBytes}`;

      const result = await new Promise<{
        status: number;
        responseText: string;
        range: string | null;
      }>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        activeXhr = xhr;
        xhr.open('PUT', sessionUrl!, true);
        xhr.setRequestHeader('Content-Type', effectiveMime);
        xhr.setRequestHeader('Content-Range', rangeHeader);

        xhr.upload.onprogress = (ev) => {
          if (canceled || paused) return;
          if (ev.lengthComputable && params.onProgress) {
            const loadedTotal = Math.min(totalBytes, nextByte + ev.loaded);
            params.onProgress(loadedTotal, totalBytes);
          }
        };

        xhr.onload = () => {
          activeXhr = null;
          resolve({
            status: xhr.status,
            responseText: xhr.responseText || '',
            range: xhr.getResponseHeader('Range'),
          });
        };

        xhr.onabort = () => {
          activeXhr = null;
          if (canceled) {
            reject(new DriveApiError('drive/canceled', 'Đã hủy tải lên.'));
          } else {
            reject(new DriveApiError('drive/paused', 'Đã tạm dừng tải lên.'));
          }
        };

        xhr.onerror = () => {
          activeXhr = null;
          reject(new DriveApiError('drive/network', 'Lỗi kết nối mạng khi tải tệp lên Google Drive.'));
        };

        xhr.send(chunk);
      });

      if (result.status === 308) {
        const serverNext = parseRangeEnd(result.range);
        nextByte = serverNext !== null ? serverNext : endByte;
        params.onProgress?.(Math.min(totalBytes, nextByte), totalBytes);
        continue;
      }

      if (result.status === 200 || result.status === 201) {
        let parsed: { id?: string; name?: string; mimeType?: string; size?: string } = {};
        try {
          parsed = JSON.parse(result.responseText);
        } catch {}
        if (!parsed.id) {
          throw new DriveApiError('drive/unknown', 'Google Drive không trả về ID tệp sau khi tải lên.');
        }
        nextByte = totalBytes;
        params.onProgress?.(totalBytes, totalBytes);
        return {
          fileId: parsed.id,
          name: parsed.name || params.name,
          mimeType: parsed.mimeType || effectiveMime,
          size: totalBytes,
        };
      }

      if (result.status === 404 || result.status === 410) {
        // Phiên upload hết hạn -> reset để lần thử lại tạo phiên mới
        sessionUrl = null;
        nextByte = 0;
        throw new DriveApiError(
          'drive/session-expired',
          'Phiên tải lên Google Drive đã hết hạn. Hãy bấm Thử lại.',
          result.status
        );
      }

      if (result.status === 401) {
        notifyDriveTokenExpired();
      }
      const mapped = mapDriveErrorVi(result.status, result.responseText);
      throw new DriveApiError(mapped.code, mapped.message, result.status);
    }

    throw new DriveApiError('drive/unknown', 'Tải lên kết thúc bất thường.');
  })();

  return { pause, cancel, getResumeState, promise };
}

// =========================================================
// TẢI XUỐNG & XÓA TỆP GOOGLE DRIVE
// =========================================================

export async function downloadGoogleDriveBlob(
  fileId: string,
  accessToken: string
): Promise<Blob> {
  if (!accessToken) {
    throw new DriveApiError(
      'drive/needs-auth',
      'Vui lòng kết nối Google Drive để tải tệp từ đám mây.',
      401
    );
  }
  const resp = await fetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    if (resp.status === 401) notifyDriveTokenExpired();
    const mapped = mapDriveErrorVi(resp.status, text);
    throw new DriveApiError(mapped.code, mapped.message, resp.status);
  }
  return await resp.blob();
}

export async function deleteGoogleDriveFile(
  fileId: string,
  accessToken: string,
  options: { confirmedByUser: boolean }
): Promise<void> {
  if (!options?.confirmedByUser) {
    throw new DriveApiError(
      'drive/confirmation-required',
      'Cần xác nhận của người dùng trước khi xóa tệp trên Google Drive.'
    );
  }
  if (!accessToken) {
    throw new DriveApiError(
      'drive/needs-auth',
      'Cần kết nối Google Drive để xóa tệp gốc trên Drive.',
      401
    );
  }
  const resp = await fetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!resp.ok && resp.status !== 404) {
    const text = await resp.text().catch(() => '');
    if (resp.status === 401) notifyDriveTokenExpired();
    const mapped = mapDriveErrorVi(resp.status, text);
    throw new DriveApiError(mapped.code, mapped.message, resp.status);
  }
}
