import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Eye, GitFork, Info, Monitor } from 'lucide-react';
import {
  buildInspectablePreviewDocument,
  getInspectorThemeColors,
} from '../../lib/domInspectorRuntime';
import { usePreviewInspector } from '../../hooks/usePreviewInspector';
import { useIsTouch } from '../../hooks/useViewport';
import { DomTreePanel } from '../DomTreePanel';

interface LivePreviewBoxProps {
  code: string;
  title?: string;
  height?: string;
  previewKey?: number | string;
  forceRender?: boolean;
  enableInspector?: boolean;
  onJumpToSource?: (loc: { line: number; col: number }) => void;
}

export const LivePreviewBox: React.FC<LivePreviewBoxProps> = ({
  code,
  title = 'Kết quả hiển thị',
  height = '280px',
  previewKey = 0,
  forceRender = false,
  enableInspector = true,
  onJumpToSource,
}) => {
  const isTouch = useIsTouch();
  const [showStructure, setShowStructure] = useState(false);
  const [jsNotice, setJsNotice] = useState<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Check if code has no visible body content (purely invisible head/doctype/meta/comments)
  const invisibleInfo = useMemo(() => {
    if (forceRender) return null;

    const trimmed = code.trim();
    if (!trimmed) {
      return { isBlank: true, reason: 'Chưa có mã nguồn để hiển thị' };
    }

    const titleMatch = trimmed.match(/<title[^>]*>(.*?)<\/title>/i);
    const hasTitle = Boolean(titleMatch);
    const titleText = titleMatch ? titleMatch[1].trim() : '';

    let stripped = trimmed.replace(/<!--[\s\S]*?-->/g, '');
    stripped = stripped.replace(/<!DOCTYPE[^>]*>/gi, '');
    stripped = stripped.replace(/<head[^>]*>[\s\S]*?<\/head>/gi, '');
    stripped = stripped.replace(/<\/?(html|head|meta|link|base|style|script)[^>]*>/gi, '');
    stripped = stripped.replace(/<title[^>]*>[\s\S]*?<\/title>/gi, '');
    stripped = stripped.replace(/<\/?body[^>]*>/gi, '');
    stripped = stripped.trim();

    if (stripped.length === 0) {
      if (hasTitle) {
        return {
          isBlank: true,
          type: 'title',
          titleText,
          message: 'Thẻ <title> hiển thị trên tab trình duyệt chứ không nằm trong vùng nội dung trang.',
        };
      }
      return {
        isBlank: true,
        type: 'invisible',
        message: 'Đoạn mã này là thẻ cấu hình hoặc siêu dữ liệu (metadata), không hiển thị trực tiếp lên vùng nội dung của trang.',
      };
    }

    return null;
  }, [code, forceRender]);

  // Combine snippet into safe inspectable sandboxed document
  const builtDoc = useMemo(() => {
    const colors = getInspectorThemeColors();
    const isFullHtml = /<html[\s>]|<!doctype/i.test(code);
    const baseStyle = isFullHtml
      ? ''
      : `<style data-cl-skip="1">
    body {
      font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      padding: 16px;
      margin: 0;
      color: #0f172a;
      background-color: #ffffff;
      line-height: 1.5;
    }
  </style>`;

    return buildInspectablePreviewDocument({
      html: code,
      title,
      accent: colors.accent,
      accentSoft: colors.accentSoft,
      onAccent: colors.onAccent,
      headExtra: baseStyle || undefined,
      nonce: `${previewKey}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    });
  }, [code, title, previewKey]);

  const handleJsElement = useCallback(() => {
    setJsNotice('Phần tử này do JavaScript tạo ra, không có dòng HTML tương ứng');
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => {
      setJsNotice(null);
    }, 2400);
  }, []);

  const inspector = usePreviewInspector({
    iframeRef,
    nonce: invisibleInfo ? null : builtDoc.nonce,
    isEmpty: Boolean(invisibleInfo),
    onJumpToSource,
    onJsElement: handleJsElement,
  });

  return (
    <div className="flex flex-col rounded-[var(--radius-md)] border border-default bg-white overflow-hidden shadow-xs relative">
      {/* Header Label */}
      <div className="px-3.5 py-2 bg-panel border-b border-subtle flex items-center justify-between gap-2 text-xs text-primary font-semibold select-none">
        <div className="flex items-center gap-1.5 min-w-0">
          <Eye className="w-3.5 h-3.5 text-accent flex-shrink-0" />
          <span className="truncate">{title}</span>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          {enableInspector && !invisibleInfo && (
            <button
              type="button"
              onClick={() => setShowStructure((prev) => !prev)}
              aria-expanded={showStructure}
              className={`touch-target-h inline-flex items-center gap-1 px-2 py-0.5 rounded-[var(--radius-xs)] border text-[11px] font-medium transition-colors cursor-pointer ${
                showStructure
                  ? 'bg-accent-soft text-accent border-[var(--accent-base)]/40'
                  : 'bg-elevated border-default text-secondary hover:text-primary'
              }`}
            >
              <GitFork className="w-3 h-3" />
              <span>Xem cấu trúc</span>
            </button>
          )}
          <span className="text-[10px] font-mono text-muted uppercase tracking-wider">
            {invisibleInfo ? 'Hậu trường' : 'Trực tiếp'}
          </span>
        </div>
      </div>

      {jsNotice && (
        <div className="px-3 py-1.5 bg-elevated border-b border-subtle text-[11px] text-secondary flex items-center gap-1.5">
          <Info className="w-3.5 h-3.5 text-accent flex-shrink-0" />
          <span>{jsNotice}</span>
        </div>
      )}

      {/* If code is purely invisible, display informative mock rather than empty blank white box */}
      {invisibleInfo ? (
        <div
          className="w-full flex flex-col items-center justify-center p-6 bg-panel text-center select-none"
          style={{ minHeight: height }}
        >
          {invisibleInfo.type === 'title' ? (
            <div className="w-full max-w-sm space-y-3">
              <div className="rounded-[var(--radius-md)] border border-default bg-[var(--code-bg)] overflow-hidden shadow-xs text-left">
                <div className="px-3 py-1.5 bg-elevated border-b border-subtle flex items-center gap-2">
                  <div className="flex gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-danger inline-block" />
                    <span className="w-2.5 h-2.5 rounded-full bg-warning inline-block" />
                    <span className="w-2.5 h-2.5 rounded-full bg-success inline-block" />
                  </div>
                  <div className="px-2.5 py-0.5 rounded-t bg-panel border-t border-x border-default text-[11px] font-medium text-primary flex items-center gap-1.5 max-w-[200px] truncate">
                    <Monitor className="w-3 h-3 text-accent flex-shrink-0" />
                    <span className="truncate">{invisibleInfo.titleText || 'Tiêu đề trang'}</span>
                  </div>
                </div>
                <div className="p-4 text-center text-xs text-muted">
                  Vùng nội dung trang web (chưa có phần tử &lt;body&gt;)
                </div>
              </div>
              <p className="text-xs text-secondary leading-relaxed">
                {invisibleInfo.message}
              </p>
            </div>
          ) : (
            <div className="w-full max-w-sm space-y-2 text-center">
              <div className="w-10 h-10 rounded-full bg-accent-soft border border-[var(--accent-base)]/30 flex items-center justify-center mx-auto text-accent">
                <Info className="w-5 h-5" />
              </div>
              <h4 className="text-xs font-bold text-primary">
                Cấu hình nền móng (Metadata)
              </h4>
              <p className="text-xs text-secondary leading-relaxed">
                {invisibleInfo.message}
              </p>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Sandboxed iframe with dynamic key to ensure clean remount on reset */}
          <iframe
            ref={iframeRef}
            key={`live-preview-${previewKey}`}
            srcDoc={builtDoc.srcDoc}
            title={title}
            sandbox="allow-scripts"
            className="w-full border-0 bg-white"
            style={{ height }}
          />

          {enableInspector && showStructure && (
            <div className="h-[220px] border-t border-subtle overflow-hidden">
              <DomTreePanel
                tree={inspector.tree}
                cut={inspector.cut}
                nodeCount={inspector.nodeCount}
                selectedId={inspector.selectedId}
                selectionSource={inspector.selectionSource}
                hoveredId={inspector.hoveredId}
                inspectMode={inspector.inspectMode}
                isEmpty={false}
                isTouch={isTouch}
                compact={true}
                onHover={inspector.hover}
                onSelect={inspector.select}
                onToggleInspect={() => inspector.toggleInspect()}
                onRefresh={inspector.refresh}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
};
