import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Cloud,
  CloudUpload,
  Copy,
  Download,
  FileAudio,
  FileQuestion,
  FileVideo,
  FolderOpen,
  Image as ImageIcon,
  Pause,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Type,
  X,
} from 'lucide-react';
import { VfsNode } from '../types';
import { base64ToBytes, buildDataUrl, estimateBase64Bytes, formatBytesVi } from '../lib/projectFileRules';
import {
  acquireLocalAssetUrl,
  getLocalMediaRecord,
  isLocalAssetId,
  saveLocalMediaBlob,
  subscribeLocalMediaChanged,
} from '../lib/localMediaStorage';
import {
  cancelCloudUpload,
  isCloudAssetId,
  isFirebaseStorageDownloadUrl,
  isGDriveAssetId,
  pauseCloudUpload,
  resolveCloudMediaUrl,
  resumeCloudUpload,
  retryCloudUpload,
} from '../lib/cloudMediaStorage';
import { useCloudUploads } from './CloudUploadTray';
import { GoogleDriveConnectButton } from './GoogleDriveConnectButton';
import { useAuth } from '../contexts/AuthContext';
import { getMediaCategory, isInsertableMediaFile } from '../lib/mediaSnippetBuilder';

interface FileBinaryViewerProps {
  node: VfsNode;
  filePath: string;
  projectId?: string;
  userId?: string;
  isCollabMode?: boolean;
  isReadOnly?: boolean;
  canSyncToCloud?: boolean;
  onBackToPreview?: () => void;
  onSyncLocalToCloud?: (node: VfsNode, filePath: string) => void;
  onQuickInsert?: (node: VfsNode, filePath: string) => void;
  onOpenInsertModal?: (node: VfsNode, filePath: string) => void;
  onCopyPath?: (filePath: string) => void;
  onNoticeToast?: (message: string, variant?: 'info' | 'warning') => void;
}

function formatDurationVi(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getRelinkAccept(mime: string, fileName: string): string {
  const cat = getMediaCategory(mime, fileName);
  if (cat === 'image' || cat === 'gif') return 'image/*';
  if (cat === 'audio') return 'audio/*';
  if (cat === 'video') return 'video/*';
  return '*/*';
}

export const FileBinaryViewer: React.FC<FileBinaryViewerProps> = ({
  node,
  filePath,
  projectId,
  userId,
  isCollabMode = false,
  isReadOnly = false,
  canSyncToCloud = false,
  onBackToPreview,
  onSyncLocalToCloud,
  onQuickInsert,
  onOpenInsertModal,
  onCopyPath,
  onNoticeToast,
}) => {
  const kind = node.kind || 'other';
  const mime = node.mime || 'application/octet-stream';
  const { isDriveConnected } = useAuth();
  const isCloud = isCloudAssetId(node.assetId);
  const isDrive = isGDriveAssetId(node.assetId);
  const isLocal = isLocalAssetId(node.assetId);
  const category = getMediaCategory(mime, node.name);
  const canInsert = !isReadOnly && isInsertableMediaFile(node);

  const uploads = useCloudUploads();
  const activeUpload = useMemo(
    () =>
      node.assetId
        ? uploads.find(
            (u) => u.assetId === node.assetId || u.pendingAssetId === node.assetId
          ) || null
        : null,
    [uploads, node.assetId]
  );

  const sizeBytes =
    typeof node.size === 'number'
      ? node.size
      : isFirebaseStorageDownloadUrl(node.data)
      ? 0
      : estimateBase64Bytes(node.data || '');

  const [resolvedUrl, setResolvedUrl] = useState<string>('');
  const [isLoadingUrl, setIsLoadingUrl] = useState<boolean>(isLocal || isCloud);
  const [isRelinking, setIsRelinking] = useState<boolean>(false);
  const [mediaDims, setMediaDims] = useState<string>('');
  const [mediaDuration, setMediaDuration] = useState<string>('');
  const [mediaLoadError, setMediaLoadError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const relinkInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setMediaDims('');
    setMediaDuration('');
    setMediaLoadError(null);
  }, [node.id, node.assetId, refreshTick]);

  useEffect(() => {
    if ((!isLocal && !isCloud) || !node.assetId) return;
    return subscribeLocalMediaChanged((changedId) => {
      if (!changedId || changedId === node.assetId) {
        setRefreshTick((t) => t + 1);
      }
    });
  }, [isLocal, isCloud, node.assetId]);

  useEffect(() => {
    let cancelled = false;
    if (!isLocal && !isCloud) {
      setResolvedUrl('');
      setIsLoadingUrl(false);
      return;
    }
    const assetId = node.assetId;
    if (!assetId) {
      setResolvedUrl('');
      setIsLoadingUrl(false);
      return;
    }

    setIsLoadingUrl(true);

    const resolve = async () => {
      if (isCloud) {
        // Ưu tiên URL HTTPS đã lưu trên đám mây, nếu chưa có (đang tải / ngoại tuyến) thì dùng bản đệm cục bộ
        if (activeUpload?.downloadUrl) return activeUpload.downloadUrl;
        if (isFirebaseStorageDownloadUrl(node.data)) return node.data!;
        const localBackupUrl = await acquireLocalAssetUrl(assetId);
        if (localBackupUrl) return localBackupUrl;
        return await resolveCloudMediaUrl({
          assetId,
          inlineDataUrl: node.data,
          isCollab: isCollabMode,
          userId,
          projectId,
        });
      }
      return await acquireLocalAssetUrl(assetId);
    };

    resolve()
      .then((url) => {
        if (!cancelled) {
          setResolvedUrl(url || '');
          setIsLoadingUrl(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setResolvedUrl('');
          setIsLoadingUrl(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    isLocal,
    isCloud,
    node.assetId,
    node.data,
    activeUpload?.downloadUrl,
    isCollabMode,
    userId,
    projectId,
    isDriveConnected,
    refreshTick,
  ]);

  const inlineDataUrl = useMemo(() => {
    if (isLocal || isCloud || !node.data || isFirebaseStorageDownloadUrl(node.data)) return '';
    return buildDataUrl(mime, node.data, true);
  }, [isLocal, isCloud, node.data, mime]);

  const mediaUrl = isLocal || isCloud ? resolvedUrl : inlineDataUrl;

  const fontFamilyName = useMemo(() => {
    const safeId = node.id.replace(/[^a-zA-Z0-9_]/g, '');
    return `cl_preview_font_${safeId}`;
  }, [node.id]);

  useEffect(() => {
    if (kind !== 'font' || !mediaUrl || typeof document === 'undefined') return;
    const styleEl = document.createElement('style');
    styleEl.textContent = `@font-face { font-family: "${fontFamilyName}"; src: url("${mediaUrl}"); font-display: swap; }`;
    document.head.appendChild(styleEl);
    return () => {
      styleEl.remove();
    };
  }, [kind, mediaUrl, fontFamilyName]);

  const handleDownload = async () => {
    try {
      let blob: Blob | null = null;
      if ((isLocal || isCloud) && node.assetId) {
        const record = await getLocalMediaRecord(node.assetId);
        blob = record?.blob || null;
      }
      if (!blob && isCloud && mediaUrl && mediaUrl.startsWith('https://')) {
        try {
          const resp = await fetch(mediaUrl);
          if (resp.ok) blob = await resp.blob();
        } catch {
          // Mở liên kết trực tiếp trong tab hiện tại không khả dụng do iframe policy; hướng dẫn người dùng
          const a = document.createElement('a');
          a.href = mediaUrl;
          a.download = node.name;
          a.rel = 'noopener noreferrer';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          return;
        }
      }
      if (!blob && !isLocal && !isCloud && node.data) {
        const bytes = base64ToBytes(node.data);
        const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        blob = new Blob([ab], { type: mime });
      }
      if (!blob) {
        onNoticeToast?.('Không tìm thấy dữ liệu tệp để tải xuống.', 'warning');
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = node.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      onNoticeToast?.('Không thể tải tệp xuống.', 'warning');
    }
  };

  const handleRelinkFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !node.assetId) return;
    setIsRelinking(true);
    try {
      const res = await saveLocalMediaBlob(node.assetId, file, {
        name: node.name || file.name,
        mime: file.type || mime,
        projectId,
      });
      if (!res.ok) {
        onNoticeToast?.(res.error || 'Không thể lưu tệp gốc trên thiết bị.', 'warning');
      } else if (res.persistedIn === 'memory') {
        onNoticeToast?.('Đã liên kết tạm trong phiên làm việc (trình duyệt hạn chế lưu trữ cục bộ).', 'warning');
      } else {
        onNoticeToast?.(`Đã liên kết lại "${node.name}" thành công.`, 'info');
      }
      setRefreshTick((t) => t + 1);
    } finally {
      setIsRelinking(false);
    }
  };

  const storageStatusLabel = useMemo(() => {
    if (activeUpload?.status === 'uploading') return `Đang tải lên Drive ${activeUpload.progress}%`;
    if (activeUpload?.status === 'paused') return `Tạm dừng tải lên (${activeUpload.progress}%)`;
    if (activeUpload?.status === 'error') return 'Chưa tải lên được Google Drive';
    if (isDrive) {
      if (mediaUrl) return 'Google Drive';
      return isDriveConnected ? 'Đang tải từ Google Drive' : 'Chưa kết nối Google Drive';
    }
    if (isCloud) return mediaUrl ? 'Đã lưu đám mây' : 'Đang tìm trên đám mây';
    if (isLocal) return mediaUrl ? 'Trên máy này' : 'Thiếu tệp cục bộ';
    return 'Đồng bộ dự án';
  }, [activeUpload, isDrive, isDriveConnected, isCloud, isLocal, mediaUrl]);

  const metaParts: string[] = [mime, formatBytesVi(sizeBytes)];
  if (mediaDims) metaParts.push(mediaDims);
  if (mediaDuration) metaParts.push(mediaDuration);
  metaParts.push(storageStatusLabel);

  return (
    <div className="h-full w-full flex flex-col bg-panel text-primary overflow-hidden">
      {(isLocal || isCloud) && node.assetId && (
        <input
          ref={relinkInputRef}
          type="file"
          accept={getRelinkAccept(mime, node.name)}
          className="hidden"
          onChange={handleRelinkFile}
        />
      )}

      {/* Clean Single-Line Header */}
      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 border-b border-subtle bg-elevated flex-shrink-0">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {onBackToPreview && (
            <button
              type="button"
              onClick={onBackToPreview}
              className="touch-target-h px-2.5 py-1.5 rounded-[var(--radius-sm)] border border-default bg-panel hover:bg-hover text-xs font-medium text-primary flex items-center gap-1.5 cursor-pointer whitespace-nowrap flex-shrink-0"
              title="Quay lại xem trước trang web"
            >
              <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>Quay lại trang web</span>
            </button>
          )}
          <div className="flex items-center gap-2 min-w-0">
            {category === 'image' || category === 'gif' || kind === 'image' ? (
              <ImageIcon className="w-4 h-4 text-accent flex-shrink-0" strokeWidth={1.75} />
            ) : kind === 'font' ? (
              <Type className="w-4 h-4 text-accent flex-shrink-0" strokeWidth={1.75} />
            ) : category === 'audio' ? (
              <FileAudio className="w-4 h-4 text-accent flex-shrink-0" strokeWidth={1.75} />
            ) : category === 'video' ? (
              <FileVideo className="w-4 h-4 text-accent flex-shrink-0" strokeWidth={1.75} />
            ) : (
              <FileQuestion className="w-4 h-4 text-muted flex-shrink-0" strokeWidth={1.75} />
            )}
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-mono font-semibold truncate">{filePath}</div>
              <div className="text-[11px] text-secondary truncate font-mono tabular-nums">
                {metaParts.join(' · ')}
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 flex-shrink-0">
          {canInsert && onQuickInsert && (
            <button
              type="button"
              onClick={() => onQuickInsert(node, filePath)}
              className="touch-target-h px-3 py-1.5 rounded-[var(--radius-sm)] bg-accent text-accent-on hover:bg-[var(--accent-hover)] text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Chèn nhanh</span>
            </button>
          )}
          {canInsert && onOpenInsertModal && (
            <button
              type="button"
              onClick={() => onOpenInsertModal(node, filePath)}
              className="touch-target-h px-3 py-1.5 rounded-[var(--radius-sm)] border border-default bg-panel hover:bg-hover text-xs font-medium text-primary flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Tùy chỉnh &amp; chèn</span>
              <span className="sm:hidden">Tùy chỉnh</span>
            </button>
          )}
          {isLocal && mediaUrl && onSyncLocalToCloud && (canSyncToCloud || !isDriveConnected) && (
            <button
              type="button"
              onClick={() => onSyncLocalToCloud(node, filePath)}
              className="touch-target-h px-3 py-1.5 rounded-[var(--radius-sm)] border border-default bg-panel hover:bg-hover text-xs font-medium text-accent flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <CloudUpload className="w-3.5 h-3.5" />
              <span>{isDriveConnected ? 'Lưu lên Google Drive' : 'Kết nối & lưu Drive'}</span>
            </button>
          )}
          {onCopyPath && (
            <button
              type="button"
              onClick={() => onCopyPath(filePath)}
              className="touch-target-h px-2.5 py-1.5 rounded-[var(--radius-sm)] border border-default bg-panel hover:bg-hover text-xs font-medium text-secondary hover:text-primary flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              title="Sao chép đường dẫn tương đối"
            >
              <Copy className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Đường dẫn</span>
            </button>
          )}
          {Boolean(mediaUrl || node.data) && (
            <button
              type="button"
              onClick={() => void handleDownload()}
              className="touch-target-h px-2.5 py-1.5 rounded-[var(--radius-sm)] border border-default bg-panel hover:bg-hover text-xs font-medium text-primary flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              title="Tải tệp xuống máy"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Tải tệp</span>
            </button>
          )}
        </div>
      </div>

      {/* Real-time Cloud Upload Progress Bar */}
      {activeUpload && activeUpload.status !== 'done' && (
        <div className="px-4 py-2.5 border-b border-subtle bg-elevated flex flex-wrap items-center justify-between gap-2 text-xs flex-shrink-0">
          <div className="flex-1 min-w-[200px] space-y-1">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="font-medium text-primary flex items-center gap-1.5">
                {activeUpload.status === 'error' ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-warning" />
                ) : (
                  <CloudUpload className="w-3.5 h-3.5 text-accent" />
                )}
                <span>
                  {activeUpload.status === 'uploading'
                    ? 'Đang tải lên đám mây...'
                    : activeUpload.status === 'paused'
                    ? 'Đã tạm dừng tải lên'
                    : activeUpload.error || 'Tải lên bị gián đoạn'}
                </span>
              </span>
              <span className="font-mono tabular-nums text-secondary">
                {formatBytesVi(activeUpload.bytesTransferred)} / {formatBytesVi(activeUpload.totalBytes)} · {activeUpload.progress}%
              </span>
            </div>
            {(activeUpload.status === 'uploading' || activeUpload.status === 'paused') && (
              <div className="h-1.5 w-full rounded-full bg-panel overflow-hidden">
                <div
                  className={`h-full rounded-full transition-[width] duration-150 ${
                    activeUpload.status === 'paused' ? 'bg-warning' : 'bg-accent'
                  }`}
                  style={{ width: `${activeUpload.progress}%` }}
                />
              </div>
            )}
          </div>
          <div className="flex items-center gap-1.5 flex-shrink-0">
            {activeUpload.status === 'uploading' && (
              <button
                type="button"
                onClick={() => pauseCloudUpload(activeUpload.assetId)}
                className="touch-target-h px-2.5 py-1 rounded-[var(--radius-xs)] border border-default bg-panel hover:bg-hover text-xs text-primary flex items-center gap-1 cursor-pointer"
              >
                <Pause className="w-3.5 h-3.5" />
                <span>Tạm dừng</span>
              </button>
            )}
            {activeUpload.status === 'paused' && (
              <button
                type="button"
                onClick={() => resumeCloudUpload(activeUpload.assetId)}
                className="touch-target-h px-2.5 py-1 rounded-[var(--radius-xs)] bg-accent text-accent-on text-xs font-medium flex items-center gap-1 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Tiếp tục</span>
              </button>
            )}
            {(activeUpload.status === 'uploading' || activeUpload.status === 'paused') && (
              <button
                type="button"
                onClick={() => cancelCloudUpload(activeUpload.assetId)}
                className="touch-target-h px-2 py-1 rounded-[var(--radius-xs)] border border-default bg-panel hover:bg-danger-soft hover:text-danger text-xs text-secondary flex items-center gap-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Hủy</span>
              </button>
            )}
            {(activeUpload.status === 'error' || activeUpload.status === 'canceled') && (
              <button
                type="button"
                onClick={() => void retryCloudUpload(activeUpload.assetId)}
                className="touch-target-h px-3 py-1 rounded-[var(--radius-xs)] bg-accent text-accent-on text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Thử lại</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Media Display Canvas */}
      <div className="flex-1 min-h-0 overflow-auto p-4 sm:p-6 flex items-center justify-center">
        {isLoadingUrl ? (
          <div className="text-xs text-secondary text-center p-6 flex items-center gap-2">
            <Cloud className="w-4 h-4 text-accent animate-pulse" />
            <span>{isDrive ? 'Đang tải tệp từ Google Drive...' : isCloud ? 'Đang tải tệp từ đám mây...' : 'Đang đọc tệp từ thiết bị...'}</span>
          </div>
        ) : !mediaUrl && isCloud ? (
          <div className="max-w-md w-full text-center p-6 border border-dashed border-default rounded-[var(--radius-md)] bg-elevated space-y-3">
            <AlertTriangle className="w-7 h-7 text-warning mx-auto" strokeWidth={1.75} />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-primary">
                {isDrive && !isDriveConnected
                  ? 'Kết nối Google Drive để xem tệp này'
                  : 'Chưa tải được tệp từ Google Drive'}
              </p>
              <p className="text-xs text-secondary leading-relaxed">
                {isDrive && !isDriveConnected
                  ? 'Tệp này được lưu trên Google Drive cá nhân của bạn (miễn phí 15 GB). Hãy kết nối đúng tài khoản Google đã tải tệp lên để tự động tải về và xem trước.'
                  : 'Hãy kiểm tra kết nối mạng và đảm bảo bạn đang kết nối đúng tài khoản Google chứa tệp này. Nếu giữ tệp gốc trên máy, bạn cũng có thể chọn lại.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {isDrive && !isDriveConnected && (
                <GoogleDriveConnectButton
                  onConnected={() => {
                    onNoticeToast?.('Đã kết nối Google Drive, đang tải tệp...', 'info');
                    setRefreshTick((t) => t + 1);
                  }}
                  onError={(msg) => onNoticeToast?.(msg, 'warning')}
                />
              )}
              <button
                type="button"
                onClick={() => setRefreshTick((t) => t + 1)}
                className="touch-target-h px-3.5 py-2 rounded-[var(--radius-sm)] border border-default bg-panel hover:bg-hover text-xs font-medium text-primary inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Thử tải lại</span>
              </button>
              <button
                type="button"
                onClick={() => relinkInputRef.current?.click()}
                disabled={isRelinking}
                className="touch-target-h px-3.5 py-2 rounded-[var(--radius-sm)] border border-default bg-panel hover:bg-hover text-xs font-medium text-primary inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Chọn lại tệp gốc</span>
              </button>
            </div>
          </div>
        ) : !mediaUrl && isLocal ? (
          <div className="max-w-md w-full text-center p-6 border border-dashed border-default rounded-[var(--radius-md)] bg-elevated space-y-3">
            <AlertTriangle className="w-7 h-7 text-warning mx-auto" strokeWidth={1.75} />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-primary">
                Chưa có tệp gốc trên thiết bị này
              </p>
              <p className="text-xs text-secondary leading-relaxed">
                Tệp cũ (<span className="font-mono">{node.name}</span> · {formatBytesVi(sizeBytes)}) chỉ lưu cục bộ trên máy đã tải lên. Chọn lại đúng tệp gốc để xem trước hoặc đồng bộ lên đám mây.
              </p>
            </div>
            <button
              type="button"
              onClick={() => relinkInputRef.current?.click()}
              disabled={isRelinking}
              className="touch-target-h mx-auto px-4 py-2 rounded-[var(--radius-sm)] bg-accent text-accent-on hover:bg-[var(--accent-hover)] text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
            >
              <FolderOpen className="w-4 h-4" />
              <span>{isRelinking ? 'Đang liên kết...' : 'Chọn lại tệp gốc từ thiết bị'}</span>
            </button>
          </div>
        ) : !mediaUrl ? (
          <div className="text-xs text-muted text-center p-6 border border-dashed border-default rounded-[var(--radius-md)]">
            Không có dữ liệu xem trước cho tệp này.
          </div>
        ) : mediaLoadError ? (
          <div className="max-w-md w-full text-center p-6 border border-dashed border-default rounded-[var(--radius-md)] bg-elevated space-y-2">
            <p className="text-sm font-semibold text-primary">Không thể phát hoặc hiển thị tệp</p>
            <p className="text-xs text-secondary leading-relaxed">{mediaLoadError}</p>
          </div>
        ) : category === 'image' || category === 'gif' || kind === 'image' ? (
          <div className="w-full h-full flex items-center justify-center">
            <img
              src={mediaUrl}
              alt={node.name}
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth && img.naturalHeight) {
                  setMediaDims(`${img.naturalWidth}×${img.naturalHeight} px`);
                }
              }}
              onError={() =>
                setMediaLoadError('Trình duyệt không hỗ trợ giải mã định dạng ảnh này.')
              }
              className="max-w-full max-h-full object-contain rounded-[var(--radius-sm)]"
            />
          </div>
        ) : kind === 'font' ? (
          <div className="w-full max-w-2xl p-6 rounded-[var(--radius-md)] border border-default bg-elevated space-y-4">
            <div className="text-[11px] text-secondary">Xem thử phông chữ</div>
            <p
              className="text-4xl leading-snug text-primary break-words"
              style={{ fontFamily: `"${fontFamilyName}", sans-serif` }}
            >
              Xin chào Coderlive! 0123456789
            </p>
            <p
              className="text-lg text-secondary break-words"
              style={{ fontFamily: `"${fontFamilyName}", sans-serif` }}
            >
              ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz àáảãạ ăắằẳẵặ âấầẩẫậ đ èéẻẽẹ êếềểễệ
            </p>
          </div>
        ) : category === 'audio' ? (
          <div className="p-6 sm:p-8 rounded-[var(--radius-md)] border border-default bg-elevated w-full max-w-lg space-y-4">
            <div className="flex items-center gap-3">
              <FileAudio className="w-8 h-8 text-accent flex-shrink-0" strokeWidth={1.5} />
              <div className="min-w-0">
                <div className="text-sm font-semibold text-primary truncate">{node.name}</div>
                <div className="text-xs text-secondary font-mono">
                  {mime} · {formatBytesVi(sizeBytes)}
                  {mediaDuration ? ` · ${mediaDuration}` : ''}
                </div>
              </div>
            </div>
            <audio
              controls
              preload="metadata"
              src={mediaUrl}
              onLoadedMetadata={(e) => {
                const d = formatDurationVi(e.currentTarget.duration);
                if (d) setMediaDuration(d);
              }}
              onError={() =>
                setMediaLoadError('Trình duyệt không hỗ trợ codec âm thanh này. Hãy thử MP3, WAV, OGG hoặc M4A.')
              }
              className="w-full"
            />
          </div>
        ) : category === 'video' ? (
          <div className="w-full h-full flex items-center justify-center">
            <video
              controls
              playsInline
              preload="metadata"
              src={mediaUrl}
              onLoadedMetadata={(e) => {
                const el = e.currentTarget;
                if (el.videoWidth && el.videoHeight) {
                  setMediaDims(`${el.videoWidth}×${el.videoHeight} px`);
                }
                const d = formatDurationVi(el.duration);
                if (d) setMediaDuration(d);
              }}
              onError={() =>
                setMediaLoadError('Trình duyệt không hỗ trợ codec video này (ví dụ MKV/HEVC). Hãy thử MP4 (H.264) hoặc WebM.')
              }
              className="max-w-full max-h-full rounded-[var(--radius-sm)] bg-panel"
            />
          </div>
        ) : (
          <div className="text-xs text-muted text-center p-6 border border-dashed border-default rounded-[var(--radius-md)]">
            Tệp nhị phân ({mime}) không hỗ trợ xem trước trực tiếp.
          </div>
        )}
      </div>
    </div>
  );
};
