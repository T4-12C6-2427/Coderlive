import React, { useState } from 'react';
import { useAuth, getVietnameseAuthErrorMessage } from '../contexts/AuthContext';

interface GoogleDriveConnectButtonProps {
  label?: string;
  compact?: boolean;
  className?: string;
  onConnected?: (token: string) => void;
  onError?: (message: string) => void;
}

/**
 * Nút kết nối Google Drive sử dụng biểu tượng Google G chính thức (tối giản, đồng bộ token giao diện).
 */
export const GoogleDriveConnectButton: React.FC<GoogleDriveConnectButtonProps> = ({
  label = 'Kết nối Google Drive',
  compact = false,
  className = '',
  onConnected,
  onError,
}) => {
  const { connectGoogleDrive } = useAuth();
  const [busy, setBusy] = useState(false);

  const handleClick = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const token = await connectGoogleDrive();
      if (token) {
        onConnected?.(token);
      } else {
        onError?.('Chưa nhận được quyền truy cập Google Drive. Vui lòng thử lại và tích chọn cấp quyền Drive.');
      }
    } catch (err: any) {
      const code = String(err?.code || '');
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return;
      }
      if (code === 'auth/credential-already-in-use') {
        onError?.('Tài khoản Google này đang gắn với tài khoản Coderlive khác. Hãy đăng xuất và đăng nhập bằng Google để dùng Google Drive.');
        return;
      }
      onError?.(getVietnameseAuthErrorMessage(err, { mode: 'link', method: 'google' }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleClick()}
      disabled={busy}
      className={`inline-flex items-center justify-center gap-2 rounded-[var(--radius-sm)] border border-default bg-panel hover:bg-hover text-primary font-medium transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap ${
        compact ? 'px-2 py-1 text-[11px]' : 'touch-target-h px-3.5 py-2 text-xs'
      } ${className}`}
    >
      <svg
        viewBox="0 0 24 24"
        className={compact ? 'w-3.5 h-3.5 flex-shrink-0' : 'w-4 h-4 flex-shrink-0'}
        aria-hidden="true"
      >
        <path
          fill="#4285F4"
          d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
        />
        <path
          fill="#34A853"
          d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
        />
        <path
          fill="#FBBC05"
          d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
        />
        <path
          fill="#EA4335"
          d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
        />
      </svg>
      <span>{busy ? 'Đang kết nối...' : label}</span>
    </button>
  );
};
