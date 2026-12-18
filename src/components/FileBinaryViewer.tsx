import React, { useEffect, useMemo } from 'react';
import { FileAudio, FileVideo, Image as ImageIcon, Type, FileQuestion, Download } from 'lucide-react';
import { VfsNode } from '../types';
import { base64ToBytes, buildDataUrl, estimateBase64Bytes, formatBytesVi } from '../lib/projectFileRules';

interface FileBinaryViewerProps {
  node: VfsNode;
  filePath: string;
}

export const FileBinaryViewer: React.FC<FileBinaryViewerProps> = ({ node, filePath }) => {
  const kind = node.kind || 'other';
  const mime = node.mime || 'application/octet-stream';
  const sizeBytes =
    typeof node.size === 'number' ? node.size : estimateBase64Bytes(node.data || '');
  const dataUrl = useMemo(() => {
    if (!node.data) return '';
    return buildDataUrl(mime, node.data, true);
  }, [node.data, mime]);

  const fontFamilyName = useMemo(() => {
    const safeId = node.id.replace(/[^a-zA-Z0-9_]/g, '');
    return `cl_preview_font_${safeId}`;
  }, [node.id]);

  useEffect(() => {
    if (kind !== 'font' || !dataUrl || typeof document === 'undefined') return;
    const styleEl = document.createElement('style');
    styleEl.textContent = `@font-face { font-family: "${fontFamilyName}"; src: url("${dataUrl}"); font-display: swap; }`;
    document.head.appendChild(styleEl);
    return () => {
      styleEl.remove();
    };
  }, [kind, dataUrl, fontFamilyName]);

  const handleDownload = () => {
    if (!node.data) return;
    try {
      const bytes = base64ToBytes(node.data);
      const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const blob = new Blob([ab], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = node.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {}
  };

  return (
    <div className="h-full w-full flex flex-col bg-panel text-primary overflow-auto p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 mb-4 border-b border-subtle">
        <div className="flex items-center gap-2.5 min-w-0">
          {kind === 'image' ? (
            <ImageIcon className="w-5 h-5 text-accent flex-shrink-0" strokeWidth={1.75} />
          ) : kind === 'font' ? (
            <Type className="w-5 h-5 text-accent flex-shrink-0" strokeWidth={1.75} />
          ) : mime.startsWith('audio/') ? (
            <FileAudio className="w-5 h-5 text-accent flex-shrink-0" strokeWidth={1.75} />
          ) : mime.startsWith('video/') ? (
            <FileVideo className="w-5 h-5 text-accent flex-shrink-0" strokeWidth={1.75} />
          ) : (
            <FileQuestion className="w-5 h-5 text-muted flex-shrink-0" strokeWidth={1.75} />
          )}
          <div className="min-w-0">
            <div className="text-sm font-mono font-semibold truncate">{filePath}</div>
            <div className="text-[11px] text-secondary">
              {mime} • {formatBytesVi(sizeBytes)} • Chỉ xem
            </div>
          </div>
        </div>
        {node.data && (
          <button
            type="button"
            onClick={handleDownload}
            className="touch-target-h px-3 py-1.5 rounded-[var(--radius-sm)] border border-default bg-elevated hover:bg-hover text-xs font-medium text-primary flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Tải tệp</span>
          </button>
        )}
      </div>

      <div className="flex-1 min-h-0 flex items-center justify-center">
        {!dataUrl ? (
          <div className="text-xs text-muted text-center p-6 border border-dashed border-default rounded-[var(--radius-md)]">
            Không có dữ liệu xem trước cho tệp này.
          </div>
        ) : kind === 'image' ? (
          <div className="max-w-full max-h-full p-4 rounded-[var(--radius-md)] border border-default bg-elevated flex items-center justify-center">
            <img
              src={dataUrl}
              alt={node.name}
              className="max-w-full max-h-[55vh] object-contain rounded-[var(--radius-xs)]"
            />
          </div>
        ) : kind === 'font' ? (
          <div className="w-full max-w-xl p-6 rounded-[var(--radius-md)] border border-default bg-elevated space-y-4">
            <div className="text-[11px] text-secondary">Xem thử phông chữ</div>
            <p
              className="text-3xl leading-snug text-primary break-words"
              style={{ fontFamily: `"${fontFamilyName}", sans-serif` }}
            >
              Xin chào Coderlive! 0123456789
            </p>
            <p
              className="text-base text-secondary break-words"
              style={{ fontFamily: `"${fontFamilyName}", sans-serif` }}
            >
              ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz àáảãạ ăắằẳẵặ âấầẩẫậ đ èéẻẽẹ êếềểễệ
            </p>
          </div>
        ) : mime.startsWith('audio/') ? (
          <div className="p-6 rounded-[var(--radius-md)] border border-default bg-elevated w-full max-w-md space-y-3">
            <div className="text-xs text-secondary">Trình phát âm thanh</div>
            <audio controls src={dataUrl} className="w-full" />
          </div>
        ) : mime.startsWith('video/') ? (
          <div className="p-3 rounded-[var(--radius-md)] border border-default bg-elevated max-w-full">
            <video controls src={dataUrl} className="max-h-[55vh] max-w-full rounded-[var(--radius-xs)]" />
          </div>
        ) : (
          <div className="text-xs text-muted text-center p-6 border border-dashed border-default rounded-[var(--radius-md)]">
            Tệp nhị phân ({mime}) không hỗ trợ chỉnh sửa trực tiếp.
          </div>
        )}
      </div>
    </div>
  );
};
