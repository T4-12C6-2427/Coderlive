import JSZip from 'jszip';
import { VfsNode } from '../types';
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

/**
 * Đóng gói toàn bộ cây thư mục & tệp trong Virtual File System thành tệp .zip
 */
export async function exportVfsProjectToZip(
  nodes: Record<string, VfsNode>,
  projectTitle: string
): Promise<number> {
  const zip = new JSZip();
  const entries = Object.values(nodes);

  // Tạo thư mục trước để giữ nguyên cả thư mục rỗng
  for (const node of entries) {
    if (node.type === 'folder') {
      const folderPath = getNodePath(nodes, node.id);
      if (folderPath) {
        zip.folder(folderPath);
      }
    }
  }

  let fileCount = 0;
  for (const node of entries) {
    if (node.type === 'file') {
      const filePath = getNodePath(nodes, node.id);
      if (filePath) {
        zip.file(filePath, node.content ?? '');
        fileCount++;
      }
    }
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  const zipName = `${slugifyZipName(projectTitle)}.zip`;
  triggerBlobDownload(blob, zipName);
  return fileCount;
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

  const blob = await zip.generateAsync({ type: 'blob' });
  const zipName = `${slugifyZipName(projectTitle)}.zip`;
  triggerBlobDownload(blob, zipName);
  return fileCount;
}
