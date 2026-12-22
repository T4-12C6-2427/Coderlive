import { EditorTab, VfsFileLanguage, VfsNode, VfsNodeType, VfsWorkspaceState } from '../types';

const VFS_STORAGE_PREFIX = 'coderlive_vfs_workspace_v1_';

export function getVfsStorageKey(params: {
  isSharedView: boolean;
  collabProjectId?: string | null;
  projectId?: string | null;
  userId?: string | null;
}): string | null {
  if (params.isSharedView || params.collabProjectId) return null;
  if (params.projectId) {
    return `${VFS_STORAGE_PREFIX}proj_${params.userId || 'guest'}_${params.projectId}`;
  }
  return `${VFS_STORAGE_PREFIX}scratch_${params.userId || 'guest'}`;
}

export function createVfsId(prefix: 'file' | 'dir' = 'file'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function getFileLanguageFromName(fileName: string): VfsFileLanguage {
  const lower = (fileName || '').trim().toLowerCase();
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'html';
  if (lower.endsWith('.css')) return 'css';
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) return 'js';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.svg')) return 'svg';
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'md';
  return 'txt';
}

export function getEditorTabForLanguage(lang: VfsFileLanguage): EditorTab {
  if (lang === 'css') return 'css';
  if (lang === 'js' || lang === 'json') return 'js';
  return 'html';
}

export function isHtmlFileName(fileName: string): boolean {
  const lower = (fileName || '').trim().toLowerCase();
  return lower.endsWith('.html') || lower.endsWith('.htm');
}

export function hasExplicitFileExtension(fileName: string): boolean {
  const cleaned = (fileName || '').trim();
  if (!cleaned || cleaned.endsWith('.')) return false;
  const lastDot = cleaned.lastIndexOf('.');
  return lastDot > 0 && lastDot < cleaned.length - 1;
}

export function getDefaultFileContent(fileName: string): string {
  const lang = getFileLanguageFromName(fileName);
  const title = fileName.replace(/\.[^.]+$/, '') || 'Trang mới';
  switch (lang) {
    case 'html':
      return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
  <link rel="stylesheet" href="css/style.css" />
</head>
<body>
  <main class="container">
    <h1>${title}</h1>
    <p>Chỉnh sửa tệp <code>${fileName}</code> để bắt đầu.</p>
    <p><a href="index.html">Quay về trang chủ</a></p>
  </main>
  <script src="js/main.js"></script>
</body>
</html>
`;
    case 'css':
      return `/* ${fileName} */\n\nbody {\n  font-family: system-ui, -apple-system, sans-serif;\n}\n`;
    case 'js':
      return `// ${fileName}\nconsole.log('Đã nạp tệp ${fileName}');\n`;
    case 'json':
      return `{\n  "name": "${title}"\n}\n`;
    case 'svg':
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="120" height="120">\n  <rect width="120" height="120" rx="20" fill="#4f46e5" />\n  <circle cx="60" cy="60" r="28" fill="#ffffff" />\n</svg>\n`;
    case 'md':
      return `# ${title}\n\nGhi chú cho tệp ${fileName}.\n`;
    default:
      return '';
  }
}

export function validateNodeNameSegment(rawSegment: string): {
  valid: boolean;
  name: string;
  error?: string;
} {
  const name = rawSegment.trim();
  if (!name) {
    return { valid: false, name, error: 'Tên không được để trống.' };
  }
  if (name === '.' || name === '..') {
    return { valid: false, name, error: 'Tên không hợp lệ.' };
  }
  if (/[/\\<>:"|?*\x00-\x1f]/.test(name)) {
    return { valid: false, name, error: 'Tên không được chứa ký tự đặc biệt như / \\ : * ? " < > |.' };
  }
  if (name.length > 80) {
    return { valid: false, name, error: 'Tên quá dài (tối đa 80 ký tự).' };
  }
  return { valid: true, name };
}

export function validateNodeName(
  nodes: Record<string, VfsNode>,
  rawName: string,
  parentId: string | null,
  excludeId?: string
): { valid: boolean; name: string; error?: string } {
  const seg = validateNodeNameSegment(rawName);
  if (!seg.valid) {
    return seg;
  }
  const lower = seg.name.toLowerCase();
  const duplicate = Object.values(nodes).some(
    (n) => n.id !== excludeId && (n.parentId ?? null) === (parentId ?? null) && n.name.toLowerCase() === lower
  );
  if (duplicate) {
    return { valid: false, name: seg.name, error: `"${seg.name}" đã tồn tại trong thư mục này.` };
  }
  return { valid: true, name: seg.name };
}

export function validateNodePathInput(
  nodes: Record<string, VfsNode>,
  rawPath: string,
  baseParentId: string | null
): { valid: boolean; segments: string[]; error?: string } {
  const normalizedRaw = rawPath.replace(/\\/g, '/').trim().replace(/^\/+|\/+$/g, '');
  if (!normalizedRaw) {
    return { valid: false, segments: [], error: 'Tên không được để trống.' };
  }
  const rawSegments = normalizedRaw.split('/').map((s) => s.trim());
  if (rawSegments.some((s) => !s)) {
    return { valid: false, segments: [], error: 'Đường dẫn không hợp lệ (chứa dấu // liên tiếp).' };
  }

  const segments: string[] = [];
  for (const part of rawSegments) {
    const check = validateNodeNameSegment(part);
    if (!check.valid) {
      return { valid: false, segments: [], error: check.error };
    }
    segments.push(check.name);
  }

  let cursorParentId: string | null = baseParentId ?? null;
  for (let i = 0; i < segments.length; i++) {
    const segName = segments[i];
    const lower = segName.toLowerCase();
    const existing = Object.values(nodes).find(
      (n) => (n.parentId ?? null) === cursorParentId && n.name.toLowerCase() === lower
    );
    const isLast = i === segments.length - 1;
    if (isLast) {
      if (existing) {
        return { valid: false, segments, error: `"${segName}" đã tồn tại trong thư mục này.` };
      }
    } else if (existing) {
      if (existing.type !== 'folder') {
        return {
          valid: false,
          segments,
          error: `"${segName}" là một tệp, không thể tạo mục con bên trong.`,
        };
      }
      cursorParentId = existing.id;
    } else {
      cursorParentId = '__new__';
    }
  }

  return { valid: true, segments };
}

export function createNodesAtPath(
  nodes: Record<string, VfsNode>,
  baseParentId: string | null,
  type: VfsNodeType,
  rawPath: string,
  options?: { contentOverride?: string; overwriteExistingFile?: boolean }
):
  | {
      ok: true;
      nodes: Record<string, VfsNode>;
      targetId: string;
      finalName: string;
      expandedFolderIds: Record<string, boolean>;
      replaced?: boolean;
    }
  | { ok: false; error: string } {
  const normalizedRaw = rawPath.replace(/\\/g, '/').trim().replace(/^\/+|\/+$/g, '');
  if (!normalizedRaw) {
    return { ok: false, error: 'Tên không được để trống.' };
  }
  const rawSegments = normalizedRaw.split('/').map((s) => s.trim());
  if (rawSegments.some((s) => !s)) {
    return { ok: false, error: 'Đường dẫn không hợp lệ.' };
  }

  const segments: string[] = [];
  for (const part of rawSegments) {
    const check = validateNodeNameSegment(part);
    if (!check.valid) {
      return { ok: false, error: check.error || 'Tên không hợp lệ.' };
    }
    segments.push(check.name);
  }

  const now = Date.now();
  const nextNodes: Record<string, VfsNode> = { ...nodes };
  const expandedFolderIds: Record<string, boolean> = {};
  let cursorParentId: string | null = baseParentId ?? null;
  if (cursorParentId) {
    expandedFolderIds[cursorParentId] = true;
  }

  for (let i = 0; i < segments.length - 1; i++) {
    const folderName = segments[i];
    const lower = folderName.toLowerCase();
    const existing = Object.values(nextNodes).find(
      (n) => (n.parentId ?? null) === cursorParentId && n.name.toLowerCase() === lower
    );
    if (existing) {
      if (existing.type !== 'folder') {
        return {
          ok: false,
          error: `"${folderName}" là một tệp, không thể tạo thư mục trùng tên.`,
        };
      }
      expandedFolderIds[existing.id] = true;
      cursorParentId = existing.id;
    } else {
      const folderId = createVfsId('dir');
      nextNodes[folderId] = {
        id: folderId,
        name: folderName,
        type: 'folder',
        parentId: cursorParentId,
        createdAt: now,
        updatedAt: now,
      };
      expandedFolderIds[folderId] = true;
      cursorParentId = folderId;
    }
  }

  const finalName = segments[segments.length - 1];
  const finalLower = finalName.toLowerCase();
  const existingFinal = Object.values(nextNodes).find(
    (n) => (n.parentId ?? null) === cursorParentId && n.name.toLowerCase() === finalLower
  );

  if (existingFinal) {
    if (type === 'file' && existingFinal.type === 'file' && options?.overwriteExistingFile) {
      nextNodes[existingFinal.id] = {
        ...existingFinal,
        content: options.contentOverride ?? existingFinal.content ?? '',
        updatedAt: now,
      };
      return {
        ok: true,
        nodes: nextNodes,
        targetId: existingFinal.id,
        finalName,
        expandedFolderIds,
        replaced: true,
      };
    }
    return { ok: false, error: `"${finalName}" đã tồn tại trong thư mục này.` };
  }

  const targetId = createVfsId(type === 'folder' ? 'dir' : 'file');
  nextNodes[targetId] = {
    id: targetId,
    name: finalName,
    type,
    parentId: cursorParentId,
    ...(type === 'file'
      ? { content: options?.contentOverride ?? getDefaultFileContent(finalName) }
      : {}),
    createdAt: now,
    updatedAt: now,
  };
  if (type === 'folder') {
    expandedFolderIds[targetId] = true;
  }

  return {
    ok: true,
    nodes: nextNodes,
    targetId,
    finalName,
    expandedFolderIds,
  };
}

export function getNodePath(nodes: Record<string, VfsNode>, nodeId: string): string {
  const parts: string[] = [];
  let cursor: VfsNode | undefined = nodes[nodeId];
  const visited = new Set<string>();
  while (cursor && !visited.has(cursor.id)) {
    visited.add(cursor.id);
    parts.unshift(cursor.name);
    cursor = cursor.parentId ? nodes[cursor.parentId] : undefined;
  }
  return parts.join('/');
}

export function getChildren(nodes: Record<string, VfsNode>, parentId: string | null): VfsNode[] {
  return Object.values(nodes)
    .filter((n) => (n.parentId ?? null) === (parentId ?? null))
    .sort((a, b) => {
      if (a.type !== b.type) {
        return a.type === 'folder' ? -1 : 1;
      }
      return a.name.localeCompare(b.name, 'vi', { sensitivity: 'base' });
    });
}

export function getFolderDescendantIds(nodes: Record<string, VfsNode>, folderId: string): string[] {
  const result: string[] = [];
  const stack = [folderId];
  const visited = new Set<string>();
  while (stack.length > 0) {
    const currentId = stack.pop()!;
    if (visited.has(currentId)) continue;
    visited.add(currentId);
    for (const node of Object.values(nodes)) {
      if (node.parentId === currentId) {
        result.push(node.id);
        if (node.type === 'folder') {
          stack.push(node.id);
        }
      }
    }
  }
  return result;
}

export function isDescendantOrSelf(
  nodes: Record<string, VfsNode>,
  sourceId: string,
  targetFolderId: string | null
): boolean {
  if (!targetFolderId) return false;
  if (sourceId === targetFolderId) return true;
  let cursor: VfsNode | undefined = nodes[targetFolderId];
  const visited = new Set<string>();
  while (cursor && !visited.has(cursor.id)) {
    if (cursor.id === sourceId) return true;
    visited.add(cursor.id);
    cursor = cursor.parentId ? nodes[cursor.parentId] : undefined;
  }
  return false;
}

export function normalizePosixPath(rawPath: string): string | null {
  const cleaned = rawPath.replace(/\\/g, '/').trim();
  if (!cleaned) return null;
  const parts = cleaned.split('/');
  const resolved: string[] = [];
  for (const seg of parts) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (resolved.length === 0) return null;
      resolved.pop();
    } else {
      resolved.push(seg);
    }
  }
  return resolved.join('/');
}

export function stripQueryAndHash(rawRef: string): { cleanRef: string; hash: string } {
  const hashIdx = rawRef.indexOf('#');
  const hash = hashIdx >= 0 ? rawRef.slice(hashIdx) : '';
  const withoutHash = hashIdx >= 0 ? rawRef.slice(0, hashIdx) : rawRef;
  const queryIdx = withoutHash.indexOf('?');
  const cleanRef = (queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash).trim();
  return { cleanRef, hash };
}

export function isExternalOrSpecialUrl(rawRef: string): boolean {
  const trimmed = (rawRef || '').trim();
  if (!trimmed || trimmed.startsWith('#')) return true;
  if (trimmed.startsWith('//')) return true;
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:/i.test(trimmed);
}

export function resolveRelativeVfsPath(fromFilePath: string, rawRef: string): string | null {
  const { cleanRef: rawClean } = stripQueryAndHash(rawRef);
  let cleanRef = rawClean;
  try {
    cleanRef = decodeURIComponent(rawClean);
  } catch {
    cleanRef = rawClean;
  }
  if (!cleanRef || isExternalOrSpecialUrl(cleanRef)) return null;

  if (cleanRef.startsWith('/')) {
    return normalizePosixPath(cleanRef.slice(1));
  }

  const fromNorm = normalizePosixPath(fromFilePath) || '';
  const lastSlash = fromNorm.lastIndexOf('/');
  const baseDir = lastSlash >= 0 ? fromNorm.slice(0, lastSlash) : '';
  const combined = baseDir ? `${baseDir}/${cleanRef}` : cleanRef;
  return normalizePosixPath(combined);
}

export function findNodeByPath(
  nodes: Record<string, VfsNode>,
  targetPath: string,
  expectedType?: VfsNodeType
): VfsNode | null {
  const norm = normalizePosixPath(targetPath);
  if (!norm) return null;
  const lowerTarget = norm.toLowerCase();
  for (const node of Object.values(nodes)) {
    if (expectedType && node.type !== expectedType) continue;
    if (getNodePath(nodes, node.id).toLowerCase() === lowerTarget) {
      return node;
    }
  }
  return null;
}

export function listAllFiles(nodes: Record<string, VfsNode>): Array<{ node: VfsNode; path: string }> {
  return Object.values(nodes)
    .filter((n) => n.type === 'file')
    .map((node) => ({ node, path: getNodePath(nodes, node.id) }))
    .sort((a, b) => a.path.localeCompare(b.path, 'vi', { sensitivity: 'base' }));
}

export function listHtmlFiles(nodes: Record<string, VfsNode>): Array<{ node: VfsNode; path: string }> {
  return listAllFiles(nodes).filter(({ node }) => isHtmlFileName(node.name));
}

export function listAllFolders(nodes: Record<string, VfsNode>): Array<{ node: VfsNode; path: string }> {
  return Object.values(nodes)
    .filter((n) => n.type === 'folder')
    .map((node) => ({ node, path: getNodePath(nodes, node.id) }))
    .sort((a, b) => a.path.localeCompare(b.path, 'vi', { sensitivity: 'base' }));
}

export function pickPrimaryHtmlFile(nodes: Record<string, VfsNode>): VfsNode | null {
  const htmlFiles = listHtmlFiles(nodes);
  if (htmlFiles.length === 0) return null;
  const exactIndex = htmlFiles.find((f) => f.path.toLowerCase() === 'index.html');
  if (exactIndex) return exactIndex.node;
  const anyIndex = htmlFiles.find((f) => f.node.name.toLowerCase() === 'index.html');
  return anyIndex ? anyIndex.node : htmlFiles[0].node;
}

export function pickPrimaryCssFile(nodes: Record<string, VfsNode>): VfsNode | null {
  const cssFiles = listAllFiles(nodes).filter((f) => getFileLanguageFromName(f.node.name) === 'css');
  if (cssFiles.length === 0) return null;
  const preferred =
    cssFiles.find((f) => f.path.toLowerCase() === 'css/style.css') ||
    cssFiles.find((f) => f.path.toLowerCase() === 'style.css');
  return preferred ? preferred.node : cssFiles[0].node;
}

export function pickPrimaryJsFile(nodes: Record<string, VfsNode>): VfsNode | null {
  const jsFiles = listAllFiles(nodes).filter((f) => getFileLanguageFromName(f.node.name) === 'js');
  if (jsFiles.length === 0) return null;
  const preferred =
    jsFiles.find((f) => f.path.toLowerCase() === 'js/main.js') ||
    jsFiles.find((f) => f.path.toLowerCase() === 'js/app.js') ||
    jsFiles.find((f) => f.path.toLowerCase() === 'script.js') ||
    jsFiles.find((f) => f.path.toLowerCase() === 'main.js');
  return preferred ? preferred.node : jsFiles[0].node;
}

export function extractCanonicalTabCodesFromVfs(workspace: VfsWorkspaceState): {
  htmlCode: string;
  cssCode: string;
  jsCode: string;
} {
  const htmlNode = pickPrimaryHtmlFile(workspace.nodes);
  const cssNode = pickPrimaryCssFile(workspace.nodes);
  const jsNode = pickPrimaryJsFile(workspace.nodes);

  return {
    htmlCode: htmlNode?.content ?? '',
    cssCode: cssNode?.content ?? '',
    jsCode: jsNode?.content ?? '',
  };
}

export function extractLegacyTabCodesFromVfs(workspace: VfsWorkspaceState): {
  htmlCode: string;
  cssCode: string;
  jsCode: string;
} {
  const activeNode = workspace.activeFileId ? workspace.nodes[workspace.activeFileId] : null;
  const htmlNode =
    (activeNode && activeNode.type === 'file' && isHtmlFileName(activeNode.name)
      ? activeNode
      : null) || pickPrimaryHtmlFile(workspace.nodes);
  const cssNode =
    (activeNode && activeNode.type === 'file' && getFileLanguageFromName(activeNode.name) === 'css'
      ? activeNode
      : null) || pickPrimaryCssFile(workspace.nodes);
  const jsNode =
    (activeNode && activeNode.type === 'file' && getFileLanguageFromName(activeNode.name) === 'js'
      ? activeNode
      : null) || pickPrimaryJsFile(workspace.nodes);

  return {
    htmlCode: htmlNode?.content ?? '',
    cssCode: cssNode?.content ?? '',
    jsCode: jsNode?.content ?? '',
  };
}

export function createStarterVfsWorkspace(): VfsWorkspaceState {
  const now = Date.now();
  const cssFolderId = 'dir_css';
  const jsFolderId = 'dir_js';
  const indexHtmlId = 'file_index_html';
  const aboutHtmlId = 'file_about_html';
  const styleCssId = 'file_style_css';
  const mainJsId = 'file_main_js';

  const indexHtml = `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Dự án Web Nhiều Tệp</title>
  <link rel="stylesheet" href="css/style.css" />
</head>
<body>
  <header class="site-header">
    <nav class="nav">
      <a class="brand" href="index.html">Coderlive Web</a>
      <div class="nav-links">
        <a class="active" href="index.html">Trang chủ</a>
        <a href="about.html">Giới thiệu</a>
      </div>
    </nav>
  </header>

  <main class="container">
    <section class="hero">
      <span class="badge">Multi-File Project</span>
      <h1>Xin chào từ Hệ thống tệp ảo!</h1>
      <p>
        Dự án mẫu này liên kết trực tiếp <code>css/style.css</code>,
        <code>js/main.js</code> và hỗ trợ điều hướng sang <code>about.html</code>.
      </p>
      <div class="actions">
        <button id="counterBtn" type="button" class="btn-primary">
          Bấm thử: <span id="counterValue">0</span>
        </button>
        <a href="about.html" class="btn-secondary">Xem trang Giới thiệu →</a>
      </div>
    </section>

    <section class="grid">
      <article class="card">
        <h3>1. Cây thư mục trực quan</h3>
        <p>Tạo thư mục lồng nhau như <code>css/</code>, <code>js/</code>, <code>pages/</code> và đổi tên hoặc di chuyển tệp linh hoạt.</p>
      </article>
      <article class="card">
        <h3>2. Tự động lưu</h3>
        <p>Mọi thư mục và nội dung code được lưu tự động vào <code>localStorage</code> khi tải lại trang.</p>
      </article>
      <article class="card">
        <h3>3. Xuất ZIP & Điều hướng</h3>
        <p>Xuất toàn bộ dự án thành tệp <code>.zip</code> giữ nguyên cấu trúc thư mục.</p>
      </article>
    </section>
  </main>

  <script src="js/main.js"></script>
</body>
</html>
`;

  const aboutHtml = `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Giới thiệu — Dự án Web Nhiều Tệp</title>
  <link rel="stylesheet" href="css/style.css" />
</head>
<body>
  <header class="site-header">
    <nav class="nav">
      <a class="brand" href="index.html">Coderlive Web</a>
      <div class="nav-links">
        <a href="index.html">Trang chủ</a>
        <a class="active" href="about.html">Giới thiệu</a>
      </div>
    </nav>
  </header>

  <main class="container">
    <section class="hero">
      <span class="badge">Trang phụ: about.html</span>
      <h1>Điều hướng nhiều trang HTML</h1>
      <p>
        Bạn vừa chuyển từ <code>index.html</code> sang <code>about.html</code> ngay trong khung xem trước!
        Tệp CSS và JavaScript vẫn được nạp theo đường dẫn tương đối.
      </p>
      <div class="actions">
        <a href="index.html" class="btn-primary">← Quay lại Trang chủ</a>
      </div>
    </section>
  </main>

  <script src="js/main.js"></script>
</body>
</html>
`;

  const styleCss = `* {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
}

body {
  font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  background: linear-gradient(135deg, #0f172a 0%, #1e1b4b 100%);
  color: #f8fafc;
  min-height: 100vh;
  line-height: 1.6;
}

.site-header {
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  background: rgba(15, 23, 42, 0.75);
  backdrop-filter: blur(12px);
}

.nav {
  max-width: 960px;
  margin: 0 auto;
  padding: 14px 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.brand {
  font-weight: 700;
  color: #ffffff;
  text-decoration: none;
  font-size: 1.05rem;
}

.nav-links {
  display: flex;
  gap: 12px;
}

.nav-links a {
  color: #cbd5e1;
  text-decoration: none;
  padding: 6px 12px;
  border-radius: 8px;
  font-size: 0.9rem;
  transition: background 0.2s, color 0.2s;
}

.nav-links a:hover,
.nav-links a.active {
  background: rgba(99, 102, 241, 0.22);
  color: #ffffff;
}

.container {
  max-width: 960px;
  margin: 0 auto;
  padding: 40px 20px;
}

.hero {
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 16px;
  padding: 32px;
  margin-bottom: 24px;
}

.badge {
  display: inline-block;
  font-size: 0.75rem;
  font-weight: 600;
  padding: 4px 10px;
  border-radius: 999px;
  background: rgba(99, 102, 241, 0.25);
  color: #c7d2fe;
  margin-bottom: 12px;
}

.hero h1 {
  font-size: clamp(1.5rem, 3vw, 2.2rem);
  margin-bottom: 10px;
}

.hero p {
  color: #cbd5e1;
  margin-bottom: 20px;
}

code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  background: rgba(15, 23, 42, 0.7);
  padding: 2px 6px;
  border-radius: 5px;
  font-size: 0.88em;
  color: #a5b4fc;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

.btn-primary,
.btn-secondary {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 10px 18px;
  border-radius: 10px;
  font-size: 0.92rem;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
  border: none;
  transition: transform 0.15s, opacity 0.15s;
}

.btn-primary {
  background: #6366f1;
  color: #ffffff;
}

.btn-secondary {
  background: rgba(255, 255, 255, 0.1);
  color: #f8fafc;
  border: 1px solid rgba(255, 255, 255, 0.16);
}

.btn-primary:hover,
.btn-secondary:hover {
  transform: translateY(-1px);
  opacity: 0.95;
}

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 16px;
}

.card {
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 14px;
  padding: 20px;
}

.card h3 {
  font-size: 1rem;
  margin-bottom: 8px;
  color: #e2e8f0;
}

.card p {
  font-size: 0.9rem;
  color: #94a3b8;
}
`;

  const mainJs = `const counterBtn = document.getElementById('counterBtn');
const counterValue = document.getElementById('counterValue');

if (counterBtn && counterValue) {
  let count = 0;
  counterBtn.addEventListener('click', () => {
    count += 1;
    counterValue.textContent = String(count);
    console.log('Đã tăng bộ đếm lên:', count);
  });
}
`;

  const nodes: Record<string, VfsNode> = {
    [cssFolderId]: {
      id: cssFolderId,
      name: 'css',
      type: 'folder',
      parentId: null,
      createdAt: now,
      updatedAt: now,
    },
    [jsFolderId]: {
      id: jsFolderId,
      name: 'js',
      type: 'folder',
      parentId: null,
      createdAt: now,
      updatedAt: now,
    },
    [indexHtmlId]: {
      id: indexHtmlId,
      name: 'index.html',
      type: 'file',
      parentId: null,
      content: indexHtml,
      createdAt: now,
      updatedAt: now,
    },
    [aboutHtmlId]: {
      id: aboutHtmlId,
      name: 'about.html',
      type: 'file',
      parentId: null,
      content: aboutHtml,
      createdAt: now,
      updatedAt: now,
    },
    [styleCssId]: {
      id: styleCssId,
      name: 'style.css',
      type: 'file',
      parentId: cssFolderId,
      content: styleCss,
      createdAt: now,
      updatedAt: now,
    },
    [mainJsId]: {
      id: mainJsId,
      name: 'main.js',
      type: 'file',
      parentId: jsFolderId,
      content: mainJs,
      createdAt: now,
      updatedAt: now,
    },
  };

  return {
    version: 1,
    nodes,
    activeFileId: indexHtmlId,
    openFileIds: [indexHtmlId, styleCssId, mainJsId],
    expandedFolderIds: {
      [cssFolderId]: true,
      [jsFolderId]: true,
    },
    activePreviewHtmlId: indexHtmlId,
    isExplorerOpen: true,
  };
}

function injectLinksIntoHtmlIfNeeded(
  htmlCode: string,
  hasCss: boolean,
  hasJs: boolean
): string {
  let result = htmlCode || '';
  const hasCssLink = /<link\b[^>]*href\s*=\s*["']([^"']+\.css[^"']*)["']/i.test(result);
  const hasJsScript = /<script\b[^>]*src\s*=\s*["']([^"']+\.js[^"']*)["']/i.test(result);

  if (!result.trim() && !hasCss && !hasJs) {
    return '';
  }

  const needsFullDoc = /<html\b|<!doctype\b/i.test(result);
  if (!needsFullDoc) {
    const cssTag = hasCss && !hasCssLink ? '  <link rel="stylesheet" href="css/style.css" />\n' : '';
    const jsTag = hasJs && !hasJsScript ? '\n  <script src="js/main.js"></script>' : '';
    return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Dự án Coderlive</title>
${cssTag}</head>
<body>
${result}${jsTag}
</body>
</html>
`;
  }

  if (hasCss && !hasCssLink) {
    const cssTag = '\n  <link rel="stylesheet" href="css/style.css" />';
    if (/<\/head>/i.test(result)) {
      result = result.replace(/<\/head>/i, `${cssTag}\n</head>`);
    } else if (/<head[^>]*>/i.test(result)) {
      result = result.replace(/<head[^>]*>/i, (m) => `${m}${cssTag}`);
    } else {
      result = `${cssTag}\n${result}`;
    }
  }

  if (hasJs && !hasJsScript) {
    const jsTag = '\n  <script src="js/main.js"></script>';
    if (/<\/body>/i.test(result)) {
      result = result.replace(/<\/body>/i, `${jsTag}\n</body>`);
    } else {
      result = `${result}${jsTag}`;
    }
  }

  return result;
}

export function createVfsFromTabCodes(
  htmlCode: string,
  cssCode = '',
  jsCode = '',
  options?: { isExplorerOpen?: boolean }
): VfsWorkspaceState {
  const now = Date.now();
  const hasHtml = Boolean(htmlCode.trim());
  const hasCss = Boolean(cssCode.trim());
  const hasJs = Boolean(jsCode.trim());

  if (!hasHtml && !hasCss && !hasJs) {
    return {
      version: 1,
      nodes: {
        file_index_html: {
          id: 'file_index_html',
          name: 'index.html',
          type: 'file',
          parentId: null,
          content: '',
          createdAt: now,
          updatedAt: now,
        },
      },
      activeFileId: 'file_index_html',
      openFileIds: ['file_index_html'],
      expandedFolderIds: {},
      activePreviewHtmlId: 'file_index_html',
      isExplorerOpen: options?.isExplorerOpen ?? true,
    };
  }

  const finalHtml = injectLinksIntoHtmlIfNeeded(htmlCode, hasCss, hasJs);
  const indexHtmlId = 'file_index_html';
  const nodes: Record<string, VfsNode> = {
    [indexHtmlId]: {
      id: indexHtmlId,
      name: 'index.html',
      type: 'file',
      parentId: null,
      content: finalHtml,
      createdAt: now,
      updatedAt: now,
    },
  };
  const openFileIds: string[] = [indexHtmlId];
  const expandedFolderIds: Record<string, boolean> = {};

  if (hasCss) {
    const cssFolderId = 'dir_css';
    const styleCssId = 'file_style_css';
    nodes[cssFolderId] = {
      id: cssFolderId,
      name: 'css',
      type: 'folder',
      parentId: null,
      createdAt: now,
      updatedAt: now,
    };
    nodes[styleCssId] = {
      id: styleCssId,
      name: 'style.css',
      type: 'file',
      parentId: cssFolderId,
      content: cssCode,
      createdAt: now,
      updatedAt: now,
    };
    openFileIds.push(styleCssId);
    expandedFolderIds[cssFolderId] = true;
  }

  if (hasJs) {
    const jsFolderId = 'dir_js';
    const mainJsId = 'file_main_js';
    nodes[jsFolderId] = {
      id: jsFolderId,
      name: 'js',
      type: 'folder',
      parentId: null,
      createdAt: now,
      updatedAt: now,
    };
    nodes[mainJsId] = {
      id: mainJsId,
      name: 'main.js',
      type: 'file',
      parentId: jsFolderId,
      content: jsCode,
      createdAt: now,
      updatedAt: now,
    };
    openFileIds.push(mainJsId);
    expandedFolderIds[jsFolderId] = true;
  }

  return {
    version: 1,
    nodes,
    activeFileId: indexHtmlId,
    openFileIds,
    expandedFolderIds,
    activePreviewHtmlId: indexHtmlId,
    isExplorerOpen: options?.isExplorerOpen ?? true,
  };
}

export function sanitizeVfsWorkspace(raw: unknown): VfsWorkspaceState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<VfsWorkspaceState>;
  if (!obj.nodes || typeof obj.nodes !== 'object') return null;

  const nodes: Record<string, VfsNode> = {};
  for (const [id, val] of Object.entries(obj.nodes)) {
    if (!val || typeof val !== 'object') continue;
    const node = val as VfsNode;
    if (!node.id || !node.name || (node.type !== 'file' && node.type !== 'folder')) continue;
    nodes[id] = {
      id: String(node.id),
      name: String(node.name),
      type: node.type,
      parentId: node.parentId ? String(node.parentId) : null,
      ...(node.type === 'file' && node.kind ? { kind: node.kind } : {}),
      ...(node.type === 'file' && typeof node.mime === 'string' ? { mime: node.mime } : {}),
      content: node.type === 'file' ? String(node.content ?? '') : undefined,
      ...(node.type === 'file' && typeof node.data === 'string' ? { data: node.data } : {}),
      ...(node.type === 'file' && typeof node.size === 'number' ? { size: node.size } : {}),
      ...(node.type === 'file' && typeof node.assetId === 'string' ? { assetId: node.assetId } : {}),
      createdAt: typeof node.createdAt === 'number' ? node.createdAt : Date.now(),
      updatedAt: typeof node.updatedAt === 'number' ? node.updatedAt : Date.now(),
    };
  }

  // Ensure parentId refers to an existing folder
  for (const node of Object.values(nodes)) {
    if (node.parentId && (!nodes[node.parentId] || nodes[node.parentId].type !== 'folder')) {
      node.parentId = null;
    }
  }

  const allFiles = listAllFiles(nodes);
  const openFileIds = Array.isArray(obj.openFileIds)
    ? obj.openFileIds.filter((id) => Boolean(nodes[id] && nodes[id].type === 'file'))
    : [];

  let activeFileId =
    obj.activeFileId && nodes[obj.activeFileId]?.type === 'file'
      ? obj.activeFileId
      : openFileIds[0] || allFiles[0]?.node.id || null;

  if (activeFileId && !openFileIds.includes(activeFileId)) {
    openFileIds.unshift(activeFileId);
  }

  const primaryHtml = pickPrimaryHtmlFile(nodes);
  const activePreviewHtmlId =
    obj.activePreviewHtmlId &&
    nodes[obj.activePreviewHtmlId]?.type === 'file' &&
    isHtmlFileName(nodes[obj.activePreviewHtmlId].name)
      ? obj.activePreviewHtmlId
      : primaryHtml?.id || null;

  const expandedFolderIds: Record<string, boolean> = {};
  if (obj.expandedFolderIds && typeof obj.expandedFolderIds === 'object') {
    for (const [fid, expanded] of Object.entries(obj.expandedFolderIds)) {
      if (expanded && nodes[fid]?.type === 'folder') {
        expandedFolderIds[fid] = true;
      }
    }
  }

  return {
    version: 1,
    nodes,
    activeFileId,
    openFileIds,
    expandedFolderIds,
    activePreviewHtmlId,
    isExplorerOpen: typeof obj.isExplorerOpen === 'boolean' ? obj.isExplorerOpen : true,
    ...(typeof obj.entry === 'string' ? { entry: obj.entry } : {}),
    ...(typeof obj.autoLink === 'boolean' ? { autoLink: obj.autoLink } : {}),
  };
}

export function loadVfsWorkspace(storageKey: string | null): VfsWorkspaceState | null {
  if (!storageKey || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    return sanitizeVfsWorkspace(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveVfsWorkspace(storageKey: string | null, state: VfsWorkspaceState): void {
  if (!storageKey || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
  } catch {
    // Ignore localStorage quota errors
  }
}

export function sanitizeVfsNodesMap(rawNodes: unknown): Record<string, VfsNode> | undefined {
  if (!rawNodes || typeof rawNodes !== 'object') return undefined;
  const nodes: Record<string, VfsNode> = {};
  for (const [id, val] of Object.entries(rawNodes as Record<string, unknown>)) {
    if (!val || typeof val !== 'object') continue;
    const node = val as Partial<VfsNode>;
    if (!node.id || !node.name || (node.type !== 'file' && node.type !== 'folder')) continue;
    const cleanNode: VfsNode = {
      id: String(node.id),
      name: String(node.name),
      type: node.type,
      parentId: node.parentId ? String(node.parentId) : null,
      createdAt: typeof node.createdAt === 'number' ? node.createdAt : Date.now(),
      updatedAt: typeof node.updatedAt === 'number' ? node.updatedAt : Date.now(),
    };
    if (node.type === 'file') {
      if (node.kind && ['text', 'image', 'font', 'other'].includes(node.kind)) {
        cleanNode.kind = node.kind;
      }
      if (typeof node.mime === 'string' && node.mime) {
        cleanNode.mime = node.mime;
      }
      if (typeof node.size === 'number' && Number.isFinite(node.size) && node.size >= 0) {
        cleanNode.size = node.size;
      }
      if (typeof node.assetId === 'string' && node.assetId) {
        cleanNode.assetId = node.assetId;
      }
      if (cleanNode.kind && cleanNode.kind !== 'text') {
        cleanNode.data = String(node.data ?? '');
      } else {
        cleanNode.content = String(node.content ?? '');
      }
    }
    nodes[id] = cleanNode;
  }

  if (Object.keys(nodes).length === 0) return undefined;

  for (const node of Object.values(nodes)) {
    if (node.parentId && (!nodes[node.parentId] || nodes[node.parentId].type !== 'folder')) {
      node.parentId = null;
    }
  }

  return nodes;
}

export function getVfsNodesSignature(nodes: Record<string, VfsNode> | undefined | null): string {
  if (!nodes) return 'empty';
  const keys = Object.keys(nodes).sort();
  if (keys.length === 0) return 'empty';
  return JSON.stringify(
    keys.map((key) => {
      const n = nodes[key];
      return [
        n.id,
        n.type,
        n.name,
        n.parentId ?? null,
        n.kind ?? 'text',
        n.type === 'file'
          ? n.kind && n.kind !== 'text'
            ? `bin:${n.size ?? 0}:${(n.data || '').slice(0, 64)}`
            : String(n.content ?? '')
          : null,
      ];
    })
  );
}

export function getMaxVfsNodeUpdatedAt(nodes: Record<string, VfsNode> | undefined | null): number {
  if (!nodes) return 0;
  let max = 0;
  for (const node of Object.values(nodes)) {
    if (typeof node.updatedAt === 'number' && node.updatedAt > max) {
      max = node.updatedAt;
    }
  }
  return max;
}

export function createVfsWorkspaceFromNodes(
  rawNodes: Record<string, VfsNode>,
  options?: { isExplorerOpen?: boolean }
): VfsWorkspaceState {
  const sanitized = sanitizeVfsNodesMap(rawNodes);
  if (!sanitized) {
    return createVfsFromTabCodes('', '', '', options);
  }
  const primaryHtml = pickPrimaryHtmlFile(sanitized);
  const primaryCss = pickPrimaryCssFile(sanitized);
  const primaryJs = pickPrimaryJsFile(sanitized);
  const allFiles = listAllFiles(sanitized);
  const openFileIds: string[] = [];
  for (const candidate of [primaryHtml, primaryCss, primaryJs, allFiles[0]?.node]) {
    if (candidate && !openFileIds.includes(candidate.id)) {
      openFileIds.push(candidate.id);
    }
  }
  const activeFileId = primaryHtml?.id || openFileIds[0] || null;
  const expandedFolderIds: Record<string, boolean> = {};
  for (const fid of openFileIds) {
    let cursor = sanitized[fid]?.parentId;
    const seen = new Set<string>();
    while (cursor && sanitized[cursor]?.type === 'folder' && !seen.has(cursor)) {
      seen.add(cursor);
      expandedFolderIds[cursor] = true;
      cursor = sanitized[cursor].parentId;
    }
  }
  return {
    version: 1,
    nodes: sanitized,
    activeFileId,
    openFileIds,
    expandedFolderIds,
    activePreviewHtmlId: primaryHtml?.id || null,
    isExplorerOpen: options?.isExplorerOpen ?? true,
  };
}

export function isVfsWorkspaceEmpty(workspace: VfsWorkspaceState): boolean {
  const files = listAllFiles(workspace.nodes);
  if (files.length === 0 && Object.keys(workspace.nodes).length === 0) return true;
  return files.every(({ node }) => !(node.content || '').trim());
}
