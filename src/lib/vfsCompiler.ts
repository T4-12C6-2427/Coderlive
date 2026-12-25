import { VfsNode } from '../types';
import { CompiledPreviewResult, PreviewSourceMap } from './codeCompiler';
import { InspectorThemeColors } from './domInspectorRuntime';
import { vfsNodesToProjectFiles } from './projectFileRules';
import { ProjectProblem, ProjectReference, resolveProject } from './resolveProject';
import { getNodePath, isHtmlFileName, pickPrimaryHtmlFile } from './vfsUtils';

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
  fileIndexMap: Record<number, string>;
  includedAssets: string[];
  references: ProjectReference[];
  problems: ProjectProblem[];
  moduleSupportUsed: boolean;
}

/**
 * Biên dịch trang HTML đang chọn trong Virtual File System thông qua engine thuần `resolveProject`.
 * Giữ nguyên chữ ký tương thích ngược cho toàn bộ ứng dụng.
 */
export function compileVirtualProjectPreview(
  nodes: Record<string, VfsNode>,
  activePreviewHtmlId: string | null,
  channelToken: string,
  options?: {
    fallbackInjectLegacyStyleAndScript?: boolean;
    inspectorColors?: InspectorThemeColors;
    assetUrlMap?: Record<string, string>;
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
      fileIndexMap: {},
      includedAssets: [],
      references: [],
      problems: [],
      moduleSupportUsed: false,
    };
  }

  const htmlPath = getNodePath(nodes, htmlNode.id);
  const files = vfsNodesToProjectFiles(nodes);

  // Kiểm tra trường hợp dự án hoàn toàn rỗng (chưa gõ code gì)
  const legacyStyleNode = nodes['file_style_css'];
  const legacyScriptNode = nodes['file_main_js'];
  const autoLink = options?.fallbackInjectLegacyStyleAndScript !== false;
  const hasAnyContent =
    Boolean((htmlNode.content || '').trim()) ||
    (autoLink &&
      htmlPath.toLowerCase() === 'index.html' &&
      (Boolean((legacyStyleNode?.content || '').trim()) ||
        Boolean((legacyScriptNode?.content || '').trim())));

  if (!hasAnyContent) {
    return {
      srcDoc: '',
      sourceMap: emptySourceMap,
      activeHtmlId: htmlNode.id,
      activeHtmlPath: htmlPath,
      missingReferences: [],
      fileIndexMap: {},
      includedAssets: [],
      references: [],
      problems: [],
      moduleSupportUsed: false,
    };
  }

  const resolved = resolveProject({
    files,
    entryPath: htmlPath,
    autoLink,
    channelToken,
    inspectorColors: options?.inspectorColors,
    assetUrlMap: options?.assetUrlMap,
  });

  const missingReferences: VfsMissingReference[] = resolved.problems
    .filter((p) => p.ruleId === 'missing-file' || p.ruleId === 'case-mismatch')
    .map((p) => ({
      kind: /\.css(\?.*|#.*)?$/i.test(p.rawRef || '')
        ? 'css'
        : /\.(?:m?js|cjs)(\?.*|#.*)?$/i.test(p.rawRef || '')
        ? 'js'
        : 'asset',
      rawRef: p.rawRef || '',
      resolvedPath: p.targetPath ?? null,
      sourceFilePath: p.filePath,
      line: p.line,
    }));

  return {
    srcDoc: resolved.srcDoc,
    domNonce: resolved.domNonce,
    sourceMap: resolved.sourceMap,
    activeHtmlId: resolved.activeHtmlId ?? htmlNode.id,
    activeHtmlPath: resolved.activeHtmlPath ?? htmlPath,
    missingReferences,
    fileIndexMap: resolved.fileIndexMap,
    includedAssets: resolved.includedAssets,
    references: resolved.references,
    problems: resolved.problems,
    moduleSupportUsed: resolved.moduleSupportUsed,
  };
}
