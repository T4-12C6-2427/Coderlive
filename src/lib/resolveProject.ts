import { ProjectFile } from '../types';
import { buildRuntimeCaptureScript, PreviewSourceMap } from './codeCompiler';
import {
  annotateHtmlSource,
  buildInspectablePreviewDocument,
  escapeClosingScriptTag,
  escapeClosingStyleTag,
  getInspectorThemeColors,
  InspectorThemeColors,
} from './domInspectorRuntime';
import {
  buildDataUrl,
  findClosestPathSuggestion,
  getExtensionLower,
  hashStringFnv1a,
  PROJECT_LIMITS,
  resolveLinkParts,
} from './projectFileRules';

export type ReferenceKind =
  | 'stylesheet'
  | 'script'
  | 'module'
  | 'import'
  | 'css-import'
  | 'css-url'
  | 'image'
  | 'media'
  | 'icon'
  | 'link'
  | 'fetch';

export interface ProjectReference {
  fromPath: string;
  rawRef: string;
  resolvedPath: string | null;
  query: string;
  hash: string;
  kind: ReferenceKind;
  line: number;
  col: number;
}

export interface ProjectProblem {
  id: string;
  severity: 'error' | 'warn' | 'info';
  filePath: string;
  line: number;
  col: number;
  message: string;
  ruleId:
    | 'missing-file'
    | 'case-mismatch'
    | 'non-html-link'
    | 'circular-import'
    | 'import-depth'
    | 'duplicate-ref'
    | 'unsupported-module'
    | 'asset-budget'
    | 'unused-file'
    | 'unreachable-page'
    | 'missing-local-asset';
  rawRef?: string;
  suggestion?: string;
  suggestedPath?: string;
  targetPath?: string;
}

export interface ResolveProjectInput {
  files: ProjectFile[];
  entryPath?: string;
  autoLink?: boolean;
  channelToken?: string;
  inspectorColors?: InspectorThemeColors;
  /** Cho phép tắt runtime/inspector script khi xuất một tệp HTML duy nhất */
  standaloneSingleHtml?: boolean;
  /** Bản đồ đường dẫn tệp -> Blob ObjectURL (cho media dung lượng lớn lưu cục bộ trên IndexedDB) */
  assetUrlMap?: Record<string, string>;
}

export interface ResolveProjectOutput {
  srcdoc: string;
  srcDoc: string;
  domNonce?: string;
  sourceMap: PreviewSourceMap;
  activeHtmlPath: string | null;
  activeHtmlId: string | null;
  references: ProjectReference[];
  problems: ProjectProblem[];
  fileIndexMap: Record<number, string>;
  includedAssets: string[];
  moduleSupportUsed: boolean;
}

const MAX_CSS_IMPORT_DEPTH = 5;

function countLines(text: string): number {
  if (!text) return 0;
  let n = 1;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) n++;
  }
  return n;
}

function getLineColAtOffset(text: string, offset: number): { line: number; col: number } {
  let line = 1;
  let lineStart = 0;
  const limit = Math.min(offset, text.length);
  for (let i = 0; i < limit; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, col: Math.max(1, limit - lineStart + 1) };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getAttrValue(attrsText: string, attrName: string): string | null {
  const escaped = escapeRegex(attrName);
  const regex = new RegExp(
    `(?:^|\\s)${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`,
    'i'
  );
  const m = attrsText.match(regex);
  if (!m) return null;
  return (m[1] ?? m[2] ?? m[3] ?? '').trim();
}

function hasBooleanAttr(attrsText: string, attrName: string): boolean {
  const escaped = escapeRegex(attrName);
  const regex = new RegExp(`(?:^|\\s)${escaped}(?=\\s|=|$)`, 'i');
  return regex.test(attrsText);
}

function removeAttr(attrsText: string, attrName: string): string {
  const escaped = escapeRegex(attrName);
  const regex = new RegExp(
    `(?:^|\\s)${escaped}\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s"'>]+)`,
    'gi'
  );
  return attrsText.replace(regex, '');
}

function escapeAttr(val: string): string {
  return String(val || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function isLocalOnlyAssetId(assetId?: string): boolean {
  return Boolean(assetId && assetId.startsWith('local_'));
}

function isCloudAssetIdLike(assetId?: string): boolean {
  return Boolean(assetId && (assetId.startsWith('cloud_') || assetId.startsWith('gdrive_')));
}

function isGDriveAssetIdLike(assetId?: string): boolean {
  return Boolean(assetId && assetId.startsWith('gdrive_'));
}

function isHttpsCloudUrl(val?: string | null): boolean {
  if (!val) return false;
  return (
    val.startsWith('https://firebasestorage.googleapis.com/') ||
    val.startsWith('https://storage.googleapis.com/')
  );
}

function fileToDataUrl(file: ProjectFile): string | null {
  if (file.kind === 'text') {
    const ext = getExtensionLower(file.path);
    const mime = ext === 'svg' ? 'image/svg+xml' : file.mime || 'text/plain';
    return buildDataUrl(mime, file.content ?? '', false);
  }
  if (!file.data) return null;
  // Tệp lưu trên Firebase Cloud Storage lưu URL HTTPS trực tiếp trong `data`, tuyệt đối không bọc base64
  if (isCloudAssetIdLike(file.assetId) && isHttpsCloudUrl(file.data)) {
    return file.data;
  }
  return buildDataUrl(file.mime || 'application/octet-stream', file.data, true);
}

function resolveFilePreviewUrl(
  file: ProjectFile,
  assetUrlMap: Record<string, string> | undefined,
  standaloneSingleHtml: boolean
): string | null {
  if (!standaloneSingleHtml && assetUrlMap) {
    const mapped = assetUrlMap[file.path] || assetUrlMap[file.path.toLowerCase()];
    if (mapped) return mapped;
  }
  if (isCloudAssetIdLike(file.assetId)) {
    return isHttpsCloudUrl(file.data) ? file.data || null : null;
  }
  if (standaloneSingleHtml && isLocalOnlyAssetId(file.assetId) && !file.data) {
    return null;
  }
  return fileToDataUrl(file);
}

function findFileExact(byPath: Map<string, ProjectFile>, targetPath: string): ProjectFile | undefined {
  return byPath.get(targetPath);
}

function findFileCaseInsensitive(
  byPathLower: Map<string, ProjectFile>,
  targetPath: string
): ProjectFile | undefined {
  return byPathLower.get(targetPath.toLowerCase());
}

/**
 * Viết lại các câu lệnh import/export tĩnh & import() động trong ES Module sang bare specifier
 * (`@cl/<path>`) giữ nguyên số dòng để trình duyệt phân giải qua <script type="importmap">.
 */
export function rewriteEsModuleImports(
  code: string,
  fromPath: string,
  resolveBareId: (resolvedPath: string | null, rawSpec: string, line: number, col: number) => string | null
): { code: string; rewrittenCount: number } {
  let rewrittenCount = 0;

  const replaceSpec = (
    full: string,
    prefix: string,
    quote: string,
    spec: string,
    suffix: string,
    offset: number
  ): string => {
    const trimmed = spec.trim();
    if (
      !trimmed ||
      /^(?:https?:|data:|blob:|\/\/)/i.test(trimmed) ||
      (!trimmed.startsWith('./') && !trimmed.startsWith('../') && !trimmed.startsWith('/'))
    ) {
      return full;
    }
    const loc = getLineColAtOffset(code, offset);
    const parts = resolveLinkParts(fromPath, trimmed);
    const bare = resolveBareId(parts.path, trimmed, loc.line, loc.col);
    if (!bare) return full;
    rewrittenCount++;
    return `${prefix}${quote}${bare}${quote}${suffix}`;
  };

  // Static import ... from "..." / export ... from "..."
  let out = code.replace(
    /(\b(?:import|export)\s+(?:[^'"\n;]*?\bfrom\s+)?)((['"])([^'"]+)\3)/g,
    (full, prefix, _quoted, quote, spec, offset) => {
      // Only handle bare side-effect `import "..."` or `... from "..."`
      const isFrom = /\bfrom\s+$/.test(prefix);
      const isSideEffect = /^\s*import\s+$/.test(prefix);
      if (!isFrom && !isSideEffect) return full;
      return replaceSpec(full, prefix, quote, spec, '', offset);
    }
  );

  // Dynamic import("...")
  out = out.replace(
    /(\bimport\s*\(\s*)(['"])([^'"]+)\2(\s*\))/g,
    (full, prefix, quote, spec, suffix, offset) => {
      return replaceSpec(full, prefix, quote, spec, suffix, offset);
    }
  );

  return { code: out, rewrittenCount };
}

/**
 * Biến đổi CSS nội tuyến đệ quy cho `@import` (chống vòng lặp, tối đa 5 cấp) và `url(...)`
 */
function buildCssTransformer(ctx: {
  byPath: Map<string, ProjectFile>;
  byPathLower: Map<string, ProjectFile>;
  allPaths: string[];
  references: ProjectReference[];
  problems: ProjectProblem[];
  referencedAssets: Set<string>;
  cssCache: Map<string, string>;
  assetUrlMap?: Record<string, string>;
  standaloneSingleHtml: boolean;
}) {
  const resolveFileWithDiagnostic = (
    fromPath: string,
    rawRef: string,
    kind: ReferenceKind,
    line: number,
    col: number
  ): ProjectFile | null => {
    const parts = resolveLinkParts(fromPath, rawRef);
    if (parts.isExternal || parts.isHashOnly) return null;
    ctx.references.push({
      fromPath,
      rawRef,
      resolvedPath: parts.path,
      query: parts.query,
      hash: parts.hash,
      kind,
      line,
      col,
    });
    if (!parts.path) {
      ctx.problems.push({
        id: `missing-${fromPath}-${line}-${col}-${rawRef}`,
        severity: 'error',
        filePath: fromPath,
        line,
        col,
        ruleId: 'missing-file',
        rawRef,
        message: `Đường dẫn không hợp lệ hoặc vượt ra ngoài thư mục dự án: "${rawRef}"`,
      });
      return null;
    }
    const exact = findFileExact(ctx.byPath, parts.path);
    if (exact) return exact;

    const ci = findFileCaseInsensitive(ctx.byPathLower, parts.path);
    if (ci) {
      ctx.problems.push({
        id: `case-${fromPath}-${line}-${col}-${rawRef}`,
        severity: 'warn',
        filePath: fromPath,
        line,
        col,
        ruleId: 'case-mismatch',
        rawRef,
        suggestedPath: ci.path,
        suggestion: ci.path,
        message: `Sai chữ hoa/thường: "${rawRef}" — tệp thực tế là "${ci.path}"`,
      });
      return ci;
    }

    const suggestion = findClosestPathSuggestion(parts.path, ctx.allPaths);
    ctx.problems.push({
      id: `missing-${fromPath}-${line}-${col}-${rawRef}`,
      severity: 'warn',
      filePath: fromPath,
      line,
      col,
      ruleId: 'missing-file',
      rawRef,
      targetPath: parts.path,
      suggestedPath: suggestion?.path,
      suggestion: suggestion?.path,
      message: suggestion
        ? `Không tìm thấy tệp "${rawRef}". Có phải ý bạn là "${suggestion.path}"?`
        : `Không tìm thấy tệp "${rawRef}".`,
    });
    return null;
  };

  const transformCssUrls = (cssContent: string, cssFilePath: string): string => {
    return cssContent.replace(
      /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi,
      (fullMatch, quote, rawUrl, offset) => {
        const trimmed = (rawUrl || '').trim();
        if (!trimmed || /^(?:https?:|data:|blob:|#|\/\/)/i.test(trimmed)) {
          return fullMatch;
        }
        const loc = getLineColAtOffset(cssContent, offset);
        const target = resolveFileWithDiagnostic(cssFilePath, trimmed, 'css-url', loc.line, loc.col);
        if (!target) return fullMatch;
        const resolvedUrl = resolveFilePreviewUrl(target, ctx.assetUrlMap, ctx.standaloneSingleHtml);
        if (!resolvedUrl) {
          if ((isLocalOnlyAssetId(target.assetId) || isGDriveAssetIdLike(target.assetId)) && !ctx.standaloneSingleHtml) {
            ctx.problems.push({
              id: `missing-local-${cssFilePath}-${loc.line}-${target.path}`,
              severity: 'info',
              filePath: cssFilePath,
              line: loc.line,
              col: loc.col,
              ruleId: 'missing-local-asset',
              rawRef: trimmed,
              targetPath: target.path,
              message: isGDriveAssetIdLike(target.assetId)
                ? `Tệp Google Drive "${target.path}" chưa được tải về máy này. Kết nối Google Drive để xem trước.`
                : `Tệp media cục bộ "${target.path}" chưa có trên thiết bị này. Mở tệp trong Cây tệp để chọn lại tệp gốc.`,
            });
          }
          return fullMatch;
        }
        ctx.referencedAssets.add(target.path);
        const q = quote || '"';
        return `url(${q}${resolvedUrl}${q})`;
      }
    );
  };

  const resolveCss = (cssFilePath: string, cssContent: string, stack: string[], depth: number): string => {
    const key = `${cssFilePath}:${hashStringFnv1a(cssContent)}`;
    if (depth === 0 && ctx.cssCache.has(key)) {
      return ctx.cssCache.get(key)!;
    }
    const lowerPath = cssFilePath.toLowerCase();
    if (stack.includes(lowerPath)) {
      ctx.problems.push({
        id: `cycle-${cssFilePath}-${stack.length}`,
        severity: 'error',
        filePath: cssFilePath,
        line: 1,
        col: 1,
        ruleId: 'circular-import',
        message: `Phát hiện vòng lặp @import CSS: ${[...stack, lowerPath].join(' -> ')}`,
      });
      return `/* Đã chặn vòng lặp @import: ${cssFilePath} */`;
    }
    if (depth > MAX_CSS_IMPORT_DEPTH) {
      ctx.problems.push({
        id: `depth-${cssFilePath}`,
        severity: 'warn',
        filePath: cssFilePath,
        line: 1,
        col: 1,
        ruleId: 'import-depth',
        message: `Chuỗi @import vượt quá ${MAX_CSS_IMPORT_DEPTH} cấp tại "${cssFilePath}".`,
      });
      return `/* @import vượt quá độ sâu cho phép: ${cssFilePath} */`;
    }

    const nextStack = [...stack, lowerPath];
    let processed = cssContent.replace(
      /@import\s+(?:url\(\s*(['"]?)([^'")]+)\1\s*\)|(['"])([^'"]+)\3)\s*([^;]*);/gi,
      (fullMatch, _q1, u1, _q2, u2, media, offset) => {
        const rawRef = (u1 || u2 || '').trim();
        if (!rawRef || /^(?:https?:|data:|blob:|\/\/)/i.test(rawRef)) return fullMatch;
        const loc = getLineColAtOffset(cssContent, offset);
        const target = resolveFileWithDiagnostic(cssFilePath, rawRef, 'css-import', loc.line, loc.col);
        if (!target) {
          return `/* Không tìm thấy CSS @import: ${escapeAttr(rawRef)} */`;
        }
        const importedCss = resolveCss(target.path, target.content ?? '', nextStack, depth + 1);
        const mediaStr = (media || '').trim();
        if (mediaStr) {
          return `@media ${mediaStr} {\n${importedCss}\n}`;
        }
        return `/* @import ${target.path} */\n${importedCss}`;
      }
    );

    processed = transformCssUrls(processed, cssFilePath);
    if (depth === 0) {
      ctx.cssCache.set(key, processed);
    }
    return processed;
  };

  return { resolveFileWithDiagnostic, resolveCss, transformCssUrls };
}

/**
 * Xây dựng shim JS nội bộ (`data-cl-skip`) giúp fetch(), XMLHttpRequest và gán src động
 * hoạt động trực tiếp trong iframe sandbox (không cần allow-same-origin).
 */
function buildVirtualRuntimeShim(
  currentHtmlPath: string,
  virtualAssets: Record<string, { dataUrl?: string; url?: string; mime: string; isText: boolean; textContent?: string }>
): string {
  const manifestJson = JSON.stringify(virtualAssets).replace(/<\/script/gi, '<\\/script');
  const currentPathJson = JSON.stringify(currentHtmlPath);
  return `<script data-cl-skip="1" data-coderlive-vfs-shim="1">
(function() {
  var CURRENT_PATH = ${currentPathJson};
  var ASSETS = ${manifestJson};
  function resolveRel(baseFile, raw) {
    if (!raw) return null;
    var s = String(raw).trim();
    if (!s || /^(https?:|data:|blob:|mailto:|tel:|javascript:|#|\\/\\/)/i.test(s)) return null;
    var qIdx = s.indexOf('?');
    if (qIdx !== -1) s = s.slice(0, qIdx);
    var hIdx = s.indexOf('#');
    if (hIdx !== -1) s = s.slice(0, hIdx);
    try { s = decodeURIComponent(s); } catch (e) {}
    s = s.replace(/\\\\/g, '/');
    var base = s.charAt(0) === '/' ? [] : String(baseFile || '').split('/').slice(0, -1).filter(Boolean);
    var parts = s.replace(/^\\/+/, '').split('/');
    for (var i = 0; i < parts.length; i++) {
      var seg = parts[i];
      if (!seg || seg === '.') continue;
      if (seg === '..') { if (base.length === 0) return null; base.pop(); }
      else base.push(seg);
    }
    return base.join('/') || null;
  }
  function lookupAsset(rawUrl) {
    var rel = resolveRel(CURRENT_PATH, rawUrl);
    if (!rel) return null;
    if (Object.prototype.hasOwnProperty.call(ASSETS, rel)) return { path: rel, entry: ASSETS[rel] };
    var lower = rel.toLowerCase();
    for (var k in ASSETS) {
      if (Object.prototype.hasOwnProperty.call(ASSETS, k) && k.toLowerCase() === lower) {
        return { path: k, entry: ASSETS[k] };
      }
    }
    return { path: rel, entry: null };
  }
  function decodeBase64ToBytes(dataUrl) {
    var idx = dataUrl.indexOf(',');
    var b64 = idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
    var bin = atob(b64);
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }
  function mapDomUrl(raw) {
    var found = lookupAsset(raw);
    if (found && found.entry) return found.entry.url || found.entry.dataUrl || raw;
    return raw;
  }

  // Virtual fetch()
  var origFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;
  window.fetch = function(input, init) {
    var url = typeof input === 'string' ? input : (input && input.url ? input.url : '');
    var found = lookupAsset(url);
    if (found) {
      if (!found.entry) {
        return Promise.resolve(new Response('Not Found: ' + found.path, {
          status: 404,
          statusText: 'Not Found',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' }
        }));
      }
      if (found.entry.url) {
        return origFetch ? origFetch(found.entry.url, init) : Promise.reject(new Error('fetch không khả dụng'));
      }
      var body = found.entry.isText
        ? (found.entry.textContent || '')
        : decodeBase64ToBytes(found.entry.dataUrl || '');
      return Promise.resolve(new Response(body, {
        status: 200,
        statusText: 'OK',
        headers: { 'Content-Type': found.entry.mime || 'application/octet-stream' }
      }));
    }
    return origFetch ? origFetch(input, init) : Promise.reject(new Error('fetch không khả dụng'));
  };

  // Virtual XMLHttpRequest
  var OrigXHR = window.XMLHttpRequest;
  if (OrigXHR) {
    var origOpen = OrigXHR.prototype.open;
    var origSend = OrigXHR.prototype.send;
    OrigXHR.prototype.open = function(method, url) {
      this.__clUrl = typeof url === 'string' ? url : String(url || '');
      this.__clMethod = method;
      return origOpen.apply(this, arguments);
    };
    OrigXHR.prototype.send = function(body) {
      var self = this;
      var found = lookupAsset(this.__clUrl);
      if (found) {
        setTimeout(function() {
          var isOk = Boolean(found.entry);
          var textVal = isOk && found.entry.isText ? (found.entry.textContent || '') : '';
          try {
            Object.defineProperty(self, 'readyState', { value: 4, configurable: true });
            Object.defineProperty(self, 'status', { value: isOk ? 200 : 404, configurable: true });
            Object.defineProperty(self, 'statusText', { value: isOk ? 'OK' : 'Not Found', configurable: true });
            Object.defineProperty(self, 'responseText', { value: textVal, configurable: true });
            Object.defineProperty(self, 'response', { value: textVal, configurable: true });
          } catch (e) {}
          if (typeof self.onreadystatechange === 'function') self.onreadystatechange();
          if (typeof self.onload === 'function') self.onload();
          self.dispatchEvent(new Event('load'));
          self.dispatchEvent(new Event('loadend'));
        }, 0);
        return;
      }
      return origSend.apply(this, arguments);
    };
  }

  // Dynamic img.src, audio.src, video.src, source.src & Element.setAttribute('src')
  function patchSrcSetter(Proto) {
    if (!Proto) return;
    var desc = Object.getOwnPropertyDescriptor(Proto, 'src');
    if (desc && desc.set) {
      Object.defineProperty(Proto, 'src', {
        configurable: true,
        enumerable: desc.enumerable,
        get: desc.get,
        set: function(val) {
          return desc.set.call(this, mapDomUrl(val));
        }
      });
    }
  }
  if (typeof HTMLImageElement !== 'undefined') patchSrcSetter(HTMLImageElement.prototype);
  if (typeof HTMLMediaElement !== 'undefined') patchSrcSetter(HTMLMediaElement.prototype);
  if (typeof HTMLSourceElement !== 'undefined') patchSrcSetter(HTMLSourceElement.prototype);
  var origSetAttr = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function(name, value) {
    var lower = String(name || '').toLowerCase();
    if (lower === 'src' && (this.tagName === 'IMG' || this.tagName === 'SOURCE' || this.tagName === 'AUDIO' || this.tagName === 'VIDEO')) {
      return origSetAttr.call(this, name, mapDomUrl(value));
    }
    if (lower === 'poster' && this.tagName === 'VIDEO') {
      return origSetAttr.call(this, name, mapDomUrl(value));
    }
    return origSetAttr.call(this, name, value);
  };
})();
</script>`;
}

/**
 * Thu thập các tệp tài nguyên được nhắc tên trong mã nguồn của dự án
 * để chỉ đóng gói các asset thực sự dùng (giữ srcdoc gọn nhẹ, tối đa ~3 MB).
 */
function findDynamicallyReferencedPaths(files: ProjectFile[], explicitRefs: Set<string>): Set<string> {
  const candidates = new Set<string>(explicitRefs);
  const allText = files
    .filter((f) => f.kind === 'text')
    .map((f) => f.content ?? '')
    .join('\n');

  for (const file of files) {
    if (explicitRefs.has(file.path)) continue;
    const baseName = file.path.split('/').pop() || file.path;
    if (
      allText.includes(file.path) ||
      (baseName.length >= 4 && allText.includes(baseName))
    ) {
      candidates.add(file.path);
    }
  }
  return candidates;
}

/**
 * Engine liên kết thuần (Pure Linking Engine) dùng chung cho:
 * - Khung xem trước (PreviewPane)
 * - Trình xem mẫu & bài học
 * - Chẩn đoán "Vấn đề"
 * - Xuất một tệp HTML duy nhất
 */
export function resolveProject(input: ResolveProjectInput): ResolveProjectOutput {
  const {
    files,
    entryPath = 'index.html',
    autoLink = true,
    channelToken = 'preview',
    inspectorColors,
    standaloneSingleHtml = false,
    assetUrlMap,
  } = input;

  const emptySourceMap: PreviewSourceMap = {
    ranges: [],
    totalLines: 1,
    htmlLineCount: 0,
    cssLineCount: 0,
    jsLineCount: 0,
  };

  const byPath = new Map<string, ProjectFile>();
  const byPathLower = new Map<string, ProjectFile>();
  const fileIndexMap: Record<number, string> = {};
  const pathToFileIndex = new Map<string, number>();

  files.forEach((f, idx) => {
    byPath.set(f.path, f);
    byPathLower.set(f.path.toLowerCase(), f);
    fileIndexMap[idx] = f.path;
    pathToFileIndex.set(f.path, idx);
  });

  const allPaths = files.map((f) => f.path);

  let htmlFile =
    findFileExact(byPath, entryPath) ||
    findFileCaseInsensitive(byPathLower, entryPath) ||
    findFileCaseInsensitive(byPathLower, 'index.html') ||
    files.find((f) => f.kind === 'text' && /\.html?$/i.test(f.path)) ||
    null;

  if (!htmlFile) {
    return {
      srcdoc: '',
      srcDoc: '',
      sourceMap: emptySourceMap,
      activeHtmlPath: null,
      activeHtmlId: null,
      references: [],
      problems: [],
      fileIndexMap,
      includedAssets: [],
      moduleSupportUsed: false,
    };
  }

  const references: ProjectReference[] = [];
  const problems: ProjectProblem[] = [];
  const referencedAssets = new Set<string>();
  const cssHelper = buildCssTransformer({
    byPath,
    byPathLower,
    allPaths,
    references,
    problems,
    referencedAssets,
    cssCache: new Map<string, string>(),
    assetUrlMap,
    standaloneSingleHtml,
  });

  const rawHtml = htmlFile.content ?? '';
  const htmlIndex = pathToFileIndex.get(htmlFile.path);
  const annotatedHtml = standaloneSingleHtml
    ? rawHtml
    : annotateHtmlSource(rawHtml, 1, 1, htmlIndex);

  let outHtml = '';
  let i = 0;
  const len = annotatedHtml.length;
  let hasExplicitStyleLink = false;
  let hasExplicitScriptSrc = false;
  let moduleSupportUsed = false;
  const seenStylesheets = new Set<string>();
  const seenScripts = new Set<string>();
  const importMapEntries: Record<string, string> = {};
  const processedModules = new Set<string>();
  const deferScripts: string[] = [];

  const registerModuleGraph = (modFile: ProjectFile): string => {
    const bareId = `@cl/${modFile.path}`;
    if (processedModules.has(modFile.path)) return bareId;
    processedModules.add(modFile.path);

    const source = modFile.content ?? '';
    const rewritten = rewriteEsModuleImports(source, modFile.path, (resolvedPath, rawSpec, line, col) => {
      references.push({
        fromPath: modFile.path,
        rawRef: rawSpec,
        resolvedPath,
        query: '',
        hash: '',
        kind: 'import',
        line,
        col,
      });
      if (!resolvedPath) {
        problems.push({
          id: `missing-mod-${modFile.path}-${line}-${col}`,
          severity: 'error',
          filePath: modFile.path,
          line,
          col,
          ruleId: 'missing-file',
          rawRef: rawSpec,
          message: `Không thể phân giải đường dẫn module "${rawSpec}".`,
        });
        return null;
      }
      const exact = findFileExact(byPath, resolvedPath) || findFileCaseInsensitive(byPathLower, resolvedPath);
      if (!exact || exact.kind !== 'text') {
        const suggestion = findClosestPathSuggestion(resolvedPath, allPaths);
        problems.push({
          id: `missing-mod-${modFile.path}-${line}-${col}`,
          severity: 'warn',
          filePath: modFile.path,
          line,
          col,
          ruleId: 'missing-file',
          rawRef: rawSpec,
          targetPath: resolvedPath,
          suggestedPath: suggestion?.path,
          message: `Không tìm thấy module "${rawSpec}".`,
        });
        return null;
      }
      if (exact.path.toLowerCase() !== resolvedPath.toLowerCase()) {
        problems.push({
          id: `case-mod-${modFile.path}-${line}-${col}`,
          severity: 'warn',
          filePath: modFile.path,
          line,
          col,
          ruleId: 'case-mismatch',
          rawRef: rawSpec,
          suggestedPath: exact.path,
          message: `Sai chữ hoa/thường khi import "${rawSpec}" — tệp thực tế là "${exact.path}".`,
        });
      }
      return registerModuleGraph(exact);
    });

    const moduleWithSourceUrl = `${rewritten.code}\n//# sourceURL=coderlive:///${modFile.path}`;
    importMapEntries[bareId] = buildDataUrl('text/javascript', moduleWithSourceUrl, false);
    return bareId;
  };

  while (i < len) {
    const nextLt = annotatedHtml.indexOf('<', i);
    if (nextLt === -1) {
      outHtml += annotatedHtml.slice(i);
      break;
    }
    if (nextLt > i) {
      outHtml += annotatedHtml.slice(i, nextLt);
      i = nextLt;
    }

    if (annotatedHtml.startsWith('<!--', i)) {
      const endComment = annotatedHtml.indexOf('-->', i + 4);
      if (endComment === -1) {
        outHtml += annotatedHtml.slice(i);
        break;
      }
      outHtml += annotatedHtml.slice(i, endComment + 3);
      i = endComment + 3;
      continue;
    }

    const sliceHead = annotatedHtml.slice(i, i + 20);

    // <link ...>
    if (/^<link\b/i.test(sliceHead)) {
      const gtIdx = annotatedHtml.indexOf('>', i);
      if (gtIdx === -1) {
        outHtml += annotatedHtml.slice(i);
        break;
      }
      const fullTag = annotatedHtml.slice(i, gtIdx + 1);
      const isSelfClose = fullTag.endsWith('/>');
      const attrsText = fullTag.slice(5, isSelfClose ? -2 : -1);
      const rel = (getAttrValue(attrsText, 'rel') || '').toLowerCase();
      const href = getAttrValue(attrsText, 'href');
      const clSrcAttr = getAttrValue(attrsText, 'data-cl-src');
      const loc = getLineColAtOffset(annotatedHtml, i);

      if (href && !/^(?:https?:|data:|blob:|\/\/)/i.test(href)) {
        const relTokens = rel.split(/\s+/);
        if (relTokens.includes('stylesheet')) {
          hasExplicitStyleLink = true;
          const target = cssHelper.resolveFileWithDiagnostic(htmlFile.path, href, 'stylesheet', loc.line, loc.col);
          if (target) {
            if (seenStylesheets.has(target.path.toLowerCase())) {
              problems.push({
                id: `dup-css-${htmlFile.path}-${loc.line}-${target.path}`,
                severity: 'info',
                filePath: htmlFile.path,
                line: loc.line,
                col: loc.col,
                ruleId: 'duplicate-ref',
                rawRef: href,
                message: `Tệp CSS "${target.path}" đã được nhúng trước đó.`,
              });
            } else {
              seenStylesheets.add(target.path.toLowerCase());
            }
            const resolvedCss = escapeClosingStyleTag(
              cssHelper.resolveCss(target.path, target.content ?? '', [], 0)
            );
            const srcAttr = clSrcAttr ? ` data-cl-src="${escapeAttr(clSrcAttr)}"` : '';
            outHtml += `<style${srcAttr} data-vfs-src="${escapeAttr(target.path)}">\n${resolvedCss}\n</style>`;
          } else {
            outHtml += `<!-- Không tìm thấy CSS: ${escapeAttr(href)} -->`;
          }
          i = gtIdx + 1;
          continue;
        }
        if (relTokens.includes('icon')) {
          const target = cssHelper.resolveFileWithDiagnostic(htmlFile.path, href, 'icon', loc.line, loc.col);
          if (target) {
            const resolvedUrl = resolveFilePreviewUrl(target, assetUrlMap, standaloneSingleHtml);
            if (resolvedUrl) {
              referencedAssets.add(target.path);
              outHtml += `<link${attrsText.replace(href, resolvedUrl)}>`;
              i = gtIdx + 1;
              continue;
            }
          }
        }
      }

      outHtml += fullTag;
      i = gtIdx + 1;
      continue;
    }

    // <script ...>...</script>
    if (/^<script\b/i.test(sliceHead)) {
      const gtIdx = annotatedHtml.indexOf('>', i);
      if (gtIdx === -1) {
        outHtml += annotatedHtml.slice(i);
        break;
      }
      const openTag = annotatedHtml.slice(i, gtIdx + 1);
      const isSelfClose = openTag.endsWith('/>');
      const attrsText = openTag.slice(7, isSelfClose ? -2 : -1);
      const src = getAttrValue(attrsText, 'src');
      const scriptType = (getAttrValue(attrsText, 'type') || '').toLowerCase();
      const isModule = scriptType === 'module';
      const isDefer = hasBooleanAttr(attrsText, 'defer');
      const loc = getLineColAtOffset(annotatedHtml, i);

      const closeMatch = annotatedHtml.slice(gtIdx + 1).match(/<\/script\s*>/i);
      const closeStart = closeMatch && closeMatch.index !== undefined ? gtIdx + 1 + closeMatch.index : gtIdx + 1;
      const closeEnd =
        closeMatch && closeMatch.index !== undefined
          ? gtIdx + 1 + closeMatch.index + closeMatch[0].length
          : gtIdx + 1;

      if (src && !/^(?:https?:|data:|blob:|\/\/)/i.test(src)) {
        hasExplicitScriptSrc = true;
        const target = cssHelper.resolveFileWithDiagnostic(
          htmlFile.path,
          src,
          isModule ? 'module' : 'script',
          loc.line,
          loc.col
        );
        if (target && target.kind === 'text') {
          if (seenScripts.has(target.path.toLowerCase())) {
            problems.push({
              id: `dup-js-${htmlFile.path}-${loc.line}-${target.path}`,
              severity: 'info',
              filePath: htmlFile.path,
              line: loc.line,
              col: loc.col,
              ruleId: 'duplicate-ref',
              rawRef: src,
              message: `Tệp JavaScript "${target.path}" đã được nhúng trước đó.`,
            });
          } else {
            seenScripts.add(target.path.toLowerCase());
          }

          if (isModule) {
            moduleSupportUsed = true;
            const entryBareId = registerModuleGraph(target);
            const remainingAttrs = removeAttr(removeAttr(attrsText, 'src'), 'type');
            outHtml += `<script type="module"${remainingAttrs} data-vfs-src="${escapeAttr(target.path)}">import ${JSON.stringify(entryBareId)};</script>`;
          } else {
            const remainingAttrs = removeAttr(removeAttr(attrsText, 'src'), 'defer');
            const jsBody = escapeClosingScriptTag(target.content ?? '');
            const tag = `<script${remainingAttrs} data-vfs-src="${escapeAttr(target.path)}">\n${jsBody}\n//# sourceURL=coderlive:///${target.path}\n</script>`;
            if (isDefer && !standaloneSingleHtml) {
              deferScripts.push(
                `<script${remainingAttrs} data-cl-skip="1" data-vfs-src="${escapeAttr(target.path)}">document.addEventListener('DOMContentLoaded',function(){\n${jsBody}\n});\n//# sourceURL=coderlive:///${target.path}\n</script>`
              );
              outHtml += `<!-- defer: ${escapeAttr(target.path)} -->`;
            } else {
              outHtml += tag;
            }
          }
        } else {
          outHtml += `<!-- Không tìm thấy JS: ${escapeAttr(src)} -->`;
        }
        i = closeEnd;
        continue;
      }

      if (isModule && !src) {
        const inlineBody = annotatedHtml.slice(gtIdx + 1, closeStart);
        const rewritten = rewriteEsModuleImports(inlineBody, htmlFile.path, (resolvedPath, rawSpec, l, c) => {
          references.push({
            fromPath: htmlFile.path,
            rawRef: rawSpec,
            resolvedPath,
            query: '',
            hash: '',
            kind: 'import',
            line: loc.line + l - 1,
            col: c,
          });
          if (!resolvedPath) return null;
          const target = findFileExact(byPath, resolvedPath) || findFileCaseInsensitive(byPathLower, resolvedPath);
          if (!target || target.kind !== 'text') return null;
          moduleSupportUsed = true;
          return registerModuleGraph(target);
        });
        outHtml += `${openTag}${escapeClosingScriptTag(rewritten.code)}</script>`;
        i = closeEnd;
        continue;
      }

      outHtml += openTag;
      i = gtIdx + 1;
      continue;
    }

    // <style> inline url(...)
    if (/^<style\b/i.test(sliceHead)) {
      const gtIdx = annotatedHtml.indexOf('>', i);
      if (gtIdx === -1) {
        outHtml += annotatedHtml.slice(i);
        break;
      }
      const openTag = annotatedHtml.slice(i, gtIdx + 1);
      const closeMatch = annotatedHtml.slice(gtIdx + 1).match(/<\/style\s*>/i);
      if (closeMatch && closeMatch.index !== undefined) {
        const innerStart = gtIdx + 1;
        const innerEnd = innerStart + closeMatch.index;
        const innerCss = annotatedHtml.slice(innerStart, innerEnd);
        const transformed = escapeClosingStyleTag(cssHelper.transformCssUrls(innerCss, htmlFile.path));
        outHtml += `${openTag}${transformed}${closeMatch[0]}`;
        i = innerEnd + closeMatch[0].length;
        continue;
      }
      outHtml += openTag;
      i = gtIdx + 1;
      continue;
    }

    // <img>, <source>, <video>, <audio>, <input type="image">
    if (/^<(?:img|source|video|audio|input)\b/i.test(sliceHead)) {
      const gtIdx = annotatedHtml.indexOf('>', i);
      if (gtIdx === -1) {
        outHtml += annotatedHtml.slice(i);
        break;
      }
      let fullTag = annotatedHtml.slice(i, gtIdx + 1);
      const tagMatch = fullTag.match(/^<([a-z]+)/i);
      const tagName = tagMatch ? tagMatch[1].toLowerCase() : '';
      const isSelfClose = fullTag.endsWith('/>');
      const attrsText = fullTag.slice(tagName.length + 1, isSelfClose ? -2 : -1);
      const loc = getLineColAtOffset(annotatedHtml, i);

      const isImageInput = tagName !== 'input' || (getAttrValue(attrsText, 'type') || '').toLowerCase() === 'image';
      if (isImageInput) {
        const src = getAttrValue(attrsText, 'src');
        if (src && !/^(?:https?:|data:|blob:|\/\/)/i.test(src)) {
          const kind: ReferenceKind = tagName === 'img' || tagName === 'input' ? 'image' : 'media';
          const target = cssHelper.resolveFileWithDiagnostic(htmlFile.path, src, kind, loc.line, loc.col);
          if (target) {
            const resolvedUrl = resolveFilePreviewUrl(target, assetUrlMap, standaloneSingleHtml);
            if (resolvedUrl) {
              referencedAssets.add(target.path);
              const escapedSrc = escapeRegex(src);
              fullTag = fullTag.replace(
                new RegExp(`((?:^|\\s)src\\s*=\\s*)(?:"${escapedSrc}"|'${escapedSrc}'|${escapedSrc}(?=[\\s/>]))`, 'i'),
                `$1"${resolvedUrl}"`
              );
            } else if ((isLocalOnlyAssetId(target.assetId) || isGDriveAssetIdLike(target.assetId)) && !standaloneSingleHtml) {
              problems.push({
                id: `missing-local-${htmlFile.path}-${loc.line}-${target.path}`,
                severity: 'info',
                filePath: htmlFile.path,
                line: loc.line,
                col: loc.col,
                ruleId: 'missing-local-asset',
                rawRef: src,
                targetPath: target.path,
                message: isGDriveAssetIdLike(target.assetId)
                  ? `Tệp Google Drive "${target.path}" chưa được tải về máy này. Kết nối Google Drive để xem trước.`
                  : `Tệp media cục bộ "${target.path}" chưa có trên thiết bị này. Mở tệp trong Cây tệp để chọn lại tệp gốc.`,
              });
            }
          }
        }

        const poster = tagName === 'video' ? getAttrValue(attrsText, 'poster') : null;
        if (poster && !/^(?:https?:|data:|blob:|\/\/)/i.test(poster)) {
          const target = cssHelper.resolveFileWithDiagnostic(htmlFile.path, poster, 'image', loc.line, loc.col);
          if (target) {
            const resolvedUrl = resolveFilePreviewUrl(target, assetUrlMap, standaloneSingleHtml);
            if (resolvedUrl) {
              referencedAssets.add(target.path);
              fullTag = fullTag.replace(poster, resolvedUrl);
            }
          }
        }

        const srcset = getAttrValue(attrsText, 'srcset');
        if (srcset) {
          const rewrittenSrcset = srcset
            .split(',')
            .map((entry) => {
              const trimmed = entry.trim();
              if (!trimmed) return '';
              const parts = trimmed.split(/\s+/);
              const rawUrl = parts[0];
              if (!rawUrl || /^(?:https?:|data:|blob:|\/\/)/i.test(rawUrl)) return trimmed;
              const target = cssHelper.resolveFileWithDiagnostic(htmlFile!.path, rawUrl, 'image', loc.line, loc.col);
              if (!target) return trimmed;
              const resolvedUrl = resolveFilePreviewUrl(target, assetUrlMap, standaloneSingleHtml);
              if (!resolvedUrl) return trimmed;
              referencedAssets.add(target.path);
              parts[0] = resolvedUrl;
              return parts.join(' ');
            })
            .filter(Boolean)
            .join(', ');
          fullTag = fullTag.replace(srcset, rewrittenSrcset);
        }
      }

      // Inline style="...url(...)..."
      const inlineStyle = getAttrValue(attrsText, 'style');
      if (inlineStyle && /url\(/i.test(inlineStyle)) {
        const nextStyle = cssHelper.transformCssUrls(inlineStyle, htmlFile.path);
        fullTag = fullTag.replace(inlineStyle, nextStyle);
      }

      outHtml += fullTag;
      i = gtIdx + 1;
      continue;
    }

    // Track <a href="..."> references for diagnostics
    if (/^<a\b/i.test(sliceHead)) {
      const gtIdx = annotatedHtml.indexOf('>', i);
      if (gtIdx === -1) {
        outHtml += annotatedHtml.slice(i);
        break;
      }
      let fullTag = annotatedHtml.slice(i, gtIdx + 1);
      const attrsText = fullTag.slice(2, fullTag.endsWith('/>') ? -2 : -1);
      const href = getAttrValue(attrsText, 'href');
      const loc = getLineColAtOffset(annotatedHtml, i);
      if (href && !/^(?:https?:|data:|blob:|mailto:|tel:|javascript:|#|\/\/)/i.test(href)) {
        const target = cssHelper.resolveFileWithDiagnostic(htmlFile.path, href, 'link', loc.line, loc.col);
        if (target && !/\.html?$/i.test(target.path)) {
          problems.push({
            id: `non-html-link-${htmlFile.path}-${loc.line}-${loc.col}`,
            severity: 'warn',
            filePath: htmlFile.path,
            line: loc.line,
            col: loc.col,
            ruleId: 'non-html-link',
            rawRef: href,
            message: `Liên kết "${href}" không trỏ đến tệp trang HTML.`,
          });
        }
      }
      const inlineStyle = getAttrValue(attrsText, 'style');
      if (inlineStyle && /url\(/i.test(inlineStyle)) {
        fullTag = fullTag.replace(inlineStyle, cssHelper.transformCssUrls(inlineStyle, htmlFile.path));
      }
      outHtml += fullTag;
      i = gtIdx + 1;
      continue;
    }

    // Generic inline style="...url(...)..." check on other tags
    const nextGt = annotatedHtml.indexOf('>', i);
    if (nextGt !== -1 && /^<[a-z]/i.test(sliceHead)) {
      let fullTag = annotatedHtml.slice(i, nextGt + 1);
      if (/\bstyle\s*=/i.test(fullTag) && /url\(/i.test(fullTag)) {
        const attrsText = fullTag.replace(/^<[a-z0-9:-]+/i, '').replace(/\/?>$/, '');
        const inlineStyle = getAttrValue(attrsText, 'style');
        if (inlineStyle) {
          fullTag = fullTag.replace(inlineStyle, cssHelper.transformCssUrls(inlineStyle, htmlFile.path));
        }
      }
      outHtml += fullTag;
      i = nextGt + 1;
      continue;
    }

    outHtml += annotatedHtml[i];
    i++;
  }

  // autoLink: chỉ chèn style.css và script.js nếu index.html chưa khai báo tường minh
  let autoCssTag = '';
  let autoJsTag = '';
  const isEntryIndex = htmlFile.path.toLowerCase() === 'index.html';
  if (autoLink && isEntryIndex) {
    if (!hasExplicitStyleLink) {
      const autoCss =
        findFileCaseInsensitive(byPathLower, 'style.css') ||
        findFileCaseInsensitive(byPathLower, 'css/style.css');
      if (autoCss && autoCss.kind === 'text' && (autoCss.content ?? '').trim()) {
        const cssBody = escapeClosingStyleTag(
          cssHelper.resolveCss(autoCss.path, autoCss.content ?? '', [], 0)
        );
        autoCssTag = `<style data-cl-skip="1" data-vfs-src="${escapeAttr(autoCss.path)}">\n${cssBody}\n</style>`;
      }
    }
    if (!hasExplicitScriptSrc) {
      const autoJs =
        findFileCaseInsensitive(byPathLower, 'script.js') ||
        findFileCaseInsensitive(byPathLower, 'js/main.js');
      if (autoJs && autoJs.kind === 'text' && (autoJs.content ?? '').trim()) {
        const jsBody = escapeClosingScriptTag(autoJs.content ?? '');
        autoJsTag = `<script data-cl-skip="1" data-vfs-src="${escapeAttr(autoJs.path)}">\n${jsBody}\n//# sourceURL=coderlive:///${autoJs.path}\n</script>`;
      }
    }
  }

  // Package only referenced/mentioned assets for virtual fetch/XHR/dynamic src
  // Local IndexedDB Blob URLs are lightweight strings (~60B) and bypass the 3MB base64 budget.
  const candidates = findDynamicallyReferencedPaths(files, referencedAssets);
  const virtualAssets: Record<string, { dataUrl?: string; url?: string; mime: string; isText: boolean; textContent?: string }> = {};
  let includedBytes = 0;
  const includedAssets: string[] = [];

  for (const path of candidates) {
    const f = byPath.get(path);
    if (!f) continue;
    if (/\.html?$/i.test(f.path)) continue;

    const mappedUrl =
      !standaloneSingleHtml && assetUrlMap
        ? assetUrlMap[f.path] || assetUrlMap[f.path.toLowerCase()]
        : undefined;
    const directCloudUrl =
      !mappedUrl && isCloudAssetIdLike(f.assetId) && isHttpsCloudUrl(f.data)
        ? f.data
        : undefined;
    const externalUrl = mappedUrl || directCloudUrl;
    if (externalUrl) {
      includedAssets.push(f.path);
      virtualAssets[f.path] = {
        url: externalUrl,
        mime: f.mime || 'application/octet-stream',
        isText: false,
      };
      continue;
    }

    if ((isLocalOnlyAssetId(f.assetId) || isCloudAssetIdLike(f.assetId)) && !f.data) {
      continue;
    }

    const estSize = f.size || 0;
    if (includedBytes + estSize > PROJECT_LIMITS.MAX_PREVIEW_ASSETS_BYTES) {
      problems.push({
        id: `asset-budget-${f.path}`,
        severity: 'warn',
        filePath: f.path,
        line: 1,
        col: 1,
        ruleId: 'asset-budget',
        message: `Tệp "${f.path}" vượt quá ngân sách tài nguyên nhúng tạm (~3 MB) trong xem trước.`,
      });
      continue;
    }
    const dataUrl = fileToDataUrl(f);
    if (!dataUrl) continue;
    includedBytes += estSize;
    includedAssets.push(f.path);
    virtualAssets[f.path] = {
      dataUrl,
      mime: f.mime || 'application/octet-stream',
      isText: f.kind === 'text',
      ...(f.kind === 'text' ? { textContent: f.content ?? '' } : {}),
    };
  }

  const importMapTag =
    Object.keys(importMapEntries).length > 0
      ? `<script type="importmap" data-cl-skip="1">${JSON.stringify({ imports: importMapEntries }).replace(/<\/script/gi, '<\\/script')}</script>`
      : '';

  const vfsShimTag = standaloneSingleHtml ? '' : buildVirtualRuntimeShim(htmlFile.path, virtualAssets);
  const runtimeScript = standaloneSingleHtml
    ? ''
    : buildRuntimeCaptureScript(channelToken, {
        currentHtmlPath: htmlFile.path,
        enableNavigation: true,
      });

  const headExtra = [runtimeScript, vfsShimTag, importMapTag, autoCssTag].filter(Boolean).join('\n');
  const bodyEndExtra = [...deferScripts, autoJsTag].filter(Boolean).join('\n');

  if (standaloneSingleHtml) {
    let docHtml = outHtml;
    if (!/<html\b|<!doctype/i.test(docHtml)) {
      docHtml = `<!DOCTYPE html>\n<html lang="vi">\n<head>\n<meta charset="UTF-8" />\n<meta name="viewport" content="width=device-width, initial-scale=1.0" />\n<title>${escapeAttr(htmlFile.path)}</title>\n${autoCssTag}\n</head>\n<body>\n${outHtml}\n${autoJsTag}\n</body>\n</html>`;
    } else {
      if (autoCssTag) {
        docHtml = /<\/head>/i.test(docHtml)
          ? docHtml.replace(/<\/head>/i, `${autoCssTag}\n</head>`)
          : `${autoCssTag}\n${docHtml}`;
      }
      if (autoJsTag) {
        docHtml = /<\/body>/i.test(docHtml)
          ? docHtml.replace(/<\/body>/i, `${autoJsTag}\n</body>`)
          : `${docHtml}\n${autoJsTag}`;
      }
    }
    const lineCount = countLines(docHtml);
    return {
      srcdoc: docHtml,
      srcDoc: docHtml,
      sourceMap: {
        ranges: [{ kind: 'html', docStartLine: 1, docEndLine: lineCount, origStartLine: 1, firstLineColOffset: 0 }],
        totalLines: lineCount,
        htmlLineCount: countLines(rawHtml),
        cssLineCount: 0,
        jsLineCount: 0,
      },
      activeHtmlPath: htmlFile.path,
      activeHtmlId: htmlFile.id,
      references,
      problems,
      fileIndexMap,
      includedAssets,
      moduleSupportUsed,
    };
  }

  const colors = inspectorColors || getInspectorThemeColors();
  const built = buildInspectablePreviewDocument({
    html: outHtml,
    skipAnnotateHtml: true,
    accent: colors.accent,
    accentSoft: colors.accentSoft,
    onAccent: colors.onAccent,
    title: htmlFile.path.split('/').pop() || 'index.html',
    headExtra,
    bodyEndExtra: bodyEndExtra || undefined,
  });

  return {
    srcdoc: built.srcDoc,
    srcDoc: built.srcDoc,
    domNonce: built.nonce,
    sourceMap: {
      ranges: [
        {
          kind: 'html',
          docStartLine: 1,
          docEndLine: built.totalLines,
          origStartLine: 1,
          firstLineColOffset: 0,
        },
      ],
      totalLines: built.totalLines,
      htmlLineCount: countLines(rawHtml),
      cssLineCount: 0,
      jsLineCount: 0,
    },
    activeHtmlPath: htmlFile.path,
    activeHtmlId: htmlFile.id,
    references,
    problems,
    fileIndexMap,
    includedAssets,
    moduleSupportUsed,
  };
}
