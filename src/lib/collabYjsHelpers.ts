import * as Y from 'yjs';
import { diffLines } from 'diff';
import { ProjectFileKind, VfsNode, VfsNodeType } from '../types';

export const YJS_VFS_MAP_NAME = 'vfsNodes';
export const YJS_VFS_INIT_KEY = '__vfs_initialized__';
export const CANONICAL_HTML_FILE_ID = 'file_index_html';
export const CANONICAL_CSS_FILE_ID = 'file_style_css';
export const CANONICAL_JS_FILE_ID = 'file_main_js';
export const CANONICAL_CSS_DIR_ID = 'dir_css';
export const CANONICAL_JS_DIR_ID = 'dir_js';

export interface SerializedVfsNodeMeta {
  id: string;
  name: string;
  type: VfsNodeType;
  parentId: string | null;
  kind?: ProjectFileKind;
  mime?: string;
  size?: number;
  assetId?: string;
  createdAt: number;
  updatedAt: number;
}

export function getYTextNameForVfsFile(fileId: string): string {
  if (fileId === CANONICAL_HTML_FILE_ID) return 'html';
  if (fileId === CANONICAL_CSS_FILE_ID) return 'css';
  if (fileId === CANONICAL_JS_FILE_ID) return 'js';
  return `vfs_${fileId}`;
}

export function getFileIdForYTextName(textName: string): string | null {
  if (textName === 'html') return CANONICAL_HTML_FILE_ID;
  if (textName === 'css') return CANONICAL_CSS_FILE_ID;
  if (textName === 'js') return CANONICAL_JS_FILE_ID;
  if (textName.startsWith('vfs_') && textName.length > 4) {
    return textName.slice(4);
  }
  return null;
}

export function serializeVfsNodeMeta(node: Omit<VfsNode, 'content' | 'data'>): string {
  const payload: SerializedVfsNodeMeta = {
    id: node.id,
    name: node.name,
    type: node.type,
    parentId: node.parentId ?? null,
    ...(node.kind ? { kind: node.kind } : {}),
    ...(node.mime ? { mime: node.mime } : {}),
    ...(typeof node.size === 'number' ? { size: node.size } : {}),
    ...(node.assetId ? { assetId: node.assetId } : {}),
    createdAt: typeof node.createdAt === 'number' ? node.createdAt : Date.now(),
    updatedAt: typeof node.updatedAt === 'number' ? node.updatedAt : Date.now(),
  };
  return JSON.stringify(payload);
}

export function parseVfsNodeMeta(raw: unknown): Omit<VfsNode, 'content' | 'data'> | null {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<SerializedVfsNodeMeta>;
    if (!parsed || !parsed.id || !parsed.name) return null;
    if (parsed.type !== 'file' && parsed.type !== 'folder') return null;
    return {
      id: String(parsed.id),
      name: String(parsed.name),
      type: parsed.type,
      parentId: parsed.parentId ? String(parsed.parentId) : null,
      ...(parsed.kind ? { kind: parsed.kind } : {}),
      ...(parsed.mime ? { mime: String(parsed.mime) } : {}),
      ...(typeof parsed.size === 'number' ? { size: parsed.size } : {}),
      ...(parsed.assetId ? { assetId: String(parsed.assetId) } : {}),
      createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : Date.now(),
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

/**
 * Chuyển đổi Uint8Array sang chuỗi Base64 an toàn cho trình duyệt và kích thước lớn
 */
export function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Chuyển đổi chuỗi Base64 về Uint8Array
 */
export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Tạo một Y.Doc mới với ba Y.Text chuẩn ("html", "css", "js") và cây VFS tùy chọn
 * rồi mã hóa toàn bộ trạng thái ban đầu thành Base64.
 */
export function encodeInitialCollabState(code: {
  htmlCode: string;
  cssCode: string;
  jsCode: string;
  vfsNodes?: Record<string, VfsNode>;
}): string {
  const doc = new Y.Doc();
  doc.transact(() => {
    const yHtml = doc.getText('html');
    const yCss = doc.getText('css');
    const yJs = doc.getText('js');

    if (code.vfsNodes && Object.keys(code.vfsNodes).length > 0) {
      const yVfsNodes = doc.getMap<string>(YJS_VFS_MAP_NAME);
      yVfsNodes.set(YJS_VFS_INIT_KEY, '1');
      for (const node of Object.values(code.vfsNodes)) {
        yVfsNodes.set(node.id, serializeVfsNodeMeta(node));
        if (node.type === 'file' && node.content) {
          doc.getText(getYTextNameForVfsFile(node.id)).insert(0, node.content);
        }
      }
    } else {
      if (code.htmlCode) yHtml.insert(0, code.htmlCode);
      if (code.cssCode) yCss.insert(0, code.cssCode);
      if (code.jsCode) yJs.insert(0, code.jsCode);
    }
  });
  const encoded = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  return uint8ToBase64(encoded);
}

/**
 * Áp dụng snapshot và danh sách các update chunk để trích xuất mã nguồn hiện tại
 */
export function decodeCollabStateToCode(
  snapshotBase64?: string | null,
  updateChunksBase64: string[] = []
): { htmlCode: string; cssCode: string; jsCode: string } {
  const doc = new Y.Doc();
  try {
    if (snapshotBase64) {
      Y.applyUpdate(doc, base64ToUint8Array(snapshotBase64));
    }
    for (const chunk of updateChunksBase64) {
      if (chunk) {
        Y.applyUpdate(doc, base64ToUint8Array(chunk));
      }
    }
    return {
      htmlCode: doc.getText('html').toString(),
      cssCode: doc.getText('css').toString(),
      jsCode: doc.getText('js').toString(),
    };
  } finally {
    doc.destroy();
  }
}

export interface TextPatch {
  from: number;
  to: number;
  insert: string;
}

/**
 * Tính danh sách các bản vá tối thiểu theo từng đoạn dòng thay đổi (kèm cắt tiền tố/hậu tố chung)
 * để khi định dạng hoặc sửa nhanh cục bộ không làm dịch chuyển con trỏ của đồng đội ở các dòng khác.
 */
export function computeMinimalTextPatches(prevText: string, nextText: string): TextPatch[] {
  if (prevText === nextText) return [];

  const parts = diffLines(prevText, nextText);
  const patches: TextPatch[] = [];
  let prevOffset = 0;

  let i = 0;
  while (i < parts.length) {
    const part = parts[i];
    if (!part.added && !part.removed) {
      prevOffset += part.value.length;
      i++;
      continue;
    }

    const hunkFrom = prevOffset;
    let removedText = '';
    let addedText = '';

    while (i < parts.length && (parts[i].removed || parts[i].added)) {
      if (parts[i].removed) {
        removedText += parts[i].value;
        prevOffset += parts[i].value.length;
      } else if (parts[i].added) {
        addedText += parts[i].value;
      }
      i++;
    }

    let pStart = 0;
    const minLen = Math.min(removedText.length, addedText.length);
    while (pStart < minLen && removedText.charCodeAt(pStart) === addedText.charCodeAt(pStart)) {
      pStart++;
    }

    let rEnd = removedText.length;
    let aEnd = addedText.length;
    while (
      rEnd > pStart &&
      aEnd > pStart &&
      removedText.charCodeAt(rEnd - 1) === addedText.charCodeAt(aEnd - 1)
    ) {
      rEnd--;
      aEnd--;
    }

    const patchFrom = hunkFrom + pStart;
    const patchTo = hunkFrom + rEnd;
    const patchInsert = addedText.slice(pStart, aEnd);

    if (patchFrom !== patchTo || patchInsert.length > 0) {
      patches.push({
        from: patchFrom,
        to: patchTo,
        insert: patchInsert,
      });
    }
  }

  return patches;
}

/**
 * Cập nhật nội dung một Y.Text bằng các bản vá tối thiểu theo dòng bên trong 1 transaction
 * để giữ con trỏ tương đối của cộng tác viên ở các dòng khác luôn ổn định và gộp thành 1 bước hoàn tác.
 */
export function applyStringDiffToYText(
  yText: Y.Text,
  nextText: string,
  origin?: unknown
): void {
  const prevText = yText.toString();
  if (prevText === nextText) return;

  const patches = computeMinimalTextPatches(prevText, nextText);
  if (patches.length === 0) return;

  const sortedDesc = [...patches].sort((a, b) => b.from - a.from);

  const apply = () => {
    for (const patch of sortedDesc) {
      const deleteCount = patch.to - patch.from;
      if (deleteCount > 0) {
        yText.delete(patch.from, deleteCount);
      }
      if (patch.insert.length > 0) {
        yText.insert(patch.from, patch.insert);
      }
    }
  };

  if (yText.doc) {
    yText.doc.transact(apply, origin);
  } else {
    apply();
  }
}


