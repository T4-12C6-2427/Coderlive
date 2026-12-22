import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Calendar,
  CheckSquare,
  Coffee,
  Compass,
  FileText,
  Flame,
  Layers,
  MapPin,
  Rocket,
  Sparkles,
  User,
} from 'lucide-react';
import { CodeTemplate } from '../types';
import { isLowPowerMobileDevice } from '../lib/background/effectsEngine';

function getMaxConcurrentRenders(): number {
  return isLowPowerMobileDevice() ? 3 : 6;
}

let activeRenderCount = 0;
const waitQueue: Array<{ id: number; start: () => void }> = [];
let nextTicketId = 1;

function enqueueThumbnailRender(start: () => void): () => void {
  const id = nextTicketId++;
  const limit = getMaxConcurrentRenders();
  if (activeRenderCount < limit) {
    activeRenderCount++;
    start();
  } else {
    waitQueue.push({ id, start });
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    const queuedIdx = waitQueue.findIndex((item) => item.id === id);
    if (queuedIdx !== -1) {
      waitQueue.splice(queuedIdx, 1);
      return;
    }
    activeRenderCount = Math.max(0, activeRenderCount - 1);
    const maxNow = getMaxConcurrentRenders();
    while (activeRenderCount < maxNow && waitQueue.length > 0) {
      const next = waitQueue.shift();
      if (next) {
        activeRenderCount++;
        next.start();
      }
    }
  };
}

function buildInlineMultiFileThumbnail(template: CodeTemplate): { html: string; css: string; js: string } | null {
  const files = template.files;
  if (!files || files.length === 0) return null;
  const entry =
    files.find((f) => f.path.toLowerCase() === 'index.html') ||
    files.find((f) => /\.html?$/i.test(f.path));
  if (!entry) return null;

  let html = entry.content || '';
  const cssParts: string[] = [];

  // Inline linked stylesheets from template.files
  html = html.replace(/<link\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>/gi, (tag, href: string) => {
    if (!/stylesheet/i.test(tag)) return '';
    const norm = href.replace(/^\.\//, '').replace(/^\//, '').toLowerCase();
    const matched = files.find((f) => f.path.toLowerCase() === norm);
    if (matched) {
      cssParts.push(matched.content || '');
      return '';
    }
    return '';
  });

  // Replace relative image refs with inline data URIs when available
  html = html.replace(/(<img\b[^>]*?(?:^|\s)src\s*=\s*["'])([^"']+)(["'])/gi, (full, pre: string, src: string, post: string) => {
    const norm = src.replace(/^\.\//, '').replace(/^\//, '').toLowerCase();
    const matched = files.find((f) => f.path.toLowerCase() === norm);
    if (!matched) return full;
    if (matched.data) {
      const mime = matched.mime || 'application/octet-stream';
      return `${pre}data:${mime};base64,${matched.data}${post}`;
    }
    if (matched.kind === 'image' && matched.content && matched.content.startsWith('data:')) {
      return `${pre}${matched.content}${post}`;
    }
    return full;
  });

  // Strip external script tags for static snapshot thumbnail
  html = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');

  return {
    html,
    css: cssParts.join('\n'),
    js: '',
  };
}

function buildThumbnailSrcDoc(template: CodeTemplate): string {
  const multi = buildInlineMultiFileThumbnail(template);
  const rawHtml = multi ? multi.html : template.htmlCode || '';
  const rawCss = multi ? multi.css : template.cssCode || '';
  const rawJs = multi ? multi.js : template.jsCode || '';

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    html { background-color: #ffffff; }
    html, body { overflow: hidden !important; pointer-events: none !important; user-select: none !important; }
    *, *::before, *::after { animation: none !important; transition: none !important; }
  </style>
  <style>${rawCss}</style>
  <script>
    (function() {
      var rafCount = 0;
      var origRaf = window.requestAnimationFrame;
      window.requestAnimationFrame = function(cb) {
        if (rafCount >= 2 || typeof origRaf !== 'function') return 0;
        rafCount++;
        return origRaf.call(window, cb);
      };
      window.setInterval = function() { return 0; };
      var origSetTimeout = window.setTimeout;
      window.setTimeout = function(cb, ms) {
        if ((ms || 0) > 250) return 0;
        return origSetTimeout.apply(window, arguments);
      };
    })();
  </script>
</head>
<body>
${rawHtml}
${rawJs ? `<script>\ntry {\n${rawJs}\n} catch (e) {}\n</script>` : ''}
</body>
</html>`;
}

export function TemplateDomainIcon({
  iconKey,
  className = 'w-6 h-6',
}: {
  iconKey?: string;
  className?: string;
}) {
  switch (iconKey) {
    case 'user':
      return <User className={className} strokeWidth={1.6} />;
    case 'file':
      return <FileText className={className} strokeWidth={1.6} />;
    case 'rocket':
      return <Rocket className={className} strokeWidth={1.6} />;
    case 'book':
      return <BookOpen className={className} strokeWidth={1.6} />;
    case 'coffee':
      return <Coffee className={className} strokeWidth={1.6} />;
    case 'calendar':
      return <Calendar className={className} strokeWidth={1.6} />;
    case 'map':
      return <MapPin className={className} strokeWidth={1.6} />;
    case 'compass':
      return <Compass className={className} strokeWidth={1.6} />;
    case 'check':
      return <CheckSquare className={className} strokeWidth={1.6} />;
    case 'layers':
      return <Layers className={className} strokeWidth={1.6} />;
    case 'flame':
      return <Flame className={className} strokeWidth={1.6} />;
    case 'sparkles':
    default:
      return <Sparkles className={className} strokeWidth={1.6} />;
  }
}

export interface TemplateThumbnailProps {
  template: CodeTemplate;
}

const VIRTUAL_WIDTH = 1024;
const VIRTUAL_HEIGHT = 640;

const TemplateThumbnailInner: React.FC<TemplateThumbnailProps> = ({ template }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [isInView, setIsInView] = useState(false);
  const [canMountIframe, setCanMountIframe] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  const [scale, setScale] = useState(0.28);
  const releaseSlotRef = useRef<(() => void) | null>(null);

  const srcDoc = useMemo(() => {
    if (!isInView) return '';
    try {
      return buildThumbnailSrcDoc(template);
    } catch {
      return '';
    }
  }, [template, isInView]);

  // Measure container width to scale 1024x640 preview cleanly
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;

    const updateScale = () => {
      const width = el.clientWidth;
      if (width > 0) {
        setScale(width / VIRTUAL_WIDTH);
      }
    };
    updateScale();

    const ro = new ResizeObserver(updateScale);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Observe card visibility dynamically and unmount off-screen iframes to keep FPS high
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    if (typeof IntersectionObserver === 'undefined') {
      setIsInView(true);
      return;
    }

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const visible = entry.isIntersecting;
          setIsInView(visible);
          if (!visible) {
            setCanMountIframe(false);
            setIsLoaded(false);
          }
        }
      },
      { rootMargin: '200px' }
    );

    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Acquire concurrency slot when entering viewport
  useEffect(() => {
    if (!isInView || hasFailed || !srcDoc) return;

    let cancelled = false;
    let safetyTimer: ReturnType<typeof setTimeout> | null = null;

    const release = enqueueThumbnailRender(() => {
      if (cancelled) {
        releaseSlotRef.current?.();
        return;
      }
      setCanMountIframe(true);
      safetyTimer = setTimeout(() => {
        if (!cancelled) {
          releaseSlotRef.current?.();
          releaseSlotRef.current = null;
        }
      }, 1500);
    });
    releaseSlotRef.current = release;

    return () => {
      cancelled = true;
      if (safetyTimer) clearTimeout(safetyTimer);
      if (releaseSlotRef.current) {
        releaseSlotRef.current();
        releaseSlotRef.current = null;
      }
    };
  }, [isInView, hasFailed, srcDoc]);

  const handleLoad = () => {
    setIsLoaded(true);
    if (releaseSlotRef.current) {
      releaseSlotRef.current();
      releaseSlotRef.current = null;
    }
  };

  const handleError = () => {
    setHasFailed(true);
    if (releaseSlotRef.current) {
      releaseSlotRef.current();
      releaseSlotRef.current = null;
    }
  };

  return (
    <div
      ref={containerRef}
      style={{ contain: 'layout style paint' }}
      className="relative w-full aspect-[16/10] overflow-hidden rounded-t-[var(--radius-md)] bg-panel border-b border-subtle select-none"
    >
      {/* Fallback / loading placeholder */}
      {(!isLoaded || hasFailed || !isInView) && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-panel text-accent">
          <div className="w-11 h-11 rounded-[var(--radius-md)] bg-accent-soft border border-[var(--accent-base)]/25 flex items-center justify-center">
            <TemplateDomainIcon iconKey={template.iconKey} className="w-5 h-5 text-accent" />
          </div>
          <span className="text-[11px] font-medium text-muted">
            {hasFailed ? template.category : isInView ? 'Đang dựng xem trước...' : template.category}
          </span>
        </div>
      )}

      {/* Sandboxed scaled live iframe (no allow-same-origin, pointer-events: none) */}
      {isInView && canMountIframe && !hasFailed && srcDoc && (
        <iframe
          srcDoc={srcDoc}
          sandbox="allow-scripts"
          loading="lazy"
          tabIndex={-1}
          aria-hidden="true"
          title={`Xem trước thu nhỏ ${template.name}`}
          onLoad={handleLoad}
          onError={handleError}
          style={{
            width: `${VIRTUAL_WIDTH}px`,
            height: `${VIRTUAL_HEIGHT}px`,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
            contain: 'layout style paint',
          }}
          className={`block border-0 pointer-events-none transition-opacity duration-200 bg-elevated ${
            isLoaded ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}
    </div>
  );
};

export const TemplateThumbnail = React.memo(TemplateThumbnailInner);
