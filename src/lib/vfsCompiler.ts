import { VfsNode } from '../types';
import { buildRuntimeCaptureScript, CompiledPreviewResult, PreviewSourceMap } from './codeCompiler';
import {
  annotateHtmlSource,
  buildInspectablePreviewDocument,
  escapeClosingScriptTag as escapeClosingScriptTagShared,
  escapeClosingStyleTag,
  getInspectorThemeColors,
  InspectorThemeColors,
} from './domInspectorRuntime';
import {
  findNodeByPath,
  getFileLanguageFromName,
  getNodePath,
  isExternalOrSpecialUrl,
  isHtmlFileName,
  pickPrimaryHtmlFile,
  resolveRelativeVfsPath,
} from './vfsUtils';

export interface VfsMissingReference {
  kind: 'css' | 'js' | 'asset';
  rawRef: string;
  resolvedPath: string | null;
  sourceFilePath: string;
  line: number;
}

export interface CompiledVfsPreviewResult extends CompiledPreviewResult {
  activeHtmlId: string | null;
  activeHtmlPath: string | null;
  missingReferences: VfsMissingReference[];
}

function countLines(text: string): number {
  if (!text) return 0;
  let count = 1;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) count++;
  }
  return count;
}

function getLineNumberAtOffset(text: string, offset: number): number {
  let line = 1;
  const limit = Math.min(offset, text.length);
  for (let i = 0; i < limit; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

function getAttrValue(attrsText: string, attrName: string): string | null {
  const regex = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i');
  const m = attrsText.match(regex);
  if (!m) return null;
  return (m[1] ?? m[2] ?? m[3] ?? '').trim();
}

function removeAttr(attrsText: string, attrName: string): string {
  const regex = new RegExp(`\\s*\\b${attrName}\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s"'>]+)`, 'gi');
  return attrsText.replace(regex, '');
}

function buildSvgDataUri(svgContent: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgContent)}`;
}

function resolveCssFileContent(
  nodes: Record<string, VfsNode>,
  cssFilePath: string,
  cssContent: string,
  visited: Set<string>,
  missingRefs: VfsMissingReference[]
): string {
  if (visited.has(cssFilePath.toLowerCase())) {
    return `/* Đã bỏ qua vòng lặp @import: ${cssFilePath} */`;
  }
  visited.add(cssFilePath.toLowerCase());

  // Resolve @import "..." or @import url("...")
  let processed = cssContent.replace(
    /@import\s+(?:url\(\s*(['"]?)([^'")]+)\1\s*\)|(['"])([^'"]+)\3)\s*([^;]*);/gi,
    (fullMatch, _q1, u1, _q2, u2, media, offset) => {
      const rawRef = (u1 || u2 || '').trim();
      if (!rawRef || isExternalOrSpecialUrl(rawRef)) {
        return fullMatch;
      }
      const targetPath = resolveRelativeVfsPath(cssFilePath, rawRef);
      const targetNode = targetPath ? findNodeByPath(nodes, targetPath, 'file') : null;
      if (!targetNode) {
        missingRefs.push({
          kind: 'css',
          rawRef,
          resolvedPath: targetPath,
          sourceFilePath: cssFilePath,
          line: getLineNumberAtOffset(cssContent, offset),
        });
        return `/* Không tìm thấy CSS @import: ${rawRef} */`;
      }
      const resolvedPath = getNodePath(nodes, targetNode.id);
      const importedCss = resolveCssFileContent(
        nodes,
        resolvedPath,
        targetNode.content || '',
        visited,
        missingRefs
      );
      const mediaStr = (media || '').trim();
      if (mediaStr) {
        return `@media ${mediaStr} {\n${importedCss}\n}`;
      }
      return `/* @import ${resolvedPath} */\n${importedCss}`;
    }
  );

  // Resolve url(...) pointing to internal .svg files
  processed = processed.replace(
    /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi,
    (fullMatch, quote, rawUrl) => {
      const trimmed = (rawUrl || '').trim();
      if (!trimmed || isExternalOrSpecialUrl(trimmed)) return fullMatch;
      const targetPath = resolveRelativeVfsPath(cssFilePath, trimmed);
      const targetNode = targetPath ? findNodeByPath(nodes, targetPath, 'file') : null;
      if (targetNode && getFileLanguageFromName(targetNode.name) === 'svg') {
        const dataUri = buildSvgDataUri(targetNode.content || '');
        const q = quote || '"';
        return `url(${q}${dataUri}${q})`;
      }
      return fullMatch;
    }
  );

  return processed;
}

/**
 * Biên dịch trang HTML đang chọn trong Virtual File System thành tài liệu HTML hoàn chỉnh
 * để hiển thị an toàn bên trong sandboxed iframe (không dùng allow-same-origin).
 */
export function compileVirtualProjectPreview(
  nodes: Record<string, VfsNode>,
  activePreviewHtmlId: string | null,
  channelToken: string,
  options?: {
    fallbackInjectLegacyStyleAndScript?: boolean;
    inspectorColors?: InspectorThemeColors;
  }
): CompiledVfsPreviewResult {
  const emptySourceMap: PreviewSourceMap = {
    ranges: [],
    totalLines: 1,
    htmlLineCount: 0,
    cssLineCount: 0,
    jsLineCount: 0,
  };

  let htmlNode: VfsNode | null =
    activePreviewHtmlId &&
    nodes[activePreviewHtmlId]?.type === 'file' &&
    isHtmlFileName(nodes[activePreviewHtmlId].name)
      ? nodes[activePreviewHtmlId]
      : null;

  if (!htmlNode) {
    htmlNode = pickPrimaryHtmlFile(nodes);
  }

  if (!htmlNode) {
    return {
      srcDoc: '',
      sourceMap: emptySourceMap,
      activeHtmlId: null,
      activeHtmlPath: null,
      missingReferences: [],
    };
  }

  const htmlPath = getNodePath(nodes, htmlNode.id);
  const rawHtml = htmlNode.content || '';
  const missingReferences: VfsMissingReference[] = [];

  const legacyStyleNode =
    options?.fallbackInjectLegacyStyleAndScript && htmlNode.id === 'file_index_html'
      ? nodes['file_style_css']
      : undefined;
  const legacyScriptNode =
    options?.fallbackInjectLegacyStyleAndScript && htmlNode.id === 'file_index_html'
      ? nodes['file_main_js']
      : undefined;
  const hasLegacyCssFallback = Boolean(
    legacyStyleNode?.type === 'file' && (legacyStyleNode.content || '').trim()
  );
  const hasLegacyJsFallback = Boolean(
    legacyScriptNode?.type === 'file' && (legacyScriptNode.content || '').trim()
  );

  if (!rawHtml.trim() && !hasLegacyCssFallback && !hasLegacyJsFallback) {
    return {
      srcDoc: '',
      sourceMap: emptySourceMap,
      activeHtmlId: htmlNode.id,
      activeHtmlPath: htmlPath,
      missingReferences,
    };
  }

  const annotatedInputHtml = annotateHtmlSource(rawHtml);

  // Transform HTML while skipping HTML comments <!-- ... -->
  let outHtml = '';
  let i = 0;
  const len = annotatedInputHtml.length;
  let hasInternalStylesheetLink = false;
  let hasInternalScriptSrc = false;

  while (i < len) {
    const commentStart = annotatedInputHtml.indexOf('<!--', i);
    const nextTagStart = annotatedInputHtml.indexOf('<', i);

    if (nextTagStart === -1) {
      outHtml += annotatedInputHtml.slice(i);
      break;
    }

    if (nextTagStart > i) {
      outHtml += annotatedInputHtml.slice(i, nextTagStart);
      i = nextTagStart;
    }

    if (commentStart === i) {
      const commentEnd = annotatedInputHtml.indexOf('-->', i + 4);
      if (commentEnd === -1) {
        outHtml += annotatedInputHtml.slice(i);
        break;
      }
      outHtml += annotatedInputHtml.slice(i, commentEnd + 3);
      i = commentEnd + 3;
      continue;
    }

    // Match <link ...>
    if (/^<link\b/i.test(annotatedInputHtml.slice(i))) {
      const gtIdx = annotatedInputHtml.indexOf('>', i);
      if (gtIdx === -1) {
        outHtml += annotatedInputHtml.slice(i);
        break;
      }
      const fullTag = annotatedInputHtml.slice(i, gtIdx + 1);
      const attrsText = fullTag.slice(5, fullTag.endsWith('/>') ? -2 : -1);
      const rel = (getAttrValue(attrsText, 'rel') || '').toLowerCase();
      const href = getAttrValue(attrsText, 'href');
      const clSrcAttr = getAttrValue(attrsText, 'data-cl-src');

      if (href && !isExternalOrSpecialUrl(href)) {
        const targetPath = resolveRelativeVfsPath(htmlPath, href);
        const targetNode = targetPath ? findNodeByPath(nodes, targetPath, 'file') : null;

        if (rel.split(/\s+/).includes('stylesheet')) {
          hasInternalStylesheetLink = true;
          if (targetNode) {
            const resolvedCssPath = getNodePath(nodes, targetNode.id);
            const resolvedCss = escapeClosingStyleTag(
              resolveCssFileContent(
                nodes,
                resolvedCssPath,
                targetNode.content || '',
                new Set<string>(),
                missingReferences
              )
            );
            const srcAttrPart = clSrcAttr ? ` data-cl-src="${clSrcAttr}"` : '';
            outHtml += `<style${srcAttrPart} data-vfs-src="${resolvedCssPath.replace(/"/g, '&quot;')}">\n${resolvedCss}\n</style>`;
            i = gtIdx + 1;
            continue;
          } else {
            missingReferences.push({
              kind: 'css',
              rawRef: href,
              resolvedPath: targetPath,
              sourceFilePath: htmlPath,
              line: getLineNumberAtOffset(annotatedInputHtml, i),
            });
            outHtml += `<!-- Không tìm thấy CSS: ${href} -->`;
            i = gtIdx + 1;
            continue;
          }
        } else if (
          rel.split(/\s+/).includes('icon') &&
          targetNode &&
          getFileLanguageFromName(targetNode.name) === 'svg'
        ) {
          const updatedAttrs = attrsText.replace(href, buildSvgDataUri(targetNode.content || ''));
          outHtml += `<link${updatedAttrs}>`;
          i = gtIdx + 1;
          continue;
        }
      }

      outHtml += fullTag;
      i = gtIdx + 1;
      continue;
    }

    // Match <script ... src="...">...</script>
    if (/^<script\b/i.test(annotatedInputHtml.slice(i))) {
      const gtIdx = annotatedInputHtml.indexOf('>', i);
      if (gtIdx === -1) {
        outHtml += annotatedInputHtml.slice(i);
        break;
      }
      const openTag = annotatedInputHtml.slice(i, gtIdx + 1);
      const attrsText = openTag.slice(7, openTag.endsWith('/>') ? -2 : -1);
      const src = getAttrValue(attrsText, 'src');

      if (src && !isExternalOrSpecialUrl(src)) {
        hasInternalScriptSrc = true;
        const closeMatch = annotatedInputHtml.slice(gtIdx + 1).match(/<\/script\s*>/i);
        const closeEnd =
          closeMatch && closeMatch.index !== undefined
            ? gtIdx + 1 + closeMatch.index + closeMatch[0].length
            : gtIdx + 1;

        const targetPath = resolveRelativeVfsPath(htmlPath, src);
        const targetNode = targetPath ? findNodeByPath(nodes, targetPath, 'file') : null;

        if (targetNode) {
          const resolvedJsPath = getNodePath(nodes, targetNode.id);
          const remainingAttrs = removeAttr(attrsText, 'src');
          const jsBody = escapeClosingScriptTagShared(targetNode.content || '');
          outHtml += `<script${remainingAttrs} data-vfs-src="${resolvedJsPath.replace(/"/g, '&quot;')}">\n${jsBody}\n//# sourceURL=vfs:${resolvedJsPath}\n</script>`;
        } else {
          missingReferences.push({
            kind: 'js',
            rawRef: src,
            resolvedPath: targetPath,
            sourceFilePath: htmlPath,
            line: getLineNumberAtOffset(annotatedInputHtml, i),
          });
          outHtml += `<!-- Không tìm thấy JS: ${src} -->`;
        }
        i = closeEnd;
        continue;
      }

      outHtml += openTag;
      i = gtIdx + 1;
      continue;
    }

    // Match <img ... src="..."> or <source ... src="..."> for internal SVG assets
    if (/^<(?:img|source)\b/i.test(annotatedInputHtml.slice(i))) {
      const gtIdx = annotatedInputHtml.indexOf('>', i);
      if (gtIdx === -1) {
        outHtml += annotatedInputHtml.slice(i);
        break;
      }
      const fullTag = annotatedInputHtml.slice(i, gtIdx + 1);
      const tagName = /^<img\b/i.test(fullTag) ? 'img' : 'source';
      const attrsText = fullTag.slice(tagName.length + 1, fullTag.endsWith('/>') ? -2 : -1);
      const src = getAttrValue(attrsText, 'src');

      if (src && !isExternalOrSpecialUrl(src)) {
        const targetPath = resolveRelativeVfsPath(htmlPath, src);
        const targetNode = targetPath ? findNodeByPath(nodes, targetPath, 'file') : null;
        if (targetNode && getFileLanguageFromName(targetNode.name) === 'svg') {
          const dataUri = buildSvgDataUri(targetNode.content || '');
          const updatedTag = fullTag.replace(src, dataUri);
          outHtml += updatedTag;
          i = gtIdx + 1;
          continue;
        }
      }

      outHtml += fullTag;
      i = gtIdx + 1;
      continue;
    }

    outHtml += annotatedInputHtml[i];
    i++;
  }

  let legacyCssTag = '';
  if (hasLegacyCssFallback && !hasInternalStylesheetLink && legacyStyleNode) {
    const resolvedCssPath = getNodePath(nodes, legacyStyleNode.id);
    const resolvedCss = escapeClosingStyleTag(
      resolveCssFileContent(
        nodes,
        resolvedCssPath,
        legacyStyleNode.content || '',
        new Set<string>(),
        missingReferences
      )
    );
    legacyCssTag = `<style data-cl-skip="1" data-vfs-src="${resolvedCssPath.replace(/"/g, '&quot;')}">\n${resolvedCss}\n</style>`;
  }

  let legacyJsTag = '';
  if (hasLegacyJsFallback && !hasInternalScriptSrc && legacyScriptNode) {
    const resolvedJsPath = getNodePath(nodes, legacyScriptNode.id);
    const jsBody = escapeClosingScriptTagShared(legacyScriptNode.content || '');
    legacyJsTag = `<script data-cl-skip="1" data-vfs-src="${resolvedJsPath.replace(/"/g, '&quot;')}">\n${jsBody}\n//# sourceURL=vfs:${resolvedJsPath}\n</script>`;
  }

  const runtimeScript = buildRuntimeCaptureScript(channelToken, {
    currentHtmlPath: htmlPath,
    enableNavigation: true,
  });

  const colors = options?.inspectorColors || getInspectorThemeColors();
  const built = buildInspectablePreviewDocument({
    html: outHtml,
    skipAnnotateHtml: true,
    accent: colors.accent,
    accentSoft: colors.accentSoft,
    onAccent: colors.onAccent,
    title: htmlNode.name,
    headExtra: `${runtimeScript}${legacyCssTag ? `\n${legacyCssTag}` : ''}`,
    bodyEndExtra: legacyJsTag || undefined,
  });

  const htmlLines = countLines(rawHtml);

  return {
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
      htmlLineCount: htmlLines,
      cssLineCount: 0,
      jsLineCount: 0,
    },
    activeHtmlId: htmlNode.id,
    activeHtmlPath: htmlPath,
    missingReferences,
  };
}
