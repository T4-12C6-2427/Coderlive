import { ProjectFile } from '../types';

const DB_NAME = 'coderlive_guest_files_v1';
const DB_VERSION = 1;
const STORE_NAME = 'project_files';

interface StoredRecord {
  key: string; // `${projectId}::${fileId}`
  projectId: string;
  file: ProjectFile;
}

const memoryFallback = new Map<string, ProjectFile>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          store.createIndex('byProject', 'projectId', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

export async function saveGuestProjectFile(projectId: string, file: ProjectFile): Promise<void> {
  const key = `${projectId}::${file.id}`;
  memoryFallback.set(key, file);

  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put({ key, projectId, file } satisfies StoredRecord);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadGuestProjectFiles(projectId: string): Promise<ProjectFile[]> {
  const db = await openDb();
  if (!db) {
    const prefix = `${projectId}::`;
    const list: ProjectFile[] = [];
    for (const [k, v] of memoryFallback.entries()) {
      if (k.startsWith(prefix)) list.push(v);
    }
    return list;
  }

  return await new Promise<ProjectFile[]>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const idx = tx.objectStore(STORE_NAME).index('byProject');
      const req = idx.getAll(projectId);
      req.onsuccess = () => {
        const rows = (req.result || []) as StoredRecord[];
        resolve(rows.map((r) => r.file));
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function deleteGuestProjectFile(projectId: string, fileId: string): Promise<void> {
  const key = `${projectId}::${fileId}`;
  memoryFallback.delete(key);

  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function deleteAllGuestProjectFiles(projectId: string): Promise<void> {
  const prefix = `${projectId}::`;
  for (const k of Array.from(memoryFallback.keys())) {
    if (k.startsWith(prefix)) memoryFallback.delete(k);
  }

  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const idx = tx.objectStore(STORE_NAME).index('byProject');
      const req = idx.getAllKeys(projectId);
      req.onsuccess = () => {
        const store = tx.objectStore(STORE_NAME);
        for (const key of req.result || []) {
          store.delete(key);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
