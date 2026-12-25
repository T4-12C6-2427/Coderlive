import { ProjectFile, ProjectFileKind, VfsNode } from '../types';

export const PROJECT_LIMITS = {
  MAX_FILES: 100,
  MAX_DEPTH: 5,
  MAX_PATH_LENGTH: 200,
  MAX_TEXT_BYTES: 500 * 1024, // 500 KB
  MAX_BINARY_BYTES: 700 * 1024, // 700 KB after compression (personal)
  MAX_PROJECT_BYTES: 8 * 1024 * 1024, // 8 MB total
  MAX_TEAM_BINARY_BYTES: 300 * 1024, // 300 KB per binary in team projects
  MAX_TEAM_TOTAL_BINARY_BYTES: 2 * 1024 * 1024, // 2 MB total binaries in team projects
  MAX_PREVIEW_ASSETS_BYTES: 3 * 1024 * 1024, // ~3 MB embedded per preview
  MAX_IMAGE_DIMENSION: 1600,
  ZIP_MAX_UNCOMPRESSED_BYTES: 15 * 1024 * 1024, // 15 MB
  ZIP_MAX_COMPRESSION_RATIO: 100, // zip bomb guard
} as const;

const SAFE_PATH_CHAR_REGEX = /^[a-zA-Z0-9._\-/]+$/;

const EXECUTABLE_EXTENSIONS = new Set([
  'exe', 'dll', 'bat', 'cmd', 'sh', 'ps1', 'vbs', 'msi', 'app', 'dmg', 'deb', 'rpm',
  'so', 'dylib', 'bin', 'com', 'scr', 'jar', 'class', 'pyc', 'php', 'asp', 'aspx', 'jsp',
]);

const TEXT_EXTENSIONS: Record<string, string> = {
  html: 'text/html',
  htm: 'text/html',
  css: 'text/css',
  js: 'text/javascript',
  mjs: 'text/javascript',
  cjs: 'text/javascript',
  json: 'application/json',
  svg: 'image/svg+xml',
  xml: 'application/xml',
  txt: 'text/plain',
  md: 'text/markdown',
  markdown: 'text/markdown',
  csv: 'text/csv',
  webmanifest: 'application/manifest+json',
  map: 'application/json',
};

const IMAGE_EXTENSIONS: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  ico: 'image/x-icon',
  avif: 'image/avif',
  bmp: 'image/bmp',
};

const FONT_EXTENSIONS: Record<string, string> = {
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  otf: 'font/otf',
};

const MEDIA_OTHER_EXTENSIONS: Record<string, string> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  mp4: 'video/mp4',
  m4v: 'video/x-m4v',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
};

export function getCloudBinaryThresholdBytes(isTeamProject = false): number {
  return isTeamProject ? PROJECT_LIMITS.MAX_TEAM_BINARY_BYTES : PROJECT_LIMITS.MAX_BINARY_BYTES;
}

export function getExtensionLower(pathOrName: string): string {
  const base = (pathOrName || '').split('/').pop() || '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase();
}

export function isExecutableFileName(pathOrName: string): boolean {
  return EXECUTABLE_EXTENSIONS.has(getExtensionLower(pathOrName));
}

export function classifyFileByName(pathOrName: string): {
  kind: ProjectFileKind;
  mime: string;
  supported: boolean;
} {
  const ext = getExtensionLower(pathOrName);
  if (!ext) {
    return { kind: 'text', mime: 'text/plain', supported: true };
  }
  if (EXECUTABLE_EXTENSIONS.has(ext)) {
    return { kind: 'other', mime: 'application/octet-stream', supported: false };
  }
  if (TEXT_EXTENSIONS[ext]) {
    return { kind: 'text', mime: TEXT_EXTENSIONS[ext], supported: true };
  }
  if (IMAGE_EXTENSIONS[ext]) {
    return { kind: 'image', mime: IMAGE_EXTENSIONS[ext], supported: true };
  }
  if (FONT_EXTENSIONS[ext]) {
    return { kind: 'font', mime: FONT_EXTENSIONS[ext], supported: true };
  }
  if (MEDIA_OTHER_EXTENSIONS[ext]) {
    return { kind: 'other', mime: MEDIA_OTHER_EXTENSIONS[ext], supported: true };
  }
  return { kind: 'other', mime: 'application/octet-stream', supported: false };
}

export function stripUtf8Bom(text: string): string {
  if (!text) return '';
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function estimateUtf8Bytes(text: string): number {
  if (!text) return 0;
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).byteLength;
  }
  // Fallback UTF-8 byte estimate
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

export function estimateBase64Bytes(b64: string): number {
  if (!b64) return 0;
  const cleaned = b64.includes(',') ? b64.slice(b64.indexOf(',') + 1) : b64;
  const len = cleaned.length;
  const padding = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((len * 3) / 4) - padding);
}

export function formatBytesVi(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export interface PathValidationResult {
  valid: boolean;
  path: string;
  error?: string;
}

/**
 * Kiểm tra đường dẫn tệp theo quy tắc chặt chẽ:
 * - Không bắt đầu bằng `/`
 * - Không chứa `..`, `\` hoặc đoạn rỗng `//`
 * - Tối đa 5 cấp thư mục, tối đa 200 ký tự
 * - Chỉ gồm chữ cái ASCII, chữ số, `.`, `-`, `_`, `/`
 * - Duy nhất không phân biệt chữ hoa/thường trong cùng dự án
 */
export function validateStrictProjectPath(
  rawPath: string,
  existingPaths: string[] = [],
  excludePath?: string
): PathValidationResult {
  const path = (rawPath ?? '').trim();
  if (!path) {
    return { valid: false, path, error: 'Đường dẫn tệp không được để trống.' };
  }
  if (path.length > PROJECT_LIMITS.MAX_PATH_LENGTH) {
    return {
      valid: false,
      path,
      error: `Đường dẫn quá dài (tối đa ${PROJECT_LIMITS.MAX_PATH_LENGTH} ký tự).`,
    };
  }
  if (path.startsWith('/')) {
    return { valid: false, path, error: 'Đường dẫn không được bắt đầu bằng dấu /.' };
  }
  if (path.includes('\\')) {
    return { valid: false, path, error: 'Đường dẫn không được chứa dấu gạch chéo ngược (\\).' };
  }
  if (!SAFE_PATH_CHAR_REGEX.test(path)) {
    return {
      valid: false,
      path,
      error: 'Đường dẫn chỉ được dùng chữ cái không dấu, số, dấu chấm (.), gạch ngang (-), gạch dưới (_) và dấu /.',
    };
  }
  if (path.endsWith('/')) {
    return { valid: false, path, error: 'Đường dẫn tệp không được kết thúc bằng dấu /.' };
  }

  const segments = path.split('/');
  if (segments.some((s) => s.length === 0)) {
    return { valid: false, path, error: 'Đường dẫn không được chứa đoạn rỗng (//).' };
  }
  if (segments.some((s) => s === '.' || s === '..')) {
    return { valid: false, path, error: 'Đường dẫn không được chứa "." hoặc "..".' };
  }
  if (segments.length > PROJECT_LIMITS.MAX_DEPTH + 1) {
    return {
      valid: false,
      path,
      error: `Đường dẫn lồng quá sâu (tối đa ${PROJECT_LIMITS.MAX_DEPTH} cấp thư mục).`,
    };
  }

  const lower = path.toLowerCase();
  const excludeLower = excludePath ? excludePath.toLowerCase() : null;
  for (const existing of existingPaths) {
    const exLower = existing.toLowerCase();
    if (excludeLower && exLower === excludeLower) continue;
    if (exLower === lower) {
      return {
        valid: false,
        path,
        error: `Tệp "${existing}" đã tồn tại (không phân biệt chữ hoa/thường).`,
      };
    }
  }

  return { valid: true, path };
}

export interface ProjectQuotaCheckResult {
  ok: boolean;
  error?: string;
}

export function checkProjectFileLimits(params: {
  existingFileCount: number;
  existingTotalBytes: number;
  existingTeamBinaryBytes?: number;
  kind: ProjectFileKind;
  fileSizeBytes: number;
  isTeamProject?: boolean;
  isReplacingExisting?: boolean;
}): ProjectQuotaCheckResult {
  const nextCount = params.isReplacingExisting ? params.existingFileCount : params.existingFileCount + 1;
  if (nextCount > PROJECT_LIMITS.MAX_FILES) {
    return {
      ok: false,
      error: `Dự án đã đạt giới hạn tối đa ${PROJECT_LIMITS.MAX_FILES} tệp.`,
    };
  }

  if (params.kind === 'text') {
    if (params.fileSizeBytes > PROJECT_LIMITS.MAX_TEXT_BYTES) {
      return {
        ok: false,
        error: `Tệp văn bản quá lớn (${formatBytesVi(params.fileSizeBytes)}). Giới hạn là 500 KB.`,
      };
    }
  } else if (params.isTeamProject) {
    if (params.fileSizeBytes > PROJECT_LIMITS.MAX_TEAM_BINARY_BYTES) {
      return {
        ok: false,
        error: `Tệp nhị phân dự án nhóm quá lớn (${formatBytesVi(params.fileSizeBytes)}). Giới hạn là 300 KB mỗi tệp.`,
      };
    }
    const nextTeamBin = (params.existingTeamBinaryBytes || 0) + params.fileSizeBytes;
    if (nextTeamBin > PROJECT_LIMITS.MAX_TEAM_TOTAL_BINARY_BYTES) {
      return {
        ok: false,
        error: `Tổng tệp nhị phân của dự án nhóm vượt quá 2 MB.`,
      };
    }
  } else if (params.fileSizeBytes > PROJECT_LIMITS.MAX_BINARY_BYTES) {
    return {
      ok: false,
      error: `Tệp hình ảnh/phông chữ quá lớn (${formatBytesVi(params.fileSizeBytes)}). Giới hạn là 700 KB sau khi nén.`,
    };
  }

  if (params.existingTotalBytes + params.fileSizeBytes > PROJECT_LIMITS.MAX_PROJECT_BYTES) {
    return {
      ok: false,
      error: `Tổng dung lượng dự án vượt quá giới hạn 8 MB.`,
    };
  }

  return { ok: true };
}

export function levenshteinDistance(a: string, b: string): number {
  const s = a.toLowerCase();
  const t = b.toLowerCase();
  const m = s.length;
  const n = t.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) dp[j] = j;
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = s.charCodeAt(i - 1) === t.charCodeAt(j - 1) ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

export function findClosestPathSuggestion(
  targetPath: string,
  candidates: string[]
): { path: string; caseOnlyMismatch: boolean } | null {
  if (!targetPath || candidates.length === 0) return null;
  const targetLower = targetPath.toLowerCase();
  for (const cand of candidates) {
    if (cand.toLowerCase() === targetLower && cand !== targetPath) {
      return { path: cand, caseOnlyMismatch: true };
    }
  }
  let best: string | null = null;
  let bestDist = Infinity;
  const maxAllowed = Math.max(2, Math.floor(targetPath.length * 0.4));
  for (const cand of candidates) {
    const d = levenshteinDistance(targetPath, cand);
    if (d < bestDist && d <= maxAllowed) {
      bestDist = d;
      best = cand;
    }
  }
  return best ? { path: best, caseOnlyMismatch: false } : null;
}

/**
 * Chuyển đổi đường dẫn tương đối giữa hai tệp (ví dụ từ "about.html" tới "css/style.css" hoặc từ "pages/a.html" tới "../css/style.css")
 */
export function computeRelativePath(fromFilePath: string, toFilePath: string): string {
  const fromParts = fromFilePath.split('/').slice(0, -1);
  const toParts = toFilePath.split('/');
  let common = 0;
  while (
    common < fromParts.length &&
    common < toParts.length - 1 &&
    fromParts[common] === toParts[common]
  ) {
    common++;
  }
  const ups = new Array(fromParts.length - common).fill('..');
  const rest = toParts.slice(common);
  return [...ups, ...rest].join('/') || toParts[toParts.length - 1];
}

/**
 * Phân giải đường dẫn tương đối từ vị trí tệp nguồn, trả về đường dẫn chuẩn hóa
 * cùng phần query (?a=1) và hash (#section) nếu có.
 */
export function resolveLinkParts(
  fromFilePath: string,
  rawHref: string
): { path: string | null; query: string; hash: string; isExternal: boolean; isHashOnly: boolean } {
  const trimmed = (rawHref || '').trim();
  if (!trimmed) return { path: null, query: '', hash: '', isExternal: false, isHashOnly: false };
  if (trimmed.startsWith('#')) {
    return { path: fromFilePath, query: '', hash: trimmed, isExternal: false, isHashOnly: true };
  }
  if (
    /^(?:https?:|data:|blob:|mailto:|tel:|javascript:|vbscript:|\/\/)/i.test(trimmed)
  ) {
    return { path: null, query: '', hash: '', isExternal: true, isHashOnly: false };
  }

  let withoutHash = trimmed;
  let hash = '';
  const hashIdx = trimmed.indexOf('#');
  if (hashIdx !== -1) {
    hash = trimmed.slice(hashIdx);
    withoutHash = trimmed.slice(0, hashIdx);
  }

  let pathPart = withoutHash;
  let query = '';
  const qIdx = withoutHash.indexOf('?');
  if (qIdx !== -1) {
    query = withoutHash.slice(qIdx);
    pathPart = withoutHash.slice(0, qIdx);
  }

  let decoded = pathPart;
  try {
    decoded = decodeURIComponent(pathPart);
  } catch {
    decoded = pathPart;
  }
  decoded = decoded.replace(/\\/g, '/');

  if (!decoded) {
    return { path: fromFilePath, query, hash, isExternal: false, isHashOnly: Boolean(hash && !query) };
  }

  const baseSegments = decoded.startsWith('/')
    ? []
    : (fromFilePath || '').split('/').slice(0, -1).filter(Boolean);
  const rawSegments = decoded.replace(/^\/+/, '').split('/');
  const resolved = [...baseSegments];

  for (const seg of rawSegments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (resolved.length === 0) {
        return { path: null, query, hash, isExternal: false, isHashOnly: false };
      }
      resolved.pop();
    } else {
      resolved.push(seg);
    }
  }

  return {
    path: resolved.join('/') || null,
    query,
    hash,
    isExternal: false,
    isHashOnly: false,
  };
}

/**
 * Kiểm tra xem dự án có chỉ gồm đúng 3 tệp gốc (index.html, style.css, script.js) hay không
 * để giữ giao diện 3 tab đơn giản cho đến khi người dùng thêm tệp thứ 4.
 */
export function isSimpleThreeTabFileList(paths: string[]): boolean {
  if (paths.length !== 3) return false;
  const set = new Set(paths.map((p) => p.toLowerCase()));
  return (
    set.has('index.html') &&
    (set.has('style.css') || set.has('css/style.css')) &&
    (set.has('script.js') || set.has('js/main.js'))
  );
}

export function buildNodePathMap(nodes: Record<string, VfsNode>): Map<string, string> {
  const pathById = new Map<string, string>();
  const resolveOne = (id: string, depth = 0): string => {
    if (pathById.has(id)) return pathById.get(id)!;
    if (depth > 16) return '';
    const node = nodes[id];
    if (!node) return '';
    if (!node.parentId || !nodes[node.parentId]) {
      pathById.set(id, node.name);
      return node.name;
    }
    const parentPath = resolveOne(node.parentId, depth + 1);
    const full = parentPath ? `${parentPath}/${node.name}` : node.name;
    pathById.set(id, full);
    return full;
  };
  for (const id of Object.keys(nodes)) {
    resolveOne(id);
  }
  return pathById;
}

export function vfsNodesToProjectFiles(nodes: Record<string, VfsNode>): ProjectFile[] {
  const pathMap = buildNodePathMap(nodes);
  const files: ProjectFile[] = [];
  for (const node of Object.values(nodes)) {
    if (node.type !== 'file') continue;
    const path = pathMap.get(node.id);
    if (!path) continue;
    const info = classifyFileByName(path);
    const kind: ProjectFileKind = node.kind || info.kind;
    const mime = node.mime || info.mime;
    const size =
      typeof node.size === 'number'
        ? node.size
        : kind === 'text'
        ? estimateUtf8Bytes(node.content || '')
        : estimateBase64Bytes(node.data || '');
    files.push({
      id: node.id,
      path,
      kind,
      mime,
      ...(kind === 'text' ? { content: node.content ?? '' } : { data: node.data ?? '' }),
      size,
      updatedAt: node.updatedAt || Date.now(),
      ...(node.assetId ? { assetId: node.assetId } : {}),
    });
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  return files;
}

export function isBinaryDataUrl(val?: string | null): boolean {
  return Boolean(val && /^data:[^;,]+;base64,/i.test(val));
}

export function buildDataUrl(mime: string, base64OrText: string, isBase64 = true): string {
  const safeMime = mime || 'application/octet-stream';
  if (isBase64) {
    if (base64OrText.startsWith('data:')) return base64OrText;
    return `data:${safeMime};base64,${base64OrText}`;
  }
  return `data:${safeMime};charset=utf-8,${encodeURIComponent(base64OrText)}`;
}

export function stripDataUrlPrefix(dataUrl: string): string {
  const idx = dataUrl.indexOf(',');
  return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
}

export function isLikelyBinaryBytes(bytes: Uint8Array): boolean {
  const sampleLen = Math.min(bytes.length, 4096);
  if (sampleLen === 0) return false;
  let suspicious = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = bytes[i];
    if (b === 0) return true;
    if (b < 7 || (b > 14 && b < 32)) suspicious++;
  }
  return suspicious / sampleLen > 0.1;
}

/**
 * Chuyển ArrayBuffer sang chuỗi Base64 thuần
 */
export function arrayBufferToBase64(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Chuyển Base64 thuần (hoặc data URL) sang Uint8Array
 */
export function base64ToBytes(raw: string): Uint8Array {
  const cleaned = stripDataUrlPrefix(raw || '');
  const binary = atob(cleaned);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/**
 * Nén ảnh raster phía trình duyệt (<= 1600px, WebP/JPEG hoặc PNG trong suốt nhỏ)
 * để vừa hạn mức 700 KB (cá nhân) hoặc 300 KB (nhóm).
 */
export async function validateAndCompressImageFile(
  file: File,
  maxBytes: number = PROJECT_LIMITS.MAX_BINARY_BYTES
): Promise<{ ok: true; mime: string; data: string; size: number; compressed: boolean } | { ok: false; error: string }> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    const buf = await file.arrayBuffer();
    const b64 = arrayBufferToBase64(buf);
    if (buf.byteLength > maxBytes) {
      return { ok: false, error: `Ảnh vượt quá giới hạn ${formatBytesVi(maxBytes)}.` };
    }
    return { ok: true, mime: file.type || 'image/png', data: b64, size: buf.byteLength, compressed: false };
  }

  const origBuf = await file.arrayBuffer();
  const ext = getExtensionLower(file.name);
  const origMime = file.type || IMAGE_EXTENSIONS[ext] || 'image/png';

  // GIF/ICO/SVG keep raw if within limit
  if (origMime === 'image/gif' || origMime === 'image/x-icon') {
    if (origBuf.byteLength > maxBytes) {
      return {
        ok: false,
        error: `Ảnh "${file.name}" quá lớn (${formatBytesVi(origBuf.byteLength)}). Giới hạn là ${formatBytesVi(maxBytes)}.`,
      };
    }
    return {
      ok: true,
      mime: origMime,
      data: arrayBufferToBase64(origBuf),
      size: origBuf.byteLength,
      compressed: false,
    };
  }

  const blobUrl = URL.createObjectURL(new Blob([origBuf], { type: origMime }));
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Không thể đọc dữ liệu ảnh.'));
      el.src = blobUrl;
    });

    const maxDim = PROJECT_LIMITS.MAX_IMAGE_DIMENSION;
    let w = img.naturalWidth || img.width;
    let h = img.naturalHeight || img.height;
    if (w <= 0 || h <= 0) {
      return { ok: false, error: `Ảnh "${file.name}" không hợp lệ hoặc bị hỏng.` };
    }

    const scale = Math.min(1, maxDim / Math.max(w, h));
    const needsResize = scale < 1;
    if (!needsResize && origBuf.byteLength <= maxBytes) {
      return {
        ok: true,
        mime: origMime,
        data: arrayBufferToBase64(origBuf),
        size: origBuf.byteLength,
        compressed: false,
      };
    }

    w = Math.max(1, Math.round(w * scale));
    h = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { ok: false, error: 'Trình duyệt không hỗ trợ nén ảnh.' };
    }
    ctx.drawImage(img, 0, 0, w, h);

    // Check if PNG has transparency
    let hasAlpha = false;
    if (origMime === 'image/png' || origMime === 'image/webp') {
      try {
        const px = ctx.getImageData(0, 0, Math.min(w, 64), Math.min(h, 64)).data;
        for (let i = 3; i < px.length; i += 4) {
          if (px[i] < 250) {
            hasAlpha = true;
            break;
          }
        }
      } catch {}
    }

    if (hasAlpha) {
      const pngUrl = canvas.toDataURL('image/png');
      const pngSize = estimateBase64Bytes(pngUrl);
      if (pngSize <= maxBytes) {
        return { ok: true, mime: 'image/png', data: stripDataUrlPrefix(pngUrl), size: pngSize, compressed: true };
      }
    }

    const candidates: Array<{ mime: string; quality: number }> = [
      { mime: 'image/webp', quality: 0.85 },
      { mime: 'image/webp', quality: 0.72 },
      { mime: 'image/jpeg', quality: 0.82 },
      { mime: 'image/jpeg', quality: 0.65 },
      { mime: 'image/jpeg', quality: 0.5 },
    ];
    for (const c of candidates) {
      const dataUrl = canvas.toDataURL(c.mime, c.quality);
      if (!dataUrl.startsWith(`data:${c.mime}`)) continue;
      const sz = estimateBase64Bytes(dataUrl);
      if (sz <= maxBytes) {
        return { ok: true, mime: c.mime, data: stripDataUrlPrefix(dataUrl), size: sz, compressed: true };
      }
    }

    return {
      ok: false,
      error: `Ảnh "${file.name}" vẫn vượt quá ${formatBytesVi(maxBytes)} sau khi nén. Hãy giảm kích thước ảnh trước khi tải lên.`,
    };
  } catch {
    return { ok: false, error: `Tệp "${file.name}" không phải là hình ảnh hợp lệ.` };
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

/**
 * Di chuyển dữ liệu dự án cũ (html/css/js rời) sang cấu trúc mảng ProjectFile không mất dữ liệu
 */
export function migrateLegacyProjectToFiles(legacy: {
  htmlCode?: string;
  cssCode?: string;
  jsCode?: string;
}): { files: ProjectFile[]; entry: string; autoLink: boolean } {
  const now = Date.now();
  const html = legacy.htmlCode ?? '';
  const css = legacy.cssCode ?? '';
  const js = legacy.jsCode ?? '';
  return {
    files: [
      {
        id: 'file_index_html',
        path: 'index.html',
        kind: 'text',
        mime: 'text/html',
        content: html,
        size: estimateUtf8Bytes(html),
        updatedAt: now,
      },
      {
        id: 'file_style_css',
        path: 'style.css',
        kind: 'text',
        mime: 'text/css',
        content: css,
        size: estimateUtf8Bytes(css),
        updatedAt: now,
      },
      {
        id: 'file_main_js',
        path: 'script.js',
        kind: 'text',
        mime: 'text/javascript',
        content: js,
        size: estimateUtf8Bytes(js),
        updatedAt: now,
      },
    ],
    entry: 'index.html',
    autoLink: true,
  };
}

/**
 * Đếm số dòng nhanh và băm chuỗi FNV-1a (dùng cho cache biên dịch)
 */
export function hashStringFnv1a(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}
