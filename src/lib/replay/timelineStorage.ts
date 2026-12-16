import { Timeline, cloneTimeline } from './timelineEngine';

const DB_NAME = 'coderlive_timelines_v1';
const DB_VERSION = 1;
const STORE_NAME = 'timelines';

interface StoredTimelineRecord {
  projectId: string;
  updatedAt: number;
  timeline: Timeline;
}

const memoryFallbackStore = new Map<string, Timeline>();
let sessionOnlyMode = false;
const statusListeners = new Set<(sessionOnly: boolean) => void>();
const clearedListeners = new Set<(projectId: string | '*') => void>();

function notifySessionOnly(next: boolean): void {
  if (sessionOnlyMode === next) return;
  sessionOnlyMode = next;
  for (const listener of statusListeners) {
    try {
      listener(sessionOnlyMode);
    } catch {
      // Bỏ qua lỗi listener
    }
  }
}

function notifyTimelineCleared(projectId: string | '*'): void {
  for (const listener of clearedListeners) {
    try {
      listener(projectId);
    } catch {
      // Bỏ qua lỗi listener
    }
  }
}

export function isTimelineStorageSessionOnly(): boolean {
  return sessionOnlyMode;
}

export function subscribeTimelineStorageStatus(
  listener: (sessionOnly: boolean) => void
): () => void {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

export function subscribeTimelineCleared(
  listener: (projectId: string | '*') => void
): () => void {
  clearedListeners.add(listener);
  return () => {
    clearedListeners.delete(listener);
  };
}

function openTimelineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB không khả dụng trong môi trường này'));
      return;
    }
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'projectId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Không thể mở IndexedDB'));
      req.onblocked = () => reject(new Error('IndexedDB đang bị chặn'));
    } catch (err) {
      reject(err);
    }
  });
}

function isValidStoredTimeline(candidate: unknown): candidate is Timeline {
  if (!candidate || typeof candidate !== 'object') return false;
  const t = candidate as Partial<Timeline>;
  if (t.v !== 1 || typeof t.startedAt !== 'number') return false;
  if (!t.base || typeof t.base !== 'object') return false;
  if (
    typeof t.base.html !== 'string' ||
    typeof t.base.css !== 'string' ||
    typeof t.base.js !== 'string'
  ) {
    return false;
  }
  return Array.isArray(t.ops);
}

export async function loadTimeline(projectId: string): Promise<Timeline | null> {
  if (!projectId) return null;

  const memCached = memoryFallbackStore.get(projectId);
  try {
    const db = await openTimelineDb();
    try {
      const record = await new Promise<StoredTimelineRecord | undefined>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(projectId);
        req.onsuccess = () => resolve(req.result as StoredTimelineRecord | undefined);
        req.onerror = () => reject(req.error || new Error('Lỗi đọc IndexedDB'));
      });
      if (record && isValidStoredTimeline(record.timeline)) {
        const copy = cloneTimeline(record.timeline);
        memoryFallbackStore.set(projectId, copy);
        return cloneTimeline(copy);
      }
      return memCached ? cloneTimeline(memCached) : null;
    } finally {
      db.close();
    }
  } catch {
    notifySessionOnly(true);
    return memCached ? cloneTimeline(memCached) : null;
  }
}

export async function saveTimeline(projectId: string, timeline: Timeline): Promise<void> {
  if (!projectId) return;
  const copy = cloneTimeline(timeline);
  memoryFallbackStore.set(projectId, copy);

  try {
    const db = await openTimelineDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const record: StoredTimelineRecord = {
          projectId,
          updatedAt: Date.now(),
          timeline: copy,
        };
        store.put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('Lỗi ghi IndexedDB'));
        tx.onabort = () => reject(tx.error || new Error('Giao dịch IndexedDB bị hủy'));
      });
    } finally {
      db.close();
    }
  } catch {
    notifySessionOnly(true);
  }
}

export async function deleteTimeline(projectId: string): Promise<void> {
  if (!projectId) return;
  memoryFallbackStore.delete(projectId);
  notifyTimelineCleared(projectId);

  try {
    const db = await openTimelineDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.delete(projectId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('Lỗi xóa IndexedDB'));
      });
    } finally {
      db.close();
    }
  } catch {
    notifySessionOnly(true);
  }
}

export async function clearAllTimelines(): Promise<void> {
  memoryFallbackStore.clear();
  notifyTimelineCleared('*');

  try {
    const db = await openTimelineDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('Lỗi xóa toàn bộ IndexedDB'));
      });
    } finally {
      db.close();
    }
  } catch {
    notifySessionOnly(true);
  }
}

export async function listStoredTimelineProjectIds(): Promise<string[]> {
  const ids = new Set<string>(memoryFallbackStore.keys());
  try {
    const db = await openTimelineDb();
    try {
      const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.getAllKeys();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error || new Error('Lỗi liệt kê khóa IndexedDB'));
      });
      for (const k of keys) {
        if (typeof k === 'string') ids.add(k);
      }
    } finally {
      db.close();
    }
  } catch {
    notifySessionOnly(true);
  }
  return Array.from(ids);
}
