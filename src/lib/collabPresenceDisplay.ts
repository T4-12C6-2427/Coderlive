import { CollabSyncState, PresenceUser } from '../types';

/**
 * Gom danh sách thành viên trực tuyến theo từng tệp (ưu tiên activeFileId,
 * không bao gồm chính người dùng hiện tại nếu excludeUid được truyền vào).
 */
export function getPresenceUsersByFileId(
  onlineUsers: PresenceUser[],
  excludeUid?: string
): Record<string, PresenceUser[]> {
  const byFile: Record<string, PresenceUser[]> = {};

  for (const user of onlineUsers) {
    if (excludeUid && user.uid === excludeUid) continue;
    const seenFilesForUser = new Set<string>();

    if (user.activeFileId) {
      seenFilesForUser.add(user.activeFileId);
    }
    if (Array.isArray(user.sessions)) {
      for (const s of user.sessions) {
        if (s.activeFileId) {
          seenFilesForUser.add(s.activeFileId);
        }
      }
    }

    seenFilesForUser.forEach((fileId) => {
      if (!byFile[fileId]) {
        byFile[fileId] = [];
      }
      byFile[fileId].push(user);
    });
  }

  return byFile;
}

/**
 * Tạo chuỗi mô tả tiếng Việt ngắn gọn cho tooltip hiện diện trên tệp/tab.
 */
export function formatPresenceUsersTooltip(users: PresenceUser[]): string {
  if (!users || users.length === 0) return '';
  const names = users.map((u) => (u.isTyping ? `${u.name} (đang gõ)` : u.name));
  return `Đang mở tệp này: ${names.join(', ')}`;
}

/**
 * Trả về nhãn trạng thái đồng bộ tiếng Việt ngắn gọn kèm tông màu token semantic.
 */
export function getCollabSyncStateMeta(
  state: CollabSyncState,
  isBrowserOnline: boolean
): { label: string; detail: string; tone: 'success' | 'info' | 'warning' | 'danger' } {
  if (!isBrowserOnline || state === 'offline') {
    return {
      label: 'Ngoại tuyến',
      detail: 'Đang lưu tạm trên máy và sẽ tự đồng bộ khi có mạng lại',
      tone: 'warning',
    };
  }
  switch (state) {
    case 'synced':
      return {
        label: 'Đã đồng bộ',
        detail: 'Mọi thay đổi đã được đồng bộ với nhóm',
        tone: 'success',
      };
    case 'syncing':
      return {
        label: 'Đang đồng bộ',
        detail: 'Đang gửi thay đổi mới nhất lên đám mây',
        tone: 'info',
      };
    case 'error':
      return {
        label: 'Cần kiểm tra',
        detail: 'Không thể đồng bộ — kiểm tra quyền truy cập hoặc dung lượng dự án',
        tone: 'danger',
      };
    case 'connecting':
    default:
      return {
        label: 'Đang kết nối',
        detail: 'Đang kết nối phiên cộng tác thời gian thực',
        tone: 'info',
      };
  }
}
