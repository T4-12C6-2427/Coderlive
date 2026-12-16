import * as Y from 'yjs';
import { EditorTab } from '../../types';
import { base64ToUint8Array } from '../collabYjsHelpers';
import {
  EditOp,
  REPLAY_DEFAULT_MIN_ANIMATED_CHARS,
  TabTexts,
  Timeline,
} from './timelineEngine';

export interface YjsReplayChunkInput {
  id?: string;
  update?: Uint8Array;
  updateBase64?: string;
  createdAt: number | string;
  authorId?: string;
  authorName?: string;
  seq?: number;
}

export interface BuildTimelineFromYjsOptions {
  snapshot?: Uint8Array | null;
  snapshotBase64?: string | null;
  chunks: YjsReplayChunkInput[];
  startedAtFallback?: number;
  resolveAuthorName?: (authorId?: string, authorName?: string) => string | undefined;
}

function parseTimestampMs(raw: number | string | undefined, fallback: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw;
  }
  if (typeof raw === 'string' && raw.length > 0) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function resolveBytes(bytes?: Uint8Array | null, base64?: string | null): Uint8Array | null {
  if (bytes instanceof Uint8Array && bytes.byteLength > 0) return bytes;
  if (typeof base64 === 'string' && base64.length > 0) {
    return base64ToUint8Array(base64);
  }
  return null;
}

/**
 * Dựng Timeline từ snapshot (tùy chọn) và danh sách chunk cập nhật Yjs của dự án nhóm.
 * Hàm chạy hoàn toàn trên một Y.Doc tạm thời, chỉ đọc, không đụng vào Y.Doc đang chạy trực tiếp.
 */
export function buildTimelineFromYjsUpdates(options: BuildTimelineFromYjsOptions): Timeline {
  const sortedChunks = options.chunks
    .map((chunk, index) => ({
      chunk,
      index,
      ts: parseTimestampMs(chunk.createdAt, 0),
    }))
    .sort((a, b) => {
      if (a.ts !== b.ts) return a.ts - b.ts;
      const seqA = typeof a.chunk.seq === 'number' ? a.chunk.seq : a.index;
      const seqB = typeof b.chunk.seq === 'number' ? b.chunk.seq : b.index;
      if (seqA !== seqB) return seqA - seqB;
      return (a.chunk.id || '').localeCompare(b.chunk.id || '');
    });

  const startedAt =
    sortedChunks.length > 0 && sortedChunks[0].ts > 0
      ? sortedChunks[0].ts
      : options.startedAtFallback ?? Date.now();

  const tempDoc = new Y.Doc();
  const ops: EditOp[] = [];
  let base: TabTexts = { html: '', css: '', js: '' };

  try {
    const yHtml = tempDoc.getText('html');
    const yCss = tempDoc.getText('css');
    const yJs = tempDoc.getText('js');

    const snapshotBytes = resolveBytes(options.snapshot, options.snapshotBase64);
    if (snapshotBytes) {
      Y.applyUpdate(tempDoc, snapshotBytes);
    }

    // Văn bản từ snapshot trở thành trạng thái gốc "base"
    base = {
      html: yHtml.toString(),
      css: yCss.toString(),
      js: yJs.toString(),
    };

    let currentOpTime = 0;
    let currentAuthor: string | undefined = undefined;

    const handleTextEvent = (tab: EditorTab) => (event: Y.YTextEvent) => {
      let pos = 0;
      const delta = event.delta;
      for (let i = 0; i < delta.length; i++) {
        const part = delta[i];
        if (typeof part.retain === 'number') {
          pos += part.retain;
        } else if (typeof part.insert === 'string') {
          if (part.insert.length > 0) {
            ops.push({
              t: currentOpTime,
              tab,
              pos,
              del: 0,
              ins: part.insert,
              kind:
                part.insert.length >= REPLAY_DEFAULT_MIN_ANIMATED_CHARS
                  ? 'bulk'
                  : 'type',
              ...(currentAuthor !== undefined ? { by: currentAuthor } : {}),
            });
            pos += part.insert.length;
          }
        } else if (typeof part.delete === 'number') {
          if (part.delete > 0) {
            ops.push({
              t: currentOpTime,
              tab,
              pos,
              del: part.delete,
              ins: '',
              kind: 'type',
              ...(currentAuthor !== undefined ? { by: currentAuthor } : {}),
            });
            // Không tăng pos vì các ký tự tại pos đã bị xóa
          }
        }
      }
    };

    const htmlObserver = handleTextEvent('html');
    const cssObserver = handleTextEvent('css');
    const jsObserver = handleTextEvent('js');

    yHtml.observe(htmlObserver);
    yCss.observe(cssObserver);
    yJs.observe(jsObserver);

    try {
      for (const item of sortedChunks) {
        const updateBytes = resolveBytes(item.chunk.update, item.chunk.updateBase64);
        if (!updateBytes) continue;

        const chunkTs = item.ts > 0 ? item.ts : startedAt;
        const rawT = Math.max(0, Math.round(chunkTs - startedAt));
        currentOpTime = ops.length > 0 ? Math.max(ops[ops.length - 1].t, rawT) : rawT;

        const resolvedAuthor = options.resolveAuthorName
          ? options.resolveAuthorName(item.chunk.authorId, item.chunk.authorName)
          : item.chunk.authorName || item.chunk.authorId;
        currentAuthor = resolvedAuthor || undefined;

        Y.applyUpdate(tempDoc, updateBytes);
      }
    } finally {
      yHtml.unobserve(htmlObserver);
      yCss.unobserve(cssObserver);
      yJs.unobserve(jsObserver);
    }

    return {
      v: 1,
      startedAt,
      base,
      ops,
    };
  } finally {
    tempDoc.destroy();
  }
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

/**
 * Hợp nhất các gói cập nhật Yjs mới vào danh sách đã cache theo phiên (khử trùng lặp theo id)
 * và sắp xếp ổn định theo createdAt -> seq -> id.
 */
export function mergeCollabReplayChunks(
  existing: readonly YjsReplayChunkInput[],
  incoming: readonly YjsReplayChunkInput[]
): { merged: YjsReplayChunkInput[]; latestCreatedAt: string | null } {
  const byKey = new Map<string, YjsReplayChunkInput>();
  for (let i = 0; i < existing.length; i++) {
    const item = existing[i];
    const key = item.id ? `id:${item.id}` : `ex:${i}:${String(item.createdAt)}`;
    byKey.set(key, item);
  }
  for (let i = 0; i < incoming.length; i++) {
    const item = incoming[i];
    const key = item.id ? `id:${item.id}` : `in:${i}:${String(item.createdAt)}`;
    byKey.set(key, item);
  }

  const merged = Array.from(byKey.values()).sort((a, b) => {
    const sA = String(a.createdAt || '');
    const sB = String(b.createdAt || '');
    const cmpTime = sA.localeCompare(sB);
    if (cmpTime !== 0) return cmpTime;
    const seqA = typeof a.seq === 'number' ? a.seq : 0;
    const seqB = typeof b.seq === 'number' ? b.seq : 0;
    if (seqA !== seqB) return seqA - seqB;
    return (a.id || '').localeCompare(b.id || '');
  });

  let latestCreatedAt: string | null = null;
  for (const item of merged) {
    const val =
      typeof item.createdAt === 'string'
        ? item.createdAt
        : coerceCreatedAtString(item.createdAt);
    if (val && (!latestCreatedAt || val > latestCreatedAt)) {
      latestCreatedAt = val;
    }
  }

  return { merged, latestCreatedAt };
}

/**
 * Tạo hàm ánh xạ authorId sang tên hiển thị thân thiện từ danh sách thành viên dự án nhóm.
 */
export function createCollabAuthorResolver(
  memberProfiles?: Record<string, { name?: string }>,
  currentUserId?: string,
  currentUserName?: string
): (authorId?: string, authorName?: string) => string | undefined {
  return (authorId?: string, authorName?: string) => {
    if (authorName && authorName.trim()) return authorName.trim();
    if (!authorId) return undefined;
    const profileName = memberProfiles?.[authorId]?.name?.trim();
    if (profileName) return profileName;
    if (currentUserId && authorId === currentUserId && currentUserName?.trim()) {
      return currentUserName.trim();
    }
    return `Thành viên (${authorId.slice(0, 4)})`;
  };
}

/**
 * Thu thập danh sách tên tác giả duy nhất xuất hiện trong Timeline theo thứ tự xuất hiện.
 */
export function extractUniqueTimelineAuthors(timeline: Timeline | null): string[] {
  if (!timeline || timeline.ops.length === 0) return [];
  const seen = new Set<string>();
  const authors: string[] = [];
  for (const op of timeline.ops) {
    if (op.by && !seen.has(op.by)) {
      seen.add(op.by);
      authors.push(op.by);
    }
  }
  return authors;
}
