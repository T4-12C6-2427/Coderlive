import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  orderBy,
  query,
  startAfter,
  where,
} from 'firebase/firestore';
import { auth, db, OperationType } from '../firebase';
import { getPublicUserEmail } from '../usernameAuth';
import { CollabProject } from '../../types';
import {
  buildTimelineFromYjsUpdates,
  createCollabAuthorResolver,
  extractUniqueTimelineAuthors,
  mergeCollabReplayChunks,
  YjsReplayChunkInput,
} from './collabTimeline';
import { Timeline } from './timelineEngine';

export { extractUniqueTimelineAuthors, mergeCollabReplayChunks, createCollabAuthorResolver };

export const COLLAB_REPLAY_CHUNK_CONFIRM_THRESHOLD = 3000;

interface CachedCollabReplayEntry {
  projectId: string;
  projectUpdatedAt: string;
  snapshotBase64: string | null;
  snapshotUpdatedAt: string | null;
  chunks: YjsReplayChunkInput[];
  latestChunkCreatedAt: string | null;
  timeline: Timeline;
  usedSnapshotBase: boolean;
}

export type LoadCollabReplayResult =
  | {
      status: 'loaded';
      timeline: Timeline;
      fromCache: boolean;
      usedSnapshotBase: boolean;
      chunkCount: number;
      newChunksFetched: number;
      snapshotUpdatedAt: string | null;
    }
  | {
      status: 'needs_confirmation';
      chunkCount: number;
      isIncremental: boolean;
    };

export interface LoadCollabReplayOptions {
  currentUserId?: string;
  currentUserName?: string;
  forceRefresh?: boolean;
  confirmLargeLoad?: boolean;
  onProgress?: (message: string) => void;
}

const collabReplaySessionCache = new Map<string, CachedCollabReplayEntry>();

function isOfflineError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const anyErr = err as { code?: unknown; message?: unknown } | null | undefined;
  const code = String(anyErr?.code || '').toLowerCase();
  const msg = String(anyErr?.message || '').toLowerCase();
  return (
    code === 'unavailable' ||
    msg.includes('client is offline') ||
    msg.includes('failed to get document because the client is offline') ||
    msg.includes('network')
  );
}

function logCollabReplayFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string
): void {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: auth?.currentUser?.uid ?? null,
      email: getPublicUserEmail(auth?.currentUser?.email) || null,
    },
  };
  console.error(`[CollabReplay:${operationType}] Lỗi tại "${path}":`, error, JSON.stringify(errInfo));
}

function toFriendlyReplayError(error: unknown): Error {
  const anyErr = error as { code?: unknown; message?: unknown } | null | undefined;
  const code = String(anyErr?.code || '').toLowerCase();
  if (isOfflineError(error)) {
    return new Error('Bạn đang ngoại tuyến. Vui lòng kiểm tra kết nối mạng rồi thử lại.');
  }
  if (code === 'permission-denied') {
    return new Error('Bạn không còn quyền truy cập lịch sử của dự án nhóm này.');
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error;
  }
  return new Error('Không thể tải lịch sử dự án nhóm từ máy chủ.');
}

function coerceCreatedAtString(raw: unknown): string {
  if (typeof raw === 'string' && raw.length > 0) return raw;
  if (typeof raw === 'number' && Number.isFinite(raw)) return new Date(raw).toISOString();
  if (raw && typeof raw === 'object') {
    const anyVal = raw as { toMillis?: () => number; seconds?: number };
    if (typeof anyVal.toMillis === 'function') {
      const ms = anyVal.toMillis();
      if (Number.isFinite(ms)) return new Date(ms).toISOString();
    }
    if (typeof anyVal.seconds === 'number') {
      return new Date(anyVal.seconds * 1000).toISOString();
    }
  }
  return '';
}

export function clearCollabReplaySessionCache(projectId?: string): void {
  if (projectId) {
    collabReplaySessionCache.delete(projectId);
  } else {
    collabReplaySessionCache.clear();
  }
}

/**
 * Tải lịch sử dự án nhóm theo nhu cầu (chỉ tải khi người dùng mở trình xem lại),
 * đọc mỗi chunk tối đa 1 lần và cache trong phiên để tiết kiệm quota Firebase Spark.
 */
export async function loadCollabProjectReplayTimeline(
  project: CollabProject,
  options: LoadCollabReplayOptions = {}
): Promise<LoadCollabReplayResult> {
  if (!db) {
    throw new Error('Cơ sở dữ liệu Firestore chưa sẵn sàng.');
  }
  if (!auth?.currentUser) {
    throw new Error('Vui lòng đăng nhập để xem lại quá trình của dự án nhóm.');
  }

  const cached = collabReplaySessionCache.get(project.id) ?? null;
  const resolveAuthorName = createCollabAuthorResolver(
    project.memberProfiles,
    options.currentUserId,
    options.currentUserName
  );

  // Nếu dự án chưa có cập nhật mới kể từ lần tải trước trong phiên, trả về ngay với 0 lượt đọc Firestore
  if (!options.forceRefresh && cached && cached.projectUpdatedAt === project.updatedAt) {
    return {
      status: 'loaded',
      timeline: cached.timeline,
      fromCache: true,
      usedSnapshotBase: cached.usedSnapshotBase,
      chunkCount: cached.chunks.length,
      newChunksFetched: 0,
      snapshotUpdatedAt: cached.snapshotUpdatedAt,
    };
  }

  options.onProgress?.('Đang tải lịch sử...');

  const snapshotPath = `collabProjects/${project.id}/snapshots/latest`;
  let snapshotBase64: string | null = null;
  let snapshotUpdatedAt: string | null = null;
  let startedAtFallback = Date.parse(project.createdAt) || Date.now();

  try {
    const snapDoc = await getDoc(doc(db, 'collabProjects', project.id, 'snapshots', 'latest'));
    if (snapDoc.exists()) {
      const snapData = snapDoc.data() as Record<string, unknown>;
      snapshotBase64 = typeof snapData.stateBase64 === 'string' && snapData.stateBase64.length > 0
        ? snapData.stateBase64
        : null;
      snapshotUpdatedAt =
        typeof snapData.updatedAt === 'string' && snapData.updatedAt.length > 0
          ? snapData.updatedAt
          : null;
      if (snapshotUpdatedAt) {
        const parsedSnapTs = Date.parse(snapshotUpdatedAt);
        if (Number.isFinite(parsedSnapTs)) {
          startedAtFallback = parsedSnapTs;
        }
      }
    }
  } catch (error) {
    logCollabReplayFirestoreError(error, OperationType.GET, snapshotPath);
    throw toFriendlyReplayError(error);
  }

  const updatesPath = `collabProjects/${project.id}/updates`;
  const updatesCol = collection(db, 'collabProjects', project.id, 'updates');

  // Nếu snapshot chưa bị nén lại kể từ lần tải trước, chỉ tải thêm các chunk mới hơn mốc cuối đã đọc
  const canIncrementalAppend = Boolean(
    cached &&
      cached.snapshotUpdatedAt === snapshotUpdatedAt &&
      cached.latestChunkCreatedAt !== null
  );

  // Kiểm tra ngưỡng kích thước (> 3.000 chunk) trước khi tải toàn bộ danh sách tài liệu
  if (!options.confirmLargeLoad) {
    try {
      const countQuery =
        canIncrementalAppend && cached?.latestChunkCreatedAt
          ? query(updatesCol, where('createdAt', '>', cached.latestChunkCreatedAt))
          : updatesCol;
      const countSnap = await getCountFromServer(countQuery);
      const pendingCount = countSnap.data().count;
      if (pendingCount > COLLAB_REPLAY_CHUNK_CONFIRM_THRESHOLD) {
        return {
          status: 'needs_confirmation',
          chunkCount: pendingCount,
          isIncremental: canIncrementalAppend,
        };
      }
    } catch (countErr) {
      if (isOfflineError(countErr)) {
        throw toFriendlyReplayError(countErr);
      }
      // Nếu bộ đếm tổng hợp không khả dụng (ví dụ cache cục bộ hạn chế), tiếp tục tải và kiểm tra an toàn
      console.warn('[CollabReplay] Không thể đếm trước số chunk, chuyển sang tải trực tiếp:', countErr);
    }
  }

  options.onProgress?.('Đang tải lịch sử...');

  let fetchedChunks: YjsReplayChunkInput[] = [];
  try {
    const chunksQuery =
      canIncrementalAppend && cached?.latestChunkCreatedAt
        ? query(updatesCol, orderBy('createdAt', 'asc'), startAfter(cached.latestChunkCreatedAt))
        : query(updatesCol, orderBy('createdAt', 'asc'));

    const updatesSnap = await getDocs(chunksQuery);
    updatesSnap.forEach((docSnap) => {
      const data = docSnap.data() as Record<string, unknown>;
      const updateBase64 = typeof data.updateBase64 === 'string' ? data.updateBase64 : '';
      if (!updateBase64) return;
      fetchedChunks.push({
        id: docSnap.id,
        updateBase64,
        createdAt: coerceCreatedAtString(data.createdAt),
        authorId: typeof data.authorId === 'string' ? data.authorId : undefined,
        seq: typeof data.seq === 'number' ? data.seq : undefined,
      });
    });
  } catch (error) {
    logCollabReplayFirestoreError(error, OperationType.LIST, updatesPath);
    throw toFriendlyReplayError(error);
  }

  // Nếu có cache hợp lệ và không có chunk nào mới nhưng tên thành viên có thể cập nhật, chỉ cần tái sử dụng hoặc dựng lại cục bộ
  const mergedResult = canIncrementalAppend && cached
    ? mergeCollabReplayChunks(cached.chunks, fetchedChunks)
    : mergeCollabReplayChunks([], fetchedChunks);

  const timeline = buildTimelineFromYjsUpdates({
    snapshotBase64,
    chunks: mergedResult.merged,
    startedAtFallback,
    resolveAuthorName,
  });

  const usedSnapshotBase = Boolean(snapshotBase64);

  collabReplaySessionCache.set(project.id, {
    projectId: project.id,
    projectUpdatedAt: project.updatedAt,
    snapshotBase64,
    snapshotUpdatedAt,
    chunks: mergedResult.merged,
    latestChunkCreatedAt: mergedResult.latestCreatedAt,
    timeline,
    usedSnapshotBase,
  });

  return {
    status: 'loaded',
    timeline,
    fromCache: false,
    usedSnapshotBase,
    chunkCount: mergedResult.merged.length,
    newChunksFetched: fetchedChunks.length,
    snapshotUpdatedAt,
  };
}
