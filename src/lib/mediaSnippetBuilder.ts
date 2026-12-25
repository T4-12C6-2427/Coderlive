import { VfsNode } from '../types';
import { computeRelativePath, getExtensionLower } from './projectFileRules';

export type MediaCategory = 'image' | 'gif' | 'audio' | 'video' | 'other';

export const MEDIA_DRAG_MIME = 'application/x-coderlive-media-node';

export interface MediaInsertOptions {
  src: string;
  category: MediaCategory;
  alt?: string;
  width?: string;
  height?: string;
  className?: string;
  lazyLoad?: boolean;
  objectFit?: '' | 'cover' | 'contain' | 'fill' | 'none';
  controls?: boolean;
  autoplay?: boolean;
  loop?: boolean;
  muted?: boolean;
  playsInline?: boolean;
  preload?: '' | 'none' | 'metadata' | 'auto';
  poster?: string;
}

export function getMediaCategory(mime?: string | null, pathOrName?: string | null): MediaCategory {
  const m = (mime || '').toLowerCase();
  const ext = getExtensionLower(pathOrName || '');
  if (m === 'image/gif' || ext === 'gif') return 'gif';
  if (m.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'avif', 'bmp', 'ico', 'svg'].includes(ext)) {
    return 'image';
  }
  if (m.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'opus'].includes(ext)) {
    return 'audio';
  }
  if (m.startsWith('video/') || ['mp4', 'webm', 'mov', 'm4v', 'mkv'].includes(ext)) {
    return 'video';
  }
  return 'other';
}

export function isInsertableMediaFile(node?: Pick<VfsNode, 'type' | 'name' | 'kind' | 'mime'> | null): boolean {
  if (!node || node.type !== 'file') return false;
  if (node.kind === 'font') return false;
  const cat = getMediaCategory(node.mime, node.name);
  return cat !== 'other';
}

export function getMediaCategoryLabelVi(category: MediaCategory): string {
  switch (category) {
    case 'gif':
      return 'GIF';
    case 'image':
      return 'Hình ảnh';
    case 'audio':
      return 'Âm thanh';
    case 'video':
      return 'Video';
    default:
      return 'Tệp nhị phân';
  }
}

export function escapeHtmlAttrValue(val: string): string {
  return String(val || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function getDefaultAltFromFileName(fileName: string): string {
  const base = (fileName || '').split('/').pop() || '';
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  return stem.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Hình ảnh';
}

export function buildRelativeMediaPath(fromFilePath: string | null | undefined, targetFilePath: string): string {
  if (!fromFilePath) return targetFilePath;
  return computeRelativePath(fromFilePath, targetFilePath) || targetFilePath;
}

export function buildMediaHtmlSnippet(opts: MediaInsertOptions): string {
  const safeSrc = escapeHtmlAttrValue(opts.src);
  const cls = opts.className?.trim() ? ` class="${escapeHtmlAttrValue(opts.className.trim())}"` : '';
  const w = opts.width?.trim() ? ` width="${escapeHtmlAttrValue(opts.width.trim())}"` : '';
  const h = opts.height?.trim() ? ` height="${escapeHtmlAttrValue(opts.height.trim())}"` : '';

  if (opts.category === 'image' || opts.category === 'gif') {
    const altVal = escapeHtmlAttrValue(opts.alt ?? getDefaultAltFromFileName(opts.src));
    const loading = opts.lazyLoad ? ' loading="lazy"' : '';
    const style =
      opts.objectFit && opts.objectFit.trim()
        ? ` style="object-fit: ${escapeHtmlAttrValue(opts.objectFit.trim())};"`
        : '';
    return `<img src="${safeSrc}" alt="${altVal}"${w}${h}${cls}${loading}${style} />`;
  }

  if (opts.category === 'audio') {
    const attrs: string[] = [`src="${safeSrc}"`];
    if (opts.controls !== false) attrs.push('controls');
    if (opts.loop) attrs.push('loop');
    if (opts.autoplay) attrs.push('autoplay');
    if (opts.muted) attrs.push('muted');
    if (opts.preload) attrs.push(`preload="${escapeHtmlAttrValue(opts.preload)}"`);
    if (opts.className?.trim()) attrs.push(`class="${escapeHtmlAttrValue(opts.className.trim())}"`);
    return `<audio ${attrs.join(' ')}></audio>`;
  }

  if (opts.category === 'video') {
    const attrs: string[] = [`src="${safeSrc}"`];
    if (opts.controls !== false) attrs.push('controls');
    if (opts.loop) attrs.push('loop');
    if (opts.autoplay) attrs.push('autoplay');
    if (opts.muted) attrs.push('muted');
    if (opts.playsInline !== false) attrs.push('playsinline');
    if (opts.preload) attrs.push(`preload="${escapeHtmlAttrValue(opts.preload)}"`);
    if (opts.poster?.trim()) attrs.push(`poster="${escapeHtmlAttrValue(opts.poster.trim())}"`);
    if (opts.width?.trim()) attrs.push(`width="${escapeHtmlAttrValue(opts.width.trim())}"`);
    if (opts.height?.trim()) attrs.push(`height="${escapeHtmlAttrValue(opts.height.trim())}"`);
    if (opts.className?.trim()) attrs.push(`class="${escapeHtmlAttrValue(opts.className.trim())}"`);
    return `<video ${attrs.join(' ')}></video>`;
  }

  return opts.src;
}

/**
 * Tạo đoạn mã chèn nhanh tùy theo ngôn ngữ của tệp đang mở trong trình soạn thảo.
 */
export function buildQuickMediaSnippet(params: {
  targetFilePath: string;
  targetMime?: string | null;
  activeEditorFilePath?: string | null;
  activeEditorTab?: 'html' | 'css' | 'js';
}): string {
  const relPath = buildRelativeMediaPath(params.activeEditorFilePath, params.targetFilePath);
  const ext = params.activeEditorFilePath ? getExtensionLower(params.activeEditorFilePath) : '';
  const isCss = ext === 'css' || (!ext && params.activeEditorTab === 'css');
  const isJs = ['js', 'mjs', 'cjs', 'json'].includes(ext) || (!ext && params.activeEditorTab === 'js');

  if (isCss) {
    return `url("${relPath}")`;
  }
  if (isJs) {
    return JSON.stringify(relPath);
  }

  const category = getMediaCategory(params.targetMime, params.targetFilePath);
  if (category === 'image' || category === 'gif') {
    return buildMediaHtmlSnippet({
      src: relPath,
      category,
      alt: getDefaultAltFromFileName(params.targetFilePath),
      lazyLoad: category === 'image',
    });
  }
  if (category === 'audio') {
    return buildMediaHtmlSnippet({
      src: relPath,
      category: 'audio',
      controls: true,
      preload: 'metadata',
    });
  }
  if (category === 'video') {
    return buildMediaHtmlSnippet({
      src: relPath,
      category: 'video',
      controls: true,
      playsInline: true,
      preload: 'metadata',
    });
  }
  return relPath;
}
