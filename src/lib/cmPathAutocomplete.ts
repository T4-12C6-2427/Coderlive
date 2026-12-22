import { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { EditorState, Extension } from '@codemirror/state';

export type PathRefContextKind = 'style' | 'script' | 'html' | 'image' | 'data' | 'any';

/**
 * Tính đường dẫn tương đối ngắn gọn từ `fromFilePath` tới `targetFilePath`.
 * Ví dụ: from "pages/about.html", target "css/style.css" -> "../css/style.css".
 */
export function buildRelativeVfsPath(fromFilePath: string, targetFilePath: string): string {
  const cleanFrom = fromFilePath.replace(/^\/+/, '');
  const cleanTarget = targetFilePath.replace(/^\/+/, '');
  const fromParts = cleanFrom.split('/').filter(Boolean);
  fromParts.pop(); // chỉ lấy thư mục chứa tệp hiện tại
  const targetParts = cleanTarget.split('/').filter(Boolean);

  let common = 0;
  while (
    common < fromParts.length &&
    common < targetParts.length &&
    fromParts[common].toLowerCase() === targetParts[common].toLowerCase()
  ) {
    common += 1;
  }

  const upCount = fromParts.length - common;
  const ups = Array.from({ length: upCount }, () => '..');
  const rest = targetParts.slice(common);
  const rel = [...ups, ...rest].join('/');
  return rel || cleanTarget;
}

const STYLE_EXTS = new Set(['css']);
const SCRIPT_EXTS = new Set(['js', 'mjs', 'cjs']);
const HTML_EXTS = new Set(['html', 'htm']);
const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'avif', 'ico']);
const DATA_EXTS = new Set(['json', 'txt', 'csv', 'xml', 'md']);

function getFileExt(path: string): string {
  const base = path.split('/').pop() || '';
  const dot = base.lastIndexOf('.');
  return dot >= 0 ? base.slice(dot + 1).toLowerCase() : '';
}

function getBoostForKind(ext: string, kind: PathRefContextKind): number {
  if (kind === 'style') return STYLE_EXTS.has(ext) ? 50 : -10;
  if (kind === 'script') return SCRIPT_EXTS.has(ext) ? 50 : -10;
  if (kind === 'html') return HTML_EXTS.has(ext) ? 50 : -5;
  if (kind === 'image') return IMAGE_EXTS.has(ext) ? 50 : -10;
  if (kind === 'data') return DATA_EXTS.has(ext) ? 50 : 0;
  return 0;
}

export interface PathSuggestion {
  label: string;
  targetPath: string;
  detail: string;
  boost: number;
}

/**
 * Sinh danh sách gợi ý đường dẫn tương đối cho trình soạn thảo theo đúng ngữ cảnh.
 */
export function computeRelativePathSuggestions(params: {
  fromFilePath: string;
  allFilePaths: string[];
  kind: PathRefContextKind;
  typedPrefix: string;
}): PathSuggestion[] {
  const { fromFilePath, allFilePaths, kind, typedPrefix } = params;
  const normFrom = fromFilePath.replace(/^\/+/, '').toLowerCase();
  const normTyped = typedPrefix.trim().toLowerCase();
  const results: PathSuggestion[] = [];

  for (const rawPath of allFilePaths) {
    const cleanPath = rawPath.replace(/^\/+/, '');
    if (!cleanPath || cleanPath.toLowerCase() === normFrom) continue;
    const rel = buildRelativeVfsPath(fromFilePath, cleanPath);
    const ext = getFileExt(cleanPath);
    const lowerRel = rel.toLowerCase();
    const lowerClean = cleanPath.toLowerCase();

    if (normTyped) {
      const strippedTyped = normTyped.replace(/^\.\//, '');
      const matches =
        lowerRel.startsWith(normTyped) ||
        lowerRel.includes(strippedTyped) ||
        lowerClean.includes(strippedTyped);
      if (!matches) continue;
    }

    const boost = getBoostForKind(ext, kind) + (lowerRel.startsWith(normTyped) ? 15 : 0);
    results.push({
      label: rel,
      targetPath: cleanPath,
      detail: ext ? ext.toUpperCase() : 'TỆP',
      boost,
    });
  }

  results.sort((a, b) => {
    if (b.boost !== a.boost) return b.boost - a.boost;
    return a.label.localeCompare(b.label, 'vi');
  });

  return results;
}

interface DetectedPathContext {
  from: number;
  typedPrefix: string;
  kind: PathRefContextKind;
}

/**
 * Phát hiện con trỏ đang nằm trong chuỗi đường dẫn tương đối của HTML/CSS/JS.
 */
export function detectPathContext(lineBeforeCursor: string, cursorPos: number): DetectedPathContext | null {
  const patterns: Array<{ regex: RegExp; kind: PathRefContextKind }> = [
    { regex: /<link\b[^>]*\bhref\s*=\s*["']([^"'#?]*)$/i, kind: 'style' },
    { regex: /<script\b[^>]*\bsrc\s*=\s*["']([^"'#?]*)$/i, kind: 'script' },
    { regex: /<img\b[^>]*\bsrc\s*=\s*["']([^"'#?]*)$/i, kind: 'image' },
    { regex: /<a\b[^>]*\bhref\s*=\s*["']([^"'#?]*)$/i, kind: 'html' },
    { regex: /\b(?:href|src|poster)\s*=\s*["']([^"'#?]*)$/i, kind: 'any' },
    { regex: /@import\s+(?:url\(\s*)?["']([^"')#?]*)$/i, kind: 'style' },
    { regex: /url\(\s*["']?([^"')#?]*)$/i, kind: 'image' },
    { regex: /\b(?:import|export)\b[^;]*\bfrom\s+["']([^"'#?]*)$/i, kind: 'script' },
    { regex: /\bimport\s*\(\s*["']([^"'#?]*)$/i, kind: 'script' },
    { regex: /\bfetch\s*\(\s*["']([^"'#?]*)$/i, kind: 'data' },
  ];

  for (const { regex, kind } of patterns) {
    const match = lineBeforeCursor.match(regex);
    if (match) {
      const typedPrefix = match[1] ?? '';
      // Bỏ qua URL tuyệt đối hoặc giao thức đặc biệt
      if (/^(?:https?:|data:|mailto:|tel:|javascript:|\/\/)/i.test(typedPrefix)) {
        return null;
      }
      return {
        from: cursorPos - typedPrefix.length,
        typedPrefix,
        kind,
      };
    }
  }

  return null;
}

/**
 * CodeMirror extension gợi ý đường dẫn tương đối thật của dự án nhiều tệp
 * mà vẫn giữ nguyên toàn bộ gợi ý cú pháp HTML/CSS/JS có sẵn.
 */
export function createVfsPathAutocompleteExtension(
  getContext: () => { currentFilePath: string | null; allFilePaths: string[] }
): Extension {
  const source = (ctx: CompletionContext): CompletionResult | null => {
    const { currentFilePath, allFilePaths } = getContext();
    if (!currentFilePath || allFilePaths.length < 2) return null;

    const line = ctx.state.doc.lineAt(ctx.pos);
    const before = line.text.slice(0, ctx.pos - line.from);
    const detected = detectPathContext(before, ctx.pos);
    if (!detected) return null;

    const suggestions = computeRelativePathSuggestions({
      fromFilePath: currentFilePath,
      allFilePaths,
      kind: detected.kind,
      typedPrefix: detected.typedPrefix,
    });
    if (suggestions.length === 0) return null;

    const options: Completion[] = suggestions.map((s) => ({
      label: s.label,
      type: 'text',
      detail: s.detail,
      boost: s.boost,
    }));

    return {
      from: detected.from,
      options,
      validFor: /^[^"'?#)]*$/,
    };
  };

  return EditorState.languageData.of(() => [{ autocomplete: source }]);
}
