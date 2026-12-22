import { useEffect, useRef } from 'react';

export interface GlobalShortcutHandlers {
  onToggleCommandPalette: () => void;
  onToggleQuickOpen: () => void;
  onToggleGlobalSearch: () => void;
  onToggleExplorer: () => void;
  onNewProject: () => void;
  onToggleExpandCode: () => void;
  onToggleExpandPreview: () => void;
  onCollapseExpandedPane: () => void;
  onRun: () => void;
  onSave: () => void;
  onFormat: () => void;
}

export interface GlobalShortcutFlags {
  isLearningOpen: boolean;
  isVfsMode: boolean;
  hasExpandedPane: boolean;
  isAnyOverlayOpen: boolean;
}

/**
 * Hợp nhất toàn bộ phím tắt toàn cục của Coderlive vào một listener duy nhất
 * để tránh trùng lặp, tránh stale closure và dọn dẹp gọn gàng khi rời màn hình.
 */
export function useGlobalKeyboardShortcuts(
  handlers: GlobalShortcutHandlers,
  flags: GlobalShortcutFlags
): void {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  const flagsRef = useRef(flags);
  flagsRef.current = flags;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const lowerKey = e.key.toLowerCase();
      const h = handlersRef.current;
      const f = flagsRef.current;

      // Ctrl/Cmd + K: Bảng lệnh nhanh
      if (mod && !e.altKey && lowerKey === 'k') {
        e.preventDefault();
        h.onToggleCommandPalette();
        return;
      }

      // Ctrl/Cmd + Enter: Chạy lại mã nguồn
      if (mod && !e.altKey && e.key === 'Enter') {
        e.preventDefault();
        h.onRun();
        return;
      }

      // Ctrl/Cmd + S: Lưu dự án
      if (mod && !e.altKey && !e.shiftKey && lowerKey === 's') {
        e.preventDefault();
        h.onSave();
        return;
      }

      // Alt + Shift + F: Định dạng mã nguồn
      if (!e.defaultPrevented && e.altKey && e.shiftKey && lowerKey === 'f') {
        e.preventDefault();
        h.onFormat();
        return;
      }

      // Ctrl/Cmd + P: Mở nhanh tệp
      if (mod && !e.altKey && !e.shiftKey && lowerKey === 'p' && !f.isLearningOpen && f.isVfsMode) {
        e.preventDefault();
        h.onToggleQuickOpen();
        return;
      }

      // Ctrl/Cmd + Shift + F: Tìm kiếm & thay thế toàn dự án
      if (mod && !e.altKey && e.shiftKey && lowerKey === 'f' && !f.isLearningOpen && f.isVfsMode) {
        e.preventDefault();
        h.onToggleGlobalSearch();
        return;
      }

      // Ctrl/Cmd + B: Ẩn/hiện cây tệp
      if (mod && !e.altKey && !e.shiftKey && lowerKey === 'b' && !f.isLearningOpen && f.isVfsMode) {
        e.preventDefault();
        h.onToggleExplorer();
        return;
      }

      // Ctrl/Cmd + Alt + N / E / P
      if (mod && e.altKey && !e.shiftKey) {
        if (lowerKey === 'n') {
          e.preventDefault();
          h.onNewProject();
          return;
        }
        if (lowerKey === 'e' && !f.isLearningOpen) {
          e.preventDefault();
          h.onToggleExpandCode();
          return;
        }
        if (lowerKey === 'p' && !f.isLearningOpen) {
          e.preventDefault();
          h.onToggleExpandPreview();
          return;
        }
      }

      // Escape: Thu gọn khung đang phóng to khi không có hộp thoại/menu mở
      if (
        e.key === 'Escape' &&
        !e.defaultPrevented &&
        f.hasExpandedPane &&
        !f.isLearningOpen &&
        !f.isAnyOverlayOpen &&
        !document.querySelector('[role="dialog"]') &&
        !document.querySelector('[role="menu"]') &&
        !document.querySelector('.cm-search')
      ) {
        e.preventDefault();
        h.onCollapseExpandedPane();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);
}
