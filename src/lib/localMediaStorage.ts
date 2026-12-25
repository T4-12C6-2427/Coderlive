/**
 * Kho lưu trữ tệp media cục bộ (IndexedDB) + Bộ quản lý vòng đời ObjectURL
 * Cho phép lưu hình ảnh, GIF, âm thanh và video dung lượng lớn (không giới hạn bởi ứng dụng)
 * trực tiếp trên thiết bị dưới dạng Blob gốc (không chuyển Base64, không tốn quota Firestore).
 */

export const LOCAL_ASSET_PREFIX = 'local_';
const DB_NAME = 'coderlive_local_media_db_v1';
const DB_VERSION = 1;
const STORE_NAME = 'media';
const MEDIA_EVENT = 'coderlive-local-media-updated';

export interface LocalMediaRecord {
  assetId: string;
  blob: Blob;
  name: string;
  mime: string;
  size: number;
  projectId?: string;
  updatedAt: number;
}

export interface SaveLocalMediaResult {
  ok: boolean;
  persistedIn?: 'indexeddb' | 'memory';
  error?: string;
}

// Bộ nhớ dự phòng trong phiên nếu IndexedDB bị chặn (ẩn danh nghiêm ngặt)
const memoryFallbackStore = new Map<string, LocalMediaRecord>();
// Bộ nhớ đệm ObjectURL đang sống để preview & trình xem dùng chung, không rò rỉ bộ nhớ
const objectUrlCache = new Map<string, string>();
const knownPresentIds = new Set<string>();
const knownMissingIds = new Set<string>();

export function isLocalAssetId(assetId?: string | null): boolean {
  return Boolean(assetId && assetId.startsWith(LOCAL_ASSET_PREFIX));
}

export function isCacheableMediaAssetId(assetId?: string | null): boolean {
  return Boolean(
    assetId &&
      (assetId.startsWith(LOCAL_ASSET_PREFIX) ||
        assetId.startsWith('cloud_') ||
        assetId.startsWith('gdrive_'))
  );
}

export function generateLocalAssetId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  return `${LOCAL_ASSET_PREFIX}${rand}`;
}

export function notifyLocalMediaChanged(assetId?: string): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(MEDIA_EVENT, { detail: { assetId } }));
  }
}

export function subscribeLocalMediaChanged(callback: (assetId?: string) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (e: Event) => {
    const custom = e as CustomEvent<{ assetId?: string }>;
    callback(custom.detail?.assetId);
  };
  window.addEventListener(MEDIA_EVENT, handler);
  return () => window.removeEventListener(MEDIA_EVENT, handler);
}

let cachedDbPromise: Promise<IDBDatabase> | null = null;

function openMediaDb(): Promise<IDBDatabase> {
  if (cachedDbPromise) return cachedDbPromise;
  cachedDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB không khả dụng trong trình duyệt này.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'assetId' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        cachedDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      cachedDbPromise = null;
      reject(req.error || new Error('Không thể mở IndexedDB lưu media.'));
    };
    req.onblocked = () => {
      cachedDbPromise = null;
      reject(new Error('IndexedDB đang bị chặn bởi tab khác.'));
    };
  });
  return cachedDbPromise;
}

function registerCachedUrl(assetId: string, blob: Blob): string {
  const prev = objectUrlCache.get(assetId);
  if (prev) return prev;
  const next = URL.createObjectURL(blob);
  objectUrlCache.set(assetId, next);
  knownPresentIds.add(assetId);
  knownMissingIds.delete(assetId);
  return next;
}

function replaceCachedUrl(assetId: string, blob: Blob): string {
  const prev = objectUrlCache.get(assetId);
  if (prev) {
    try {
      URL.revokeObjectURL(prev);
    } catch {}
    objectUrlCache.delete(assetId);
  }
  const next = URL.createObjectURL(blob);
  objectUrlCache.set(assetId, next);
  knownPresentIds.add(assetId);
  knownMissingIds.delete(assetId);
  return next;
}

export function getCachedLocalAssetUrl(assetId: string): string | null {
  return objectUrlCache.get(assetId) || null;
}

export function isLocalAssetKnownMissing(assetId: string): boolean {
  return knownMissingIds.has(assetId);
}

export function isLocalAssetKnownPresent(assetId: string): boolean {
  return knownPresentIds.has(assetId) || objectUrlCache.has(assetId);
}

export async function saveLocalMediaBlob(
  assetId: string,
  blob: Blob,
  meta: { name: string; mime?: string; projectId?: string }
): Promise<SaveLocalMediaResult> {
  const record: LocalMediaRecord = {
    assetId,
    blob,
    name: meta.name,
    mime: meta.mime || blob.type || 'application/octet-stream',
    size: blob.size,
    projectId: meta.projectId,
    updatedAt: Date.now(),
  };

  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    replaceCachedUrl(assetId, blob);
  }

  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Lỗi ghi dữ liệu media cục bộ.'));
      tx.onabort = () => reject(tx.error || new Error('Giao dịch lưu media bị hủy.'));
    });
    memoryFallbackStore.delete(assetId);
    knownPresentIds.add(assetId);
    knownMissingIds.delete(assetId);
    notifyLocalMediaChanged(assetId);
    return { ok: true, persistedIn: 'indexeddb' };
  } catch (err) {
    const errName = (err as { name?: string })?.name || '';
    if (errName === 'QuotaExceededError') {
      // Nếu đầy bộ nhớ thiết bị, giữ tạm trong RAM để người dùng vẫn thử ngay được
      memoryFallbackStore.set(assetId, record);
      notifyLocalMediaChanged(assetId);
      return {
        ok: true,
        persistedIn: 'memory',
        error:
          'Bộ nhớ trình duyệt đã đầy nên tệp này chỉ lưu tạm trong phiên hiện tại. Hãy giải phóng dung lượng hoặc xóa bớt tệp cũ.',
      };
    }
    memoryFallbackStore.set(assetId, record);
    notifyLocalMediaChanged(assetId);
    return { ok: true, persistedIn: 'memory' };
  }
}

export async function getLocalMediaRecord(assetId: string): Promise<LocalMediaRecord | null> {
  if (!isCacheableMediaAssetId(assetId)) return null;
  const mem = memoryFallbackStore.get(assetId);
  if (mem) {
    knownPresentIds.add(assetId);
    knownMissingIds.delete(assetId);
    return mem;
  }
  try {
    const db = await openMediaDb();
    const record = await new Promise<LocalMediaRecord | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(assetId);
      req.onsuccess = () => {
        const res = req.result as LocalMediaRecord | undefined;
        if (res && res.blob instanceof Blob) {
          resolve(res);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    });
    if (record) {
      knownPresentIds.add(assetId);
      knownMissingIds.delete(assetId);
      return record;
    }
    knownMissingIds.add(assetId);
    knownPresentIds.delete(assetId);
    return null;
  } catch {
    return null;
  }
}

export async function acquireLocalAssetUrl(assetId: string): Promise<string | null> {
  const existing = objectUrlCache.get(assetId);
  if (existing) return existing;
  const record = await getLocalMediaRecord(assetId);
  if (!record) return null;
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return null;
  return registerCachedUrl(assetId, record.blob);
}

/**
 * Nạp trước ObjectURL cho toàn bộ danh sách assetId cục bộ trong dự án hiện tại.
 * Trả về map { assetId -> blobUrl } và tập các assetId bị thiếu trên máy này.
 */
export async function preloadLocalAssetUrls(assetIds: string[]): Promise<{
  urlsByAssetId: Record<string, string>;
  missingAssetIds: string[];
}> {
  const uniqueIds = Array.from(new Set(assetIds.filter((id) => isCacheableMediaAssetId(id))));
  const urlsByAssetId: Record<string, string> = {};
  const missingAssetIds: string[] = [];

  await Promise.all(
    uniqueIds.map(async (id) => {
      const url = await acquireLocalAssetUrl(id);
      if (url) {
        urlsByAssetId[id] = url;
      } else {
        missingAssetIds.push(id);
      }
    })
  );

  return { urlsByAssetId, missingAssetIds };
}

export function revokeLocalAssetUrl(assetId: string): void {
  const url = objectUrlCache.get(assetId);
  if (url) {
    try {
      URL.revokeObjectURL(url);
    } catch {}
    objectUrlCache.delete(assetId);
  }
}

export async function deleteLocalMediaBlob(assetId: string): Promise<void> {
  if (!isCacheableMediaAssetId(assetId)) return;
  revokeLocalAssetUrl(assetId);
  memoryFallbackStore.delete(assetId);
  knownPresentIds.delete(assetId);
  knownMissingIds.delete(assetId);
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(assetId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // bỏ qua lỗi xóa cục bộ
  }
  notifyLocalMediaChanged(assetId);
}

export async function deleteLocalMediaBlobs(assetIds: string[]): Promise<void> {
  const targets = assetIds.filter((id) => isCacheableMediaAssetId(id));
  if (targets.length === 0) return;
  for (const id of targets) {
    revokeLocalAssetUrl(id);
    memoryFallbackStore.delete(id);
    knownPresentIds.delete(id);
    knownMissingIds.delete(id);
  }
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const id of targets) {
        store.delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // bỏ qua lỗi xóa cục bộ
  }
  notifyLocalMediaChanged();
}

export function revokeUnusedLocalAssetUrls(activeAssetIds: Set<string>): void {
  for (const [assetId, url] of objectUrlCache.entries()) {
    if (!activeAssetIds.has(assetId)) {
      try {
        URL.revokeObjectURL(url);
      } catch {}
      objectUrlCache.delete(assetId);
    }
  }
}
