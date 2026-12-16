import { EditorTab } from '../../types';

export interface CodeTokenSpan {
  text: string;
  className: string;
}

export interface DeltaUpdateSummary {
  startLine: number;
  endLine: number;
  lineDelta: number;
}

function spliceLarge<T>(arr: T[], start: number, deleteCount: number, items: T[]): void {
  if (items.length <= 8000) {
    arr.splice(start, deleteCount, ...items);
    return;
  }
  const tail = arr.slice(start + deleteCount);
  arr.length = start;
  for (let i = 0; i < items.length; i++) {
    arr.push(items[i]);
  }
  for (let i = 0; i < tail.length; i++) {
    arr.push(tail[i]);
  }
}

/**
 * Cấu trúc lưu trữ văn bản theo dòng có cập nhật gia tăng (Incremental Line Index).
 * Chỉ tái lập toàn bộ khi seek / nhảy keyframe; mọi bước gõ/dán bình thường chỉ sửa O(dòng bị ảnh hưởng).
 */
export class IncrementalLineStore {
  private lines: string[] = [''];
  private lineStarts: number[] = [0];
  private lineVersions: number[] = [1];
  private textLength = 0;
  private maxLineLength = 0;
  private nextVersion = 2;

  constructor(initialText = '') {
    this.resetFromText(initialText);
  }

  resetFromText(text: string): void {
    const safeText = String(text ?? '');
    const split = safeText.split('\n');
    const len = split.length;
    const starts = new Array<number>(len);
    const versions = new Array<number>(len);

    let offset = 0;
    let maxLen = 0;
    for (let i = 0; i < len; i++) {
      starts[i] = offset;
      versions[i] = this.nextVersion++;
      const l = split[i].length;
      if (l > maxLen) maxLen = l;
      offset += l + 1;
    }

    this.lines = split;
    this.lineStarts = starts;
    this.lineVersions = versions;
    this.textLength = safeText.length;
    this.maxLineLength = maxLen;
  }

  applyDelta(pos: number, del: number, ins: string): DeltaUpdateSummary {
    const safePos = Math.max(0, Math.min(this.textLength, pos));
    const safeDel = Math.max(0, Math.min(this.textLength - safePos, del));
    const safeIns = String(ins ?? '');

    if (safeDel === 0 && safeIns.length === 0) {
      const lineIdx = this.findLineIndex(safePos);
      return { startLine: lineIdx, endLine: lineIdx, lineDelta: 0 };
    }

    const startLine = this.findLineIndex(safePos);
    const endLine = this.findLineIndex(safePos + safeDel);

    const startOffsetInLine = safePos - this.lineStarts[startLine];
    const endOffsetInLine = safePos + safeDel - this.lineStarts[endLine];

    const prefix = this.lines[startLine].slice(0, startOffsetInLine);
    const suffix = this.lines[endLine].slice(endOffsetInLine);
    const replacementBlock = prefix + safeIns + suffix;
    const deltaChars = safeIns.length - safeDel;

    // Đường nhanh nhất: sửa trên cùng 1 dòng và không thêm/bớt ký tự xuống dòng
    if (startLine === endLine && replacementBlock.indexOf('\n') === -1) {
      const prevLen = this.lines[startLine].length;
      this.lines[startLine] = replacementBlock;
      this.lineVersions[startLine] = this.nextVersion++;
      for (let k = startLine + 1; k < this.lineStarts.length; k++) {
        this.lineStarts[k] += deltaChars;
      }
      this.textLength += deltaChars;

      if (replacementBlock.length >= this.maxLineLength) {
        this.maxLineLength = replacementBlock.length;
      } else if (prevLen === this.maxLineLength && replacementBlock.length < prevLen) {
        this.recomputeMaxLineLength();
      }
      return { startLine, endLine: startLine, lineDelta: 0 };
    }

    const replacementLines = replacementBlock.split('\n');
    const removedCount = endLine - startLine + 1;
    const addedCount = replacementLines.length;
    const newStarts = new Array<number>(addedCount);
    const newVersions = new Array<number>(addedCount);

    let cursor = this.lineStarts[startLine];
    let removedMax = 0;
    for (let i = startLine; i <= endLine; i++) {
      if (this.lines[i].length > removedMax) removedMax = this.lines[i].length;
    }

    let addedMax = 0;
    for (let i = 0; i < addedCount; i++) {
      newStarts[i] = cursor;
      newVersions[i] = this.nextVersion++;
      const lineLen = replacementLines[i].length;
      if (lineLen > addedMax) addedMax = lineLen;
      cursor += lineLen + 1;
    }

    spliceLarge(this.lines, startLine, removedCount, replacementLines);
    spliceLarge(this.lineStarts, startLine, removedCount, newStarts);
    spliceLarge(this.lineVersions, startLine, removedCount, newVersions);

    const firstAfter = startLine + addedCount;
    for (let k = firstAfter; k < this.lineStarts.length; k++) {
      this.lineStarts[k] += deltaChars;
    }
    this.textLength += deltaChars;

    if (addedMax >= this.maxLineLength) {
      this.maxLineLength = addedMax;
    } else if (removedMax >= this.maxLineLength && addedMax < removedMax) {
      this.recomputeMaxLineLength();
    }

    return {
      startLine,
      endLine: startLine + addedCount - 1,
      lineDelta: addedCount - removedCount,
    };
  }

  private recomputeMaxLineLength(): void {
    let maxLen = 0;
    for (let i = 0; i < this.lines.length; i++) {
      if (this.lines[i].length > maxLen) {
        maxLen = this.lines[i].length;
      }
    }
    this.maxLineLength = maxLen;
  }

  findLineIndex(offset: number): number {
    const safeOffset = Math.max(0, Math.min(this.textLength, offset));
    const starts = this.lineStarts;
    let lo = 0;
    let hi = starts.length - 1;
    let ans = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (starts[mid] <= safeOffset) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return ans;
  }

  getLineAndCol(offset: number): { lineIndex: number; col: number } {
    const safeOffset = Math.max(0, Math.min(this.textLength, offset));
    const lineIndex = this.findLineIndex(safeOffset);
    return {
      lineIndex,
      col: safeOffset - this.lineStarts[lineIndex],
    };
  }

  getVisualColumn(lineIndex: number, charCol: number, tabSize = 2): number {
    const line = this.lines[lineIndex] ?? '';
    const clampedCol = Math.max(0, Math.min(line.length, charCol));
    let visual = 0;
    for (let i = 0; i < clampedCol; i++) {
      const ch = line.charCodeAt(i);
      if (ch === 9) {
        visual += tabSize - (visual % tabSize);
      } else if (ch >= 0xd800 && ch <= 0xdbff && i + 1 < clampedCol) {
        const low = line.charCodeAt(i + 1);
        if (low >= 0xdc00 && low <= 0xdfff) {
          // Emoji / ký tự ngoài BMP rộng ~2 ô ký tự monospace
          visual += 2;
          i++;
          continue;
        }
        visual += 1;
      } else if (
        (ch >= 0x0300 && ch <= 0x036f) ||
        (ch >= 0x1ab0 && ch <= 0x1aff) ||
        (ch >= 0x1dc0 && ch <= 0x1dff) ||
        (ch >= 0x20d0 && ch <= 0x20ff) ||
        (ch >= 0xfe20 && ch <= 0xfe2f) ||
        ch === 0x200d
      ) {
        // Dấu thanh tổ hợp / ZWJ không chiếm thêm cột ngang
        continue;
      } else {
        visual += 1;
      }
    }
    return visual;
  }

  getLineCount(): number {
    return this.lines.length;
  }

  getLine(index: number): string {
    return this.lines[index] ?? '';
  }

  getLineStart(index: number): number {
    return this.lineStarts[index] ?? this.textLength;
  }

  getLineVersion(index: number): number {
    return this.lineVersions[index] ?? 0;
  }

  getMaxLineLength(): number {
    return this.maxLineLength;
  }

  getTextLength(): number {
    return this.textLength;
  }

  getText(): string {
    return this.lines.join('\n');
  }
}

const JS_KEYWORDS = new Set([
  'const',
  'let',
  'var',
  'function',
  'return',
  'if',
  'else',
  'for',
  'while',
  'do',
  'switch',
  'case',
  'break',
  'continue',
  'default',
  'try',
  'catch',
  'finally',
  'throw',
  'new',
  'class',
  'extends',
  'import',
  'export',
  'from',
  'async',
  'await',
  'true',
  'false',
  'null',
  'undefined',
  'typeof',
  'in',
  'of',
]);

const TOKEN_CACHE_MAX = 2500;
const tokenCache = new Map<string, CodeTokenSpan[]>();

function tokenizeHtmlLine(line: string): CodeTokenSpan[] {
  const tokens: CodeTokenSpan[] = [];
  const pattern =
    /(<!--[\s\S]*?-->|<!--[\s\S]*$|<\/?[a-zA-Z0-9-]+|\b[a-zA-Z-:]+(?=\s*=)|"[^"]*"|'[^']*'|\/?>)/g;
  let lastIdx = 0;
  for (const m of line.matchAll(pattern)) {
    const idx = m.index ?? lastIdx;
    if (idx > lastIdx) {
      tokens.push({ text: line.slice(lastIdx, idx), className: '' });
    }
    const raw = m[0];
    let cls = '';
    if (raw.startsWith('<!--')) cls = 'cl-tok-comment';
    else if (raw.startsWith('<') || raw === '>' || raw === '/>') cls = 'cl-tok-tag';
    else if (raw.startsWith('"') || raw.startsWith("'")) cls = 'cl-tok-string';
    else cls = 'cl-tok-attr';
    tokens.push({ text: raw, className: cls });
    lastIdx = idx + raw.length;
  }
  if (lastIdx < line.length) {
    tokens.push({ text: line.slice(lastIdx), className: '' });
  }
  return tokens;
}

function tokenizeCssLine(line: string): CodeTokenSpan[] {
  const tokens: CodeTokenSpan[] = [];
  const pattern =
    /(\/\*[\s\S]*?\*\/|\/\*[\s\S]*$|"[^"]*"|'[^']*'|\b[a-z-]+(?=\s*:)|#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?(?:px|rem|em|%|vh|vw|s|ms|deg)?\b|[.{}:;,()])/g;
  let lastIdx = 0;
  for (const m of line.matchAll(pattern)) {
    const idx = m.index ?? lastIdx;
    if (idx > lastIdx) {
      tokens.push({ text: line.slice(lastIdx, idx), className: '' });
    }
    const raw = m[0];
    let cls = '';
    if (raw.startsWith('/*')) cls = 'cl-tok-comment';
    else if (raw.startsWith('"') || raw.startsWith("'")) cls = 'cl-tok-string';
    else if (raw.startsWith('#') && raw.length >= 4) cls = 'cl-tok-value';
    else if (/^\d/.test(raw)) cls = 'cl-tok-number';
    else if (/^[a-z-]+$/.test(raw)) cls = 'cl-tok-property';
    else if (raw === '.' || raw === ':') cls = 'cl-tok-operator';
    tokens.push({ text: raw, className: cls });
    lastIdx = idx + raw.length;
  }
  if (lastIdx < line.length) {
    tokens.push({ text: line.slice(lastIdx), className: '' });
  }
  return tokens;
}

function tokenizeJsLine(line: string): CodeTokenSpan[] {
  const tokens: CodeTokenSpan[] = [];
  const pattern =
    /(\/\/.*$|\/\*[\s\S]*?\*\/|`[^`]*`|"[^"]*"|'[^']*'|\b\d+(?:\.\d+)?\b|\b[a-zA-Z_$][a-zA-Z0-9_$]*(?=\s*\()|\b[a-zA-Z_$][a-zA-Z0-9_$]*\b|[=+\-*/<>!&|?:]+)/g;
  let lastIdx = 0;
  for (const m of line.matchAll(pattern)) {
    const idx = m.index ?? lastIdx;
    if (idx > lastIdx) {
      tokens.push({ text: line.slice(lastIdx, idx), className: '' });
    }
    const raw = m[0];
    let cls = '';
    if (raw.startsWith('//') || raw.startsWith('/*')) cls = 'cl-tok-comment';
    else if (raw.startsWith('"') || raw.startsWith("'") || raw.startsWith('`'))
      cls = 'cl-tok-string';
    else if (/^\d/.test(raw)) cls = 'cl-tok-number';
    else if (JS_KEYWORDS.has(raw)) cls = 'cl-tok-keyword';
    else if (/^[a-zA-Z_$]/.test(raw)) {
      const nextChar = line.slice(idx + raw.length).trimStart().charAt(0);
      cls = nextChar === '(' ? 'cl-tok-function' : '';
    } else {
      cls = 'cl-tok-operator';
    }
    tokens.push({ text: raw, className: cls });
    lastIdx = idx + raw.length;
  }
  if (lastIdx < line.length) {
    tokens.push({ text: line.slice(lastIdx), className: '' });
  }
  return tokens;
}

/**
 * Tô màu cú pháp gọn nhẹ theo từng dòng với bộ nhớ đệm giới hạn.
 */
export function tokenizeCodeLine(tab: EditorTab, line: string): CodeTokenSpan[] {
  if (!line) return [];
  // Với dòng cực dài (> 800 ký tự), giữ 1 span để tránh chi phí DOM cao
  if (line.length > 800) {
    return [{ text: line, className: '' }];
  }
  const cacheKey = `${tab}:${line}`;
  const cached = tokenCache.get(cacheKey);
  if (cached) return cached;

  const result =
    tab === 'css'
      ? tokenizeCssLine(line)
      : tab === 'js'
      ? tokenizeJsLine(line)
      : tokenizeHtmlLine(line);

  if (tokenCache.size >= TOKEN_CACHE_MAX) {
    const firstKey = tokenCache.keys().next().value;
    if (firstKey !== undefined) tokenCache.delete(firstKey);
  }
  tokenCache.set(cacheKey, result);
  return result;
}

let sharedMeasureCanvas: HTMLCanvasElement | null = null;

/**
 * Đo độ rộng một ký tự monospace một lần duy nhất theo cấu hình font qua Canvas measureText.
 */
export function measureMonospaceCharWidth(fontFamily: string, fontSizePx: number): number {
  const fallback = Math.max(6, fontSizePx * 0.6);
  if (typeof document === 'undefined') return fallback;
  try {
    if (!sharedMeasureCanvas) {
      sharedMeasureCanvas = document.createElement('canvas');
    }
    const ctx = sharedMeasureCanvas.getContext('2d');
    if (!ctx) return fallback;
    const cleanFamily = fontFamily && fontFamily.trim() ? fontFamily : 'monospace';
    ctx.font = `${fontSizePx}px ${cleanFamily}`;
    const sample = 'MMMMMMMMMM0123456789';
    const measured = ctx.measureText(sample).width / sample.length;
    return Number.isFinite(measured) && measured > 2 ? measured : fallback;
  } catch {
    return fallback;
  }
}
