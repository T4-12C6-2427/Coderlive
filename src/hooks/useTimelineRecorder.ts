import { useCallback, useEffect, useRef, useState } from 'react';
import { EditorTab } from '../types';
import { EditOpKind, TabTexts, TimelineRecorder } from '../lib/replay/timelineEngine';
import {
  isTimelineStorageSessionOnly,
  loadTimeline,
  saveTimeline,
  subscribeTimelineCleared,
  subscribeTimelineStorageStatus,
} from '../lib/replay/timelineStorage';

const SAVE_DEBOUNCE_MS = 3000;
const PENDING_KIND_TTL_MS = 100;

export interface UseTimelineRecorderOptions {
  ready: boolean;
  enabled: boolean;
  by?: string;
  recorderUid?: string;
}

export interface UseTimelineRecorderResult {
  isSessionOnly: boolean;
  flushNow: () => Promise<void>;
  markPendingKind: (kind: EditOpKind, tab?: EditorTab) => void;
}

/**
 * Hook ghi lại quá trình gõ code cục bộ cho dự án cá nhân.
 * Không bật cho dự án nhóm (Collab) hoặc liên kết chia sẻ để tránh gán nhầm tác giả.
 */
export function useTimelineRecorder(
  projectId: string | null,
  texts: TabTexts,
  options: UseTimelineRecorderOptions
): UseTimelineRecorderResult {
  const { ready, enabled, by, recorderUid } = options;
  const [isSessionOnly, setIsSessionOnly] = useState<boolean>(() =>
    isTimelineStorageSessionOnly()
  );

  const latestTextsRef = useRef<TabTexts>(texts);
  latestTextsRef.current = texts;

  const latestByRef = useRef<string | undefined>(by);
  latestByRef.current = by;

  const latestRecorderUidRef = useRef<string | undefined>(recorderUid);
  latestRecorderUidRef.current = recorderUid;

  const activeProjectIdRef = useRef<string | null>(null);
  const recorderRef = useRef<TimelineRecorder | null>(null);
  const dirtyRef = useRef<boolean>(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingKindsRef = useRef<
    Map<EditorTab | '*', { kind: EditOpKind; expiresAt: number }>
  >(new Map());

  const markPendingKind = useCallback((kind: EditOpKind, tab?: EditorTab) => {
    const key: EditorTab | '*' = tab ?? '*';
    pendingKindsRef.current.set(key, {
      kind,
      expiresAt: Date.now() + PENDING_KIND_TTL_MS,
    });
  }, []);

  const clearScheduledSave = useCallback(() => {
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
  }, []);

  const flushNow = useCallback(async () => {
    clearScheduledSave();
    const targetProjectId = activeProjectIdRef.current;
    const recorder = recorderRef.current;
    if (!targetProjectId || !recorder || !dirtyRef.current) return;
    dirtyRef.current = false;
    await saveTimeline(targetProjectId, recorder.snapshot());
  }, [clearScheduledSave]);

  const scheduleSave = useCallback(() => {
    clearScheduledSave();
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      void flushNow();
    }, SAVE_DEBOUNCE_MS);
  }, [clearScheduledSave, flushNow]);

  // Theo dõi trạng thái chỉ lưu trong phiên khi IndexedDB bị chặn
  useEffect(() => {
    setIsSessionOnly(isTimelineStorageSessionOnly());
    return subscribeTimelineStorageStatus(setIsSessionOnly);
  }, []);

  // Đồng bộ reset bộ ghi nếu người dùng xóa lịch sử của dự án đang mở
  useEffect(() => {
    return subscribeTimelineCleared((clearedProjectId) => {
      const currentId = activeProjectIdRef.current;
      if (!currentId) return;
      if (clearedProjectId === '*' || clearedProjectId === currentId) {
        clearScheduledSave();
        dirtyRef.current = false;
        pendingKindsRef.current.clear();
        recorderRef.current = new TimelineRecorder({
          base: latestTextsRef.current,
          recorderUid: latestRecorderUidRef.current,
        });
      }
    });
  }, [clearScheduledSave]);

  // Khởi tạo / khôi phục bộ ghi khi projectId thay đổi hoặc sẵn sàng
  useEffect(() => {
    let cancelled = false;

    // Lưu ngay phần đang chờ của dự án trước đó trước khi chuyển đổi
    void flushNow();
    activeProjectIdRef.current = null;
    recorderRef.current = null;
    dirtyRef.current = false;
    pendingKindsRef.current.clear();

    if (!projectId || !ready || !enabled) {
      return () => {
        cancelled = true;
      };
    }

    const baseSnapshotAtMount: TabTexts = {
      html: latestTextsRef.current.html,
      css: latestTextsRef.current.css,
      js: latestTextsRef.current.js,
    };

    loadTimeline(projectId)
      .then((stored) => {
        if (cancelled) return;

        let nextRecorder: TimelineRecorder;
        let hasNewOps = false;

        if (stored) {
          const resumed = TimelineRecorder.resume(
            stored,
            latestTextsRef.current,
            latestByRef.current,
            Date.now(),
            latestRecorderUidRef.current
          );
          nextRecorder = resumed.recorder;
          hasNewOps = resumed.changed;
        } else {
          nextRecorder = new TimelineRecorder({
            base: baseSnapshotAtMount,
            recorderUid: latestRecorderUidRef.current,
          });
          hasNewOps = nextRecorder.syncAll(latestTextsRef.current, latestByRef.current);
        }

        activeProjectIdRef.current = projectId;
        recorderRef.current = nextRecorder;

        if (hasNewOps) {
          dirtyRef.current = true;
          scheduleSave();
        }
      })
      .catch(() => {
        if (cancelled) return;
        const fallbackRecorder = new TimelineRecorder({
          base: baseSnapshotAtMount,
          recorderUid: latestRecorderUidRef.current,
        });
        const hasNewOps = fallbackRecorder.syncAll(
          latestTextsRef.current,
          latestByRef.current
        );
        activeProjectIdRef.current = projectId;
        recorderRef.current = fallbackRecorder;
        if (hasNewOps) {
          dirtyRef.current = true;
          scheduleSave();
        }
      });

    return () => {
      cancelled = true;
      void flushNow();
      activeProjectIdRef.current = null;
      recorderRef.current = null;
      dirtyRef.current = false;
      pendingKindsRef.current.clear();
    };
  }, [projectId, ready, enabled, flushNow, scheduleSave]);

  // Ghi nhận diff mỗi khi nội dung HTML/CSS/JS thay đổi, tiêu thụ pending kind ngắn hạn nếu có
  useEffect(() => {
    if (!projectId || !ready || !enabled) return;
    if (activeProjectIdRef.current !== projectId || !recorderRef.current) return;

    const nowMs = Date.now();
    const prevTexts = recorderRef.current.getCurrentTexts();
    const pendingMap = pendingKindsRef.current;
    const wildcard = pendingMap.get('*');
    const tabKinds: Partial<Record<EditorTab, EditOpKind>> = {};
    const tabs: EditorTab[] = ['html', 'css', 'js'];

    for (const tab of tabs) {
      if (texts[tab] === prevTexts[tab]) continue;
      const specific = pendingMap.get(tab);
      if (specific && nowMs <= specific.expiresAt) {
        tabKinds[tab] = specific.kind;
        pendingMap.delete(tab);
      } else if (wildcard && nowMs <= wildcard.expiresAt) {
        tabKinds[tab] = wildcard.kind;
      }
    }

    // Dọn các pending entry đã tiêu thụ hoặc hết hạn
    for (const [key, entry] of pendingMap.entries()) {
      if (key === '*' || nowMs > entry.expiresAt) {
        pendingMap.delete(key);
      }
    }

    const changed = recorderRef.current.syncAll(texts, by, nowMs, tabKinds);
    if (changed) {
      dirtyRef.current = true;
      scheduleSave();
    }
  }, [projectId, ready, enabled, by, texts.html, texts.css, texts.js, scheduleSave]);

  // Lưu ngay khi tab bị ẩn hoặc trước khi đóng/tải lại trang
  useEffect(() => {
    if (typeof document === 'undefined' && typeof window === 'undefined') return;

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void flushNow();
      }
    };
    const handlePageHide = () => {
      void flushNow();
    };

    document?.addEventListener('visibilitychange', handleVisibilityChange);
    window?.addEventListener('pagehide', handlePageHide);

    return () => {
      document?.removeEventListener('visibilitychange', handleVisibilityChange);
      window?.removeEventListener('pagehide', handlePageHide);
    };
  }, [flushNow]);

  return {
    isSessionOnly,
    flushNow,
    markPendingKind,
  };
}
