import { ProjectFile, StaticIssue } from '../types';
import {
  computeRelativePath,
  resolveLinkParts,
} from './projectFileRules';
import { resolveProject } from './resolveProject';

export interface LinkOccurrence {
  fileId: string;
  filePath: string;
  rawRef: string;
  resolvedPath: string;
  query: string;
  hash: string;
  start: number;
  end: number;
  line: number;
  col: number;
}

export interface LinkRewritePlan {
  updatedFiles: Array<{ fileId: string; filePath: string; nextContent: string; count: number }>;
  totalLinks: number;
  totalFiles: number;
}

function getLineCol(text: string, offset: number): { line: number; col: number } {
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, col: Math.max(1, offset - lineStart + 1) };
}

function extToTab(path: string): 'html' | 'css' | 'js' {
  const lower = path.toLowerCase();
  if (lower.endsWith('.css')) return 'css';
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs') || lower.endsWith('.json')) {
    return 'js';
  }
  return 'html';
}

/**
 * Quét toàn bộ liên kết nội bộ trong một tệp văn bản (HTML, CSS, JS)
 * để phục vụ đổi tên/di chuyển tệp và cảnh báo khi xóa.
 */
export function extractLinkOccurrences(file: ProjectFile): LinkOccurrence[] {
  if (file.kind !== 'text' || !file.content) return [];
  const text = file.content;
  const results: LinkOccurrence[] = [];
  const lowerPath = file.path.toLowerCase();

  const pushRef = (rawRef: string, start: number, end: number) => {
    const trimmed = rawRef.trim();
    if (!trimmed) return;
    const parts = resolveLinkParts(file.path, trimmed);
    if (parts.isExternal || parts.isHashOnly || !parts.path) return;
    const loc = getLineCol(text, start);
    results.push({
      fileId: file.id,
      filePath: file.path,
      rawRef,
      resolvedPath: parts.path,
      query: parts.query,
      hash: parts.hash,
      start,
      end,
      line: loc.line,
      col: loc.col,
    });
  };

  if (lowerPath.endsWith('.html') || lowerPath.endsWith('.htm')) {
    // href="...", src="...", poster="..."
    const attrRegex = /\b(?:href|src|poster)\s*=\s*(["'])([^"']+)\1/gi;
    let m: RegExpExecArray | null;
    while ((m = attrRegex.exec(text)) !== null) {
      const value = m[2];
      const valStart = m.index + m[0].indexOf(m[1] + value) + 1;
      pushRef(value, valStart, valStart + value.length);
    }
    // url(...) in inline styles / <style>
    const urlRegex = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
    while ((m = urlRegex.exec(text)) !== null) {
      const value = m[2];
      const innerStart = m.index + m[0].indexOf(value);
      pushRef(value, innerStart, innerStart + value.length);
    }
    // ES module import ... from "..."
    const impRegex = /\b(?:import|export)\s+(?:[^'"\n;]*?\bfrom\s+)?(['"])([^'"]+)\1/g;
    while ((m = impRegex.exec(text)) !== null) {
      const value = m[2];
      const valStart = m.index + m[0].lastIndexOf(m[1] + value) + 1;
      pushRef(value, valStart, valStart + value.length);
    }
  } else if (lowerPath.endsWith('.css')) {
    const urlRegex = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
    let m: RegExpExecArray | null;
    while ((m = urlRegex.exec(text)) !== null) {
      const value = m[2];
      const innerStart = m.index + m[0].indexOf(value);
      pushRef(value, innerStart, innerStart + value.length);
    }
    const importRegex = /@import\s+(['"])([^'"]+)\1/gi;
    while ((m = importRegex.exec(text)) !== null) {
      const value = m[2];
      const valStart = m.index + m[0].indexOf(m[1] + value) + 1;
      pushRef(value, valStart, valStart + value.length);
    }
  } else if (
    lowerPath.endsWith('.js') ||
    lowerPath.endsWith('.mjs') ||
    lowerPath.endsWith('.cjs')
  ) {
    // import/export ... from "./..."
    const modRegex = /\b(?:import|export)\s+(?:[^'"\n;]*?\bfrom\s+)?(['"])(\.{0,2}\/[^'"]+)\1/g;
    let m: RegExpExecArray | null;
    while ((m = modRegex.exec(text)) !== null) {
      const value = m[2];
      const valStart = m.index + m[0].lastIndexOf(m[1] + value) + 1;
      pushRef(value, valStart, valStart + value.length);
    }
    // dynamic import("./...") and fetch("./...")
    const callRegex = /\b(?:import|fetch)\s*\(\s*(['"])([^'"]+)\1/g;
    while ((m = callRegex.exec(text)) !== null) {
      const value = m[2];
      const valStart = m.index + m[0].indexOf(m[1] + value) + 1;
      pushRef(value, valStart, valStart + value.length);
    }
  }

  return results;
}

/**
 * Tìm tất cả tệp đang tham chiếu đến một đường dẫn (hoặc thư mục tiền tố).
 */
export function findReferencesToPath(
  files: ProjectFile[],
  targetPath: string,
  options?: { isFolder?: boolean }
): LinkOccurrence[] {
  const lowerTarget = targetPath.toLowerCase();
  const folderPrefix = lowerTarget.endsWith('/') ? lowerTarget : `${lowerTarget}/`;
  const hits: LinkOccurrence[] = [];

  for (const f of files) {
    if (f.kind !== 'text') continue;
    const occs = extractLinkOccurrences(f);
    for (const occ of occs) {
      const resolvedLower = occ.resolvedPath.toLowerCase();
      if (options?.isFolder) {
        if (resolvedLower === lowerTarget || resolvedLower.startsWith(folderPrefix)) {
          hits.push(occ);
        }
      } else if (resolvedLower === lowerTarget) {
        hits.push(occ);
      }
    }
  }

  return hits;
}

/**
 * Tính toán trước kế hoạch cập nhật liên kết khi đổi tên/di chuyển tệp hoặc thư mục.
 * Có thể áp dụng tất cả trong 1 giao dịch hoàn tác duy nhất.
 */
export function planLinkRewritesForRenameOrMove(
  files: ProjectFile[],
  pathMoves: Array<{ oldPath: string; newPath: string }>
): LinkRewritePlan {
  if (pathMoves.length === 0) {
    return { updatedFiles: [], totalLinks: 0, totalFiles: 0 };
  }

  const moveMap = new Map<string, string>();
  const oldToNewExact = new Map<string, string>();
  for (const m of pathMoves) {
    moveMap.set(m.oldPath.toLowerCase(), m.newPath);
    oldToNewExact.set(m.oldPath, m.newPath);
  }

  const updatedFiles: LinkRewritePlan['updatedFiles'] = [];
  let totalLinks = 0;

  for (const file of files) {
    if (file.kind !== 'text' || !file.content) continue;
    const effectiveFromPath = oldToNewExact.get(file.path) ?? file.path;
    const isThisFileMoved = effectiveFromPath !== file.path;
    const occs = extractLinkOccurrences(file);

    const replacements: Array<{ start: number; end: number; next: string }> = [];
    for (const occ of occs) {
      const movedTarget = moveMap.get(occ.resolvedPath.toLowerCase());
      const finalTarget = movedTarget ?? occ.resolvedPath;
      if (!movedTarget && !isThisFileMoved) continue;

      const preserveLeadingSlash = occ.rawRef.trim().startsWith('/');
      const rel = preserveLeadingSlash
        ? `/${finalTarget}`
        : computeRelativePath(effectiveFromPath, finalTarget);
      const nextRaw = `${rel}${occ.query}${occ.hash}`;
      if (nextRaw !== occ.rawRef) {
        replacements.push({ start: occ.start, end: occ.end, next: nextRaw });
      }
    }

    if (replacements.length === 0) continue;
    replacements.sort((a, b) => b.start - a.start);
    let nextContent = file.content;
    for (const r of replacements) {
      nextContent = nextContent.slice(0, r.start) + r.next + nextContent.slice(r.end);
    }

    updatedFiles.push({
      fileId: file.id,
      filePath: effectiveFromPath,
      nextContent,
      count: replacements.length,
    });
    totalLinks += replacements.length;
  }

  return {
    updatedFiles,
    totalLinks,
    totalFiles: updatedFiles.length,
  };
}

/**
 * Chẩn đoán toàn dự án: liên kết thiếu, sai hoa/thường, liên kết không phải HTML,
 * vòng lặp @import, tệp không được dùng (hint), và trang HTML không thể đi tới từ index.html (hint).
 */
export function runProjectLinkDiagnostics(
  files: ProjectFile[],
  entryPath = 'index.html',
  autoLink = true
): StaticIssue[] {
  const issues: StaticIssue[] = [];
  const byPath = new Map<string, ProjectFile>();
  const byPathLower = new Map<string, ProjectFile>();
  for (const f of files) {
    byPath.set(f.path, f);
    byPathLower.set(f.path.toLowerCase(), f);
  }

  const resolvedAllReferences = new Set<string>();
  const adjacency = new Map<string, Set<string>>();

  // Chạy resolveProject trên từng tệp HTML để lấy đủ chẩn đoán & đồ thị liên kết
  const htmlFiles = files.filter((f) => f.kind === 'text' && /\.html?$/i.test(f.path));
  const seenProblemIds = new Set<string>();

  for (const htmlFile of htmlFiles) {
    const out = resolveProject({
      files,
      entryPath: htmlFile.path,
      autoLink,
      standaloneSingleHtml: true,
    });

    const edges = new Set<string>();
    for (const ref of out.references) {
      if (!ref.resolvedPath) continue;
      const target =
        byPath.get(ref.resolvedPath) || byPathLower.get(ref.resolvedPath.toLowerCase());
      if (target) {
        resolvedAllReferences.add(target.path.toLowerCase());
        if (/\.html?$/i.test(target.path)) {
          edges.add(target.path.toLowerCase());
        }
      }
    }
    adjacency.set(htmlFile.path.toLowerCase(), edges);

    for (const prob of out.problems) {
      if (seenProblemIds.has(prob.id)) continue;
      seenProblemIds.add(prob.id);
      const sourceFile = byPath.get(prob.filePath);
      const quickFix =
        prob.ruleId === 'case-mismatch' && prob.suggestedPath && prob.rawRef
          ? {
              label: `Sửa thành "${computeRelativePath(prob.filePath, prob.suggestedPath)}"`,
              kind: 'replace-path' as const,
              targetPath: prob.suggestedPath,
              replacement: computeRelativePath(prob.filePath, prob.suggestedPath),
              rawRef: prob.rawRef,
            }
          : prob.ruleId === 'missing-file' && prob.suggestedPath
          ? {
              label: `Sửa thành "${computeRelativePath(prob.filePath, prob.suggestedPath)}"`,
              kind: 'replace-path' as const,
              targetPath: prob.suggestedPath,
              replacement: computeRelativePath(prob.filePath, prob.suggestedPath),
              rawRef: prob.rawRef,
            }
          : prob.ruleId === 'missing-file' && prob.targetPath
          ? {
              label: `Tạo tệp "${prob.targetPath}"`,
              kind: 'create-file' as const,
              targetPath: prob.targetPath,
            }
          : undefined;

      issues.push({
        id: prob.id,
        severity: prob.severity,
        category: 'link',
        tab: extToTab(prob.filePath),
        fileId: sourceFile?.id ?? null,
        filePath: prob.filePath,
        line: prob.line,
        col: prob.col,
        message: prob.message,
        ruleId: prob.ruleId,
        suggestion: prob.suggestion,
        quickFix,
      });
    }
  }

  // BFS từ index.html để tìm các trang HTML không đi tới được
  const rootEntry =
    byPath.get(entryPath) ||
    byPathLower.get(entryPath.toLowerCase()) ||
    byPathLower.get('index.html');
  const reachablePages = new Set<string>();
  if (rootEntry) {
    const queue = [rootEntry.path.toLowerCase()];
    reachablePages.add(rootEntry.path.toLowerCase());
    while (queue.length > 0) {
      const curr = queue.shift()!;
      const nexts = adjacency.get(curr);
      if (!nexts) continue;
      for (const n of nexts) {
        if (!reachablePages.has(n)) {
          reachablePages.add(n);
          queue.push(n);
        }
      }
    }
  }

  // Chỉ gợi ý "chưa dùng" khi dự án có hơn 3 tệp (giữ sạch dự án 3-tab cơ bản)
  if (files.length > 3) {
    // Also mark files referenced by autoLink or dynamic string mentions in JS
    const allJsText = files
      .filter((f) => f.kind === 'text' && /\.(?:m?js|cjs)$/i.test(f.path))
      .map((f) => f.content ?? '')
      .join('\n');

    for (const f of files) {
      const lower = f.path.toLowerCase();
      if (rootEntry && lower === rootEntry.path.toLowerCase()) continue;
      if (/\.html?$/i.test(f.path)) {
        if (rootEntry && !reachablePages.has(lower)) {
          issues.push({
            id: `unreachable-${f.path}`,
            severity: 'info',
            category: 'project',
            tab: 'html',
            fileId: f.id,
            filePath: f.path,
            line: 1,
            col: 1,
            ruleId: 'unreachable-page',
            message: `Trang "${f.path}" chưa có liên kết <a> nào dẫn tới từ ${rootEntry.path}.`,
          });
        }
        continue;
      }

      if (autoLink && (lower === 'style.css' || lower === 'script.js' || lower === 'css/style.css' || lower === 'js/main.js')) {
        continue;
      }
      const base = f.path.split('/').pop() || f.path;
      const mentionedInJs = allJsText.includes(f.path) || (base.length >= 4 && allJsText.includes(base));
      if (!resolvedAllReferences.has(lower) && !mentionedInJs) {
        issues.push({
          id: `unused-${f.path}`,
          severity: 'info',
          category: 'project',
          tab: extToTab(f.path),
          fileId: f.id,
          filePath: f.path,
          line: 1,
          col: 1,
          ruleId: 'unused-file',
          message: `Tệp "${f.path}" hiện chưa được tham chiếu từ trang HTML hay CSS nào.`,
        });
      }
    }
  }

  return issues;
}

/**
 * Tạo danh sách đường dẫn tương đối để gợi ý autocomplete trong href="", src="", url(), @import, import "..."
 */
export function getRelativePathCompletions(
  files: ProjectFile[],
  currentFilePath: string,
  filterPrefix = ''
): Array<{ label: string; targetPath: string; detail: string; kind: ProjectFile['kind'] }> {
  const lowerPrefix = filterPrefix.toLowerCase();
  const out: Array<{ label: string; targetPath: string; detail: string; kind: ProjectFile['kind'] }> = [];

  for (const f of files) {
    if (f.path.toLowerCase() === currentFilePath.toLowerCase()) continue;
    const rel = computeRelativePath(currentFilePath, f.path);
    if (lowerPrefix && !rel.toLowerCase().includes(lowerPrefix) && !f.path.toLowerCase().includes(lowerPrefix)) {
      continue;
    }
    const kindLabel =
      f.kind === 'image' ? 'Hình ảnh' : f.kind === 'font' ? 'Phông chữ' : 'Tệp mã';
    out.push({
      label: rel,
      targetPath: f.path,
      detail: kindLabel,
      kind: f.kind,
    });
  }

  out.sort((a, b) => a.label.localeCompare(b.label));
  return out;
}

/**
 * Thay thế 1 đường dẫn sai trên dòng/cột cụ thể bằng chuỗi gợi ý (Quick Fix xác định).
 */
export function applyPathQuickFix(
  content: string,
  line: number,
  rawRef: string,
  replacement: string
): string {
  const lines = content.split('\n');
  const idx = Math.max(0, Math.min(lines.length - 1, line - 1));
  const targetLine = lines[idx];
  const pos = targetLine.indexOf(rawRef);
  if (pos === -1) return content;
  lines[idx] = targetLine.slice(0, pos) + replacement + targetLine.slice(pos + rawRef.length);
  return lines.join('\n');
}

/**
 * Chuẩn hóa chuỗi tiếng Việt bỏ dấu cho tìm kiếm không phân biệt dấu (Ctrl+Shift+F)
 */
export function stripVietnameseDiacritics(input: string): string {
  return (input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}
