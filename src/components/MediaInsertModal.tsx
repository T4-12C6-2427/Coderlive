import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  FileAudio,
  FileVideo,
  FolderOpen,
  Image as ImageIcon,
  Plus,
  Upload,
} from 'lucide-react';
import { VfsNode } from '../types';
import { Modal } from './ui/Modal';
import { getNodePath } from '../lib/vfsUtils';
import {
  buildDataUrl,
  classifyFileByName,
  formatBytesVi,
  getCloudBinaryThresholdBytes,
  validateAndCompressImageFile,
} from '../lib/projectFileRules';
import {
  acquireLocalAssetUrl,
  generateLocalAssetId,
  isLocalAssetId,
  saveLocalMediaBlob,
  subscribeLocalMediaChanged,
} from '../lib/localMediaStorage';
import {
  isCloudAssetId,
  isFirebaseStorageDownloadUrl,
  resolveCloudMediaUrl,
} from '../lib/cloudMediaStorage';
import {
  buildMediaHtmlSnippet,
  buildRelativeMediaPath,
  getDefaultAltFromFileName,
  getMediaCategory,
  getMediaCategoryLabelVi,
  isInsertableMediaFile,
  MediaCategory,
} from '../lib/mediaSnippetBuilder';
import { ImportedVfsFileItem } from './FileExplorer';

export interface MediaInsertModalProps {
  isOpen: boolean;
  onClose: () => void;
  nodes: Record<string, VfsNode>;
  initialSelectedNodeId?: string | null;
  activeEditorFilePath?: string | null;
  activeEditorTab?: 'html' | 'css' | 'js';
  projectId?: string;
  userId?: string;
  isCollabMode?: boolean;
  canUseCloudStorage?: boolean;
  missingLocalAssetIds?: Set<string>;
  onInsertSnippet: (snippet: string, targetFilePath?: string) => void;
  onImportFiles?: (
    files: ImportedVfsFileItem[],
    targetParentId: string | null
  ) => { ok: boolean; count: number; error?: string };
  onNoticeToast?: (message: string, variant?: 'info' | 'warning') => void;
}

type MediaFilter = 'all' | 'image' | 'audio' | 'video';

export const MediaInsertModal: React.FC<MediaInsertModalProps> = ({
  isOpen,
  onClose,
  nodes,
  initialSelectedNodeId = null,
  activeEditorFilePath = null,
  activeEditorTab = 'html',
  projectId,
  userId,
  isCollabMode = false,
  canUseCloudStorage = false,
  missingLocalAssetIds,
  onInsertSnippet,
  onImportFiles,
  onNoticeToast,
}) => {
  const [filter, setFilter] = useState<MediaFilter>('all');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(initialSelectedNodeId);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [refreshTick, setRefreshTick] = useState(0);
  const [copied, setCopied] = useState(false);

  // Tùy chỉnh thuộc tính HTML
  const [altText, setAltText] = useState('');
  const [widthVal, setWidthVal] = useState('');
  const [heightVal, setHeightVal] = useState('');
  const [classNameVal, setClassNameVal] = useState('');
  const [lazyLoad, setLazyLoad] = useState(true);
  const [objectFit, setObjectFit] = useState<'' | 'cover' | 'contain' | 'fill' | 'none'>('');
  const [controls, setControls] = useState(true);
  const [loop, setLoop] = useState(false);
  const [autoplay, setAutoplay] = useState(false);
  const [muted, setMuted] = useState(false);
  const [playsInline, setPlaysInline] = useState(true);
  const [preload, setPreload] = useState<'' | 'none' | 'metadata' | 'auto'>('metadata');
  const [posterPath, setPosterPath] = useState('');

  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const relinkInputRef = useRef<HTMLInputElement | null>(null);

  const mediaFiles = useMemo(() => {
    const list: Array<{ node: VfsNode; path: string; category: MediaCategory }> = [];
    for (const node of Object.values(nodes)) {
      if (!isInsertableMediaFile(node)) continue;
      const path = getNodePath(nodes, node.id);
      const category = getMediaCategory(node.mime, node.name);
      list.push({ node, path, category });
    }
    return list.sort((a, b) => a.path.localeCompare(b.path));
  }, [nodes]);

  const imageChoices = useMemo(
    () => mediaFiles.filter((m) => m.category === 'image' || m.category === 'gif'),
    [mediaFiles]
  );

  const filteredMedia = useMemo(() => {
    if (filter === 'all') return mediaFiles;
    if (filter === 'image') {
      return mediaFiles.filter((m) => m.category === 'image' || m.category === 'gif');
    }
    return mediaFiles.filter((m) => m.category === filter);
  }, [mediaFiles, filter]);

  const selectedItem = useMemo(() => {
    if (!selectedNodeId) return filteredMedia[0] || mediaFiles[0] || null;
    return mediaFiles.find((m) => m.node.id === selectedNodeId) || null;
  }, [selectedNodeId, filteredMedia, mediaFiles]);

  // Đồng bộ lựa chọn ban đầu khi mở hộp thoại
  useEffect(() => {
    if (!isOpen) return;
    if (initialSelectedNodeId && nodes[initialSelectedNodeId]) {
      setSelectedNodeId(initialSelectedNodeId);
    } else if (mediaFiles.length > 0) {
      setSelectedNodeId(mediaFiles[0].node.id);
    } else {
      setSelectedNodeId(null);
    }
    setCopied(false);
  }, [isOpen, initialSelectedNodeId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reset thuộc tính mặc định khi đổi tệp media đang chọn
  useEffect(() => {
    if (!selectedItem) return;
    setAltText(getDefaultAltFromFileName(selectedItem.node.name));
    setWidthVal('');
    setHeightVal('');
    setClassNameVal('');
    setLazyLoad(selectedItem.category === 'image');
    setObjectFit('');
    setControls(true);
    setLoop(false);
    setAutoplay(false);
    setMuted(false);
    setPlaysInline(true);
    setPreload('metadata');
    setPosterPath('');
  }, [selectedItem?.node.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Cập nhật preview khi dữ liệu cục bộ thay đổi
  useEffect(() => {
    if (!isOpen) return;
    return subscribeLocalMediaChanged(() => setRefreshTick((t) => t + 1));
  }, [isOpen]);

  useEffect(() => {
    let cancelled = false;
    if (!isOpen || !selectedItem) {
      setPreviewUrl('');
      return;
    }
    const node = selectedItem.node;
    if (isCloudAssetId(node.assetId) && node.assetId) {
      if (isFirebaseStorageDownloadUrl(node.data)) {
        setPreviewUrl(node.data!.trim());
        return;
      }
      void (async () => {
        const localUrl = await acquireLocalAssetUrl(node.assetId!);
        if (!cancelled && localUrl) {
          setPreviewUrl(localUrl);
          return;
        }
        const remoteUrl = await resolveCloudMediaUrl({
          assetId: node.assetId!,
          isCollab: isCollabMode,
          userId,
          projectId,
          inlineDataUrl: node.data,
        });
        if (!cancelled) setPreviewUrl(remoteUrl || '');
      })();
    } else if (isLocalAssetId(node.assetId) && node.assetId) {
      acquireLocalAssetUrl(node.assetId)
        .then((url) => {
          if (!cancelled) setPreviewUrl(url || '');
        })
        .catch(() => {
          if (!cancelled) setPreviewUrl('');
        });
    } else if (node.data) {
      setPreviewUrl(buildDataUrl(node.mime || 'application/octet-stream', node.data, true));
    } else {
      setPreviewUrl('');
    }
    return () => {
      cancelled = true;
    };
  }, [isOpen, selectedItem, refreshTick, projectId, userId, isCollabMode]);

  const editorMode = useMemo<'html' | 'css' | 'js'>(() => {
    const ext = activeEditorFilePath?.split('.').pop()?.toLowerCase() || '';
    if (ext === 'css' || (!ext && activeEditorTab === 'css')) return 'css';
    if (['js', 'mjs', 'cjs', 'json'].includes(ext) || (!ext && activeEditorTab === 'js')) return 'js';
    return 'html';
  }, [activeEditorFilePath, activeEditorTab]);

  const generatedSnippet = useMemo(() => {
    if (!selectedItem) return '';
    const relPath = buildRelativeMediaPath(activeEditorFilePath, selectedItem.path);
    if (editorMode === 'css') {
      return `url("${relPath}")`;
    }
    if (editorMode === 'js') {
      return JSON.stringify(relPath);
    }
    const relPoster = posterPath ? buildRelativeMediaPath(activeEditorFilePath, posterPath) : '';
    return buildMediaHtmlSnippet({
      src: relPath,
      category: selectedItem.category,
      alt: altText,
      width: widthVal,
      height: heightVal,
      className: classNameVal,
      lazyLoad,
      objectFit,
      controls,
      loop,
      autoplay,
      muted,
      playsInline,
      preload,
      poster: relPoster,
    });
  }, [
    selectedItem,
    activeEditorFilePath,
    editorMode,
    altText,
    widthVal,
    heightVal,
    classNameVal,
    lazyLoad,
    objectFit,
    controls,
    loop,
    autoplay,
    muted,
    playsInline,
    preload,
    posterPath,
  ]);

  const handleUploadInsideModal = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0 || !onImportFiles) return;

    const cloudThreshold = getCloudBinaryThresholdBytes(isCollabMode);
    const items: ImportedVfsFileItem[] = [];
    let localCount = 0;

    for (const file of files) {
      const cls = classifyFileByName(file.name);
      const effectiveMime = file.type || cls.mime;
      if (canUseCloudStorage) {
        items.push({
          name: file.name,
          content: '',
          data: '',
          kind: cls.kind === 'text' ? 'other' : cls.kind,
          mime: effectiveMime,
          size: file.size,
          blob: file,
        });
        continue;
      }
      if (cls.kind === 'image' && file.size <= cloudThreshold) {
        const res = await validateAndCompressImageFile(file);
        if (res.ok && res.data && (res.size ?? 0) <= cloudThreshold) {
          items.push({
            name: file.name,
            content: '',
            data: res.data,
            kind: 'image',
            mime: res.mime || effectiveMime,
            size: res.size,
          });
          continue;
        }
      }
      if (file.size <= cloudThreshold && cls.kind !== 'text') {
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = '';
        for (let i = 0; i < bytes.byteLength; i++) {
          binary += String.fromCharCode(bytes[i]);
        }
        items.push({
          name: file.name,
          content: '',
          data: btoa(binary),
          kind: cls.kind,
          mime: effectiveMime,
          size: bytes.byteLength,
        });
        continue;
      }
      const localId = generateLocalAssetId();
      const saveRes = await saveLocalMediaBlob(localId, file, {
        name: file.name,
        mime: effectiveMime,
        projectId,
      });
      if (!saveRes.ok) {
        onNoticeToast?.(saveRes.error || `Không thể lưu ${file.name}`, 'warning');
        continue;
      }
      localCount += 1;
      items.push({
        name: file.name,
        content: '',
        data: '',
        assetId: localId,
        kind: cls.kind === 'text' ? 'other' : cls.kind,
        mime: effectiveMime,
        size: file.size,
      });
    }

    if (items.length > 0) {
      const res = onImportFiles(items, null);
      if (res.ok && localCount > 0) {
        onNoticeToast?.(`Đã lưu cục bộ ${localCount} tệp media lớn trên thiết bị.`, 'info');
      }
      setRefreshTick((t) => t + 1);
    }
  };

  const handleRelinkSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedItem?.node.assetId) return;
    const node = selectedItem.node;
    if (!node.assetId) return;
    const res = await saveLocalMediaBlob(node.assetId, file, {
      name: node.name || file.name,
      mime: file.type || node.mime || 'application/octet-stream',
      projectId,
    });
    if (res.ok) {
      onNoticeToast?.(`Đã liên kết lại "${node.name}".`, 'info');
      setRefreshTick((t) => t + 1);
    } else {
      onNoticeToast?.(res.error || 'Không thể liên kết tệp.', 'warning');
    }
  };

  const handleCopySnippet = async () => {
    if (!generatedSnippet) return;
    try {
      await navigator.clipboard.writeText(generatedSnippet);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onNoticeToast?.('Không thể sao chép tự động.', 'warning');
    }
  };

  const isSelectedLocal = Boolean(selectedItem && isLocalAssetId(selectedItem.node.assetId));
  const isSelectedMissing = Boolean(
    selectedItem?.node.assetId &&
      isSelectedLocal &&
      !previewUrl
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Chèn hình ảnh, GIF, âm thanh & video"
      description={
        activeEditorFilePath
          ? `Tạo đường dẫn tương đối từ ${activeEditorFilePath}`
          : 'Chọn tệp media từ dự án hoặc tải tệp mới từ thiết bị (không giới hạn dung lượng).'
      }
      maxWidth="xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 w-full">
          <div className="flex items-center gap-2">
            {onImportFiles && (
              <>
                <input
                  ref={uploadInputRef}
                  type="file"
                  multiple
                  accept="image/*,audio/*,video/*,.gif,.mp4,.webm,.mov,.m4v,.mkv,.mp3,.wav,.ogg,.m4a,.aac,.flac,.opus"
                  className="hidden"
                  onChange={handleUploadInsideModal}
                />
                <button
                  type="button"
                  onClick={() => uploadInputRef.current?.click()}
                  className="touch-target-h px-3 py-1.5 rounded-[var(--radius-sm)] border border-default bg-panel hover:bg-hover text-xs font-medium text-primary flex items-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Tải media mới</span>
                </button>
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopySnippet}
              disabled={!generatedSnippet}
              className="touch-target-h px-3 py-1.5 rounded-[var(--radius-sm)] border border-default bg-panel hover:bg-hover text-xs font-medium text-secondary hover:text-primary flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-success" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Đã sao chép' : 'Sao chép mã'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (!generatedSnippet || !selectedItem) return;
                onInsertSnippet(generatedSnippet, selectedItem.path);
                onClose();
              }}
              disabled={!generatedSnippet}
              className="touch-target-h px-4 py-1.5 rounded-[var(--radius-sm)] bg-accent text-accent-on hover:bg-[var(--accent-hover)] text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Chèn tại con trỏ</span>
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Filter bar */}
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Lọc loại media">
          {([
            { id: 'all', label: 'Tất cả' },
            { id: 'image', label: 'Ảnh & GIF' },
            { id: 'audio', label: 'Âm thanh' },
            { id: 'video', label: 'Video' },
          ] as Array<{ id: MediaFilter; label: string }>).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={filter === tab.id}
              onClick={() => setFilter(tab.id)}
              className={`touch-target-h px-3 py-1 rounded-[var(--radius-sm)] text-xs font-medium border transition-colors cursor-pointer ${
                filter === tab.id
                  ? 'bg-accent-soft border-accent text-accent font-semibold'
                  : 'bg-panel border-subtle text-secondary hover:text-primary hover:bg-hover'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {mediaFiles.length === 0 ? (
          <div className="p-6 text-center border border-dashed border-default rounded-[var(--radius-md)] bg-panel space-y-2.5">
            <ImageIcon className="w-8 h-8 text-muted mx-auto" strokeWidth={1.5} />
            <p className="text-sm font-semibold text-primary">Chưa có tệp media nào trong dự án</p>
            <p className="text-xs text-secondary max-w-sm mx-auto leading-relaxed">
              Tải lên hình ảnh, GIF, âm thanh hoặc video từ máy tính / điện thoại để xem trước và chèn thẳng vào mã nguồn.
            </p>
            {onImportFiles && (
              <button
                type="button"
                onClick={() => uploadInputRef.current?.click()}
                className="touch-target-h mx-auto px-4 py-2 rounded-[var(--radius-sm)] bg-accent text-accent-on text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                <span>Chọn tệp media đầu tiên</span>
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            {/* Left: File picker list */}
            <div className="md:col-span-5 max-h-60 md:max-h-80 overflow-y-auto space-y-1 pr-1">
              {filteredMedia.length === 0 ? (
                <div className="text-xs text-muted p-4 text-center border border-dashed border-subtle rounded-[var(--radius-sm)]">
                  Không có tệp thuộc nhóm này.
                </div>
              ) : (
                filteredMedia.map(({ node, path, category }) => {
                  const isActive = selectedItem?.node.id === node.id;
                  const isMissing = Boolean(node.assetId && missingLocalAssetIds?.has(node.assetId));
                  const isLocal = isLocalAssetId(node.assetId);
                  const isCloud = isCloudAssetId(node.assetId);
                  return (
                    <button
                      key={node.id}
                      type="button"
                      onClick={() => setSelectedNodeId(node.id)}
                      className={`w-full text-left px-2.5 py-2 rounded-[var(--radius-sm)] border transition-colors flex items-center gap-2 cursor-pointer ${
                        isActive
                          ? 'bg-accent-soft border-accent text-accent'
                          : 'bg-panel border-subtle text-primary hover:bg-hover'
                      }`}
                    >
                      {category === 'audio' ? (
                        <FileAudio className="w-4 h-4 flex-shrink-0" strokeWidth={1.75} />
                      ) : category === 'video' ? (
                        <FileVideo className="w-4 h-4 flex-shrink-0" strokeWidth={1.75} />
                      ) : (
                        <ImageIcon className="w-4 h-4 flex-shrink-0" strokeWidth={1.75} />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-mono font-medium truncate">{path}</div>
                        <div className="text-[10px] text-secondary truncate">
                          {getMediaCategoryLabelVi(category)} · {formatBytesVi(node.size || 0)}
                          {isCloud
                            ? ' · Google Drive'
                            : isLocal
                            ? isMissing
                              ? ' · Thiếu tệp'
                              : ' · Trên máy'
                            : ''}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {/* Right: Preview + Attribute controls */}
            <div className="md:col-span-7 space-y-3 min-w-0">
              {selectedItem && (
                <>
                  {/* Preview box */}
                  <div className="rounded-[var(--radius-md)] border border-subtle bg-panel p-3 flex items-center justify-center min-h-[120px] max-h-[180px] overflow-hidden">
                    {isSelectedMissing ? (
                      <div className="text-center space-y-2">
                        <input
                          ref={relinkInputRef}
                          type="file"
                          accept={
                            selectedItem.category === 'audio'
                              ? 'audio/*'
                              : selectedItem.category === 'video'
                              ? 'video/*'
                              : 'image/*'
                          }
                          className="hidden"
                          onChange={handleRelinkSelected}
                        />
                        <p className="text-xs text-warning font-medium">
                          Chưa có tệp gốc trên thiết bị này.
                        </p>
                        <button
                          type="button"
                          onClick={() => relinkInputRef.current?.click()}
                          className="touch-target-h px-3 py-1.5 rounded-[var(--radius-sm)] bg-accent text-accent-on text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          <span>Chọn lại tệp gốc</span>
                        </button>
                      </div>
                    ) : !previewUrl ? (
                      <span className="text-xs text-muted">Đang tải xem trước...</span>
                    ) : selectedItem.category === 'audio' ? (
                      <audio controls preload="metadata" src={previewUrl} className="w-full" />
                    ) : selectedItem.category === 'video' ? (
                      <video
                        controls
                        playsInline
                        preload="metadata"
                        src={previewUrl}
                        className="max-h-[155px] max-w-full rounded-[var(--radius-xs)]"
                      />
                    ) : (
                      <img
                        src={previewUrl}
                        alt={altText || selectedItem.node.name}
                        className="max-h-[155px] max-w-full object-contain rounded-[var(--radius-xs)]"
                      />
                    )}
                  </div>

                  {/* Attribute inputs (only relevant when inserting HTML) */}
                  {editorMode === 'html' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                      {(selectedItem.category === 'image' || selectedItem.category === 'gif') && (
                        <>
                          <label className="sm:col-span-2 space-y-1">
                            <span className="text-[11px] font-medium text-secondary">Văn bản thay thế (alt)</span>
                            <input
                              type="text"
                              value={altText}
                              onChange={(e) => setAltText(e.target.value)}
                              className="w-full px-2.5 py-1.5 rounded-[var(--radius-sm)] bg-input border border-default text-base sm:text-xs text-primary outline-none focus:border-focus"
                              placeholder="Mô tả ngắn gọn nội dung ảnh"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-secondary">Chiều rộng (width)</span>
                            <input
                              type="text"
                              value={widthVal}
                              onChange={(e) => setWidthVal(e.target.value)}
                              className="w-full px-2.5 py-1.5 rounded-[var(--radius-sm)] bg-input border border-default text-base sm:text-xs text-primary outline-none focus:border-focus"
                              placeholder="vd: 400 hoặc 100%"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-secondary">Chiều cao (height)</span>
                            <input
                              type="text"
                              value={heightVal}
                              onChange={(e) => setHeightVal(e.target.value)}
                              className="w-full px-2.5 py-1.5 rounded-[var(--radius-sm)] bg-input border border-default text-base sm:text-xs text-primary outline-none focus:border-focus"
                              placeholder="vd: auto hoặc 240"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-secondary">Class CSS</span>
                            <input
                              type="text"
                              value={classNameVal}
                              onChange={(e) => setClassNameVal(e.target.value)}
                              className="w-full px-2.5 py-1.5 rounded-[var(--radius-sm)] bg-input border border-default text-base sm:text-xs text-primary outline-none focus:border-focus"
                              placeholder="vd: rounded shadow"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-secondary">Cắt khung (object-fit)</span>
                            <select
                              value={objectFit}
                              onChange={(e) => setObjectFit(e.target.value as typeof objectFit)}
                              className="w-full px-2.5 py-1.5 rounded-[var(--radius-sm)] bg-input border border-default text-base sm:text-xs text-primary outline-none focus:border-focus"
                            >
                              <option value="">Mặc định</option>
                              <option value="cover">cover (lấp đầy khung)</option>
                              <option value="contain">contain (hiển thị trọn)</option>
                              <option value="fill">fill (kéo giãn)</option>
                              <option value="none">none (kích thước gốc)</option>
                            </select>
                          </label>
                          <label className="sm:col-span-2 flex items-center gap-2 cursor-pointer pt-0.5">
                            <input
                              type="checkbox"
                              checked={lazyLoad}
                              onChange={(e) => setLazyLoad(e.target.checked)}
                              className="rounded border-default accent-[var(--accent-base)]"
                            />
                            <span className="text-secondary">Tải trễ (loading=&quot;lazy&quot;)</span>
                          </label>
                        </>
                      )}

                      {(selectedItem.category === 'audio' || selectedItem.category === 'video') && (
                        <>
                          <div className="sm:col-span-2 flex flex-wrap gap-x-4 gap-y-2 pt-0.5">
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input type="checkbox" checked={controls} onChange={(e) => setControls(e.target.checked)} className="accent-[var(--accent-base)]" />
                              <span className="text-secondary">controls</span>
                            </label>
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} className="accent-[var(--accent-base)]" />
                              <span className="text-secondary">loop</span>
                            </label>
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input type="checkbox" checked={autoplay} onChange={(e) => setAutoplay(e.target.checked)} className="accent-[var(--accent-base)]" />
                              <span className="text-secondary">autoplay</span>
                            </label>
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input type="checkbox" checked={muted} onChange={(e) => setMuted(e.target.checked)} className="accent-[var(--accent-base)]" />
                              <span className="text-secondary">muted</span>
                            </label>
                            {selectedItem.category === 'video' && (
                              <label className="flex items-center gap-1.5 cursor-pointer">
                                <input type="checkbox" checked={playsInline} onChange={(e) => setPlaysInline(e.target.checked)} className="accent-[var(--accent-base)]" />
                                <span className="text-secondary">playsinline</span>
                              </label>
                            )}
                          </div>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-secondary">Preload</span>
                            <select
                              value={preload}
                              onChange={(e) => setPreload(e.target.value as typeof preload)}
                              className="w-full px-2.5 py-1.5 rounded-[var(--radius-sm)] bg-input border border-default text-base sm:text-xs text-primary outline-none focus:border-focus"
                            >
                              <option value="metadata">metadata (khuyên dùng)</option>
                              <option value="auto">auto</option>
                              <option value="none">none</option>
                              <option value="">Không đặt</option>
                            </select>
                          </label>
                          <label className="space-y-1">
                            <span className="text-[11px] font-medium text-secondary">Class CSS</span>
                            <input
                              type="text"
                              value={classNameVal}
                              onChange={(e) => setClassNameVal(e.target.value)}
                              className="w-full px-2.5 py-1.5 rounded-[var(--radius-sm)] bg-input border border-default text-base sm:text-xs text-primary outline-none focus:border-focus"
                              placeholder="vd: media-player"
                            />
                          </label>
                          {selectedItem.category === 'video' && (
                            <>
                              <label className="space-y-1">
                                <span className="text-[11px] font-medium text-secondary">Chiều rộng (width)</span>
                                <input
                                  type="text"
                                  value={widthVal}
                                  onChange={(e) => setWidthVal(e.target.value)}
                                  className="w-full px-2.5 py-1.5 rounded-[var(--radius-sm)] bg-input border border-default text-base sm:text-xs text-primary outline-none focus:border-focus"
                                  placeholder="vd: 640"
                                />
                              </label>
                              <label className="space-y-1">
                                <span className="text-[11px] font-medium text-secondary">Chiều cao (height)</span>
                                <input
                                  type="text"
                                  value={heightVal}
                                  onChange={(e) => setHeightVal(e.target.value)}
                                  className="w-full px-2.5 py-1.5 rounded-[var(--radius-sm)] bg-input border border-default text-base sm:text-xs text-primary outline-none focus:border-focus"
                                  placeholder="vd: 360"
                                />
                              </label>
                              {imageChoices.length > 0 && (
                                <label className="sm:col-span-2 space-y-1">
                                  <span className="text-[11px] font-medium text-secondary">Ảnh bìa video (poster)</span>
                                  <select
                                    value={posterPath}
                                    onChange={(e) => setPosterPath(e.target.value)}
                                    className="w-full px-2.5 py-1.5 rounded-[var(--radius-sm)] bg-input border border-default text-base sm:text-xs text-primary outline-none focus:border-focus"
                                  >
                                    <option value="">Không chọn ảnh bìa</option>
                                    {imageChoices.map((img) => (
                                      <option key={img.node.id} value={img.path}>
                                        {img.path}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              )}
                            </>
                          )}
                        </>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-secondary">
                      Tệp đang mở là <span className="font-mono font-semibold">{editorMode.toUpperCase()}</span>, nên ứng dụng sẽ tự động chèn đường dẫn theo đúng cú pháp.
                    </p>
                  )}

                  {/* Snippet preview */}
                  <div className="space-y-1">
                    <span className="text-[11px] font-medium text-secondary">Mã sẽ chèn</span>
                    <pre className="p-2.5 rounded-[var(--radius-sm)] bg-input border border-subtle text-[11px] font-mono text-primary overflow-x-auto whitespace-pre-wrap break-all">
                      <code>{generatedSnippet}</code>
                    </pre>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
