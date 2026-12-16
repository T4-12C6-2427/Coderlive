import React, { useEffect, useState } from 'react';
import { History, Trash2, AlertCircle, CheckCircle2 } from 'lucide-react';
import { Switch } from './ui/Controls';
import { useTheme } from '../contexts/ThemeContext';
import {
  clearAllTimelines,
  isTimelineStorageSessionOnly,
  subscribeTimelineStorageStatus,
} from '../lib/replay/timelineStorage';

export interface ReplayHistorySettingsCardProps {
  className?: string;
}

export const ReplayHistorySettingsCard: React.FC<ReplayHistorySettingsCardProps> = ({
  className = '',
}) => {
  const { settings, updateSettings } = useTheme();
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [clearedNotice, setClearedNotice] = useState<string | null>(null);
  const [isSessionOnly, setIsSessionOnly] = useState<boolean>(() =>
    isTimelineStorageSessionOnly()
  );

  useEffect(() => {
    setIsSessionOnly(isTimelineStorageSessionOnly());
    return subscribeTimelineStorageStatus(setIsSessionOnly);
  }, []);

  const isEnabled = settings.recordTypingHistory !== false;

  const handleClearAll = async () => {
    if (isClearing) return;
    setIsClearing(true);
    setClearedNotice(null);
    try {
      await clearAllTimelines();
      setConfirmClearAll(false);
      setClearedNotice('Đã xóa toàn bộ lịch sử gõ code cục bộ trên thiết bị này.');
    } finally {
      setIsClearing(false);
    }
  };

  return (
    <div
      className={`p-3.5 bg-panel border border-default rounded-[var(--radius-sm)] space-y-3 ${className}`}
    >
      <div className="flex items-center gap-2">
        <History className="w-4 h-4 text-accent flex-shrink-0" />
        <span className="text-xs font-semibold text-primary">Xem lại quá trình gõ code</span>
      </div>

      <Switch
        checked={isEnabled}
        onChange={(checked) => {
          setClearedNotice(null);
          updateSettings({ recordTypingHistory: checked });
        }}
        label="Ghi lại quá trình gõ code"
        description="Chỉ lưu trên thiết bị này. Mọi thứ bạn gõ hoặc dán đều được ghi lại, kể cả nội dung nhạy cảm."
      />

      {isSessionOnly && (
        <div className="p-2.5 rounded-[var(--radius-sm)] bg-elevated border border-default flex items-start gap-2 text-[11px] text-secondary">
          <AlertCircle className="w-3.5 h-3.5 text-accent flex-shrink-0 mt-0.5" />
          <span className="leading-snug">Lịch sử chỉ được lưu trong phiên này</span>
        </div>
      )}

      <div className="p-2.5 rounded-[var(--radius-sm)] bg-elevated border border-default text-[11px] text-secondary leading-relaxed">
        <strong className="text-primary">Quyền xem lại:</strong> Dự án cá nhân chỉ lưu và xem trên
        thiết bị của bạn. Với dự án nhóm, mọi thành viên (bao gồm{' '}
        <strong className="text-primary">Người xem</strong>) đều có thể xem lại quá trình. Giáo viên
        muốn theo dõi bài làm của học sinh cần được mời vào dự án nhóm của học sinh với vai trò{' '}
        <strong className="text-primary">Người xem</strong>.
      </div>

      <div className="pt-2.5 border-t border-subtle flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-primary">Dữ liệu lịch sử đã lưu</p>
          <p className="text-[11px] text-muted leading-snug">
            Xóa toàn bộ lịch sử xem lại của các dự án cá nhân trên trình duyệt này.
          </p>
        </div>

        {confirmClearAll ? (
          <div className="flex items-center gap-1.5 flex-shrink-0">
            <button
              type="button"
              disabled={isClearing}
              onClick={handleClearAll}
              className="touch-target-h px-3 py-1.5 rounded-[var(--radius-xs)] bg-[var(--color-danger)] text-[var(--accent-on)] text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
            >
              {isClearing ? 'Đang xóa...' : 'Xác nhận xóa'}
            </button>
            <button
              type="button"
              disabled={isClearing}
              onClick={() => setConfirmClearAll(false)}
              className="touch-target-h px-3 py-1.5 rounded-[var(--radius-xs)] bg-elevated border border-default text-xs font-medium text-secondary hover:text-primary cursor-pointer disabled:opacity-50"
            >
              Hủy
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              setClearedNotice(null);
              setConfirmClearAll(true);
            }}
            className="touch-target-h px-3 py-1.5 rounded-[var(--radius-xs)] bg-danger-soft hover:bg-[var(--color-danger)]/20 border border-danger/30 text-danger text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer flex-shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Xóa tất cả</span>
          </button>
        )}
      </div>

      {clearedNotice && (
        <div
          role="status"
          className="p-2 rounded-[var(--radius-sm)] bg-accent-soft border border-[var(--accent-base)]/30 text-[11px] text-primary flex items-center gap-2"
        >
          <CheckCircle2 className="w-3.5 h-3.5 text-accent flex-shrink-0" />
          <span>{clearedNotice}</span>
        </div>
      )}
    </div>
  );
};
