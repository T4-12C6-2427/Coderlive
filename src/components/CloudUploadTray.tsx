import React, { useSyncExternalStore } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudUpload,
  Pause,
  Play,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  cancelCloudUpload,
  CloudUploadTask,
  dismissCloudUpload,
  getCloudUploadsSnapshot,
  pauseCloudUpload,
  resumeCloudUpload,
  retryCloudUpload,
  subscribeCloudUploads,
} from '../lib/cloudMediaStorage';
import { formatBytesVi } from '../lib/projectFileRules';
import { GoogleDriveConnectButton } from './GoogleDriveConnectButton';

export function useCloudUploads(): CloudUploadTask[] {
  return useSyncExternalStore(
    subscribeCloudUploads,
    getCloudUploadsSnapshot,
    getCloudUploadsSnapshot
  );
}

interface CloudUploadTrayProps {
  compact?: boolean;
  onRetryFailed?: (task: CloudUploadTask) => void;
}

export const CloudUploadTray: React.FC<CloudUploadTrayProps> = ({
  compact = false,
  onRetryFailed,
}) => {
  const tasks = useCloudUploads();
  if (tasks.length === 0) return null;

  return (
    <div
      className={`${
        compact ? 'border-t border-subtle bg-elevated p-2 space-y-1.5' : 'space-y-2'
      }`}
      aria-live="polite"
      aria-label="Tiến trình tải tệp lên Google Drive"
    >
      {tasks.slice(0, compact ? 3 : 8).map((task) => {
        const isActive = task.status === 'uploading' || task.status === 'paused';
        const isDone = task.status === 'done';
        const isError = task.status === 'error' || task.status === 'canceled';

        return (
          <div
            key={task.assetId}
            className="rounded-[var(--radius-sm)] border border-subtle bg-panel px-2.5 py-2 space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                {isDone ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-success flex-shrink-0" strokeWidth={1.75} />
                ) : isError ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-warning flex-shrink-0" strokeWidth={1.75} />
                ) : (
                  <CloudUpload className="w-3.5 h-3.5 text-accent flex-shrink-0" strokeWidth={1.75} />
                )}
                <span className="text-[11px] font-mono font-medium text-primary truncate">
                  {task.name}
                </span>
              </div>

              <div className="flex items-center gap-0.5 flex-shrink-0">
                {task.status === 'uploading' && (
                  <button
                    type="button"
                    onClick={() => pauseCloudUpload(task.assetId)}
                    title="Tạm dừng"
                    aria-label={`Tạm dừng tải lên ${task.name}`}
                    className="p-1 rounded-[var(--radius-xs)] text-secondary hover:text-primary hover:bg-hover cursor-pointer"
                  >
                    <Pause className="w-3 h-3" />
                  </button>
                )}
                {task.status === 'paused' && (
                  <button
                    type="button"
                    onClick={() => resumeCloudUpload(task.assetId)}
                    title="Tiếp tục"
                    aria-label={`Tiếp tục tải lên ${task.name}`}
                    className="p-1 rounded-[var(--radius-xs)] text-accent hover:bg-accent-soft cursor-pointer"
                  >
                    <Play className="w-3 h-3" />
                  </button>
                )}
                {isActive && (
                  <button
                    type="button"
                    onClick={() => cancelCloudUpload(task.assetId)}
                    title="Hủy tải lên"
                    aria-label={`Hủy tải lên ${task.name}`}
                    className="p-1 rounded-[var(--radius-xs)] text-muted hover:text-danger hover:bg-danger-soft cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
                {isError && (
                  <button
                    type="button"
                    onClick={() => {
                      if (onRetryFailed) {
                        onRetryFailed(task);
                      } else {
                        void retryCloudUpload(task.assetId);
                      }
                    }}
                    title="Thử lại"
                    aria-label={`Thử tải lên lại ${task.name}`}
                    className="px-1.5 py-0.5 rounded-[var(--radius-xs)] text-[10px] font-medium text-accent hover:bg-accent-soft flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Thử lại</span>
                  </button>
                )}
                {(isDone || isError) && (
                  <button
                    type="button"
                    onClick={() => dismissCloudUpload(task.assetId)}
                    title="Đóng"
                    aria-label={`Đóng thông báo ${task.name}`}
                    className="p-1 rounded-[var(--radius-xs)] text-muted hover:text-primary hover:bg-hover cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            {isActive && (
              <div className="space-y-1">
                <div className="h-1.5 w-full rounded-full bg-elevated overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-[width] duration-150 ${
                      task.status === 'paused' ? 'bg-warning' : 'bg-accent'
                    }`}
                    style={{ width: `${task.progress}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[10px] text-secondary font-mono tabular-nums">
                  <span>
                    {formatBytesVi(task.bytesTransferred)} / {formatBytesVi(task.totalBytes)}
                  </span>
                  <span>
                    {task.status === 'paused' ? 'Tạm dừng · ' : ''}
                    {task.progress}%
                  </span>
                </div>
              </div>
            )}

            {isDone && (
              <div className="text-[10px] text-success">
                Đã lưu Google Drive · {formatBytesVi(task.totalBytes)}
              </div>
            )}

            {isError && task.error && (
              <div className="space-y-1.5">
                <div className="text-[10px] text-warning leading-snug">
                  {task.error}
                </div>
                {task.errorCode === 'drive/needs-auth' && (
                  <GoogleDriveConnectButton
                    compact
                    label="Kết nối lại Google Drive"
                    onConnected={() => {
                      void retryCloudUpload(task.assetId);
                    }}
                  />
                )}
              </div>
            )}
          </div>
        );
      })}
      {compact && tasks.length > 3 && (
        <div className="text-[10px] text-muted text-center font-mono tabular-nums">
          +{tasks.length - 3} tệp đang trong hàng đợi
        </div>
      )}
    </div>
  );
};
