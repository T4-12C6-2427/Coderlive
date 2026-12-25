import JSZip from 'jszip';
import { VfsNode } from '../types';
import { base64ToBytes, vfsNodesToProjectFiles } from './projectFileRules';
import { getLocalMediaRecord, isLocalAssetId } from './localMediaStorage';
import {
  isCloudAssetId,
  isFirebaseStorageDownloadUrl,
  isGDriveAssetId,
  resolveCloudMediaBlob,
  resolveCloudMediaUrl,
} from './cloudMediaStorage';
import { resolveProject } from './resolveProject';
import { getNodePath } from './vfsUtils';

function slugifyZipName(title: string): string {
  const cleaned = (title || 'du-an-coderlive')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'du-an-coderlive';
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildReadmeContent(projectTitle: string, entryPath = 'index.html'): string {
  return `Dự án: ${projectTitle || 'Coderlive Project'}
=====================================

Cách mở: mở ${entryPath} bằng trình duyệt web (Chrome, Firefox, Edge, Safari).

Lưu ý:
- Nếu dự án dùng ES Module (<script type="module">) hoặc fetch("data/..."), một số trình duyệt chặn đọc tệp cục bộ (file://). Bạn nên chạy qua Live Server cục bộ (ví dụ: npx serve .) hoặc đăng lên GitHub Pages / Netlify.
- Đưa lên GitHub Pages: đẩy toàn bộ nội dung thư mục này lên repository GitHub, vào Settings -> Pages -> chọn nhánh main (thư mục root) để có đường dẫn web công khai miễn phí.
`;
}

/**
 * Đóng gói toàn bộ cây thư mục & tệp (bao gồm hình ảnh/phông chữ nhị phân) thành tệp .zip
 * kèm README.txt hướng dẫn mở và xuất bản lên GitHub Pages.
 */
export async function exportVfsProjectToZip(
  nodes: Record<string, VfsNode>,
  projectTitle: string,
  options?: {
    entryPath?: string;
    isCollab?: boolean;
    userId?: string;
    projectId?: string;
    onSkippedCloudAsset?: (filePath: string) => void;
  }
): Promise<number> {
  const zip = new JSZip();
  const entries = Object.values(nodes);

  // Giữ nguyên cấu trúc thư mục rỗng
  for (const node of entries) {
    if (node.type === 'folder') {
      const folderPath = getNodePath(nodes, node.id);
      if (folderPath) {
        zip.folder(folderPath);
      }
    }
  }

  let fileCount = 0;
  let hasReadme = false;
  for (const node of entries) {
    if (node.type === 'file') {
      const filePath = getNodePath(nodes, node.id);
      if (!filePath) continue;
      if (filePath.toLowerCase() === 'readme.txt') {
        hasReadme = true;
      }
      if (node.kind && node.kind !== 'text') {
        if (isCloudAssetId(node.assetId) && node.assetId) {
          let blobToWrite: Blob | null = null;
          const localBackup = await getLocalMediaRecord(node.assetId);
          if (localBackup?.blob) {
            blobToWrite = localBackup.blob;
          } else if (isGDriveAssetId(node.assetId)) {
            blobToWrite = await resolveCloudMediaBlob({
              assetId: node.assetId,
              projectId: options?.projectId,
            });
          } else {
            const url = await resolveCloudMediaUrl({
              assetId: node.assetId,
              inlineDataUrl: isFirebaseStorageDownloadUrl(node.data) ? node.data : null,
              isCollab: Boolean(options?.isCollab),
              userId: options?.userId,
              projectId: options?.projectId,
            });
            if (url) {
              try {
                const resp = await fetch(url);
                if (resp.ok) {
                  blobToWrite = await resp.blob();
                }
              } catch {
                // Bỏ qua lỗi CORS nếu tệp legacy không cho tải trực tiếp
              }
            }
          }
          if (blobToWrite) {
            zip.file(filePath, blobToWrite, { binary: true });
            fileCount++;
          } else {
            options?.onSkippedCloudAsset?.(filePath);
          }
          continue;
        }
        if (isLocalAssetId(node.assetId)) {
          const rec = await getLocalMediaRecord(node.assetId!);
          if (rec?.blob) {
            zip.file(filePath, rec.blob, { binary: true });
            fileCount++;
          }
          continue;
        }
        if (node.data && !isFirebaseStorageDownloadUrl(node.data)) {
          zip.file(filePath, base64ToBytes(node.data), { binary: true });
          fileCount++;
        }
      } else {
        zip.file(filePath, node.content ?? '');
        fileCount++;
      }
    }
  }

  if (!hasReadme) {
    zip.file('README.txt', buildReadmeContent(projectTitle, options?.entryPath || 'index.html'));
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  const zipName = `${slugifyZipName(projectTitle)}.zip`;
  triggerBlobDownload(blob, zipName);
  return fileCount;
}

/**
 * Xuất một tệp HTML duy nhất (nhúng toàn bộ CSS/JS/tài nguyên cục bộ bằng data URL)
 */
export function buildSingleFileHtmlExport(
  nodes: Record<string, VfsNode>,
  entryPath = 'index.html',
  autoLink = true
): string {
  const files = vfsNodesToProjectFiles(nodes);
  const resolved = resolveProject({
    files,
    entryPath,
    autoLink,
    standaloneSingleHtml: true,
  });
  return resolved.srcDoc;
}

/**
 * Đóng gói dự án 3 tab (ví dụ chế độ cộng tác hoặc chỉ xem) thành tệp .zip chuẩn
 */
export async function exportTabProjectToZip(
  htmlCode: string,
  cssCode: string,
  jsCode: string,
  projectTitle: string
): Promise<number> {
  const zip = new JSZip();
  let fileCount = 0;

  let finalHtml = htmlCode || '';
  const hasCss = Boolean(cssCode.trim());
  const hasJs = Boolean(jsCode.trim());

  if (!/<html\b|<!doctype/i.test(finalHtml)) {
    const cssTag = hasCss ? '  <link rel="stylesheet" href="css/style.css" />\n' : '';
    const jsTag = hasJs ? '\n  <script src="js/main.js"></script>' : '';
    finalHtml = `<!DOCTYPE html>\n<html lang="vi">\n<head>\n  <meta charset="UTF-8" />\n  <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n  <title>${projectTitle || 'Dự án Coderlive'}</title>\n${cssTag}</head>\n<body>\n${finalHtml}${jsTag}\n</body>\n</html>\n`;
  }

  zip.file('index.html', finalHtml);
  fileCount++;

  if (hasCss) {
    zip.folder('css');
    zip.file('css/style.css', cssCode);
    fileCount++;
  }
  if (hasJs) {
    zip.folder('js');
    zip.file('js/main.js', jsCode);
    fileCount++;
  }
  zip.file('README.txt', buildReadmeContent(projectTitle, 'index.html'));

  const blob = await zip.generateAsync({ type: 'blob' });
  const zipName = `${slugifyZipName(projectTitle)}.zip`;
  triggerBlobDownload(blob, zipName);
  return fileCount;
}
