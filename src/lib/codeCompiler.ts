import { EditorTab } from '../types';
import {
  buildInspectablePreviewDocument,
  getInspectorThemeColors,
  InspectorThemeColors,
} from './domInspectorRuntime';

export interface SourceRange {
  kind: 'runtime' | 'wrapper' | 'html' | 'css' | 'js';
  docStartLine: number;
  docEndLine: number;
  origStartLine: number;
  firstLineColOffset: number;
}

export interface PreviewSourceMap {
  ranges: SourceRange[];
  totalLines: number;
  htmlLineCount: number;
  cssLineCount: number;
  jsLineCount: number;
}

export interface CompiledPreviewResult {
  srcDoc: string;
  sourceMap: PreviewSourceMap;
  domNonce?: string;
}

export interface MappedLocation {
  tab: EditorTab | null;
  filePath?: string | null;
  line: number | null;
  col: number | null;
  stack: string | null;
  isInternalOrExtension: boolean;
}

const EXTENSION_OR_HOST_PATTERNS = [
  'chrome-extension://',
  'moz-extension://',
  'safari-extension://',
  'safari-web-extension://',
  'edge-extension://',
  '/@vite/',
  '/@fs/',
  '/node_modules/',
  '/src/lib/',
  '/src/components/',
];

export function isExtensionOrHostUrl(url?: string | null): boolean {
  if (!url) return false;
  const lower = String(url).toLowerCase();
  return EXTENSION_OR_HOST_PATTERNS.some((p) => lower.includes(p));
}

function countLines(text: string): number {
  if (!text) return 0;
  let count = 1;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) count++;
  }
  return count;
}

export interface RuntimeCaptureOptions {
  currentHtmlPath?: string | null;
  enableNavigation?: boolean;
}

export function buildRuntimeCaptureScript(
  channelToken: string,
  options?: RuntimeCaptureOptions
): string {
  const tokenLiteral = JSON.stringify(channelToken);
  const currentPathLiteral = JSON.stringify(options?.currentHtmlPath || '');
  const enableNavLiteral = options?.enableNavigation ? 'true' : 'false';
  return `<script data-coderlive-runtime="1" data-cl-skip="1">
(function() {
  var CHANNEL_TOKEN = ${tokenLiteral};
  var CURRENT_HTML_PATH = ${currentPathLiteral};
  var ENABLE_NAV = ${enableNavLiteral};
  var HOST_FILTER = ['chrome-extension://', 'moz-extension://', 'safari-extension://', 'safari-web-extension://', 'edge-extension://', '/@vite/', '/@fs/', '/node_modules/'];

  function isIgnoredSource(src) {
    if (!src) return false;
    var s = String(src).toLowerCase();
    for (var i = 0; i < HOST_FILTER.length; i++) {
      if (s.indexOf(HOST_FILTER[i]) !== -1) return true;
    }
    return false;
  }

  function safeStringify(val, depth) {
    if (val === null) return 'null';
    if (val === undefined) return 'undefined';
    if (typeof val === 'string') return val;
    if (typeof val === 'number' || typeof val === 'boolean' || typeof val === 'bigint') return String(val);
    if (typeof val === 'symbol') return val.toString();
    if (typeof val === 'function') return '[Function ' + (val.name || 'anonymous') + ']';
    if (val instanceof Error) {
      return (val.name || 'Error') + ': ' + (val.message || '');
    }
    if (typeof Element !== 'undefined' && val instanceof Element) {
      return '<' + val.tagName.toLowerCase() + (val.id ? '#' + val.id : '') + '>';
    }
    if ((depth || 0) > 2) return '[Object]';
    try {
      var seen = [];
      return JSON.stringify(val, function(k, v) {
        if (typeof v === 'object' && v !== null) {
          if (seen.indexOf(v) !== -1) return '[Circular]';
          seen.push(v);
        }
        return v;
      });
    } catch (e) {
      try { return String(val); } catch (e2) { return '[Object]'; }
    }
  }

  function formatArgs(args) {
    var parts = [];
    for (var i = 0; i < args.length; i++) {
      parts.push(safeStringify(args[i], 0));
    }
    return parts.join(' ');
  }

  function extractStackFromArgs(args) {
    for (var i = 0; i < args.length; i++) {
      if (args[i] instanceof Error && args[i].stack) {
        return String(args[i].stack);
      }
    }
    try {
      throw new Error();
    } catch (e) {
      return e && e.stack ? String(e.stack) : null;
    }
  }

  function emit(payload) {
    try {
      payload.source = 'coderlive-preview';
      payload.token = CHANNEL_TOKEN;
      payload.time = new Date().toLocaleTimeString('vi-VN');
      window.parent.postMessage(payload, '*');
    } catch (e) {}
  }

  window.onerror = function(msg, url, lineNo, columnNo, error) {
    var stack = error && error.stack ? String(error.stack) : null;
    if (isIgnoredSource(url) || (stack && isIgnoredSource(stack) && (!url || url === 'about:srcdoc'))) {
      return false;
    }
    emit({
      sourceType: 'runtime',
      type: 'error',
      message: error && error.message && typeof msg === 'string' && msg.indexOf('Script error') !== -1
        ? error.message
        : (typeof msg === 'object' ? safeStringify(msg, 0) : String(msg)),
      url: url ? String(url) : '',
      line: lineNo || null,
      col: columnNo || null,
      stack: stack
    });
    return false;
  };

  window.addEventListener('error', function(e) {
    try {
      var target = e && e.target;
      if (!target || target === window || !target.tagName) return;
      var tag = String(target.tagName).toUpperCase();
      if (tag !== 'IMG' && tag !== 'SCRIPT' && tag !== 'LINK') return;
      var rawUrl = '';
      try {
        rawUrl = target.getAttribute('src') || target.getAttribute('href') || target.src || target.href || '';
      } catch (err) {}
      if (isIgnoredSource(rawUrl)) return;
      var label = tag === 'IMG'
        ? 'Không tải được hình ảnh'
        : tag === 'SCRIPT'
        ? 'Không tải được tệp JavaScript'
        : 'Không tải được tài nguyên liên kết (<link>)';
      emit({
        sourceType: 'resource',
        type: 'error',
        message: label + (rawUrl ? ': ' + rawUrl : ''),
        resourceTag: tag,
        resourceUrl: rawUrl,
        line: null,
        col: null,
        stack: null
      });
    } catch (err2) {}
  }, true);

  window.addEventListener('unhandledrejection', function(e) {
    var reason = e ? e.reason : null;
    var stack = reason && reason.stack ? String(reason.stack) : null;
    if (stack && isIgnoredSource(stack)) return;
    var reasonText = reason instanceof Error
      ? ((reason.name || 'Error') + ': ' + (reason.message || ''))
      : safeStringify(reason, 0);
    emit({
      sourceType: 'promise',
      type: 'error',
      message: 'Lỗi Promise chưa xử lý: ' + (reasonText || 'Không rõ nguyên nhân'),
      url: '',
      line: null,
      col: null,
      stack: stack
    });
  });

  var origLog = console.log;
  var origWarn = console.warn;
  var origError = console.error;
  var origInfo = console.info;

  console.log = function() {
    if (origLog) origLog.apply(console, arguments);
    emit({ sourceType: 'console', type: 'log', message: formatArgs(arguments), line: null, col: null, stack: null });
  };

  console.info = function() {
    if (origInfo) origInfo.apply(console, arguments);
    emit({ sourceType: 'console', type: 'info', message: formatArgs(arguments), line: null, col: null, stack: null });
  };

  console.warn = function() {
    if (origWarn) origWarn.apply(console, arguments);
    var stack = extractStackFromArgs(arguments);
    emit({ sourceType: 'console', type: 'warn', message: formatArgs(arguments), url: '', line: null, col: null, stack: stack });
  };

  console.error = function() {
    if (origError) origError.apply(console, arguments);
    var stack = extractStackFromArgs(arguments);
    emit({ sourceType: 'console', type: 'error', message: formatArgs(arguments), url: '', line: null, col: null, stack: stack });
  };

  if (ENABLE_NAV) {
    document.addEventListener('click', function(e) {
      try {
        if (!e || e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        var target = e.target;
        if (target && target.nodeType !== 1) target = target.parentElement;
        if (!target || typeof target.closest !== 'function') return;
        var anchor = target.closest('a[href]');
        if (!anchor) return;
        var rawHref = (anchor.getAttribute('href') || '').trim();
        if (!rawHref) return;
        if (rawHref.charAt(0) === '#') {
          var targetId = rawHref.slice(1);
          if (targetId) {
            var namedEls = document.getElementsByName ? document.getElementsByName(targetId) : null;
            var el = document.getElementById(targetId) || (namedEls && namedEls.length ? namedEls[0] : null);
            if (el && typeof el.scrollIntoView === 'function') {
              e.preventDefault();
              el.scrollIntoView({ behavior: 'smooth' });
            }
          }
          return;
        }
        if (/^(javascript:|mailto:|tel:|data:|blob:)/i.test(rawHref)) {
          if (/^javascript:/i.test(rawHref)) return;
          e.preventDefault();
          emit({ sourceType: 'notice', type: 'info', message: 'Liên kết (' + rawHref + ') bị chặn trong khung xem trước sandbox.' });
          return;
        }
        if (/^(https?:)?\\/\\//i.test(rawHref)) {
          e.preventDefault();
          emit({ sourceType: 'notice', type: 'info', message: 'Liên kết ngoài không thể mở trong khung xem trước sandbox: ' + rawHref });
          return;
        }
        // Intercept both normal links and target="_blank" relative links inside preview
        e.preventDefault();
        emit({
          sourceType: 'navigate',
          type: 'info',
          message: rawHref,
          url: CURRENT_HTML_PATH,
          resourceUrl: rawHref
        });
      } catch (navErr) {}
    }, true);

    document.addEventListener('submit', function(e) {
      try {
        if (!e || e.defaultPrevented) return;
        e.preventDefault();
        emit({
          sourceType: 'form',
          type: 'info',
          message: 'Biểu mẫu chỉ chạy thử, không gửi đi đâu'
        });
      } catch (formErr) {}
    }, false);

    try {
      var origWinOpen = window.open;
      window.open = function(url) {
        var s = url ? String(url).trim() : '';
        if (s && !/^(https?:)?\\/\\//i.test(s) && !/^(javascript:|mailto:|tel:|data:|blob:)/i.test(s)) {
          emit({
            sourceType: 'navigate',
            type: 'info',
            message: s,
            url: CURRENT_HTML_PATH,
            resourceUrl: s
          });
          return null;
        }
        emit({
          sourceType: 'notice',
          type: 'info',
          message: 'Không thể mở cửa sổ mới trong khung xem trước sandbox' + (s ? ': ' + s : '.')
        });
        return null;
      };
      void origWinOpen;
    } catch (openErr) {}
  }
})();
</script>`;
}


/**
 * Biên dịch mã nguồn HTML/CSS/JS cho sandbox preview iframe kèm bản đồ dòng chính xác
 * và script bắt lỗi runtime, Promise rejection, console.error/warn, lỗi tải tài nguyên.
 */
export function compilePreviewDocument(
  htmlCode: string,
  cssCode: string,
  jsCode: string,
  channelToken: string,
  inspectorColors?: InspectorThemeColors
): CompiledPreviewResult {
  const rawHtml = htmlCode || '';
  const rawCss = cssCode || '';
  const rawJs = jsCode || '';

  const htmlLineCount = countLines(rawHtml);
  const cssLineCount = countLines(rawCss);
  const jsLineCount = countLines(rawJs);

  const runtimeScript = buildRuntimeCaptureScript(channelToken);
  const colors = inspectorColors || getInspectorThemeColors();

  const built = buildInspectablePreviewDocument({
    html: rawHtml,
    css: rawCss,
    js: rawJs,
    accent: colors.accent,
    accentSoft: colors.accentSoft,
    onAccent: colors.onAccent,
    title: 'Coderlive Preview',
    headExtra: runtimeScript,
    cssElementId: 'coderlive-user-css',
    jsElementId: 'coderlive-user-js',
    jsSourceUrl: 'coderlive-tab-js.js',
  });

  return {
    srcDoc: built.srcDoc,
    domNonce: built.nonce,
    sourceMap: {
      ranges: built.ranges,
      totalLines: built.totalLines,
      htmlLineCount,
      cssLineCount,
      jsLineCount,
    },
  };
}

interface ParsedStackFrame {
  source: string;
  line: number;
  col: number;
}

function parseStackFrames(stack?: string | null): ParsedStackFrame[] {
  if (!stack) return [];
  const frames: ParsedStackFrame[] = [];
  const lines = String(stack).split('\n');

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // V8: at fn (source:line:col) | at source:line:col
    // Firefox / Safari: fn@source:line:col | source:line:col
    const match =
      line.match(/\(([^()\s]+):(\d+):(\d+)\)$/) ||
      line.match(/(?:at\s+|@)([^\s@()]+):(\d+):(\d+)$/) ||
      line.match(/^([^\s@()]+):(\d+):(\d+)$/);

    if (match) {
      const source = match[1];
      const lineNum = parseInt(match[2], 10);
      const colNum = parseInt(match[3], 10);
      if (!isNaN(lineNum) && lineNum > 0) {
        frames.push({
          source,
          line: lineNum,
          col: isNaN(colNum) || colNum <= 0 ? 1 : colNum,
        });
      }
    }
  }

  return frames;
}

function mapDocLineToTab(
  docLine: number,
  docCol: number,
  sourceMap: PreviewSourceMap
): { kind: SourceRange['kind'] | null; line: number | null; col: number | null } {
  for (const r of sourceMap.ranges) {
    if (docLine >= r.docStartLine && docLine <= r.docEndLine) {
      if (r.kind === 'runtime') {
        return { kind: 'runtime', line: docLine, col: docCol };
      }
      const lineOffset = docLine - r.docStartLine;
      const mappedLine = r.origStartLine + lineOffset;
      const mappedCol =
        lineOffset === 0 && r.firstLineColOffset > 0
          ? Math.max(1, docCol - r.firstLineColOffset)
          : docCol;
      return { kind: r.kind, line: mappedLine, col: mappedCol };
    }
  }
  return { kind: null, line: null, col: null };
}

function findResourceInHtml(
  htmlCode: string,
  resourceTag?: string,
  resourceUrl?: string
): { line: number | null; col: number | null } {
  const lines = (htmlCode || '').split('\n');
  const needle = (resourceUrl || '').trim();

  if (needle) {
    for (let i = 0; i < lines.length; i++) {
      const idx = lines[i].indexOf(needle);
      if (idx !== -1) {
        return { line: i + 1, col: idx + 1 };
      }
    }
  }

  if (resourceTag) {
    const tagRegex = new RegExp(`<${resourceTag}\\b`, 'i');
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(tagRegex);
      if (m && m.index !== undefined) {
        return { line: i + 1, col: m.index + 1 };
      }
    }
  }

  return { line: null, col: null };
}

function sanitizeStackForDisplay(
  stack: string | null | undefined,
  sourceMap: PreviewSourceMap
): string | null {
  if (!stack) return null;
  const kept = String(stack)
    .split('\n')
    .filter((ln) => {
      if (isExtensionOrHostUrl(ln)) return false;
      const frames = parseStackFrames(ln);
      if (frames.length > 0) {
        const f = frames[0];
        if (!f.source.includes('coderlive-tab-js.js')) {
          const mapped = mapDocLineToTab(f.line, f.col, sourceMap);
          if (mapped.kind === 'runtime') return false;
        }
      }
      return true;
    });
  const text = kept.join('\n').trim();
  return text || null;
}

/**
 * Ánh xạ thông tin lỗi/cảnh báo từ iframe preview về đúng Tab (html/css/js), Dòng và Cột trong editor.
 */
export function mapPreviewLocationToTab(
  params: {
    sourceType?: string;
    url?: string;
    line?: number | null;
    col?: number | null;
    stack?: string | null;
    resourceTag?: string;
    resourceUrl?: string;
  },
  sourceMap: PreviewSourceMap,
  htmlCode: string,
  cssCode: string,
  jsCode: string
): MappedLocation {
  const { sourceType, url, line, col, stack, resourceTag, resourceUrl } = params;

  if (isExtensionOrHostUrl(url)) {
    return { tab: null, line: null, col: null, stack: null, isInternalOrExtension: true };
  }

  if (sourceType === 'resource') {
    const loc = findResourceInHtml(htmlCode, resourceTag, resourceUrl);
    return {
      tab: loc.line ? 'html' : null,
      line: loc.line,
      col: loc.col,
      stack: null,
      isInternalOrExtension: false,
    };
  }

  const jsMax = Math.max(1, countLines(jsCode));
  const htmlMax = Math.max(1, countLines(htmlCode));
  const cssMax = Math.max(1, countLines(cssCode));

  // 1. Nếu URL trực tiếp là sourceURL của JS tab hoặc tệp VFS (coderlive:///path hoặc vfs:path)
  if (url && (url.startsWith('coderlive:///') || url.startsWith('vfs:')) && line && line > 0) {
    const vfsPath = url.startsWith('coderlive:///') ? url.slice('coderlive:///'.length) : url.slice(4);
    return {
      tab: 'js',
      filePath: vfsPath,
      line: Math.max(1, line),
      col: col && col > 0 ? col : 1,
      stack: sanitizeStackForDisplay(stack, sourceMap),
      isInternalOrExtension: false,
    };
  }

  if (url && url.includes('coderlive-tab-js.js') && line && line > 0) {
    const mappedLine = Math.min(jsMax, Math.max(1, line));
    return {
      tab: 'js',
      line: mappedLine,
      col: col && col > 0 ? col : 1,
      stack: sanitizeStackForDisplay(stack, sourceMap),
      isInternalOrExtension: false,
    };
  }

  // 2. Thử phân tích theo frames trong stack (ưu tiên frame đầu tiên thuộc mã người dùng)
  const frames = parseStackFrames(stack);
  for (const frame of frames) {
    if (isExtensionOrHostUrl(frame.source)) continue;

    if (frame.source.startsWith('coderlive:///') || frame.source.startsWith('vfs:')) {
      const vfsPath = frame.source.startsWith('coderlive:///')
        ? frame.source.slice('coderlive:///'.length)
        : frame.source.slice(4);
      return {
        tab: 'js',
        filePath: vfsPath,
        line: Math.max(1, frame.line),
        col: frame.col,
        stack: sanitizeStackForDisplay(stack, sourceMap),
        isInternalOrExtension: false,
      };
    }

    if (frame.source.includes('coderlive-tab-js.js')) {
      const mappedLine = Math.min(jsMax, Math.max(1, frame.line));
      return {
        tab: 'js',
        line: mappedLine,
        col: frame.col,
        stack: sanitizeStackForDisplay(stack, sourceMap),
        isInternalOrExtension: false,
      };
    }

    const mapped = mapDocLineToTab(frame.line, frame.col, sourceMap);
    if (mapped.kind === 'runtime') continue;
    if (mapped.kind === 'js' && mapped.line) {
      return {
        tab: 'js',
        line: Math.min(jsMax, Math.max(1, mapped.line)),
        col: mapped.col ?? 1,
        stack: sanitizeStackForDisplay(stack, sourceMap),
        isInternalOrExtension: false,
      };
    }
    if (mapped.kind === 'html' && mapped.line) {
      return {
        tab: 'html',
        line: Math.min(htmlMax, Math.max(1, mapped.line)),
        col: mapped.col ?? 1,
        stack: sanitizeStackForDisplay(stack, sourceMap),
        isInternalOrExtension: false,
      };
    }
    if (mapped.kind === 'css' && mapped.line) {
      return {
        tab: 'css',
        line: Math.min(cssMax, Math.max(1, mapped.line)),
        col: mapped.col ?? 1,
        stack: sanitizeStackForDisplay(stack, sourceMap),
        isInternalOrExtension: false,
      };
    }
  }

  // 3. Nếu có line từ window.onerror (ví dụ SyntaxError trên about:srcdoc)
  if (line && line > 0) {
    const colNum = col && col > 0 ? col : 1;
    const mapped = mapDocLineToTab(line, colNum, sourceMap);
    if (mapped.kind === 'runtime') {
      return { tab: null, line: null, col: null, stack: null, isInternalOrExtension: true };
    }
    if (mapped.kind === 'js' && mapped.line) {
      return {
        tab: 'js',
        line: Math.min(jsMax, Math.max(1, mapped.line)),
        col: mapped.col ?? 1,
        stack: sanitizeStackForDisplay(stack, sourceMap),
        isInternalOrExtension: false,
      };
    }
    if (mapped.kind === 'html' && mapped.line) {
      return {
        tab: 'html',
        line: Math.min(htmlMax, Math.max(1, mapped.line)),
        col: mapped.col ?? 1,
        stack: sanitizeStackForDisplay(stack, sourceMap),
        isInternalOrExtension: false,
      };
    }
    if (mapped.kind === 'css' && mapped.line) {
      return {
        tab: 'css',
        line: Math.min(cssMax, Math.max(1, mapped.line)),
        col: mapped.col ?? 1,
        stack: sanitizeStackForDisplay(stack, sourceMap),
        isInternalOrExtension: false,
      };
    }
  }

  return {
    tab: null,
    line: null,
    col: null,
    stack: sanitizeStackForDisplay(stack, sourceMap),
    isInternalOrExtension: false,
  };
}

/**
 * Kết hợp 3 phần HTML, CSS, JS thành một tài liệu HTML hoàn chỉnh sạch
 * dùng để tải tệp .html/.htm (không chèn script bắt lỗi nội bộ).
 */
export function combineCode(htmlCode: string, cssCode: string, jsCode: string): string {
  const trimmedHtml = (htmlCode || '').trim();
  const trimmedCss = (cssCode || '').trim();
  const trimmedJs = (jsCode || '').trim();

  const styleTag = trimmedCss ? `\n  <style>\n${trimmedCss}\n  </style>` : '';
  const scriptTag = trimmedJs ? `\n  <script>\n${trimmedJs}\n  </script>` : '';

  // Nếu người dùng đã tự viết cấu trúc <html> đầy đủ trong tab HTML
  if (trimmedHtml.includes('<html') || trimmedHtml.includes('<!DOCTYPE')) {
    let result = trimmedHtml;

    // Chèn CSS vào cuối <head> nếu có
    if (styleTag) {
      if (result.includes('</head>')) {
        result = result.replace('</head>', `${styleTag}\n</head>`);
      } else if (result.includes('<head>')) {
        result = result.replace('<head>', `<head>${styleTag}`);
      } else if (result.includes('<body')) {
        result = result.replace('<body', `${styleTag}\n<body`);
      } else {
        result = `${styleTag}\n${result}`;
      }
    }

    // Chèn JS vào cuối <body> nếu có
    if (scriptTag) {
      if (result.includes('</body>')) {
        result = result.replace('</body>', `${scriptTag}\n</body>`);
      } else {
        result = `${result}\n${scriptTag}`;
      }
    }

    return result;
  }

  // Cấu trúc chuẩn bao bọc fragment
  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Coderlive Preview</title>${styleTag}
</head>
<body>
${trimmedHtml || ''}
${scriptTag}
</body>
</html>`;
}

/**
 * Tự động di chuyển (migrate) dự án cũ chỉ có 1 trường htmlCode sang cấu trúc 3 tab
 */
export function migrateProjectCode(data: {
  htmlCode?: string;
  cssCode?: string;
  jsCode?: string;
  code?: string;
}): { htmlCode: string; cssCode: string; jsCode: string } {
  // Nếu đã có cssCode hoặc jsCode thì dùng luôn
  if (data.cssCode !== undefined || data.jsCode !== undefined) {
    return {
      htmlCode: data.htmlCode || '',
      cssCode: data.cssCode || '',
      jsCode: data.jsCode || '',
    };
  }

  // Trường hợp dự án cũ chỉ có htmlCode hoặc code gộp
  const legacyCombined = data.htmlCode || data.code || '';
  return {
    htmlCode: legacyCombined,
    cssCode: '',
    jsCode: '',
  };
}
