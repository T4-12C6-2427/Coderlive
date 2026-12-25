import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Copy,
  FileAudio,
  FileCode2,
  FileJson,
  FilePlus,
  FileText,
  FileVideo,
  Folder,
  FolderArchive,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  PanelLeftClose,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { EditorTab, ProjectFileKind, VfsNode, VfsNodeType } from '../types';
import {
  getChildren,
  getFileLanguageFromName,
  getFolderDescendantIds,
  getNodePath,
  hasExplicitFileExtension,
  isDescendantOrSelf,
  listAllFolders,
  validateNodeName,
  validateNodeNameSegment,
  validateNodePathInput,
} from '../lib/vfsUtils';
import {
  arrayBufferToBase64,
  classifyFileByName,
  formatBytesVi,
  getCloudBinaryThresholdBytes,
  isExecutableFileName,
  isLikelyBinaryBytes,
  stripUtf8Bom,
  validateAndCompressImageFile,
} from '../lib/projectFileRules';
import {
  generateLocalAssetId,
  isLocalAssetId,
  saveLocalMediaBlob,
} from '../lib/localMediaStorage';
import {
  isCloudAssetId,
  isCloudStorageAvailable,
  isGDriveRealAssetId,
} from '../lib/cloudMediaStorage';
import { CloudUploadTray, useCloudUploads } from './CloudUploadTray';
import { GoogleDriveConnectButton } from './GoogleDriveConnectButton';
import { useAuth } from '../contexts/AuthContext';
import {
  getMediaCategory,
  isInsertableMediaFile,
  MEDIA_DRAG_MIME,
} from '../lib/mediaSnippetBuilder';
import { stripVietnameseDiacritics } from '../lib/vfsDiagnostics';
import { useCollabOnlineUsers } from '../lib/collabPresenceStore';
import {
  formatPresenceUsersTooltip,
  getPresenceUsersByFileId,
} from '../lib/collabPresenceDisplay';
import { getInitials } from '../lib/presenceIdentity';
import { getContrastingText } from '../lib/themeEngine';
import { Modal } from './ui/Modal';
import { ConfirmModal } from './ConfirmModal';

const FILE_EXTENSION_OPTIONS: Array<{ ext: string; label: string }> = [
  { ext: '.html', label: 'Trang HTML' },
  { ext: '.css', label: 'Bảng kiểu CSS' },
  { ext: '.js', label: 'JavaScript' },
  { ext: '.json', label: 'Dữ liệu JSON' },
  { ext: '.svg', label: 'Hình ảnh SVG' },
  { ext: '.md', label: 'Markdown' },
  { ext: '.txt', label: 'Văn bản' },
];

interface PendingExtensionPromptState {
  parentId: string | null;
  folderPrefix: string;
  baseName: string;
  selectedExt: string;
  customExt: string;
  isCustomMode: boolean;
  error: string | null;
}

export interface ImportedVfsFileItem {
  name: string;
  content: string;
  relativePath?: string;
  kind?: ProjectFileKind;
  mime?: string;
  data?: string;
  size?: number;
  assetId?: string;
  blob?: Blob;
}

interface FileExplorerProps {
  nodes: Record<string, VfsNode>;
  activeFileId: string | null;
  expandedFolderIds: Record<string, boolean>;
  isReadOnly?: boolean;
  isCollabVirtualMode?: boolean;
  activeCollabTab?: EditorTab;
  onSelectCollabTab?: (tab: EditorTab) => void;
  onSelectFile: (fileId: string) => void;
  onToggleFolder: (folderId: string) => void;
  onCreateNode: (
    parentId: string | null,
    type: VfsNodeType,
    name: string
  ) => { ok: boolean; error?: string; id?: string };
  onRenameNode: (nodeId: string, newName: string) => { ok: boolean; error?: string };
  onMoveNode: (nodeId: string, targetParentId: string | null) => { ok: boolean; error?: string };
  onDeleteNode: (nodeId: string) => void;
  onDeleteNodes?: (nodeIds: string[]) => void;
  onDuplicateNode?: (nodeId: string) => void;
  onOpenZipImport?: () => void;
  getReferenceCount?: (nodeId: string) => number;
  issueCountsByFileId?: Record<string, number>;
  missingLocalAssetIds?: Set<string>;
  projectId?: string;
  onQuickInsertMedia?: (node: VfsNode, filePath: string) => void;
  onOpenInsertMediaModal?: (node: VfsNode, filePath: string) => void;
  onCopyMediaPath?: (filePath: string) => void;
  onNoticeToast?: (message: string, variant?: 'info' | 'warning') => void;
  onImportFiles?: (
    files: ImportedVfsFileItem[],
    targetParentId: string | null
  ) => { ok: boolean; count: number; error?: string };
  onResetSample: () => void;
  onExportZip: () => void;
  onCollapse: () => void;
  isExportingZip?: boolean;
  isCollabMode?: boolean;
  currentUserId?: string;
  canUseCloudStorage?: boolean;
  className?: string;
}

const FileRowPresenceDots: React.FC<{
  fileId: string;
  usersByFileId: Record<string, ReturnType<typeof useCollabOnlineUsers>>;
}> = React.memo(({ fileId, usersByFileId }) => {
  const users = usersByFileId[fileId];
  if (!users || users.length === 0) return null;
  const visible = users.slice(0, 2);
  const overflow = users.length - visible.length;
  const tooltip = formatPresenceUsersTooltip(users);
  return (
    <span
      className="ml-1 inline-flex items-center -space-x-1 flex-shrink-0"
      title={tooltip}
      aria-label={tooltip}
    >
      {visible.map((u) => (
        <span
          key={u.uid}
          className={`w-3.5 h-3.5 rounded-full flex items-center justify-center text-[7px] font-bold ring-1 ring-[var(--bg-elevated)] overflow-hidden ${
            u.isIdle ? 'opacity-60' : ''
          }`}
          style={{ backgroundColor: u.color, color: getContrastingText(u.color) }}
        >
          {getInitials(u.name).slice(0, 1)}
        </span>
      ))}
      {overflow > 0 && (
        <span className="w-3.5 h-3.5 rounded-full bg-panel border border-default text-[7px] font-mono tabular-nums text-primary flex items-center justify-center">
          +{overflow}
        </span>
      )}
    </span>
  );
});
FileRowPresenceDots.displayName = 'FileRowPresenceDots';

function FileTypeIcon({ fileName, mime }: { fileName: string; mime?: string }) {
  const cat = getMediaCategory(mime, fileName);
  if (cat === 'image' || cat === 'gif') {
    return <ImageIcon className="w-3.5 h-3.5 text-accent-2 flex-shrink-0" strokeWidth={1.75} />;
  }
  if (cat === 'audio') {
    return <FileAudio className="w-3.5 h-3.5 text-accent flex-shrink-0" strokeWidth={1.75} />;
  }
  if (cat === 'video') {
    return <FileVideo className="w-3.5 h-3.5 text-info flex-shrink-0" strokeWidth={1.75} />;
  }
  const lang = getFileLanguageFromName(fileName);
  switch (lang) {
    case 'html':
      return <FileCode2 className="w-3.5 h-3.5 text-accent flex-shrink-0" strokeWidth={1.75} />;
    case 'css':
      return <FileCode2 className="w-3.5 h-3.5 text-info flex-shrink-0" strokeWidth={1.75} />;
    case 'js':
      return <FileCode2 className="w-3.5 h-3.5 text-warning flex-shrink-0" strokeWidth={1.75} />;
    case 'json':
      return <FileJson className="w-3.5 h-3.5 text-success flex-shrink-0" strokeWidth={1.75} />;
    case 'svg':
      return <ImageIcon className="w-3.5 h-3.5 text-accent-2 flex-shrink-0" strokeWidth={1.75} />;
    default:
      return <FileText className="w-3.5 h-3.5 text-secondary flex-shrink-0" strokeWidth={1.75} />;
  }
}

const FileExplorerInner: React.FC<FileExplorerProps> = ({
  nodes,
  activeFileId,
  expandedFolderIds,
  isReadOnly = false,
  isCollabVirtualMode = false,
  activeCollabTab = 'html',
  onSelectCollabTab,
  onSelectFile,
  onToggleFolder,
  onCreateNode,
  onRenameNode,
  onMoveNode,
  onDeleteNode,
  onDeleteNodes,
  onDuplicateNode,
  onOpenZipImport,
  getReferenceCount,
  issueCountsByFileId,
  missingLocalAssetIds,
  projectId,
  onQuickInsertMedia,
  onOpenInsertMediaModal,
  onCopyMediaPath,
  onNoticeToast,
  onImportFiles,
  onResetSample,
  onExportZip,
  onCollapse,
  isExportingZip = false,
  isCollabMode = false,
  currentUserId = '',
  canUseCloudStorage,
  className = '',
}) => {
  const { isDriveConnected, currentUser } = useAuth();
  const cloudUploads = useCloudUploads();
  const uploadByAssetId = useMemo(() => {
    const map: Record<string, (typeof cloudUploads)[number]> = {};
    for (const t of cloudUploads) {
      map[t.assetId] = t;
      if (t.pendingAssetId) map[t.pendingAssetId] = t;
    }
    return map;
  }, [cloudUploads]);
  const isCloudUploadEnabled =
    canUseCloudStorage ??
    Boolean(isDriveConnected && projectId && isCloudStorageAvailable());
  const onlineUsers = useCollabOnlineUsers();
  const presenceUsersByFileId = useMemo(() => {
    if (!isCollabMode || onlineUsers.length === 0) return {};
    return getPresenceUsersByFileId(onlineUsers, currentUserId || undefined);
  }, [isCollabMode, onlineUsers, currentUserId]);
  const [searchQuery, setSearchQuery] = useState('');
  const [creatingState, setCreatingState] = useState<{
    parentId: string | null;
    type: VfsNodeType;
  } | null>(null);
  const [createValue, setCreateValue] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);

  const [moveModalNodeId, setMoveModalNodeId] = useState<string | null>(null);
  const [moveTargetParentId, setMoveTargetParentId] = useState<string | null>(null);

  const [pendingDeleteFolder, setPendingDeleteFolder] = useState<{
    id: string;
    name: string;
    itemCount: number;
    driveFileCount: number;
  } | null>(null);
  const [pendingDeleteFileRef, setPendingDeleteFileRef] = useState<{
    id: string;
    name: string;
    refCount: number;
    isDriveFile: boolean;
  } | null>(null);
  const [pendingDeleteDriveFile, setPendingDeleteDriveFile] = useState<{
    id: string;
    name: string;
  } | null>(null);

  const [isSelectMode, setIsSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [pendingBatchDelete, setPendingBatchDelete] = useState<{
    ids: string[];
    totalCount: number;
    includesFolder: boolean;
    driveFileCount: number;
  } | null>(null);

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    nodeId: string | null;
  } | null>(null);

  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [dragOverFolderId, setDragOverFolderId] = useState<string | 'root' | null>(null);
  const [isExternalFileDragOver, setIsExternalFileDragOver] = useState(false);

  const [pendingExtensionPrompt, setPendingExtensionPrompt] =
    useState<PendingExtensionPromptState | null>(null);

  const createInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const customExtInputRef = useRef<HTMLInputElement>(null);
  const fileUploadInputRef = useRef<HTMLInputElement>(null);
  const importTargetParentIdRef = useRef<string | null>(null);

  const canModifyTree = !isReadOnly && !isCollabVirtualMode;

  useEffect(() => {
    if (creatingState) {
      const timer = setTimeout(() => {
        createInputRef.current?.focus();
      }, 25);
      return () => clearTimeout(timer);
    }
  }, [creatingState]);

  useEffect(() => {
    if (renamingId) {
      const timer = setTimeout(() => {
        const input = renameInputRef.current;
        if (!input) return;
        input.focus();
        const dotIdx = input.value.lastIndexOf('.');
        if (dotIdx > 0) {
          input.setSelectionRange(0, dotIdx);
        } else {
          input.select();
        }
      }, 25);
      return () => clearTimeout(timer);
    }
  }, [renamingId]);

  // Prune stale selections when nodes change
  useEffect(() => {
    setSelectedIds((prev) => {
      const next: Record<string, boolean> = {};
      let changed = false;
      for (const [id, checked] of Object.entries(prev)) {
        if (checked && nodes[id]) {
          next[id] = true;
        } else if (checked) {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    if (Object.keys(nodes).length === 0) {
      setIsSelectMode(false);
    }
  }, [nodes]);

  // Close context menu on click outside or Escape
  useEffect(() => {
    if (!contextMenu) return;
    const handleClose = () => setContextMenu(null);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('click', handleClose);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('click', handleClose);
      window.removeEventListener('keydown', handleKey);
    };
  }, [contextMenu]);

  const startCreate = (parentId: string | null, type: VfsNodeType) => {
    if (!canModifyTree) return;
    setIsSelectMode(false);
    setContextMenu(null);
    if (parentId && !expandedFolderIds[parentId]) {
      onToggleFolder(parentId);
    }
    setRenamingId(null);
    setRenameError(null);
    setCreatingState({ parentId, type });
    setCreateValue('');
    setCreateError(null);
  };

  const cancelCreate = () => {
    setCreatingState(null);
    setCreateValue('');
    setCreateError(null);
  };

  useEffect(() => {
    if (pendingExtensionPrompt?.isCustomMode) {
      const timer = setTimeout(() => {
        customExtInputRef.current?.focus();
      }, 25);
      return () => clearTimeout(timer);
    }
  }, [pendingExtensionPrompt?.isCustomMode]);

  const commitCreate = () => {
    if (!creatingState) return;
    const rawTrimmed = createValue.trim();

    if (creatingState.type === 'file') {
      const normalizedRaw = rawTrimmed.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      if (!normalizedRaw) {
        setCreateError('Tên không được để trống.');
        createInputRef.current?.focus();
        return;
      }

      const rawSegments = normalizedRaw.split('/').map((s) => s.trim());
      if (rawSegments.some((s) => !s)) {
        setCreateError('Đường dẫn không hợp lệ (chứa dấu // liên tiếp).');
        createInputRef.current?.focus();
        return;
      }

      const segments: string[] = [];
      for (const part of rawSegments) {
        const check = validateNodeNameSegment(part);
        if (!check.valid) {
          setCreateError(check.error || 'Tên không hợp lệ.');
          createInputRef.current?.focus();
          return;
        }
        segments.push(check.name);
      }

      let cursorParentId: string | null = creatingState.parentId ?? null;
      for (let i = 0; i < segments.length - 1; i++) {
        const segLower = segments[i].toLowerCase();
        const existingParent =
          cursorParentId === '__pending__'
            ? null
            : Object.values(nodes).find(
                (n) => (n.parentId ?? null) === cursorParentId && n.name.toLowerCase() === segLower
              );
        if (existingParent && existingParent.type !== 'folder') {
          setCreateError(`"${segments[i]}" là tệp, không thể chứa mục con.`);
          createInputRef.current?.focus();
          return;
        }
        cursorParentId = existingParent ? existingParent.id : '__pending__';
      }

      const lastSegment = segments[segments.length - 1];
      if (!hasExplicitFileExtension(lastSegment)) {
        const strippedBase = lastSegment.replace(/\.+$/, '') || lastSegment;
        const folderPrefix = segments.slice(0, -1).join('/');
        const immediateParentName = (
          segments.length > 1
            ? segments[segments.length - 2]
            : creatingState.parentId && nodes[creatingState.parentId]
            ? nodes[creatingState.parentId].name
            : ''
        ).toLowerCase();

        let defaultExt = '.html';
        if (immediateParentName.includes('css') || immediateParentName.includes('style')) {
          defaultExt = '.css';
        } else if (immediateParentName === 'js' || immediateParentName.includes('script')) {
          defaultExt = '.js';
        } else if (immediateParentName.includes('json') || immediateParentName.includes('data')) {
          defaultExt = '.json';
        }

        setPendingExtensionPrompt({
          parentId: creatingState.parentId,
          folderPrefix,
          baseName: strippedBase,
          selectedExt: defaultExt,
          customExt: '',
          isCustomMode: false,
          error: null,
        });
        setCreatingState(null);
        setCreateValue('');
        setCreateError(null);
        return;
      }
    }

    const validation = validateNodePathInput(nodes, createValue, creatingState.parentId);
    if (!validation.valid) {
      setCreateError(validation.error || 'Tên không hợp lệ.');
      createInputRef.current?.focus();
      return;
    }
    const res = onCreateNode(creatingState.parentId, creatingState.type, rawTrimmed);
    if (!res.ok) {
      setCreateError(res.error || 'Không thể tạo.');
      createInputRef.current?.focus();
      return;
    }
    setCreatingState(null);
    setCreateValue('');
    setCreateError(null);
  };

  const buildCandidateFileName = (prompt: PendingExtensionPromptState, keepWithoutExt = false): string | null => {
    if (keepWithoutExt) return prompt.baseName;
    const chosen = prompt.isCustomMode ? prompt.customExt : prompt.selectedExt;
    const cleanExt = chosen.trim().replace(/^\.+/, '');
    if (!cleanExt) return null;
    return `${prompt.baseName}.${cleanExt}`;
  };

  const confirmExtensionPrompt = (keepWithoutExt = false) => {
    if (!pendingExtensionPrompt) return;
    const finalLastName = buildCandidateFileName(pendingExtensionPrompt, keepWithoutExt);
    if (!finalLastName) {
      setPendingExtensionPrompt((prev) =>
        prev ? { ...prev, error: 'Vui lòng chọn hoặc nhập phần mở rộng hợp lệ (ví dụ: .html, .css).' } : null
      );
      return;
    }

    const fullPath = pendingExtensionPrompt.folderPrefix
      ? `${pendingExtensionPrompt.folderPrefix}/${finalLastName}`
      : finalLastName;

    const validation = validateNodePathInput(nodes, fullPath, pendingExtensionPrompt.parentId);
    if (!validation.valid) {
      setPendingExtensionPrompt((prev) =>
        prev ? { ...prev, error: validation.error || 'Tên tệp không hợp lệ.' } : null
      );
      return;
    }

    const res = onCreateNode(pendingExtensionPrompt.parentId, 'file', fullPath);
    if (!res.ok) {
      setPendingExtensionPrompt((prev) =>
        prev ? { ...prev, error: res.error || 'Không thể tạo tệp.' } : null
      );
      return;
    }

    setPendingExtensionPrompt(null);
  };

  const startRename = (node: VfsNode) => {
    if (!canModifyTree) return;
    setContextMenu(null);
    setCreatingState(null);
    setCreateError(null);
    setRenamingId(node.id);
    setRenameValue(node.name);
    setRenameError(null);
  };

  const cancelRename = () => {
    setRenamingId(null);
    setRenameValue('');
    setRenameError(null);
  };

  const commitRename = (node: VfsNode) => {
    const trimmed = renameValue.trim();
    if (!trimmed || trimmed === node.name) {
      cancelRename();
      return;
    }
    const validation = validateNodeName(nodes, trimmed, node.parentId, node.id);
    if (!validation.valid) {
      setRenameError(validation.error || 'Tên không hợp lệ.');
      return;
    }
    const res = onRenameNode(node.id, validation.name);
    if (!res.ok) {
      setRenameError(res.error || 'Không thể đổi tên.');
      return;
    }
    cancelRename();
  };

  const performDeleteIds = (ids: string[]) => {
    if (ids.length === 0) return;
    if (onDeleteNodes) {
      onDeleteNodes(ids);
    } else {
      for (const id of ids) {
        onDeleteNode(id);
      }
    }
  };

  const handleRequestDelete = (node: VfsNode) => {
    if (!canModifyTree) return;
    setContextMenu(null);
    if (node.type === 'folder') {
      const descendants = getFolderDescendantIds(nodes, node.id);
      const driveFileCount = descendants.filter((id) =>
        isGDriveRealAssetId(nodes[id]?.assetId)
      ).length;
      if (descendants.length > 0) {
        setPendingDeleteFolder({
          id: node.id,
          name: node.name,
          itemCount: descendants.length,
          driveFileCount,
        });
        return;
      }
    } else {
      const isDriveFile = isGDriveRealAssetId(node.assetId);
      const refCount = getReferenceCount ? getReferenceCount(node.id) : 0;
      if (refCount > 0) {
        setPendingDeleteFileRef({ id: node.id, name: node.name, refCount, isDriveFile });
        return;
      }
      if (isDriveFile) {
        setPendingDeleteDriveFile({ id: node.id, name: node.name });
        return;
      }
    }
    performDeleteIds([node.id]);
  };

  const selectedIdList = useMemo(
    () => Object.keys(selectedIds).filter((id) => selectedIds[id] && Boolean(nodes[id])),
    [selectedIds, nodes]
  );

  const toggleSelectNode = (nodeId: string) => {
    setSelectedIds((prev) => ({
      ...prev,
      [nodeId]: !prev[nodeId],
    }));
  };

  const handleSelectAllToggle = () => {
    const allIds = Object.keys(nodes);
    if (allIds.length === 0) return;
    const allSelected = allIds.every((id) => selectedIds[id]);
    if (allSelected) {
      setSelectedIds({});
    } else {
      const next: Record<string, boolean> = {};
      for (const id of allIds) next[id] = true;
      setSelectedIds(next);
    }
  };

  const handleRequestBatchDelete = () => {
    if (!canModifyTree || selectedIdList.length === 0) return;
    const expandedRemoval = new Set<string>(selectedIdList);
    let includesFolder = false;
    for (const id of selectedIdList) {
      const n = nodes[id];
      if (!n) continue;
      if (n.type === 'folder') {
        includesFolder = true;
        for (const desc of getFolderDescendantIds(nodes, id)) {
          expandedRemoval.add(desc);
        }
      }
    }
    let driveFileCount = 0;
    for (const id of expandedRemoval) {
      if (isGDriveRealAssetId(nodes[id]?.assetId)) {
        driveFileCount += 1;
      }
    }
    setPendingBatchDelete({
      ids: selectedIdList,
      totalCount: expandedRemoval.size,
      includesFolder,
      driveFileCount,
    });
  };

  const openFilePicker = (targetParentId: string | null) => {
    if (!canModifyTree || !onImportFiles) return;
    setContextMenu(null);
    importTargetParentIdRef.current = targetParentId;
    if (fileUploadInputRef.current) {
      fileUploadInputRef.current.value = '';
      fileUploadInputRef.current.click();
    }
  };

  const readBrowserFilesAndImport = async (
    fileList: FileList | File[],
    targetParentId: string | null
  ) => {
    if (!canModifyTree || !onImportFiles) return;
    const filesArray = Array.from(fileList);
    if (filesArray.length === 0) return;

    const imported: ImportedVfsFileItem[] = [];
    const warnings: string[] = [];
    const cloudThreshold = getCloudBinaryThresholdBytes(isCollabMode);
    let localSavedCount = 0;

    const saveLargeBinaryLocally = async (
      file: File,
      kind: ProjectFileKind,
      mime: string,
      rel?: string
    ): Promise<boolean> => {
      const localId = generateLocalAssetId();
      const saveRes = await saveLocalMediaBlob(localId, file, {
        name: file.name,
        mime,
        projectId,
      });
      if (!saveRes.ok) {
        warnings.push(saveRes.error || `Không thể lưu cục bộ tệp ${file.name}.`);
        return false;
      }
      if (saveRes.persistedIn === 'memory') {
        warnings.push(`"${file.name}" chỉ lưu tạm trong phiên (trình duyệt hạn chế IndexedDB).`);
      }
      imported.push({
        name: file.name,
        content: '',
        data: '',
        assetId: localId,
        kind,
        mime,
        size: file.size,
        relativePath: rel,
      });
      localSavedCount += 1;
      return true;
    };

    for (const file of filesArray) {
      if (file.name.toLowerCase().endsWith('.zip')) {
        if (onOpenZipImport) {
          onOpenZipImport();
        } else {
          warnings.push(`Dùng nút "Nhập ZIP" để mở ${file.name}.`);
        }
        continue;
      }
      if (isExecutableFileName(file.name)) {
        warnings.push(`Đã chặn tệp thực thi không an toàn: ${file.name}`);
        continue;
      }
      const cls = classifyFileByName(file.name);
      const effectiveMime = file.type || cls.mime;
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || undefined;
      if (cls.kind === 'image') {
        if (isCloudUploadEnabled) {
          imported.push({
            name: file.name,
            content: '',
            data: '',
            kind: 'image',
            mime: effectiveMime,
            size: file.size,
            relativePath: rel,
            blob: file,
          });
          continue;
        }
        if (file.size > cloudThreshold) {
          await saveLargeBinaryLocally(file, 'image', effectiveMime, rel);
          continue;
        }
        const imgRes = await validateAndCompressImageFile(file);
        if (!imgRes.ok || !imgRes.data || (imgRes.size ?? 0) > cloudThreshold) {
          await saveLargeBinaryLocally(file, 'image', effectiveMime, rel);
          continue;
        }
        imported.push({
          name: file.name,
          content: '',
          data: imgRes.data,
          kind: 'image',
          mime: imgRes.mime || effectiveMime,
          size: imgRes.size,
          relativePath: rel,
        });
        continue;
      }
      if (cls.kind === 'font' || cls.kind === 'other') {
        if (isCloudUploadEnabled) {
          imported.push({
            name: file.name,
            content: '',
            data: '',
            kind: cls.kind,
            mime: effectiveMime,
            size: file.size,
            relativePath: rel,
            blob: file,
          });
          continue;
        }
        if (file.size > cloudThreshold) {
          await saveLargeBinaryLocally(file, cls.kind, effectiveMime, rel);
          continue;
        }
      }
      try {
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        if (cls.kind === 'font' || cls.kind === 'other' || isLikelyBinaryBytes(bytes)) {
          if (isCloudUploadEnabled) {
            imported.push({
              name: file.name,
              content: '',
              data: '',
              kind: cls.kind === 'text' ? 'other' : cls.kind,
              mime: effectiveMime,
              size: file.size,
              relativePath: rel,
              blob: file,
            });
            continue;
          }
          if (bytes.byteLength > cloudThreshold) {
            await saveLargeBinaryLocally(file, cls.kind === 'text' ? 'other' : cls.kind, effectiveMime, rel);
            continue;
          }
          imported.push({
            name: file.name,
            content: '',
            data: arrayBufferToBase64(buf),
            kind: cls.kind === 'text' ? 'other' : cls.kind,
            mime: effectiveMime,
            size: bytes.byteLength,
            relativePath: rel,
          });
        } else {
          if (bytes.byteLength > 500 * 1024) {
            warnings.push(`Tệp văn bản "${file.name}" vượt quá giới hạn 500 KB.`);
            continue;
          }
          const rawText = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
          imported.push({
            name: file.name,
            content: stripUtf8Bom(rawText),
            kind: 'text',
            mime: cls.mime,
            size: bytes.byteLength,
            relativePath: rel,
          });
        }
      } catch {
        warnings.push(`Không thể đọc tệp ${file.name}`);
      }
    }
    if (localSavedCount > 0 && onNoticeToast) {
      onNoticeToast(
        `Đã lưu cục bộ ${localSavedCount} tệp dung lượng lớn trên thiết bị này (không giới hạn kích thước).`,
        'info'
      );
    }
    if (warnings.length > 0 && onNoticeToast) {
      onNoticeToast(warnings.join(' · '), 'warning');
    }
    if (imported.length > 0) {
      onImportFiles(imported, targetParentId);
    }
  };

  const openMoveModal = (node: VfsNode) => {
    if (!canModifyTree) return;
    setContextMenu(null);
    setMoveModalNodeId(node.id);
    setMoveTargetParentId(node.parentId ?? null);
  };

  const validMoveFolders = useMemo(() => {
    if (!moveModalNodeId) return [];
    const node = nodes[moveModalNodeId];
    if (!node) return [];
    return listAllFolders(nodes).filter(({ node: folderNode }) => {
      if (node.type === 'folder' && isDescendantOrSelf(nodes, node.id, folderNode.id)) {
        return false;
      }
      return folderNode.id !== node.id;
    });
  }, [moveModalNodeId, nodes]);

  const handleDragStart = (e: React.DragEvent, nodeId: string) => {
    if (isSelectMode) {
      e.preventDefault();
      return;
    }
    const node = nodes[nodeId];
    if (!node) {
      e.preventDefault();
      return;
    }
    const insertable = isInsertableMediaFile(node);
    if (!canModifyTree && !insertable) {
      e.preventDefault();
      return;
    }
    setDraggingNodeId(nodeId);
    e.dataTransfer.effectAllowed = insertable ? 'copyMove' : 'move';
    e.dataTransfer.setData('text/plain', nodeId);
    if (insertable) {
      const nodePath = getNodePath(nodes, nodeId);
      e.dataTransfer.setData(
        MEDIA_DRAG_MIME,
        JSON.stringify({
          id: nodeId,
          path: nodePath,
          name: node.name,
          mime: node.mime || '',
          kind: node.kind || 'other',
        })
      );
    }
  };

  const handleDropOnTarget = (e: React.DragEvent, targetFolderId: string | null) => {
    e.preventDefault();
    e.stopPropagation();
    setIsExternalFileDragOver(false);
    setDragOverFolderId(null);

    if (!canModifyTree) return;

    // External files dropped from computer
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0 && !draggingNodeId) {
      void readBrowserFilesAndImport(e.dataTransfer.files, targetFolderId);
      return;
    }

    const draggedId = draggingNodeId || e.dataTransfer.getData('text/plain');
    setDraggingNodeId(null);
    if (!draggedId || !nodes[draggedId]) return;
    if (targetFolderId && isDescendantOrSelf(nodes, draggedId, targetFolderId)) return;
    if ((nodes[draggedId].parentId ?? null) === targetFolderId) return;
    onMoveNode(draggedId, targetFolderId);
  };

  const renderCreateInput = (depth: number) => {
    if (!creatingState) return null;
    const isFolder = creatingState.type === 'folder';
    return (
      <div
        className="px-2 py-1"
        style={{ paddingLeft: `${depth * 14 + 8}px` }}
      >
        <div
          className={`flex items-center gap-1 bg-input border rounded-[var(--radius-xs)] px-1.5 py-1 ${
            createError ? 'border-danger' : 'border-focus'
          }`}
        >
          {isFolder ? (
            <Folder className="w-3.5 h-3.5 text-accent flex-shrink-0" strokeWidth={1.75} />
          ) : (
            <FileCode2 className="w-3.5 h-3.5 text-accent flex-shrink-0" strokeWidth={1.75} />
          )}
          <input
            ref={createInputRef}
            type="text"
            value={createValue}
            onChange={(e) => {
              setCreateValue(e.target.value);
              if (createError) setCreateError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitCreate();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                cancelCreate();
              }
            }}
            onBlur={() => {
              if (!createValue.trim()) {
                cancelCreate();
              }
            }}
            placeholder={isFolder ? 'tên thư mục...' : 'vd: about.html hoặc css/a.css'}
            aria-label={isFolder ? 'Tên thư mục mới' : 'Tên tệp mới'}
            className="w-full min-w-0 bg-transparent text-base sm:text-xs text-primary placeholder-muted outline-none"
          />
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={commitCreate}
            title="Xác nhận tạo"
            aria-label="Xác nhận tạo"
            className="p-0.5 rounded text-success hover:bg-[var(--border-subtle)] cursor-pointer flex-shrink-0"
          >
            <Check className="w-3.5 h-3.5" strokeWidth={2} />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={cancelCreate}
            title="Hủy"
            aria-label="Hủy tạo"
            className="p-0.5 rounded text-muted hover:text-danger hover:bg-danger-soft cursor-pointer flex-shrink-0"
          >
            <X className="w-3.5 h-3.5" strokeWidth={2} />
          </button>
        </div>
        {createError && (
          <p className="mt-1 text-[10px] text-danger leading-tight">{createError}</p>
        )}
      </div>
    );
  };

  const normalizedSearch = useMemo(
    () => stripVietnameseDiacritics(searchQuery.trim().toLowerCase()),
    [searchQuery]
  );

  const nodeMatchesSearch = useMemo(() => {
    if (!normalizedSearch) return null;
    const matchSet = new Set<string>();
    for (const node of Object.values(nodes)) {
      const fullPath = getNodePath(nodes, node.id).toLowerCase();
      if (stripVietnameseDiacritics(fullPath).includes(normalizedSearch)) {
        matchSet.add(node.id);
        let pid = node.parentId;
        while (pid && nodes[pid]) {
          matchSet.add(pid);
          pid = nodes[pid].parentId;
        }
      }
    }
    return matchSet;
  }, [nodes, normalizedSearch]);

  const renderNodes = (parentId: string | null, depth: number): React.ReactNode => {
    const children = getChildren(nodes, parentId).filter(
      (n) => !nodeMatchesSearch || nodeMatchesSearch.has(n.id)
    );
    return (
      <>
        {creatingState && creatingState.parentId === parentId && renderCreateInput(depth)}
        {children.map((node) => {
          const isFolder = node.type === 'folder';
          const isExpanded = isFolder ? Boolean(expandedFolderIds[node.id]) : false;
          const isActive = !isFolder && activeFileId === node.id;
          const isRenaming = renamingId === node.id;
          const isDropTarget = isFolder && dragOverFolderId === node.id;
          const isChecked = Boolean(selectedIds[node.id]);

          if (isRenaming) {
            return (
              <div
                key={node.id}
                className="px-2 py-1"
                style={{ paddingLeft: `${depth * 14 + 8}px` }}
              >
                <div
                  className={`flex items-center gap-1 bg-input border rounded-[var(--radius-xs)] px-1.5 py-1 ${
                    renameError ? 'border-danger' : 'border-focus'
                  }`}
                >
                  {isFolder ? (
                    <Folder className="w-3.5 h-3.5 text-accent flex-shrink-0" strokeWidth={1.75} />
                  ) : (
                    <FileTypeIcon fileName={node.name} />
                  )}
                  <input
                    ref={renameInputRef}
                    type="text"
                    value={renameValue}
                    onChange={(e) => {
                      setRenameValue(e.target.value);
                      if (renameError) setRenameError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitRename(node);
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        cancelRename();
                      }
                    }}
                    onBlur={() => {
                      if (!renameError) {
                        commitRename(node);
                      }
                    }}
                    aria-label="Đổi tên"
                    className="w-full min-w-0 bg-transparent text-base sm:text-xs text-primary outline-none"
                  />
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => commitRename(node)}
                    title="Lưu tên"
                    aria-label="Lưu tên"
                    className="p-1.5 sm:p-0.5 rounded text-success hover:bg-[var(--border-subtle)] cursor-pointer flex-shrink-0"
                  >
                    <Check className="w-3.5 h-3.5" strokeWidth={2} />
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={cancelRename}
                    title="Hủy"
                    aria-label="Hủy đổi tên"
                    className="p-0.5 rounded text-muted hover:text-danger hover:bg-danger-soft cursor-pointer flex-shrink-0"
                  >
                    <X className="w-3.5 h-3.5" strokeWidth={2} />
                  </button>
                </div>
                {renameError && (
                  <p className="mt-1 text-[10px] text-danger leading-tight">{renameError}</p>
                )}
              </div>
            );
          }

          return (
            <div key={node.id}>
              <div
                draggable={(canModifyTree || isInsertableMediaFile(node)) && !isSelectMode}
                onDragStart={(e) => handleDragStart(e, node.id)}
                onDragEnd={() => {
                  setDraggingNodeId(null);
                  setDragOverFolderId(null);
                }}
                onDragOver={(e) => {
                  if (!canModifyTree || !isFolder) return;
                  const hasExternalFiles = Boolean(e.dataTransfer.types?.includes('Files'));
                  if (!hasExternalFiles && !draggingNodeId) return;
                  if (draggingNodeId && isDescendantOrSelf(nodes, draggingNodeId, node.id)) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = hasExternalFiles ? 'copy' : 'move';
                  if (dragOverFolderId !== node.id) {
                    setDragOverFolderId(node.id);
                  }
                }}
                onDragLeave={() => {
                  if (dragOverFolderId === node.id) {
                    setDragOverFolderId(null);
                  }
                }}
                onDrop={(e) => {
                  if (isFolder) handleDropOnTarget(e, node.id);
                }}
                onContextMenu={(e) => {
                  if (!canModifyTree) return;
                  e.preventDefault();
                  e.stopPropagation();
                  setContextMenu({ x: e.clientX, y: e.clientY, nodeId: node.id });
                }}
                className={`group flex items-center justify-between gap-1 pr-1.5 min-h-[30px] text-xs transition-colors border-l-2 ${
                  isDropTarget
                    ? 'bg-accent-soft border-accent text-accent'
                    : isSelectMode && isChecked
                    ? 'bg-danger-soft/60 border-danger text-primary font-medium'
                    : isActive
                    ? 'bg-accent-soft text-accent border-accent font-semibold'
                    : 'border-transparent text-secondary hover:text-primary hover:bg-[var(--border-subtle)]'
                }`}
                style={{ paddingLeft: `${depth * 14 + 6}px` }}
              >
                <button
                  type="button"
                  onClick={() => {
                    if (isSelectMode) {
                      toggleSelectNode(node.id);
                      return;
                    }
                    if (isFolder) {
                      onToggleFolder(node.id);
                    } else {
                      onSelectFile(node.id);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (!canModifyTree || isSelectMode) return;
                    if (e.key === 'Delete') {
                      e.preventDefault();
                      handleRequestDelete(node);
                    } else if (e.key === 'F2') {
                      e.preventDefault();
                      startRename(node);
                    }
                  }}
                  className="flex-1 min-w-0 flex items-center gap-1.5 py-1 text-left cursor-pointer focus:outline-none"
                  title={getNodePath(nodes, node.id)}
                >
                  {isSelectMode && (
                    <span className="flex-shrink-0 text-accent" aria-hidden="true">
                      {isChecked ? (
                        <CheckSquare className="w-3.5 h-3.5 text-danger" strokeWidth={2} />
                      ) : (
                        <Square className="w-3.5 h-3.5 text-muted" strokeWidth={1.75} />
                      )}
                    </span>
                  )}
                  {isFolder ? (
                    <>
                      {isExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5 text-muted flex-shrink-0" strokeWidth={1.75} />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-muted flex-shrink-0" strokeWidth={1.75} />
                      )}
                      {isExpanded ? (
                        <FolderOpen className="w-3.5 h-3.5 text-accent flex-shrink-0" strokeWidth={1.75} />
                      ) : (
                        <Folder className="w-3.5 h-3.5 text-accent flex-shrink-0" strokeWidth={1.75} />
                      )}
                    </>
                  ) : (
                    <>
                      <span className="w-3.5 flex-shrink-0" />
                      <FileTypeIcon fileName={node.name} mime={node.mime} />
                    </>
                  )}
                  <span className="truncate">{node.name}</span>
                  {!isFolder && (() => {
                    const uploadTask = node.assetId ? uploadByAssetId[node.assetId] : undefined;
                    if (uploadTask && (uploadTask.status === 'uploading' || uploadTask.status === 'paused')) {
                      return (
                        <span
                          className="ml-auto pl-1 text-[9px] font-medium text-accent tabular-nums flex-shrink-0"
                          title={`Đang tải lên đám mây: ${uploadTask.progress}%`}
                        >
                          {uploadTask.status === 'paused' ? `Tạm dừng ${uploadTask.progress}%` : `Đang tải ${uploadTask.progress}%`}
                        </span>
                      );
                    }
                    if (uploadTask && uploadTask.status === 'error') {
                      return (
                        <span
                          className="ml-auto pl-1 text-[9px] font-medium text-warning flex-shrink-0"
                          title={uploadTask.error || 'Tải lên đám mây thất bại — bấm để thử lại'}
                        >
                          Lỗi tải
                        </span>
                      );
                    }
                    if (isCloudAssetId(node.assetId)) {
                      return (
                        <span
                          className="ml-auto pl-1 text-[9px] font-medium text-muted flex-shrink-0"
                          title="Đã lưu trên Google Drive — đồng bộ xuyên thiết bị"
                        >
                          Drive
                        </span>
                      );
                    }
                    if (isLocalAssetId(node.assetId)) {
                      const isMissing = Boolean(node.assetId && missingLocalAssetIds?.has(node.assetId));
                      return (
                        <span
                          className={`ml-auto pl-1 text-[9px] font-medium flex-shrink-0 ${
                            isMissing ? 'text-warning' : 'text-muted'
                          }`}
                          title={
                            isMissing
                              ? 'Chưa có tệp gốc trên thiết bị này — mở để chọn lại'
                              : 'Lưu cục bộ trên thiết bị này'
                          }
                        >
                          {isMissing ? 'Thiếu tệp' : 'Trên máy'}
                        </span>
                      );
                    }
                    if (node.kind && node.kind !== 'text' && typeof node.size === 'number' && node.size > 0) {
                      return (
                        <span className="ml-auto pl-1 text-[9px] font-mono text-muted flex-shrink-0">
                          {formatBytesVi(node.size)}
                        </span>
                      );
                    }
                    return null;
                  })()}
                  {!isFolder && issueCountsByFileId && (issueCountsByFileId[node.id] ?? 0) > 0 && (
                    <span
                      className="ml-1 px-1 py-0.2 rounded-full bg-warning-soft text-warning border border-warning/40 text-[9px] font-bold tabular-nums flex-shrink-0"
                      title={`${issueCountsByFileId[node.id]} vấn đề`}
                    >
                      {issueCountsByFileId[node.id]}
                    </span>
                  )}
                  {!isFolder && isCollabMode && (
                    <FileRowPresenceDots
                      fileId={node.id}
                      usersByFileId={presenceUsersByFileId}
                    />
                  )}
                </button>

                {canModifyTree && !isSelectMode && (
                  <div className="flex items-center gap-0.5 flex-shrink-0">
                    {isFolder && (
                      <>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            startCreate(node.id, 'file');
                          }}
                          title="Thêm tệp vào thư mục này"
                          aria-label={`Thêm tệp vào ${node.name}`}
                          className="p-2 sm:p-1 rounded-[var(--radius-xs)] text-muted hover:text-accent hover:bg-panel opacity-75 group-hover:opacity-100 transition-opacity cursor-pointer"
                        >
                          <FilePlus className="w-3.5 h-3.5 sm:w-3 sm:h-3" strokeWidth={1.75} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            startCreate(node.id, 'folder');
                          }}
                          title="Tạo thư mục con"
                          aria-label={`Tạo thư mục con trong ${node.name}`}
                          className="hidden sm:inline-flex p-1 rounded-[var(--radius-xs)] text-muted hover:text-primary hover:bg-panel sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition-opacity cursor-pointer"
                        >
                          <FolderPlus className="w-3 h-3" strokeWidth={1.75} />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        startRename(node);
                      }}
                      title="Đổi tên"
                      aria-label={`Đổi tên ${node.name}`}
                      className="p-2 sm:p-1 rounded-[var(--radius-xs)] text-muted hover:text-primary hover:bg-panel opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition-opacity cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5 sm:w-3 sm:h-3" strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openMoveModal(node);
                      }}
                      title="Di chuyển"
                      aria-label={`Di chuyển ${node.name}`}
                      className="hidden sm:inline-flex p-1 rounded-[var(--radius-xs)] text-muted hover:text-primary hover:bg-panel sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition-opacity cursor-pointer"
                    >
                      <FolderInput className="w-3 h-3" strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRequestDelete(node);
                      }}
                      title={`Xóa ${node.name}`}
                      aria-label={`Xóa ${node.name}`}
                      className="p-1 rounded-[var(--radius-xs)] text-muted hover:text-danger hover:bg-danger-soft opacity-70 group-hover:opacity-100 transition-opacity cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                    </button>
                  </div>
                )}
              </div>
              {isFolder && isExpanded && renderNodes(node.id, depth + 1)}
            </div>
          );
        })}
      </>
    );
  };

  const collabVirtualEntries: Array<{ tab: EditorTab; path: string; name: string }> = [
    { tab: 'html', path: 'index.html', name: 'index.html' },
    { tab: 'css', path: 'css/style.css', name: 'style.css' },
    { tab: 'js', path: 'js/main.js', name: 'main.js' },
  ];

  const moveSourceNode = moveModalNodeId ? nodes[moveModalNodeId] : null;
  const totalItems = Object.keys(nodes).length;
  const contextTargetNode = contextMenu?.nodeId ? nodes[contextMenu.nodeId] : null;
  const allSelected = totalItems > 0 && Object.keys(nodes).every((id) => selectedIds[id]);

  return (
    <aside
      aria-label="Trình quản lý tệp"
      className={`flex flex-col h-full bg-panel border-r border-subtle text-primary select-none min-w-0 relative ${className}`}
    >
      {/* Hidden native file picker for adding files from device */}
      {canModifyTree && onImportFiles && (
        <input
          ref={fileUploadInputRef}
          type="file"
          multiple
          accept=".html,.htm,.css,.js,.mjs,.cjs,.json,.svg,.md,.txt,.xml,.png,.jpg,.jpeg,.webp,.gif,.avif,.bmp,.ico,.woff,.woff2,.ttf,.otf,.mp3,.wav,.ogg,.m4a,.aac,.flac,.opus,.mp4,.webm,.mov,.m4v,.mkv"
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              void readBrowserFilesAndImport(e.target.files, importTargetParentIdRef.current);
            }
          }}
        />
      )}

      {/* Explorer Header */}
      <div className="h-10 px-2.5 flex items-center justify-between gap-1.5 border-b border-subtle bg-elevated flex-shrink-0">
        <span className="text-[11px] font-bold uppercase tracking-wider text-secondary truncate">
          Tệp dự án
        </span>
        <div className="flex items-center gap-1 flex-shrink-0">
          {canModifyTree && totalItems > 0 && (
            <button
              type="button"
              onClick={() => {
                setIsSelectMode((prev) => {
                  const next = !prev;
                  if (!next) setSelectedIds({});
                  return next;
                });
              }}
              aria-pressed={isSelectMode}
              title={isSelectMode ? 'Thoát chế độ chọn xóa' : 'Chọn nhiều tệp để xóa'}
              className={`px-1.5 py-1 rounded-[var(--radius-xs)] text-[10px] font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                isSelectMode
                  ? 'bg-danger-soft text-danger border-danger/40'
                  : 'bg-panel text-secondary border-subtle hover:text-danger hover:border-danger/40'
              }`}
            >
              {isSelectMode ? 'Xong' : 'Chọn xóa'}
            </button>
          )}
          <button
            type="button"
            onClick={onCollapse}
            title="Thu gọn cây thư mục"
            aria-label="Thu gọn cây thư mục"
            className="p-1.5 rounded-[var(--radius-xs)] text-muted hover:text-primary hover:bg-[var(--border-subtle)] cursor-pointer transition-colors"
          >
            <PanelLeftClose className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {/* Primary Add / Import / Delete Toolbar */}
      {!isCollabVirtualMode && (
        <div className="px-2 py-1.5 border-b border-subtle bg-elevated/50 space-y-1.5 flex-shrink-0">
          {isSelectMode ? (
            <div className="flex items-center justify-between gap-1.5">
              <button
                type="button"
                onClick={handleSelectAllToggle}
                className="px-2 py-1 rounded-[var(--radius-xs)] bg-panel hover:bg-elevated border border-default text-[11px] font-medium text-secondary hover:text-primary cursor-pointer transition-colors"
              >
                {allSelected ? 'Bỏ chọn' : 'Chọn tất cả'}
              </button>
              <button
                type="button"
                onClick={handleRequestBatchDelete}
                disabled={selectedIdList.length === 0}
                className="flex-1 min-w-0 px-2 py-1 rounded-[var(--radius-xs)] bg-danger text-white text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition-opacity disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Trash2 className="w-3 h-3 flex-shrink-0" strokeWidth={1.75} />
                <span className="truncate">
                  Xóa{selectedIdList.length > 0 ? ` (${selectedIdList.length})` : ''}
                </span>
              </button>
            </div>
          ) : (
            <>
              {canModifyTree && (
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => startCreate(null, 'file')}
                    title="Tạo tệp mới (hỗ trợ cả đường dẫn như pages/about.html)"
                    className="flex-1 min-w-[72px] px-2 py-1 rounded-[var(--radius-xs)] bg-accent-soft hover:bg-accent hover:text-accent-on text-accent border border-[var(--accent-base)]/30 text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                  >
                    <FilePlus className="w-3 h-3 flex-shrink-0" strokeWidth={2} />
                    <span>+ Tệp</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => startCreate(null, 'folder')}
                    title="Tạo thư mục mới"
                    className="flex-1 min-w-[82px] px-2 py-1 rounded-[var(--radius-xs)] bg-panel hover:bg-elevated border border-default text-[11px] font-medium text-primary flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                  >
                    <FolderPlus className="w-3 h-3 text-accent flex-shrink-0" strokeWidth={1.75} />
                    <span>Thư mục</span>
                  </button>
                  {onImportFiles && (
                    <button
                      type="button"
                      onClick={() => openFilePicker(null)}
                      title="Thêm tệp có sẵn từ máy tính vào dự án"
                      aria-label="Tải tệp từ máy tính"
                      className="px-2 py-1 rounded-[var(--radius-xs)] bg-panel hover:bg-elevated border border-default text-[11px] font-medium text-secondary hover:text-primary flex items-center justify-center gap-1 cursor-pointer transition-colors flex-shrink-0 whitespace-nowrap"
                    >
                      <Upload className="w-3 h-3 flex-shrink-0" strokeWidth={1.75} />
                      <span>Tải tệp</span>
                    </button>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={onExportZip}
                  disabled={isExportingZip}
                  className="flex-1 min-w-[84px] px-2 py-1 rounded-[var(--radius-xs)] bg-panel hover:bg-elevated border border-default text-[11px] font-medium text-primary flex items-center justify-center gap-1 cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
                  title="Tải xuống toàn bộ thư mục và tệp dưới dạng .zip"
                >
                  <FolderArchive className="w-3 h-3 text-accent flex-shrink-0" strokeWidth={1.75} />
                  <span>Xuất ZIP</span>
                </button>
                {canModifyTree && onOpenZipImport && (
                  <button
                    type="button"
                    onClick={onOpenZipImport}
                    className="flex-1 min-w-[84px] px-2 py-1 rounded-[var(--radius-xs)] bg-panel hover:bg-elevated border border-default text-[11px] font-medium text-secondary hover:text-primary flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                    title="Nhập tệp dự án từ kho lưu trữ .zip"
                  >
                    <Upload className="w-3 h-3 text-accent flex-shrink-0" strokeWidth={1.75} />
                    <span>Nhập ZIP</span>
                  </button>
                )}
                {canModifyTree && !onOpenZipImport && (
                  <button
                    type="button"
                    onClick={onResetSample}
                    className="flex-1 min-w-[92px] px-2 py-1 rounded-[var(--radius-xs)] bg-panel hover:bg-elevated border border-default text-[11px] font-medium text-secondary hover:text-primary flex items-center justify-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                    title="Tạo lại cấu trúc mẫu (index.html, css/style.css, js/main.js)"
                  >
                    <RotateCcw className="w-3 h-3 flex-shrink-0" strokeWidth={1.75} />
                    <span>Dự án mẫu</span>
                  </button>
                )}
              </div>

              {totalItems > 0 && (
                <div className="relative flex items-center">
                  <Search className="w-3 h-3 text-muted absolute left-2 pointer-events-none" strokeWidth={1.75} />
                  <input
                    type="search"
                    inputMode="search"
                    enterKeyHint="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Lọc tên tệp..."
                    aria-label="Lọc tên tệp trong dự án"
                    className="w-full min-h-[38px] sm:min-h-0 pl-7 sm:pl-6 pr-8 sm:pr-6 py-1.5 sm:py-1 rounded-[var(--radius-xs)] bg-input border border-subtle focus:border-[var(--accent-base)] text-base sm:text-[11px] text-primary placeholder-muted outline-none"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Xóa từ khóa lọc"
                      className="touch-hit-expand absolute right-2 sm:right-1.5 text-muted hover:text-primary cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* File Tree */}
      <div
        className={`flex-1 overflow-y-auto overscroll-contain py-1.5 ${
          dragOverFolderId === 'root' || isExternalFileDragOver ? 'bg-accent-soft/40' : ''
        }`}
        onDragOver={(e) => {
          if (!canModifyTree) return;
          const hasExternalFiles = Boolean(e.dataTransfer.types?.includes('Files'));
          if (!hasExternalFiles && !draggingNodeId) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = hasExternalFiles ? 'copy' : 'move';
          if (hasExternalFiles) {
            if (!isExternalFileDragOver) setIsExternalFileDragOver(true);
          } else if (dragOverFolderId !== 'root') {
            setDragOverFolderId('root');
          }
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) {
            setDragOverFolderId(null);
            setIsExternalFileDragOver(false);
          }
        }}
        onDrop={(e) => {
          if (canModifyTree && (draggingNodeId || (e.dataTransfer.files && e.dataTransfer.files.length > 0))) {
            handleDropOnTarget(e, null);
          }
        }}
        onContextMenu={(e) => {
          if (!canModifyTree) return;
          if (e.target === e.currentTarget) {
            e.preventDefault();
            setContextMenu({ x: e.clientX, y: e.clientY, nodeId: null });
          }
        }}
      >
        {isCollabVirtualMode ? (
          <div className="space-y-0.5 px-1">
            <p className="px-2 py-1.5 text-[10px] text-muted leading-snug">
              Dự án nhóm đồng bộ trực tiếp 3 tệp HTML / CSS / JS:
            </p>
            {collabVirtualEntries.map((item) => {
              const isActive = activeCollabTab === item.tab;
              return (
                <button
                  key={item.tab}
                  type="button"
                  onClick={() => onSelectCollabTab?.(item.tab)}
                  className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-[var(--radius-xs)] text-xs text-left cursor-pointer transition-colors ${
                    isActive
                      ? 'bg-accent-soft text-accent font-semibold'
                      : 'text-secondary hover:text-primary hover:bg-[var(--border-subtle)]'
                  }`}
                >
                  <FileTypeIcon fileName={item.name} />
                  <span className="truncate">{item.path}</span>
                </button>
              );
            })}
            <p className="px-2 pt-2 text-[10px] text-muted leading-snug">
              Để thêm hoặc xóa tệp & thư mục tự do, hãy chuyển sang trình soạn thảo cá nhân.
            </p>
          </div>
        ) : totalItems === 0 && !creatingState ? (
          <div className="px-3 py-6 text-center space-y-2.5">
            <p className="text-xs text-muted">Chưa có tệp hoặc thư mục nào.</p>
            {canModifyTree && (
              <div className="flex flex-col gap-1.5">
                <button
                  type="button"
                  onClick={() => startCreate(null, 'file')}
                  className="px-2.5 py-1.5 rounded-[var(--radius-sm)] bg-accent text-accent-on text-xs font-medium cursor-pointer"
                >
                  + Tạo tệp mới
                </button>
                {onImportFiles && (
                  <button
                    type="button"
                    onClick={() => openFilePicker(null)}
                    className="px-2.5 py-1.5 rounded-[var(--radius-sm)] bg-elevated border border-default text-xs text-primary hover:border-[var(--accent-base)] cursor-pointer"
                  >
                    Tải tệp từ máy tính
                  </button>
                )}
                <button
                  type="button"
                  onClick={onResetSample}
                  className="px-2.5 py-1.5 rounded-[var(--radius-sm)] bg-elevated border border-default text-xs text-secondary hover:text-primary cursor-pointer"
                >
                  Khôi phục dự án mẫu
                </button>
              </div>
            )}
          </div>
        ) : (
          renderNodes(null, 0)
        )}
      </div>

      {/* Google Drive quick connect banner (only when disconnected & user can edit) */}
      {!isCollabVirtualMode && canModifyTree && currentUser && !isDriveConnected && (
        <div className="border-t border-subtle bg-elevated/70 px-2 py-1.5 flex items-center justify-between gap-2 flex-shrink-0">
          <span className="text-[10px] text-secondary leading-tight truncate" title="Lưu ảnh, video, GIF và âm thanh lên Google Drive miễn phí 15 GB">
            Lưu media miễn phí 15 GB
          </span>
          <GoogleDriveConnectButton
            compact
            label="Kết nối Drive"
            onConnected={() => onNoticeToast?.('Đã kết nối Google Drive! Tệp media mới sẽ tự động lưu lên Drive.', 'info')}
            onError={(msg) => onNoticeToast?.(msg, 'warning')}
          />
        </div>
      )}

      {/* Resumable Cloud Upload Progress Tray */}
      <CloudUploadTray compact />

      {/* Right-click Context Menu */}
      {contextMenu && canModifyTree && (
        <div
          role="menu"
          style={{
            position: 'fixed',
            top: Math.min(contextMenu.y, typeof window !== 'undefined' ? window.innerHeight - 220 : contextMenu.y),
            left: Math.min(contextMenu.x, typeof window !== 'undefined' ? window.innerWidth - 190 : contextMenu.x),
          }}
          onClick={(e) => e.stopPropagation()}
          className="z-50 w-44 py-1 bg-elevated border border-default rounded-[var(--radius-md)] shadow-[var(--shadow-overlay)] text-xs text-primary"
        >
          <button
            type="button"
            onClick={() => {
              const targetFolderId =
                contextTargetNode?.type === 'folder'
                  ? contextTargetNode.id
                  : contextTargetNode?.parentId ?? null;
              startCreate(targetFolderId, 'file');
            }}
            className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--border-subtle)] cursor-pointer"
          >
            <FilePlus className="w-3.5 h-3.5 text-accent" />
            <span>Tệp mới</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const targetFolderId =
                contextTargetNode?.type === 'folder'
                  ? contextTargetNode.id
                  : contextTargetNode?.parentId ?? null;
              startCreate(targetFolderId, 'folder');
            }}
            className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--border-subtle)] cursor-pointer"
          >
            <FolderPlus className="w-3.5 h-3.5 text-accent" />
            <span>Thư mục mới</span>
          </button>
          {onImportFiles && (
            <button
              type="button"
              onClick={() => {
                const targetFolderId =
                  contextTargetNode?.type === 'folder'
                    ? contextTargetNode.id
                    : contextTargetNode?.parentId ?? null;
                openFilePicker(targetFolderId);
              }}
              className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--border-subtle)] cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-secondary" />
              <span>Tải tệp vào đây</span>
            </button>
          )}
          {contextTargetNode && (
            <>
              {contextTargetNode.type === 'file' && isInsertableMediaFile(contextTargetNode) && (
                <>
                  <div className="my-1 border-t border-subtle" />
                  {onQuickInsertMedia && (
                    <button
                      type="button"
                      onClick={() => {
                        onQuickInsertMedia(contextTargetNode, getNodePath(nodes, contextTargetNode.id));
                        setContextMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-accent hover:bg-accent-soft cursor-pointer font-medium"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Chèn vào code</span>
                    </button>
                  )}
                  {onOpenInsertMediaModal && (
                    <button
                      type="button"
                      onClick={() => {
                        onOpenInsertMediaModal(contextTargetNode, getNodePath(nodes, contextTargetNode.id));
                        setContextMenu(null);
                      }}
                      className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--border-subtle)] cursor-pointer"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5 text-secondary" />
                      <span>Tùy chỉnh &amp; chèn</span>
                    </button>
                  )}
                </>
              )}
              {contextTargetNode.type === 'file' && onCopyMediaPath && (
                <button
                  type="button"
                  onClick={() => {
                    onCopyMediaPath(getNodePath(nodes, contextTargetNode.id));
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--border-subtle)] cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 text-secondary" />
                  <span>Sao chép đường dẫn</span>
                </button>
              )}
              <div className="my-1 border-t border-subtle" />
              <button
                type="button"
                onClick={() => startRename(contextTargetNode)}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--border-subtle)] cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5 text-secondary" />
                <span>Đổi tên</span>
              </button>
              {contextTargetNode.type === 'file' && onDuplicateNode && (
                <button
                  type="button"
                  onClick={() => {
                    onDuplicateNode(contextTargetNode.id);
                    setContextMenu(null);
                  }}
                  className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--border-subtle)] cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 text-secondary" />
                  <span>Nhân bản</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => openMoveModal(contextTargetNode)}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 hover:bg-[var(--border-subtle)] cursor-pointer"
              >
                <FolderInput className="w-3.5 h-3.5 text-secondary" />
                <span>Di chuyển</span>
              </button>
              <button
                type="button"
                onClick={() => handleRequestDelete(contextTargetNode)}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-danger hover:bg-danger-soft cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Xóa</span>
              </button>
            </>
          )}
        </div>
      )}

      {/* Move Node Modal */}
      <Modal
        isOpen={Boolean(moveModalNodeId && moveSourceNode)}
        onClose={() => setMoveModalNodeId(null)}
        title={`Di chuyển "${moveSourceNode?.name || ''}"`}
        description="Chọn thư mục đích trong dự án"
        maxWidth="sm"
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setMoveModalNodeId(null)}
              className="px-3.5 py-1.5 rounded-[var(--radius-sm)] border border-default bg-panel text-xs font-medium text-secondary hover:text-primary cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="button"
              onClick={() => {
                if (moveSourceNode) {
                  onMoveNode(moveSourceNode.id, moveTargetParentId);
                }
                setMoveModalNodeId(null);
              }}
              className="px-3.5 py-1.5 rounded-[var(--radius-sm)] bg-accent text-accent-on text-xs font-semibold hover:bg-[var(--accent-hover)] cursor-pointer"
            >
              Di chuyển vào đây
            </button>
          </div>
        }
      >
        <div className="space-y-1.5 max-h-64 overflow-y-auto">
          <button
            type="button"
            onClick={() => setMoveTargetParentId(null)}
            className={`w-full flex items-center gap-2 px-3 py-2 rounded-[var(--radius-sm)] text-xs text-left cursor-pointer border transition-colors ${
              moveTargetParentId === null
                ? 'bg-accent-soft border-accent text-accent font-semibold'
                : 'bg-panel border-subtle text-secondary hover:text-primary'
            }`}
          >
            <Folder className="w-4 h-4 flex-shrink-0" strokeWidth={1.75} />
            <span>/ (Thư mục gốc)</span>
          </button>

          {validMoveFolders.map(({ node: folderNode, path }) => (
            <button
              key={folderNode.id}
              type="button"
              onClick={() => setMoveTargetParentId(folderNode.id)}
              className={`w-full flex items-center gap-2 px-3 py-2 rounded-[var(--radius-sm)] text-xs text-left cursor-pointer border transition-colors ${
                moveTargetParentId === folderNode.id
                  ? 'bg-accent-soft border-accent text-accent font-semibold'
                  : 'bg-panel border-subtle text-secondary hover:text-primary'
              }`}
            >
              <Folder className="w-4 h-4 text-accent flex-shrink-0" strokeWidth={1.75} />
              <span className="truncate font-mono">/{path}</span>
            </button>
          ))}
        </div>
      </Modal>

      {/* Confirm deleting non-empty folder */}
      <ConfirmModal
        isOpen={Boolean(pendingDeleteFolder)}
        title={`Xóa thư mục "${pendingDeleteFolder?.name || ''}"?`}
        message={
          pendingDeleteFolder && pendingDeleteFolder.driveFileCount > 0
            ? `Thư mục này đang chứa ${pendingDeleteFolder.itemCount} mục (trong đó có ${pendingDeleteFolder.driveFileCount} tệp trên Google Drive). Thao tác sẽ xóa cả trên dự án và trên Google Drive và không thể hoàn tác.`
            : `Thư mục này đang chứa ${pendingDeleteFolder?.itemCount || 0} tệp/thư mục con. Xóa thư mục sẽ xóa toàn bộ nội dung bên trong và không thể hoàn tác.`
        }
        confirmText={pendingDeleteFolder?.driveFileCount ? 'Xóa khỏi dự án & Drive' : 'Xóa thư mục'}
        cancelText="Hủy bỏ"
        isDangerous={true}
        onConfirm={() => {
          if (pendingDeleteFolder) {
            performDeleteIds([pendingDeleteFolder.id]);
          }
          setPendingDeleteFolder(null);
        }}
        onCancel={() => setPendingDeleteFolder(null)}
      />

      {/* Confirm deleting referenced file */}
      <ConfirmModal
        isOpen={Boolean(pendingDeleteFileRef)}
        title={`Xóa tệp "${pendingDeleteFileRef?.name || ''}"?`}
        message={
          pendingDeleteFileRef?.isDriveFile
            ? `Tệp Google Drive này đang được ${pendingDeleteFileRef.refCount} tệp khác tham chiếu. Xóa sẽ gỡ tệp khỏi dự án và xóa bản gốc trên Google Drive.`
            : `Tệp này đang được ${pendingDeleteFileRef?.refCount || 0} tệp khác tham chiếu. Xóa tệp có thể làm hỏng liên kết trong dự án.`
        }
        confirmText={pendingDeleteFileRef?.isDriveFile ? 'Xóa khỏi dự án & Drive' : 'Vẫn xóa'}
        cancelText="Hủy bỏ"
        isDangerous={true}
        onConfirm={() => {
          if (pendingDeleteFileRef) {
            performDeleteIds([pendingDeleteFileRef.id]);
          }
          setPendingDeleteFileRef(null);
        }}
        onCancel={() => setPendingDeleteFileRef(null)}
      />

      {/* Confirm deleting a single Google Drive file */}
      <ConfirmModal
        isOpen={Boolean(pendingDeleteDriveFile)}
        title={`Xóa "${pendingDeleteDriveFile?.name || ''}" khỏi Google Drive?`}
        message={`Tệp "${pendingDeleteDriveFile?.name || ''}" đang được lưu trên Google Drive. Xác nhận sẽ xóa tệp khỏi dự án và xóa bản gốc trong thư mục CoderLive Media trên Google Drive của bạn.`}
        confirmText="Xóa khỏi dự án & Drive"
        cancelText="Hủy bỏ"
        isDangerous={true}
        onConfirm={() => {
          if (pendingDeleteDriveFile) {
            performDeleteIds([pendingDeleteDriveFile.id]);
          }
          setPendingDeleteDriveFile(null);
        }}
        onCancel={() => setPendingDeleteDriveFile(null)}
      />

      {/* Confirm batch delete */}
      <ConfirmModal
        isOpen={Boolean(pendingBatchDelete)}
        title={`Xóa ${pendingBatchDelete?.ids.length || 0} mục đã chọn?`}
        message={
          pendingBatchDelete
            ? `${
                pendingBatchDelete.includesFolder
                  ? `Tổng cộng ${pendingBatchDelete.totalCount} tệp/thư mục (bao gồm mục con)`
                  : `${pendingBatchDelete.totalCount} tệp đã chọn`
              } sẽ bị xóa khỏi dự án${
                pendingBatchDelete.driveFileCount > 0
                  ? ` và xóa ${pendingBatchDelete.driveFileCount} tệp gốc trên Google Drive.`
                  : '.'
              }`
            : ''
        }
        confirmText={pendingBatchDelete?.driveFileCount ? 'Xóa khỏi dự án & Drive' : 'Xóa đã chọn'}
        cancelText="Hủy bỏ"
        isDangerous={true}
        onConfirm={() => {
          if (pendingBatchDelete) {
            performDeleteIds(pendingBatchDelete.ids);
          }
          setPendingBatchDelete(null);
          setSelectedIds({});
          setIsSelectMode(false);
        }}
        onCancel={() => setPendingBatchDelete(null)}
      />
      {/* Prompt Extension Modal when creating a file without extension */}
      <Modal
        isOpen={Boolean(pendingExtensionPrompt)}
        onClose={() => setPendingExtensionPrompt(null)}
        title="Chọn đuôi tệp mới"
        description={
          pendingExtensionPrompt
            ? `Tên tệp "${pendingExtensionPrompt.baseName}" chưa có phần mở rộng. Bạn muốn tạo tệp với đuôi nào?`
            : undefined
        }
        maxWidth="sm"
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => confirmExtensionPrompt(true)}
              className="px-3 py-1.5 rounded-[var(--radius-sm)] border border-default bg-panel text-xs font-medium text-secondary hover:text-primary hover:bg-elevated cursor-pointer transition-colors"
            >
              Giữ không đuôi
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPendingExtensionPrompt(null)}
                className="px-3.5 py-1.5 rounded-[var(--radius-sm)] border border-default bg-panel text-xs font-medium text-secondary hover:text-primary cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => confirmExtensionPrompt(false)}
                className="px-3.5 py-1.5 rounded-[var(--radius-sm)] bg-accent text-accent-on text-xs font-semibold hover:bg-[var(--accent-hover)] cursor-pointer"
              >
                Tạo tệp
              </button>
            </div>
          </div>
        }
      >
        {pendingExtensionPrompt && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-1.5">
              {FILE_EXTENSION_OPTIONS.map((opt) => {
                const isSelected =
                  !pendingExtensionPrompt.isCustomMode &&
                  pendingExtensionPrompt.selectedExt === opt.ext;
                return (
                  <button
                    key={opt.ext}
                    type="button"
                    onClick={() =>
                      setPendingExtensionPrompt((prev) =>
                        prev
                          ? {
                              ...prev,
                              selectedExt: opt.ext,
                              isCustomMode: false,
                              error: null,
                            }
                          : null
                      )
                    }
                    className={`flex items-center justify-between gap-2 px-3 py-2 rounded-[var(--radius-sm)] border text-left transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-accent-soft border-[var(--accent-base)] text-accent'
                        : 'bg-panel border-subtle text-primary hover:bg-elevated hover:border-default'
                    }`}
                  >
                    <span className="font-mono text-xs font-semibold">{opt.ext}</span>
                    <span className="text-[11px] text-secondary truncate">{opt.label}</span>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() =>
                  setPendingExtensionPrompt((prev) =>
                    prev
                      ? {
                          ...prev,
                          isCustomMode: true,
                          error: null,
                        }
                      : null
                  )
                }
                className={`flex items-center justify-between gap-2 px-3 py-2 rounded-[var(--radius-sm)] border text-left transition-colors cursor-pointer ${
                  pendingExtensionPrompt.isCustomMode
                    ? 'bg-accent-soft border-[var(--accent-base)] text-accent'
                    : 'bg-panel border-subtle text-primary hover:bg-elevated hover:border-default'
                }`}
              >
                <span className="text-xs font-semibold">Tùy chỉnh...</span>
                <span className="text-[11px] text-secondary truncate">Khác</span>
              </button>
            </div>

            {pendingExtensionPrompt.isCustomMode && (
              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-secondary">
                  Nhập phần mở rộng tùy chỉnh (ví dụ: .scss, .ts, .xml)
                </label>
                <input
                  ref={customExtInputRef}
                  type="text"
                  value={pendingExtensionPrompt.customExt}
                  onChange={(e) =>
                    setPendingExtensionPrompt((prev) =>
                      prev ? { ...prev, customExt: e.target.value, error: null } : null
                    )
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      confirmExtensionPrompt(false);
                    }
                  }}
                  placeholder=".xml hoặc scss"
                  className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 sm:py-1.5 rounded-[var(--radius-sm)] bg-input border border-default focus:border-[var(--accent-base)] text-base sm:text-xs font-mono text-primary outline-none"
                />
              </div>
            )}

            <div className="px-3 py-2 rounded-[var(--radius-sm)] bg-panel border border-subtle flex items-center justify-between gap-2">
              <span className="text-[11px] text-muted flex-shrink-0">Tên tệp sẽ tạo:</span>
              <span className="text-xs font-mono font-semibold text-primary truncate">
                {(() => {
                  const previewLast =
                    buildCandidateFileName(pendingExtensionPrompt, false) ||
                    pendingExtensionPrompt.baseName;
                  const parentBase =
                    pendingExtensionPrompt.parentId && nodes[pendingExtensionPrompt.parentId]
                      ? getNodePath(nodes, pendingExtensionPrompt.parentId)
                      : '';
                  const combined = [
                    parentBase,
                    pendingExtensionPrompt.folderPrefix,
                    previewLast,
                  ]
                    .filter(Boolean)
                    .join('/');
                  return combined;
                })()}
              </span>
            </div>

            {pendingExtensionPrompt.error && (
              <p className="px-3 py-2 rounded-[var(--radius-sm)] bg-danger-soft border border-[var(--color-danger)]/40 text-xs text-danger">
                {pendingExtensionPrompt.error}
              </p>
            )}
          </div>
        )}
      </Modal>
    </aside>
  );
};

export const FileExplorer = React.memo(FileExplorerInner);
