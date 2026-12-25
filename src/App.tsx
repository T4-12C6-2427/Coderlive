/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useCallback, useMemo, lazy, Suspense } from 'react';
import {
  Play,
  CheckCircle2,
  AlertTriangle,
  WifiOff,
  ShieldCheck,
  EyeOff,
  X,
} from 'lucide-react';
import { Header } from './components/Header';
import { EditorPane } from './components/EditorPane';
import { ImportedVfsFileItem } from './components/FileExplorer';
import { MediaInsertModal } from './components/MediaInsertModal';
import { PreviewPane } from './components/PreviewPane';
import { Resizer } from './components/Resizer';
import { ConfirmModal } from './components/ConfirmModal';
import { AuthModal } from './components/AuthModal';
import { ProjectsPanel } from './components/ProjectsPanel';
import { DownloadModal } from './components/DownloadModal';
import { GuestPromptModal } from './components/GuestPromptModal';
import { ShareModal } from './components/ShareModal';
import { ProjectModal, ProjectFormData } from './components/ProjectModal';
import { ActivityBar } from './components/ActivityBar';
import { CommandPalette } from './components/CommandPalette';
import { TemplateApplyConflictModal } from './components/TemplateApplyConflictModal';
import { FpsMeter } from './components/FpsMeter';
import type { ReplayPresentationContext } from './components/replay/ReplayPlayerModal';

const LearnPage = lazy(() =>
  import('./components/learn/LearnPage').then((m) => ({ default: m.LearnPage }))
);
const TemplatesDrawer = lazy(() =>
  import('./components/TemplatesDrawer').then((m) => ({ default: m.TemplatesDrawer }))
);
const TemplatePreviewModal = lazy(() =>
  import('./components/TemplatePreviewModal').then((m) => ({ default: m.TemplatePreviewModal }))
);
const PersonalizationDrawer = lazy(() =>
  import('./components/PersonalizationDrawer').then((m) => ({ default: m.PersonalizationDrawer }))
);
const CloudDiagnosticModal = lazy(() =>
  import('./components/CloudDiagnosticModal').then((m) => ({ default: m.CloudDiagnosticModal }))
);
const ReplayPlayerModal = lazy(() =>
  import('./components/replay/ReplayPlayerModal').then((m) => ({ default: m.ReplayPlayerModal }))
);
import { InviteMemberModal } from './components/collab/InviteMemberModal';
import { MemberManagementModal } from './components/collab/MemberManagementModal';
import { JoinByCodeModal, PendingJoinWaitState } from './components/collab/JoinByCodeModal';
import { UserInvitesModal } from './components/collab/UserInvitesModal';
import { CollabChatStrip } from './components/collab/CollabChatStrip';
import { BackgroundLayer } from './components/background/BackgroundLayer';
import { useTheme } from './contexts/ThemeContext';
import { Toast } from './components/ui/Feedback';
import { useVisualViewport } from './hooks/useViewport';
import { useGlobalKeyboardShortcuts } from './hooks/useGlobalKeyboardShortcuts';
import { useTimelineRecorder } from './hooks/useTimelineRecorder';
import { deleteTimeline, loadTimeline } from './lib/replay/timelineStorage';
import {
  clearCollabReplaySessionCache,
  loadCollabProjectReplayTimeline,
} from './lib/replay/collabReplayLoader';
import { Timeline } from './lib/replay/timelineEngine';
import {
  clearPresentationPreference,
  hasForeignAuthorsInTimeline,
  ReplayMemberRole,
} from './lib/replay/presentationMode';
import {
  CANONICAL_LANGUAGES,
  LanguageId,
  RunHiddenTabs,
  getEffectivePreviewCodes,
  getNearestVisibleTab,
  getTabViewStorageKey,
  loadTabViewSettings,
  loadWorkspaceViewState,
  normalizeLanguages,
  saveTabViewSettings,
  saveWorkspaceViewState,
} from './lib/editorWorkspaceUtils';
import {
  LayoutMode,
  ThemeMode,
  DeviceMode,
  ConsoleMessage,
  StaticIssue,
  CodeTemplate,
  Project,
  CloudSaveStatus,
  EditorTab,
  WorkspacePreset,
  CollabProject,
  CollabInviteRole,
  CollabJoinRequest,
  CollabBlockedUser,
  CollabDirectInvite,
  UserInviteInboxItem,
  UserSearchResult,
  CollabSyncState,
  PresenceSession,
  PresenceUser,
  RemoteInsertFlash,
  CollabLineComment,
  CollabChatMessage,
  CollabPreviewSyncState,
  TemplatePrefs,
  TemplateRelatedLesson,
  VfsNode,
  VfsNodeType,
  VfsWorkspaceState,
} from './types';
import { CourseId } from './types/learning';
import {
  collabPresenceStore,
  useCollabEditLock,
  useCollabPresenceConnected,
} from './lib/collabPresenceStore';
import {
  GuestDraft,
  RecentProjectRef,
  capturePreviousGuestDraftOnStartup,
  deleteGuestDraft,
  getGuestDrafts,
  getRecentProjects,
  recordRecentProject,
  removeRecentProject,
} from './lib/draftsAndRecents';
import { useAuth } from './contexts/AuthContext';
import {
  formatPublicEmailOrUsername,
  getAccountIdentity,
  getVerifiedPublicEmail,
} from './lib/usernameAuth';
import {
  getUserProjects,
  getGuestProjects,
  saveProject,
  updateProject,
  deleteProject,
  getSharedProject,
  toggleShareProject,
  forkProject,
} from './services/projectService';
import {
  createCollabProject,
  convertPersonalToCollabProject,
  subscribeUserCollabProjects,
  subscribeCollabProject,
  updateCollabProjectMeta,
  updateCollabInviteSettings,
  updateCollabJoinCodeSettings,
  joinCollabProjectByInvite,
  changeCollabMemberRole,
  removeCollabMember,
  transferCollabOwnership,
  leaveCollabProject,
  deleteCollabProject,
  syncCollabPresenceMeta,
  savePendingCollabInvite,
  getPendingCollabInvite,
  clearPendingCollabInvite,
  subscribeOwnerPendingJoinRequests,
  subscribeBlockedCollabUsers,
  subscribeProjectSentInvites,
  subscribeUserInviteInbox,
  sendDirectCollabInvite,
  revokeDirectCollabInvite,
  acceptUserCollabInvite,
  declineUserCollabInvite,
  approveJoinRequest,
  rejectJoinRequest,
  blockAndRejectJoinRequest,
  unblockCollabUser,
} from './services/collabProjectService';
import { searchUsersForInvite } from './services/userService';
import {
  subscribeCollabComments,
  addCollabLineComment,
  replyCollabLineComment,
  toggleResolveCollabComment,
  deleteCollabLineComment,
  subscribeCollabMessages,
  sendCollabMessage,
  deleteCollabMessage,
  subscribeCollabPreviewSync,
  publishCollabPreviewSync,
} from './services/collabSideService';
import { CollabProvider, electCompactionLeader } from './lib/CollabProvider';
import {
  CANONICAL_CSS_DIR_ID,
  CANONICAL_HTML_FILE_ID,
  CANONICAL_JS_DIR_ID,
} from './lib/collabYjsHelpers';
import { PresenceManager, PresenceJoinLeaveNotice } from './lib/PresenceManager';
import { CollabEditLockManager } from './lib/CollabEditLockManager';
import {
  CollabEditLockBanner,
  CollabEditLockModal,
} from './components/collab/CollabEditLockModal';
import { getPresenceDisplayName, getUserPresenceColor } from './lib/presenceIdentity';
import { testConnection, isFirebaseConfigValid, firebaseConfigError, rtdb } from './lib/firebase';
import { combineCode, compilePreviewDocument, migrateProjectCode } from './lib/codeCompiler';
import { lintCssCode, lintHtmlCode, runStaticChecks } from './lib/staticLinter';
import {
  createNodesAtPath,
  createStarterVfsWorkspace,
  createVfsFromTabCodes,
  createVfsWorkspaceFromNodes,
  extractCanonicalTabCodesFromVfs,
  findNodeByPath,
  getEditorTabForLanguage,
  getFileLanguageFromName,
  getFolderDescendantIds,
  getMaxVfsNodeUpdatedAt,
  getNodePath,
  getVfsNodesSignature,
  getVfsStorageKey,
  isDescendantOrSelf,
  isHtmlFileName,
  isVfsWorkspaceEmpty,
  listAllFiles,
  listHtmlFiles,
  loadVfsWorkspace,
  pickPrimaryHtmlFile,
  resolveRelativeVfsPath,
  sanitizeVfsNodesMap,
  saveVfsWorkspace,
  validateNodeName,
} from './lib/vfsUtils';
import { compileVirtualProjectPreview, VfsMissingReference } from './lib/vfsCompiler';
import { buildSingleFileHtmlExport, exportTabProjectToZip, exportVfsProjectToZip } from './lib/vfsZipExport';
import { parseAndValidateZipBuffer } from './lib/vfsZipImport';
import {
  deleteLocalMediaBlobs,
  generateLocalAssetId,
  getLocalMediaRecord,
  isLocalAssetId,
  preloadLocalAssetUrls,
  revokeUnusedLocalAssetUrls,
  saveLocalMediaBlob,
  subscribeLocalMediaChanged,
} from './lib/localMediaStorage';
import {
  deleteCloudMediaObject,
  generateCloudAssetId,
  isCloudAssetId,
  isCloudStorageAvailable,
  isFirebaseStorageDownloadUrl,
  isGDriveRealAssetId,
  resolveCloudMediaUrl,
  startCloudMediaUpload,
} from './lib/cloudMediaStorage';
import { buildQuickMediaSnippet } from './lib/mediaSnippetBuilder';
import {
  isSimpleThreeTabFileList,
  vfsNodesToProjectFiles,
} from './lib/projectFileRules';
import {
  applyPathQuickFix,
  findReferencesToPath,
  runProjectLinkDiagnostics,
} from './lib/vfsDiagnostics';
import { QuickOpenModal } from './components/QuickOpenModal';
import { GlobalSearchModal } from './components/GlobalSearchModal';
import {
  loadLocalTemplatePrefs,
  loadCloudTemplatePrefs,
  saveCloudTemplatePrefs,
  toggleFavoriteTemplateId,
  recordRecentTemplateId,
} from './services/templatePrefsService';
import { setFullOverlayPaused } from './lib/adaptivePerformance';

const STORAGE_KEYS = {
  TABS_CODE: 'coderlive_code_tabs_v2',
  LEGACY_CODE: 'coderlive_code_content_v1',
  LAYOUT: 'coderlive_layout_mode_v1',
  THEME: 'coderlive_theme_mode_v1',
  SPLIT_RATIO: 'coderlive_split_ratio_v1',
  LAST_PROJECT_PREFIX: 'coderlive_last_project_',
  ACTIVITY_BAR: 'coderlive_activity_bar_visible_v1',
  COLLAB_PRIVACY_NOTICE_SEEN: 'coderlive_collab_privacy_notice_seen_v1',
};

const CollabConnectionBanner: React.FC<{
  isCollabActive: boolean;
  isBrowserOnline: boolean;
  collabSyncState: CollabSyncState;
  hasRtdb: boolean;
}> = React.memo(({ isCollabActive, isBrowserOnline, collabSyncState, hasRtdb }) => {
  const isPresenceConnected = useCollabPresenceConnected();
  if (!isCollabActive) return null;
  if (isBrowserOnline && collabSyncState !== 'offline' && (!hasRtdb || isPresenceConnected)) {
    return null;
  }
  return (
    <div className="bg-warning-soft border-b border-[var(--color-warning)]/30 text-warning px-4 pl-safe pr-safe py-1.5 text-xs font-medium flex flex-wrap items-center justify-center text-center gap-2 z-20 flex-shrink-0 animate-in fade-in">
      <WifiOff className="w-3.5 h-3.5 flex-shrink-0" strokeWidth={1.5} />
      <span>
        Mất kết nối, đang thử lại — các thay đổi đang được lưu tạm và sẽ tự đồng bộ lại khi có mạng.
      </span>
    </div>
  );
});

export default function App() {
  const viewport = useVisualViewport();
  const isSplitDesktop = viewport.width >= 768;
  const { currentUser, loading: authLoading, isDriveConnected, connectGoogleDrive } = useAuth();
  const { settings, updateSettings, toggleThemeMode } = useTheme();
  const theme = settings.mode;
  const handleToggleTheme = toggleThemeMode;
  const isFpsVisible = settings.showFps ?? isSplitDesktop;
  const handleToggleFps = useCallback(() => {
    updateSettings({ showFps: !isFpsVisible });
  }, [isFpsVisible, updateSettings]);

  const hideRemoteCursors = Boolean(settings.collabHideRemoteCursors);
  const hideOwnCursor = Boolean(settings.collabHideOwnCursor);
  const chatSoundEnabled = Boolean(settings.collabChatSound);

  // Layout mode: horizontal or vertical
  const [layout, setLayout] = useState<LayoutMode>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.LAYOUT);
    return saved === 'vertical' ? 'vertical' : 'horizontal';
  });

  // Active Editor Tab ('html' | 'css' | 'js')
  const [activeTab, setActiveTab] = useState<EditorTab>('html');

  // Virtual File System workspace (persisted in localStorage)
  const initialScratchVfs = useMemo<VfsWorkspaceState>(() => {
    const scratchGuestKey = getVfsStorageKey({
      isSharedView: false,
      collabProjectId: null,
      projectId: null,
      userId: null,
    });
    const saved = loadVfsWorkspace(scratchGuestKey);
    if (saved) return saved;
    try {
      const legacyRaw = localStorage.getItem(STORAGE_KEYS.TABS_CODE);
      if (legacyRaw) {
        const parsed = JSON.parse(legacyRaw);
        if (parsed && (parsed.htmlCode || parsed.cssCode || parsed.jsCode)) {
          return createVfsFromTabCodes(
            parsed.htmlCode || '',
            parsed.cssCode || '',
            parsed.jsCode || ''
          );
        }
      }
    } catch {}
    return createStarterVfsWorkspace();
  }, []);

  const initialLegacyCodes = useMemo(
    () => extractCanonicalTabCodesFromVfs(initialScratchVfs),
    [initialScratchVfs]
  );

  const [vfsWorkspace, setVfsWorkspace] = useState<VfsWorkspaceState>(initialScratchVfs);
  const vfsWorkspaceRef = useRef<VfsWorkspaceState>(vfsWorkspace);
  vfsWorkspaceRef.current = vfsWorkspace;
  const hydratedVfsKeyRef = useRef<string | null>(
    getVfsStorageKey({
      isSharedView: false,
      collabProjectId: null,
      projectId: null,
      userId: null,
    })
  );

  const [collabVfsWorkspace, setCollabVfsWorkspace] = useState<VfsWorkspaceState>(() =>
    createVfsFromTabCodes('', '', '', { isExplorerOpen: true })
  );
  const collabVfsWorkspaceRef = useRef<VfsWorkspaceState>(collabVfsWorkspace);
  collabVfsWorkspaceRef.current = collabVfsWorkspace;
  const collabVfsInitializedRef = useRef<boolean>(false);

  const commitVfsWorkspace = useCallback(
    (nextOrUpdater: VfsWorkspaceState | ((prev: VfsWorkspaceState) => VfsWorkspaceState)) => {
      const prev = vfsWorkspaceRef.current;
      const next = typeof nextOrUpdater === 'function' ? nextOrUpdater(prev) : nextOrUpdater;
      vfsWorkspaceRef.current = next;
      setVfsWorkspace(next);
      return next;
    },
    []
  );

  const commitCollabVfsWorkspace = useCallback(
    (nextOrUpdater: VfsWorkspaceState | ((prev: VfsWorkspaceState) => VfsWorkspaceState)) => {
      const prev = collabVfsWorkspaceRef.current;
      const next = typeof nextOrUpdater === 'function' ? nextOrUpdater(prev) : nextOrUpdater;
      collabVfsWorkspaceRef.current = next;
      setCollabVfsWorkspace(next);
      return next;
    },
    []
  );

  const resolvePersonalProjectVfs = useCallback(
    (project: Project, targetUserId?: string | null): VfsWorkspaceState => {
      const projVfsKey = getVfsStorageKey({
        isSharedView: false,
        projectId: project.id,
        userId: targetUserId ?? currentUser?.uid,
      });
      const localCached = loadVfsWorkspace(projVfsKey);
      const cloudVfs =
        project.vfsNodes && Object.keys(project.vfsNodes).length > 0
          ? createVfsWorkspaceFromNodes(project.vfsNodes)
          : null;

      if (localCached && cloudVfs) {
        const localMax = getMaxVfsNodeUpdatedAt(localCached.nodes);
        const cloudMax = getMaxVfsNodeUpdatedAt(cloudVfs.nodes);
        const cloudUpdatedMs = project.updatedAt ? Date.parse(project.updatedAt) || 0 : 0;
        if (cloudMax > localMax || cloudUpdatedMs > localMax) {
          const sameSig =
            getVfsNodesSignature(localCached.nodes) === getVfsNodesSignature(cloudVfs.nodes);
          if (sameSig) return localCached;
          const validOpenIds = localCached.openFileIds.filter((id) => Boolean(cloudVfs.nodes[id]));
          return {
            ...cloudVfs,
            activeFileId:
              localCached.activeFileId && cloudVfs.nodes[localCached.activeFileId]
                ? localCached.activeFileId
                : cloudVfs.activeFileId,
            openFileIds: validOpenIds.length > 0 ? validOpenIds : cloudVfs.openFileIds,
            isExplorerOpen: localCached.isExplorerOpen,
          };
        }
        return localCached;
      }

      return (
        localCached ||
        cloudVfs ||
        createVfsFromTabCodes(project.htmlCode, project.cssCode || '', project.jsCode || '')
      );
    },
    [currentUser?.uid]
  );

  const [previewVfsSnapshot, setPreviewVfsSnapshot] = useState<{
    nodes: VfsWorkspaceState['nodes'];
    activeHtmlId: string | null;
  }>(() => ({
    nodes: initialScratchVfs.nodes,
    activeHtmlId: initialScratchVfs.activePreviewHtmlId,
  }));
  const [previewNavHistory, setPreviewNavHistory] = useState<string[]>([]);
  const [previewForwardHistory, setPreviewForwardHistory] = useState<string[]>([]);
  const [previewFollowsActiveFile, setPreviewFollowsActiveFile] = useState<boolean>(true);
  const [isQuickOpenOpen, setIsQuickOpenOpen] = useState<boolean>(false);
  const [isGlobalSearchOpen, setIsGlobalSearchOpen] = useState<boolean>(false);
  const zipImportInputRef = useRef<HTMLInputElement>(null);
  const [isResetSampleModalOpen, setIsResetSampleModalOpen] = useState<boolean>(false);
  const [isExportingZip, setIsExportingZip] = useState<boolean>(false);

  // Code state (synchronized with active VFS files in VFS mode, or direct in Collab/Shared mode)
  const [htmlCode, setHtmlCode] = useState<string>(initialLegacyCodes.htmlCode);
  const [cssCode, setCssCode] = useState<string>(initialLegacyCodes.cssCode);
  const [jsCode, setJsCode] = useState<string>(initialLegacyCodes.jsCode);

  // Debounced snapshot cho sandbox preview iframe + source map + channel token
  const [previewSnapshot, setPreviewSnapshot] = useState<{
    html: string;
    css: string;
    js: string;
  }>({
    html: initialLegacyCodes.htmlCode,
    css: initialLegacyCodes.cssCode,
    js: initialLegacyCodes.jsCode,
  });
  const lastCompiledCodesRef = useRef<{ html: string; css: string; js: string }>({
    html: initialLegacyCodes.htmlCode,
    css: initialLegacyCodes.cssCode,
    js: initialLegacyCodes.jsCode,
  });
  const [refreshTrigger, setRefreshTrigger] = useState<number>(0);

  const updatePreviewSnapshot = useCallback(
    (html: string, css: string, js: string, clearErrors = true) => {
      lastCompiledCodesRef.current = { html, css, js };
      if (clearErrors) {
        setConsoleMessages([]);
      }
      setPreviewSnapshot({ html, css, js });
    },
    []
  );

  const [isCopied, setIsCopied] = useState<boolean>(false);
  const [activeTemplateId, setActiveTemplateId] = useState<string | undefined>(undefined);

  // Initial per-user workspace view state (preset, splitRatio)
  const initialWorkspaceView = useMemo(() => loadWorkspaceViewState(currentUser?.uid), []);

  // Split ratio for resizer
  const [splitRatio, setSplitRatio] = useState<number>(initialWorkspaceView.splitRatio);

  // Project and Cloud Persistence States
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProject, setActiveProject] = useState<Project | null>(null);
  const [collabProjects, setCollabProjects] = useState<CollabProject[]>([]);
  const [activeCollabProject, setActiveCollabProject] = useState<CollabProject | null>(null);
  const [projectTitle, setProjectTitle] = useState<string>('Dự án chưa đặt tên');
  const [cloudSaveStatus, setCloudSaveStatus] = useState<CloudSaveStatus>('idle');
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState<boolean>(false);
  const [isProjectsLoading, setIsProjectsLoading] = useState<boolean>(false);
  const [projectsLoadError, setProjectsLoadError] = useState<string | null>(null);
  const [guestDrafts, setGuestDrafts] = useState<GuestDraft[]>(() => getGuestDrafts());
  const [recentProjects, setRecentProjects] = useState<RecentProjectRef[]>([]);
  const [isSavingScratchToNewProject, setIsSavingScratchToNewProject] = useState<boolean>(false);
  const [pendingTemplate, setPendingTemplate] = useState<CodeTemplate | null>(null);
  const [previewingTemplate, setPreviewingTemplate] = useState<CodeTemplate | null>(null);
  const [templatePrefs, setTemplatePrefs] = useState<TemplatePrefs>(() =>
    loadLocalTemplatePrefs(null)
  );
  const [learningTarget, setLearningTarget] = useState<{
    courseId: CourseId;
    slug: string;
    nonce: number;
  } | null>(null);
  const templateReplaceUndoRef = useRef<{
    htmlCode: string;
    cssCode: string;
    jsCode: string;
    vfsSnapshot: VfsWorkspaceState | null;
    activeLanguages: LanguageId[];
    runHiddenTabs: RunHiddenTabs;
    activeTab: EditorTab;
    projectTitle: string;
    activeTemplateId?: string;
    isCollab: boolean;
    collabProjectId: string | null;
  } | null>(null);
  const hasCapturedGuestDraftRef = useRef<boolean>(false);
  const hasResolvedInitialAuthRef = useRef<boolean>(false);
  const hasGuestEditedVfsRef = useRef<boolean>(false);

  // Collaborative Team Modals & Flows
  const [defaultNewProjectType, setDefaultNewProjectType] = useState<'personal' | 'collab'>('personal');
  const [editingCollabProject, setEditingCollabProject] = useState<CollabProject | null>(null);
  const [inviteModalProjectId, setInviteModalProjectId] = useState<string | null>(null);
  const [membersModalProjectId, setMembersModalProjectId] = useState<string | null>(null);
  const [isJoinByCodeModalOpen, setIsJoinByCodeModalOpen] = useState<boolean>(false);
  const pendingOpenJoinByCodeRef = useRef<boolean>(false);
  const [isUserInvitesModalOpen, setIsUserInvitesModalOpen] = useState<boolean>(false);
  const [pendingJoinWaitState, setPendingJoinWaitState] = useState<PendingJoinWaitState | null>(null);
  const [pendingJoinRequestsByProject, setPendingJoinRequestsByProject] = useState<
    Record<string, CollabJoinRequest[]>
  >({});
  const [projectSentInvites, setProjectSentInvites] = useState<CollabDirectInvite[]>([]);
  const [userInviteInbox, setUserInviteInbox] = useState<UserInviteInboxItem[]>([]);
  const [blockedCollabUsers, setBlockedCollabUsers] = useState<CollabBlockedUser[]>([]);
  const [pendingRemovePersonalAfterConvert, setPendingRemovePersonalAfterConvert] = useState<Project | null>(null);
  const [collabProviderInstance, setCollabProviderInstance] = useState<CollabProvider | null>(null);
  const collabProviderRef = useRef<CollabProvider | null>(null);
  collabProviderRef.current = collabProviderInstance;
  const [collabSyncState, setCollabSyncState] = useState<CollabSyncState>('connecting');
  const [collabDocReady, setCollabDocReady] = useState<boolean>(false);
  const [isCollabCodeEmpty, setIsCollabCodeEmpty] = useState<boolean>(true);

  // Stage 3 Real-time Presence & Follow Mode State (stored externally via collabPresenceStore)
  const [isBrowserOnline, setIsBrowserOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [followingUid, setFollowingUid] = useState<string | null>(null);
  const followingUidRef = useRef<string | null>(null);
  followingUidRef.current = followingUid;
  const [jumpTarget, setJumpTarget] = useState<{ uid: string; tab: EditorTab; nonce: number } | null>(null);
  const presenceManagerRef = useRef<PresenceManager | null>(null);
  const editLockManagerRef = useRef<CollabEditLockManager | null>(null);
  const remoteSessionsRef = useRef<PresenceSession[]>([]);
  const highlightInsertsRef = useRef<boolean>(settings.collabHighlightInserts !== false);
  highlightInsertsRef.current = settings.collabHighlightInserts !== false;

  // Stage 4 Side Features & Privacy State
  const [collabLineComments, setCollabLineComments] = useState<CollabLineComment[]>([]);
  const [collabChatMessages, setCollabChatMessages] = useState<CollabChatMessage[]>([]);
  const [syncPreviewEnabled, setSyncPreviewEnabled] = useState<boolean>(false);
  const [syncedPreviewState, setSyncedPreviewState] = useState<CollabPreviewSyncState | null>(null);
  const [showCollabPrivacyNotice, setShowCollabPrivacyNotice] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_KEYS.COLLAB_PRIVACY_NOTICE_SEEN) !== '1';
    } catch {
      return false;
    }
  });

  // Shared Link Mode States
  const [isSharedView, setIsSharedView] = useState<boolean>(false);
  const [sharedProjectData, setSharedProjectData] = useState<Project | null>(null);
  const [sharedAuthorEmail, setSharedAuthorEmail] = useState<string | undefined>(undefined);

  const isCollabMode = Boolean(activeCollabProject && !isSharedView);
  const isVfsMode = !isSharedView;
  const activeVfsWorkspace = isCollabMode ? collabVfsWorkspace : vfsWorkspace;
  const activeVfsWorkspaceRef = isCollabMode ? collabVfsWorkspaceRef : vfsWorkspaceRef;

  const reconcileCollabVfsState = useCallback(
    (
      prev: VfsWorkspaceState,
      nextNodes: Record<string, VfsNode>,
      isInitialHydrate = false
    ): VfsWorkspaceState => {
      const openFileIds = prev.openFileIds.filter(
        (id) => Boolean(nextNodes[id] && nextNodes[id].type === 'file')
      );

      let activeFileId =
        prev.activeFileId && nextNodes[prev.activeFileId]?.type === 'file'
          ? prev.activeFileId
          : null;

      if (!activeFileId) {
        activeFileId =
          openFileIds[0] ||
          (nextNodes[CANONICAL_HTML_FILE_ID]?.type === 'file'
            ? CANONICAL_HTML_FILE_ID
            : null) ||
          pickPrimaryHtmlFile(nextNodes)?.id ||
          listAllFiles(nextNodes)[0]?.node.id ||
          null;
      }

      if (activeFileId && !openFileIds.includes(activeFileId)) {
        openFileIds.unshift(activeFileId);
      }

      const expandedFolderIds: Record<string, boolean> = {};
      for (const [fid, exp] of Object.entries(prev.expandedFolderIds)) {
        if (exp && nextNodes[fid]?.type === 'folder') {
          expandedFolderIds[fid] = true;
        }
      }
      if (isInitialHydrate) {
        if (nextNodes[CANONICAL_CSS_DIR_ID]?.type === 'folder') {
          expandedFolderIds[CANONICAL_CSS_DIR_ID] = true;
        }
        if (nextNodes[CANONICAL_JS_DIR_ID]?.type === 'folder') {
          expandedFolderIds[CANONICAL_JS_DIR_ID] = true;
        }
      }

      const activePreviewHtmlId =
        prev.activePreviewHtmlId &&
        nextNodes[prev.activePreviewHtmlId]?.type === 'file' &&
        isHtmlFileName(nextNodes[prev.activePreviewHtmlId].name)
          ? prev.activePreviewHtmlId
          : pickPrimaryHtmlFile(nextNodes)?.id || null;

      return {
        version: 1,
        nodes: nextNodes,
        activeFileId,
        openFileIds,
        expandedFolderIds,
        activePreviewHtmlId,
        isExplorerOpen: prev.isExplorerOpen,
      };
    },
    []
  );

  const currentVfsStorageKey = useMemo(
    () =>
      getVfsStorageKey({
        isSharedView,
        collabProjectId: activeCollabProject?.id,
        projectId: activeProject?.id,
        userId: currentUser?.uid,
      }),
    [isSharedView, activeCollabProject?.id, activeProject?.id, currentUser?.uid]
  );

  const currentAutoLink = activeVfsWorkspace.autoLink ?? true;

  // Đồng bộ URL cục bộ (IndexedDB Blob) và URL đám mây (Firebase Storage) cho mọi tệp media
  const [localAssetUrlMap, setLocalAssetUrlMap] = useState<Record<string, string>>({});
  const [missingLocalAssetIds, setMissingLocalAssetIds] = useState<Set<string>>(() => new Set());
  const [localMediaRefreshTick, setLocalMediaRefreshTick] = useState(0);
  const [mediaPreviewNodeId, setMediaPreviewNodeId] = useState<string | null>(null);
  const [showCodeWhileViewingMedia, setShowCodeWhileViewingMedia] = useState<boolean>(false);
  const [mediaInsertModalState, setMediaInsertModalState] = useState<{
    isOpen: boolean;
    initialNodeId: string | null;
  }>({ isOpen: false, initialNodeId: null });
  const [insertSnippetRequest, setInsertSnippetRequest] = useState<{
    snippet: string;
    nonce: number;
  } | null>(null);
  const insertSnippetNonceRef = useRef(0);

  const activeMediaProjectId = activeCollabProject?.id || activeProject?.id;
  const canUseCloudStorage = Boolean(
    isVfsMode &&
      !isSharedView &&
      activeMediaProjectId &&
      isDriveConnected &&
      isCloudStorageAvailable()
  );

  const mediaPreviewData = useMemo(() => {
    if (!isVfsMode || !mediaPreviewNodeId) return null;
    const node = activeVfsWorkspace.nodes[mediaPreviewNodeId];
    if (!node || node.type !== 'file' || !node.kind || node.kind === 'text') return null;
    return {
      node,
      filePath: getNodePath(activeVfsWorkspace.nodes, node.id),
    };
  }, [isVfsMode, mediaPreviewNodeId, activeVfsWorkspace.nodes]);

  useEffect(() => {
    return subscribeLocalMediaChanged(() => {
      setLocalMediaRefreshTick((t) => t + 1);
    });
  }, []);

  const localAssetSignature = useMemo(() => {
    const entries: string[] = [];
    for (const node of Object.values(activeVfsWorkspace.nodes)) {
      if (node.type === 'file' && isLocalAssetId(node.assetId)) {
        const p = getNodePath(activeVfsWorkspace.nodes, node.id);
        entries.push(`L:${node.assetId}:${p}`);
      } else if (node.type === 'file' && isCloudAssetId(node.assetId)) {
        const p = getNodePath(activeVfsWorkspace.nodes, node.id);
        const hasUrl = isFirebaseStorageDownloadUrl(node.data) ? '1' : '0';
        entries.push(`C:${node.assetId}:${p}:${hasUrl}`);
      }
    }
    return entries.sort().join('|');
  }, [activeVfsWorkspace.nodes]);

  useEffect(() => {
    let cancelled = false;
    const localEntries: Array<{ assetId: string; path: string }> = [];
    const cloudEntries: Array<{ assetId: string; path: string; data?: string }> = [];
    const activeIds = new Set<string>();
    for (const node of Object.values(activeVfsWorkspace.nodes)) {
      if (node.type === 'file' && isLocalAssetId(node.assetId) && node.assetId) {
        activeIds.add(node.assetId);
        localEntries.push({
          assetId: node.assetId,
          path: getNodePath(activeVfsWorkspace.nodes, node.id),
        });
      } else if (node.type === 'file' && isCloudAssetId(node.assetId) && node.assetId) {
        activeIds.add(node.assetId);
        cloudEntries.push({
          assetId: node.assetId,
          path: getNodePath(activeVfsWorkspace.nodes, node.id),
          data: node.data,
        });
      }
    }
    if (localEntries.length === 0 && cloudEntries.length === 0) {
      revokeUnusedLocalAssetUrls(activeIds);
      setLocalAssetUrlMap((prev) => (Object.keys(prev).length === 0 ? prev : {}));
      setMissingLocalAssetIds((prev) => (prev.size === 0 ? prev : new Set()));
      return;
    }

    void (async () => {
      try {
        const res = await preloadLocalAssetUrls(Array.from(activeIds));
        if (cancelled) return;
        const nextMap: Record<string, string> = {};
        const nextMissing = new Set<string>();
        for (const item of localEntries) {
          const url = res.urlsByAssetId[item.assetId];
          if (url) {
            nextMap[item.path] = url;
          } else {
            nextMissing.add(item.assetId);
          }
        }
        const unresolvedCloud: Array<{ assetId: string; path: string; data?: string }> = [];
        for (const item of cloudEntries) {
          if (isFirebaseStorageDownloadUrl(item.data)) {
            nextMap[item.path] = item.data!.trim();
          } else if (res.urlsByAssetId[item.assetId]) {
            nextMap[item.path] = res.urlsByAssetId[item.assetId];
          } else {
            unresolvedCloud.push(item);
          }
        }
        if (unresolvedCloud.length > 0) {
          await Promise.all(
            unresolvedCloud.map(async (item) => {
              const url = await resolveCloudMediaUrl({
                assetId: item.assetId,
                isCollab: isCollabMode,
                userId: currentUser?.uid,
                projectId: activeMediaProjectId,
                inlineDataUrl: item.data,
              });
              if (url) {
                nextMap[item.path] = url;
              }
            })
          );
        }
        if (cancelled) return;
        revokeUnusedLocalAssetUrls(activeIds);
        setLocalAssetUrlMap(nextMap);
        setMissingLocalAssetIds(nextMissing);
      } catch {}
    })();

    return () => {
      cancelled = true;
    };
  }, [localAssetSignature, localMediaRefreshTick, activeMediaProjectId, isCollabMode, currentUser?.uid, isDriveConnected]); // eslint-disable-line react-hooks/exhaustive-deps

  const compiledPreview = useMemo(() => {
    const token = `ch_${refreshTrigger}_${Date.now().toString(36)}_${Math.random()
      .toString(36)
      .slice(2, 9)}`;
    if (isVfsMode) {
      const compiled = compileVirtualProjectPreview(
        previewVfsSnapshot.nodes,
        previewVfsSnapshot.activeHtmlId,
        token,
        {
          fallbackInjectLegacyStyleAndScript: isCollabMode ? true : currentAutoLink,
          assetUrlMap: localAssetUrlMap,
        }
      );
      return {
        token,
        ...compiled,
        isVfs: true as const,
      };
    }
    const compiled = compilePreviewDocument(
      previewSnapshot.html,
      previewSnapshot.css,
      previewSnapshot.js,
      token
    );
    return {
      token,
      ...compiled,
      activeHtmlId: null as string | null,
      activeHtmlPath: null as string | null,
      missingReferences: [] as VfsMissingReference[],
      fileIndexMap: {} as Record<number, string>,
      problems: [] as Array<{
        id: string;
        severity: 'error' | 'warn' | 'info';
        filePath: string;
        line: number;
        col: number;
        message: string;
        ruleId: string;
      }>,
      isVfs: false as const,
    };
  }, [isVfsMode, isCollabMode, currentAutoLink, previewVfsSnapshot, previewSnapshot, refreshTrigger, localAssetUrlMap]);

  const vfsHtmlPages = useMemo(() => {
    if (!isVfsMode) return undefined;
    return listHtmlFiles(activeVfsWorkspace.nodes).map(({ node, path }) => ({
      id: node.id,
      path,
      name: node.name,
    }));
  }, [isVfsMode, activeVfsWorkspace.nodes]);

  const activeProjectFiles = useMemo(
    () => (isVfsMode ? vfsNodesToProjectFiles(activeVfsWorkspace.nodes) : []),
    [isVfsMode, activeVfsWorkspace.nodes]
  );

  const isMultiFileProject = useMemo(
    () => isVfsMode && !isSimpleThreeTabFileList(activeProjectFiles.map((f) => f.path)),
    [isVfsMode, activeProjectFiles]
  );

  const activeVfsFileNode = useMemo(() => {
    if (!isVfsMode || !activeVfsWorkspace.activeFileId) return null;
    const node = activeVfsWorkspace.nodes[activeVfsWorkspace.activeFileId];
    return node && node.type === 'file' ? node : null;
  }, [isVfsMode, activeVfsWorkspace.activeFileId, activeVfsWorkspace.nodes]);

  // Modals & Panels
  const [isClearModalOpen, setIsClearModalOpen] = useState(false);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalInitialMode, setAuthModalInitialMode] = useState<'login' | 'signup'>('login');
  const [isProjectsPanelOpen, setIsProjectsPanelOpen] = useState(false);
  const [isDownloadModalOpen, setIsDownloadModalOpen] = useState(false);
  const [isGuestPromptOpen, setIsGuestPromptOpen] = useState(false);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [isLearningOpen, setIsLearningOpen] = useState(false);
  const [isCloudDiagnosticOpen, setIsCloudDiagnosticOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<'code' | 'preview'>('code');

  // Stage 1 Test Background Pattern
  const [isTestPatternActive, setIsTestPatternActive] = useState<boolean>(false);
  const testPatternTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const handleTriggerTestPattern = useCallback(() => {
    setIsTestPatternActive(true);
    if (testPatternTimeoutRef.current) clearTimeout(testPatternTimeoutRef.current);
    testPatternTimeoutRef.current = setTimeout(() => {
      setIsTestPatternActive(false);
    }, 3000);
  }, []);

  useEffect(() => {
    return () => {
      if (testPatternTimeoutRef.current) clearTimeout(testPatternTimeoutRef.current);
    };
  }, []);

  // Active Languages for Tabs ('html' | 'css' | 'js') & whether hidden tabs still contribute to preview
  const initialScratchTabView = useMemo(
    () =>
      loadTabViewSettings(
        getTabViewStorageKey({ isSharedView: false, collabProjectId: null, projectId: null, userId: null }),
        CANONICAL_LANGUAGES
      ),
    []
  );
  const [activeLanguages, setActiveLanguages] = useState<LanguageId[]>(initialScratchTabView.languages);
  const [runHiddenTabs, setRunHiddenTabs] = useState<RunHiddenTabs>(initialScratchTabView.runHiddenTabs);

  // Project Modal State (Create & Edit)
  const [isProjectModalOpen, setIsProjectModalOpen] = useState<boolean>(false);
  const [projectModalMode, setProjectModalMode] = useState<'create' | 'edit'>('create');
  const [editingProject, setEditingProject] = useState<Project | null>(null);

  // Tab removal confirmation state
  const [isConfirmRemoveTabOpen, setIsConfirmRemoveTabOpen] = useState<boolean>(false);
  const [pendingRemoveLang, setPendingRemoveLang] = useState<'css' | 'js' | null>(null);
  const [keepHiddenCodeInPreview, setKeepHiddenCodeInPreview] = useState<boolean>(true);

  // Toast feedback state
  const [toastMessage, setToastMessage] = useState<string>('');
  const [toastType, setToastType] = useState<'success' | 'info' | 'warning' | 'danger'>('success');
  const [isToastVisible, setIsToastVisible] = useState<boolean>(false);
  const [toastActionLabel, setToastActionLabel] = useState<string | undefined>(undefined);
  const toastActionCallbackRef = useRef<(() => void) | undefined>(undefined);
  const toastTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const showToast = useCallback(
    (
      msg: string,
      type: 'success' | 'info' | 'warning' | 'danger' = 'success',
      options?: { durationMs?: number; actionLabel?: string; onAction?: () => void }
    ) => {
      setToastMessage(msg);
      setToastType(type);
      setToastActionLabel(options?.actionLabel);
      toastActionCallbackRef.current = options?.onAction;
      setIsToastVisible(true);
      if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
      toastTimeoutRef.current = setTimeout(() => {
        setIsToastVisible(false);
        setToastActionLabel(undefined);
        toastActionCallbackRef.current = undefined;
      }, options?.durationMs ?? 3000);
    },
    []
  );

  const handleOpenNewProjectModal = useCallback((defaultType: 'personal' | 'collab' = 'personal') => {
    setIsSavingScratchToNewProject(false);
    setProjectModalMode('create');
    setEditingProject(null);
    setEditingCollabProject(null);
    setDefaultNewProjectType(defaultType);
    setIsProjectModalOpen(true);
  }, []);

  const handleOpenEditProjectModal = useCallback((proj: Project) => {
    setIsSavingScratchToNewProject(false);
    setProjectModalMode('edit');
    setEditingProject(proj);
    setEditingCollabProject(null);
    setIsProjectModalOpen(true);
  }, []);

  const handleOpenEditCollabProjectModal = useCallback((proj: CollabProject) => {
    setIsSavingScratchToNewProject(false);
    setProjectModalMode('edit');
    setEditingProject(null);
    setEditingCollabProject(proj);
    setIsProjectModalOpen(true);
  }, []);

  // Workspace Preset (only split-horizontal / split-vertical)
  const [workspacePreset, setWorkspacePreset] = useState<WorkspacePreset>(initialWorkspaceView.preset);
  const [lastSplitPreset, setLastSplitPreset] = useState<'split-horizontal' | 'split-vertical'>(
    initialWorkspaceView.lastSplitPreset
  );
  const hydratedWorkspaceUidRef = useRef<string | null | undefined>(undefined);

  // Activity bar visibility state
  const [isActivityBarVisible, setIsActivityBarVisible] = useState<boolean>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.ACTIVITY_BAR);
    return saved !== 'false';
  });

  // Command palette & drawer states
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isTemplatesDrawerOpen, setIsTemplatesDrawerOpen] = useState(false);
  const [isPersonalizeOpen, setIsPersonalizeOpen] = useState(false);

  // Ephemeral pane expand state (never persisted across refresh)
  const [expandedPane, setExpandedPane] = useState<'code' | 'preview' | null>(null);
  const expandedPaneRef = useRef<'code' | 'preview' | null>(null);
  expandedPaneRef.current = expandedPane;
  const [editorFocusNonce, setEditorFocusNonce] = useState<number>(0);
  const [closeMenusNonce, setCloseMenusNonce] = useState<number>(0);
  const [hasMountedLearn, setHasMountedLearn] = useState<boolean>(false);
  const [cheatSheetTarget, setCheatSheetTarget] = useState<{
    courseId: CourseId;
    entryId: string;
    nonce: number;
  } | null>(null);
  const isApplyingHashRouteRef = useRef<boolean>(false);
  const learnRouteHashRef = useRef<string>('#/learn');

  useEffect(() => {
    if (isLearningOpen) {
      setHasMountedLearn(true);
    }
  }, [isLearningOpen]);

  // Hydrate workspace view state when user changes
  useEffect(() => {
    if (authLoading) return;
    const uid = currentUser?.uid || null;
    if (hydratedWorkspaceUidRef.current === uid) return;
    hydratedWorkspaceUidRef.current = uid;
    const loaded = loadWorkspaceViewState(uid);
    setWorkspacePreset(loaded.preset);
    setSplitRatio(loaded.splitRatio);
    setLastSplitPreset(loaded.lastSplitPreset);
    setLayout(loaded.lastSplitPreset === 'split-vertical' ? 'vertical' : 'horizontal');
  }, [authLoading, currentUser?.uid]);

  // Persist workspace view state per user
  useEffect(() => {
    if (authLoading) return;
    saveWorkspaceViewState(currentUser?.uid, {
      preset: workspacePreset,
      splitRatio,
      lastSplitPreset,
    });
  }, [
    authLoading,
    currentUser?.uid,
    workspacePreset,
    splitRatio,
    lastSplitPreset,
  ]);

  const handleSetWorkspacePreset = useCallback((preset: WorkspacePreset) => {
    setExpandedPane(null);
    if (preset === 'split-vertical') {
      setLayout('vertical');
      setLastSplitPreset('split-vertical');
      setWorkspacePreset('split-vertical');
    } else {
      setLayout('horizontal');
      setLastSplitPreset('split-horizontal');
      setWorkspacePreset('split-horizontal');
    }
  }, []);

  const handleToggleExpandCode = useCallback(() => {
    setExpandedPane((prev) => (prev === 'code' ? null : 'code'));
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setMobileTab('code');
    }
    setEditorFocusNonce((n) => n + 1);
  }, []);

  const handleToggleExpandPreview = useCallback(() => {
    setExpandedPane((prev) => {
      const next = prev === 'preview' ? null : 'preview';
      if (next === null) {
        setEditorFocusNonce((n) => n + 1);
      }
      return next;
    });
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setMobileTab('preview');
    }
  }, []);

  const handleGoHome = useCallback(() => {
    if (typeof window !== 'undefined') {
      const currentHash = window.location.hash;
      const baseHref = `${window.location.pathname}${window.location.search}`;
      if (currentHash && currentHash !== '#/' && currentHash !== '#') {
        window.history.pushState(null, '', `${baseHref}#/`);
      } else if (!currentHash || currentHash === '#') {
        window.history.replaceState(null, '', `${baseHref}#/`);
      }
    }

    setIsCommandPaletteOpen(false);
    setIsTemplatesDrawerOpen(false);
    setPreviewingTemplate(null);
    setPendingTemplate(null);
    setIsPersonalizeOpen(false);
    setIsProjectsPanelOpen(false);
    setIsProjectModalOpen(false);
    setIsSavingScratchToNewProject(false);
    setEditingProject(null);
    setEditingCollabProject(null);
    setIsClearModalOpen(false);
    setIsAuthModalOpen(false);
    setIsDownloadModalOpen(false);
    setIsGuestPromptOpen(false);
    setIsShareModalOpen(false);
    setIsCloudDiagnosticOpen(false);
    setInviteModalProjectId(null);
    setMembersModalProjectId(null);
    setIsJoinByCodeModalOpen(false);
    setPendingJoinWaitState(null);
    setIsUserInvitesModalOpen(false);
    setIsConfirmRemoveTabOpen(false);
    setPendingRemoveLang(null);
    setPendingRemovePersonalAfterConvert(null);
    setExpandedPane(null);
    setIsLearningOpen(false);
    setMobileTab('code');
    setCloseMenusNonce((n) => n + 1);
    setEditorFocusNonce((n) => n + 1);
  }, []);

  const handleToggleActivityBar = useCallback(() => {
    setIsActivityBarVisible((prev) => {
      const next = !prev;
      localStorage.setItem(STORAGE_KEYS.ACTIVITY_BAR, String(next));
      return next;
    });
  }, []);

  // (Global keyboard shortcuts are consolidated into useGlobalKeyboardShortcuts below)

  // Track previous user to detect guest-to-login transitions
  const prevUserRef = useRef<string | null>(null);
  const guestCodeSnapshotRef = useRef<{ html: string; css: string; js: string }>({ html: '', css: '', js: '' });

  // Console messages, static HTML/CSS checks & cursor jump target
  const [consoleMessages, setConsoleMessages] = useState<ConsoleMessage[]>([]);
  const consoleMessagesRef = useRef<ConsoleMessage[]>([]);
  consoleMessagesRef.current = consoleMessages;
  const [staticIssues, setStaticIssues] = useState<StaticIssue[]>([]);
  const mergedStaticIssues = useMemo<StaticIssue[]>(() => {
    if (!isVfsMode || !compiledPreview.problems || compiledPreview.problems.length === 0) {
      return staticIssues;
    }
    const localMissing = compiledPreview.problems.filter((p) => p.ruleId === 'missing-local-asset');
    if (localMissing.length === 0) return staticIssues;
    const extras: StaticIssue[] = localMissing.map((p) => {
      const ext = p.filePath.split('.').pop()?.toLowerCase() || '';
      const tab: EditorTab = ext === 'css' ? 'css' : ext === 'js' || ext === 'mjs' ? 'js' : 'html';
      return {
        id: p.id,
        severity: 'info',
        category: 'project',
        tab,
        line: p.line || 1,
        col: p.col || 1,
        message: p.message,
        ruleId: p.ruleId,
        filePath: p.filePath,
      };
    });
    return [...staticIssues, ...extras];
  }, [isVfsMode, compiledPreview.problems, staticIssues]);
  const [cursorJumpTarget, setCursorJumpTarget] = useState<{
    tab: EditorTab;
    filePath?: string | null;
    line: number;
    col?: number;
    nonce: number;
    selectOpeningTag?: boolean;
    flashLine?: boolean;
  } | null>(null);
  const [appliedHighlightTarget, setAppliedHighlightTarget] = useState<{
    tab: EditorTab;
    ranges: Array<{ fromLine: number; toLine: number }>;
    nonce: number;
  } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const isCodeEmpty =
    activeCollabProject && !isSharedView
      ? isCollabCodeEmpty
      : isVfsMode
      ? isVfsWorkspaceEmpty(vfsWorkspace)
      : !htmlCode && !cssCode && !jsCode;

  const activeLanguagesRef = useRef<LanguageId[]>(activeLanguages);
  activeLanguagesRef.current = activeLanguages;
  const runHiddenTabsRef = useRef<RunHiddenTabs>(runHiddenTabs);
  runHiddenTabsRef.current = runHiddenTabs;
  const activeTabRef = useRef<EditorTab>(activeTab);
  activeTabRef.current = activeTab;

  const getLiveCodes = useCallback((): { html: string; css: string; js: string } => {
    if (isCollabMode) {
      const legacy = extractCanonicalTabCodesFromVfs(collabVfsWorkspaceRef.current);
      if (legacy.htmlCode || legacy.cssCode || legacy.jsCode) {
        return { html: legacy.htmlCode, css: legacy.cssCode, js: legacy.jsCode };
      }
      if (collabProviderRef.current) {
        const snap = collabProviderRef.current.getCodeSnapshot();
        return { html: snap.htmlCode, css: snap.cssCode, js: snap.jsCode };
      }
      return { html: '', css: '', js: '' };
    }
    if (isVfsMode) {
      const legacy = extractCanonicalTabCodesFromVfs(vfsWorkspaceRef.current);
      return { html: legacy.htmlCode, css: legacy.cssCode, js: legacy.jsCode };
    }
    return { html: htmlCode, css: cssCode, js: jsCode };
  }, [isCollabMode, isVfsMode, htmlCode, cssCode, jsCode]);

  // Test Firebase connection on boot (avoid spawning 39 hidden template iframes automatically)
  useEffect(() => {
    testConnection();
  }, []);

  // Load & sync template preferences (favorites + recent 4)
  useEffect(() => {
    if (authLoading) return;
    const uid = currentUser?.uid;
    if (!uid) {
      setTemplatePrefs(loadLocalTemplatePrefs(null));
      return;
    }
    let cancelled = false;
    setTemplatePrefs(loadLocalTemplatePrefs(uid));
    loadCloudTemplatePrefs(uid).then((merged) => {
      if (!cancelled) {
        setTemplatePrefs(merged);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [authLoading, currentUser?.uid]);

  // Clear one-step template replace snapshot whenever active project switches
  useEffect(() => {
    templateReplaceUndoRef.current = null;
  }, [activeProject?.id, activeCollabProject?.id, isSharedView]);

  // Save layout preference
  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.LAYOUT, layout);
  }, [layout]);

  // Save split ratio preference
  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.SPLIT_RATIO, splitRatio.toString());
  }, [splitRatio]);

  // Warn before closing tab only when unsaved non-empty changes exist
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasUnsavedChanges && !isCodeEmpty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedChanges, isCodeEmpty]);

  // Derived collaborative team project permissions + Stage 3 Single-Editor-Per-Account guard
  const editLockState = useCollabEditLock();
  const activeCollabRole =
    activeCollabProject && currentUser
      ? activeCollabProject.members[currentUser.uid]
      : undefined;
  const isCollabViewer = Boolean(activeCollabProject && activeCollabRole === 'viewer');
  const isCollabOwner = Boolean(
    activeCollabProject &&
      currentUser &&
      activeCollabProject.ownerId === currentUser.uid &&
      activeCollabRole === 'owner'
  );
  const isCollabLockReadOnly = Boolean(
    activeCollabProject &&
      !isSharedView &&
      !isCollabViewer &&
      (editLockState.status === 'readonly_conflict' ||
        editLockState.status === 'takeover_available')
  );
  const isEditorReadOnly = isSharedView || isCollabViewer || isCollabLockReadOnly;

  const resolvedInviteModalProject = useMemo(() => {
    if (!inviteModalProjectId) return null;
    return (
      collabProjects.find((p) => p.id === inviteModalProjectId) ||
      (activeCollabProject?.id === inviteModalProjectId ? activeCollabProject : null)
    );
  }, [collabProjects, inviteModalProjectId, activeCollabProject]);

  const resolvedMembersModalProject = useMemo(() => {
    if (!membersModalProjectId) return null;
    return (
      collabProjects.find((p) => p.id === membersModalProjectId) ||
      (activeCollabProject?.id === membersModalProjectId ? activeCollabProject : null)
    );
  }, [collabProjects, membersModalProjectId, activeCollabProject]);

  // Lắng nghe yêu cầu tham gia theo thời gian thực cho các dự án nhóm mà người dùng là chủ sở hữu
  const ownedCollabProjectIdsKey = useMemo(() => {
    if (!currentUser || isSharedView) return '';
    const ids = new Set<string>();
    for (const p of collabProjects) {
      if (p.ownerId === currentUser.uid) ids.add(p.id);
    }
    if (activeCollabProject && activeCollabProject.ownerId === currentUser.uid) {
      ids.add(activeCollabProject.id);
    }
    if (resolvedInviteModalProject && resolvedInviteModalProject.ownerId === currentUser.uid) {
      ids.add(resolvedInviteModalProject.id);
    }
    return Array.from(ids).sort().join(',');
  }, [
    currentUser?.uid,
    isSharedView,
    collabProjects,
    activeCollabProject?.id,
    activeCollabProject?.ownerId,
    resolvedInviteModalProject?.id,
    resolvedInviteModalProject?.ownerId,
  ]);

  const seenRequestKeysRef = useRef<Record<string, Set<string>>>({});
  const initializedOwnerRequestsRef = useRef<string | null>(null);
  const inviteModalProjectIdRef = useRef<string | null>(null);
  inviteModalProjectIdRef.current = inviteModalProjectId;

  useEffect(() => {
    const ownerUid = currentUser?.uid || '';
    if (!ownerUid || !ownedCollabProjectIdsKey) {
      setPendingJoinRequestsByProject({});
      seenRequestKeysRef.current = {};
      initializedOwnerRequestsRef.current = null;
      return;
    }

    const projectIds = ownedCollabProjectIdsKey.split(',').filter(Boolean);
    const activeSet = new Set(projectIds);

    for (const cachedId of Object.keys(seenRequestKeysRef.current)) {
      if (!activeSet.has(cachedId)) {
        delete seenRequestKeysRef.current[cachedId];
      }
    }

    const unsub = subscribeOwnerPendingJoinRequests(ownerUid, (allRequests) => {
      const grouped: Record<string, CollabJoinRequest[]> = {};
      for (const req of allRequests) {
        if (!activeSet.has(req.projectId)) continue;
        if (!grouped[req.projectId]) grouped[req.projectId] = [];
        grouped[req.projectId].push(req);
      }

      setPendingJoinRequestsByProject(grouped);

      if (initializedOwnerRequestsRef.current !== ownerUid) {
        initializedOwnerRequestsRef.current = ownerUid;
        const nextSeen: Record<string, Set<string>> = {};
        for (const [projId, list] of Object.entries(grouped)) {
          nextSeen[projId] = new Set(list.map((r) => r.requesterUid));
        }
        seenRequestKeysRef.current = nextSeen;
        return;
      }

      const newlyArrived: CollabJoinRequest[] = [];
      const nextSeen: Record<string, Set<string>> = {};
      for (const [projId, list] of Object.entries(grouped)) {
        const prevSeen = seenRequestKeysRef.current[projId] || new Set<string>();
        nextSeen[projId] = new Set(list.map((r) => r.requesterUid));
        if (inviteModalProjectIdRef.current !== projId) {
          list.forEach((r) => {
            if (!prevSeen.has(r.requesterUid)) {
              newlyArrived.push(r);
            }
          });
        }
      }
      seenRequestKeysRef.current = nextSeen;

      if (newlyArrived.length > 0) {
        showToast(
          newlyArrived.length === 1
            ? `${newlyArrived[0].requesterName} đang xin tham gia dự án "${newlyArrived[0].projectTitle}"`
            : `Có ${newlyArrived.length} yêu cầu tham gia dự án mới`,
          'info'
        );
      }
    });

    return () => {
      unsub();
    };
  }, [currentUser?.uid, ownedCollabProjectIdsKey, showToast]);

  const pendingJoinRequestCountsByProject = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const [projId, list] of Object.entries(pendingJoinRequestsByProject)) {
      if (list.length > 0) counts[projId] = list.length;
    }
    return counts;
  }, [pendingJoinRequestsByProject]);

  const totalOwnerPendingRequestsCount = useMemo(
    () =>
      Object.values(pendingJoinRequestsByProject).reduce(
        (sum, list) => sum + list.length,
        0
      ),
    [pendingJoinRequestsByProject]
  );

  const activeOwnerPendingRequestsCount =
    isCollabOwner && activeCollabProject
      ? (pendingJoinRequestsByProject[activeCollabProject.id]?.length || 0)
      : 0;

  const inviteModalPendingRequests = resolvedInviteModalProject
    ? pendingJoinRequestsByProject[resolvedInviteModalProject.id] || []
    : [];

  useEffect(() => {
    if (
      !resolvedInviteModalProject ||
      !currentUser ||
      resolvedInviteModalProject.ownerId !== currentUser.uid
    ) {
      setBlockedCollabUsers([]);
      setProjectSentInvites([]);
      return;
    }
    const unsubBlocked = subscribeBlockedCollabUsers(resolvedInviteModalProject.id, (list) => {
      setBlockedCollabUsers(list);
    });
    const unsubSent = subscribeProjectSentInvites(resolvedInviteModalProject.id, (list) => {
      setProjectSentInvites(list);
    });
    return () => {
      unsubBlocked();
      unsubSent();
    };
  }, [resolvedInviteModalProject?.id, currentUser?.uid]);

  const seenInboxInviteKeysRef = useRef<Set<string>>(new Set());
  const inboxInitializedForUidRef = useRef<string | null>(null);

  useEffect(() => {
    if (!currentUser || isSharedView) {
      setUserInviteInbox([]);
      seenInboxInviteKeysRef.current = new Set();
      inboxInitializedForUidRef.current = null;
      return;
    }

    const uid = currentUser.uid;
    inboxInitializedForUidRef.current = null;
    seenInboxInviteKeysRef.current = new Set();

    const unsub = subscribeUserInviteInbox(uid, (invites) => {
      setUserInviteInbox(invites);
      if (inboxInitializedForUidRef.current !== uid) {
        inboxInitializedForUidRef.current = uid;
        seenInboxInviteKeysRef.current = new Set(invites.map((i) => i.projectId));
        return;
      }

      const newlyArrived = invites.filter((i) => !seenInboxInviteKeysRef.current.has(i.projectId));
      seenInboxInviteKeysRef.current = new Set(invites.map((i) => i.projectId));
      if (newlyArrived.length > 0 && !isUserInvitesModalOpen) {
        showToast(
          newlyArrived.length === 1
            ? `Bạn nhận được lời mời tham gia "${newlyArrived[0].projectTitle}"`
            : `Bạn nhận được ${newlyArrived.length} lời mời tham gia dự án mới`,
          'info'
        );
      }
    });

    return () => unsub();
  }, [currentUser?.uid, isSharedView]);

  const handleSearchUsersForInvite = useCallback(
    async (
      queryText: string,
      options?: { includeSelf?: boolean }
    ): Promise<UserSearchResult[]> => {
      if (!currentUser) return [];
      return searchUsersForInvite(queryText, currentUser.uid, options);
    },
    [currentUser?.uid]
  );

  // Check URL parameters for Shared Project OR Collab Invite on mount
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const shareUid = params.get('share');
    const shareProjId = params.get('project');
    const collabId = params.get('collab');
    const inviteToken = params.get('invite');

    if (collabId && inviteToken) {
      savePendingCollabInvite({ projectId: collabId, token: inviteToken });
    } else if (shareUid && shareProjId) {
      getSharedProject(shareUid, shareProjId)
        .then((proj) => {
          if (proj) {
            setIsSharedView(true);
            setSharedProjectData(proj);
            setProjectTitle(proj.title);
            setHtmlCode(proj.htmlCode);
            setCssCode(proj.cssCode || '');
            setJsCode(proj.jsCode || '');
            setSharedAuthorEmail(formatPublicEmailOrUsername(proj.authorEmail) || undefined);
            updatePreviewSnapshot(proj.htmlCode, proj.cssCode || '', proj.jsCode || '');
          } else {
            console.warn('Không tìm thấy dự án được chia sẻ hoặc chia sẻ đã bị tắt.');
          }
        })
        .catch((err) => console.error('Lỗi khi mở liên kết chia sẻ:', err));
    }
  }, []);

  // Subscribe to user's collaborative projects when signed in
  useEffect(() => {
    if (authLoading || !currentUser || isSharedView) {
      if (!currentUser) {
        setCollabProjects([]);
        setActiveCollabProject(null);
      }
      return;
    }

    const unsubscribe = subscribeUserCollabProjects(currentUser.uid, (list) => {
      setCollabProjects(list);
    });
    return () => unsubscribe();
  }, [currentUser, authLoading, isSharedView]);

  // Subscribe to currently active collaborative project for instant permission/removal enforcement
  useEffect(() => {
    if (!activeCollabProject?.id || !currentUser?.uid) return;
    const targetId = activeCollabProject.id;

    const unsubscribe = subscribeCollabProject(
      targetId,
      currentUser.uid,
      (updated) => {
        setActiveCollabProject(updated);
        setProjectTitle(updated.title);
      },
      () => {
        // Thành viên bị xóa hoặc dự án đã bị xóa -> mất quyền truy cập ngay lập tức
        setActiveCollabProject(null);
        setInviteModalProjectId((prev) => (prev === targetId ? null : prev));
        setMembersModalProjectId((prev) => (prev === targetId ? null : prev));
        setHasUnsavedChanges(false);
        setCloudSaveStatus('idle');

        if (projects.length > 0) {
          const fallback = projects[0];
          const fallbackKey = getVfsStorageKey({
            isSharedView: false,
            projectId: fallback.id,
            userId: currentUser?.uid,
          });
          const fallbackVfs = resolvePersonalProjectVfs(fallback, currentUser?.uid);
          const legacy = extractCanonicalTabCodesFromVfs(fallbackVfs);
          setActiveProject(fallback);
          saveVfsWorkspace(fallbackKey, fallbackVfs);
          hydratedVfsKeyRef.current = fallbackKey;
          commitVfsWorkspace(fallbackVfs);
          setPreviewVfsSnapshot({
            nodes: fallbackVfs.nodes,
            activeHtmlId: fallbackVfs.activePreviewHtmlId,
          });
          setPreviewNavHistory([]);
          setProjectTitle(fallback.title);
          setHtmlCode(legacy.htmlCode);
          setCssCode(legacy.cssCode);
          setJsCode(legacy.jsCode);
          const langs = (fallback.languages && fallback.languages.length > 0
            ? fallback.languages
            : ['html', 'css', 'js']) as ('html' | 'css' | 'js')[];
          setActiveLanguages(langs);
          updatePreviewSnapshot(legacy.htmlCode, legacy.cssCode, legacy.jsCode);
        } else {
          const blankVfs = createVfsFromTabCodes('', '', '');
          setActiveProject(null);
          hydratedVfsKeyRef.current = getVfsStorageKey({
            isSharedView: false,
            collabProjectId: null,
            projectId: null,
            userId: currentUser?.uid,
          });
          commitVfsWorkspace(blankVfs);
          setPreviewVfsSnapshot({
            nodes: blankVfs.nodes,
            activeHtmlId: blankVfs.activePreviewHtmlId,
          });
          setPreviewNavHistory([]);
          setProjectTitle('Dự án chưa đặt tên');
          setHtmlCode('');
          setCssCode('');
          setJsCode('');
          setActiveTemplateId(undefined);
          setActiveLanguages(['html', 'css', 'js']);
          setRunHiddenTabs({ css: true, js: true });
          setActiveTab('html');
          updatePreviewSnapshot('', '', '');
          setStaticIssues([]);
        }

        showToast('Bạn không còn quyền truy cập dự án nhóm này');
      }
    );

    return () => unsubscribe();
  }, [activeCollabProject?.id, currentUser?.uid]);

  // Mount & lifecycle for real-time Yjs CollabProvider
  useEffect(() => {
    const projectId = activeCollabProject?.id;
    const uid = currentUser?.uid;
    collabVfsInitializedRef.current = false;
    setPreviewNavHistory([]);
    if (!projectId || !uid || isSharedView) {
      setCollabProviderInstance(null);
      setCollabDocReady(false);
      setCollabSyncState('connecting');
      setIsCollabCodeEmpty(true);
      return;
    }

    let isCancelled = false;
    let hasAppliedInitialSnapshotPreview = false;
    let flashPruneTimer: ReturnType<typeof setTimeout> | null = null;
    setCollabDocReady(false);
    setCollabSyncState('connecting');
    commitCollabVfsWorkspace((prev) =>
      createVfsFromTabCodes('', '', '', { isExplorerOpen: prev.isExplorerOpen })
    );

    const syncCollabVfs = (
      nextNodes: Record<string, VfsNode>,
      isInitialized: boolean,
      isInitialHydrate = false
    ): VfsWorkspaceState => {
      collabVfsInitializedRef.current = isInitialized;
      const nextVfs = reconcileCollabVfsState(
        collabVfsWorkspaceRef.current,
        nextNodes,
        isInitialHydrate
      );
      collabVfsWorkspaceRef.current = nextVfs;
      setCollabVfsWorkspace(nextVfs);
      setPreviewNavHistory((prev) =>
        prev.filter((id) => Boolean(nextNodes[id] && isHtmlFileName(nextNodes[id].name)))
      );
      setIsCollabCodeEmpty(isVfsWorkspaceEmpty(nextVfs));

      if (nextVfs.activeFileId && nextNodes[nextVfs.activeFileId]) {
        const nextTab = getEditorTabForLanguage(
          getFileLanguageFromName(nextNodes[nextVfs.activeFileId].name)
        );
        setActiveTab((prevTab) => (prevTab === nextTab ? prevTab : nextTab));
      }
      return nextVfs;
    };

    const initialCanEdit = activeCollabProject.members[uid] !== 'viewer';
    const provider = new CollabProvider({
      projectId,
      userId: uid,
      canEdit: initialCanEdit,
      onSnapshotReady: () => {
        if (isCancelled) return;
        setCollabDocReady(true);
        if (!hasAppliedInitialSnapshotPreview) {
          hasAppliedInitialSnapshotPreview = true;
          const snapVfs = provider.getVfsNodesSnapshot();
          const nextVfs = syncCollabVfs(snapVfs.nodes, snapVfs.isInitialized, true);
          scheduleVfsPreviewAndChecksRef.current(nextVfs, true);
        }
      },
      onSyncStateChange: (nextState) => {
        if (isCancelled) return;
        setCollabSyncState(nextState);
        if (nextState === 'synced' || nextState === 'offline') {
          setCollabDocReady(true);
        }
      },
      onVfsChange: (nextNodes, isInitialized) => {
        if (isCancelled) return;
        const isFirstHydrate = !hasAppliedInitialSnapshotPreview;
        const nextVfs = syncCollabVfs(nextNodes, isInitialized, isFirstHydrate);
        if (isFirstHydrate) {
          hasAppliedInitialSnapshotPreview = true;
        }
        scheduleVfsPreviewAndChecksRef.current(nextVfs, isFirstHydrate);
      },
      onRemoteInsert: (inserts) => {
        if (isCancelled || !highlightInsertsRef.current) return;
        const now = Date.now();
        const currentRemote = remoteSessionsRef.current;
        const flashes: RemoteInsertFlash[] = inserts.map((ins) => {
          const candidates = currentRemote.filter((s) => s.tab === ins.tab);
          const typingMatch = candidates.find((s) => s.typingUntil > now);
          const matched = typingMatch || candidates[0];
          return {
            id: `${now}_${Math.random().toString(36).slice(2, 8)}`,
            tab: ins.tab,
            fileId: ins.fileId,
            from: ins.from,
            to: ins.to,
            color: matched?.color || '#4F46E5',
            createdAt: now,
          };
        });
        if (flashes.length === 0) return;
        collabPresenceStore.pushInsertFlashes(flashes);
        if (flashPruneTimer) {
          clearTimeout(flashPruneTimer);
        }
        flashPruneTimer = setTimeout(() => {
          flashPruneTimer = null;
          collabPresenceStore.pruneExpiredFlashes();
        }, 1250);
      },
      onError: (msg) => {
        if (isCancelled) return;
        showToast(msg, 'warning');
      },
      onSizeWarning: (msg) => {
        if (isCancelled) return;
        showToast(msg, 'warning');
      },
      onHighWriteUsage: () => {
        if (isCancelled) return;
        showToast(
          'Phiên làm việc này đã ghi khá nhiều lượt đồng bộ lên máy chủ. Hệ thống đang gộp cập nhật để tiết kiệm hạn mức miễn phí.',
          'warning'
        );
      },
    });

    setCollabProviderInstance(provider);
    void provider.start();

    return () => {
      isCancelled = true;
      if (flashPruneTimer) {
        clearTimeout(flashPruneTimer);
        flashPruneTimer = null;
      }
      setCollabProviderInstance(null);
      setCollabDocReady(false);
      void provider.destroy();
    };
  }, [activeCollabProject?.id, currentUser?.uid, isSharedView, reconcileCollabVfsState]);

  // Keep provider edit permission in sync with member role and single-editor lock guard
  useEffect(() => {
    collabProviderInstance?.setCanEdit(!isCollabViewer && !isCollabLockReadOnly);
  }, [collabProviderInstance, isCollabViewer, isCollabLockReadOnly]);

  // Elect compaction leader & sync Follow Mode imperatively from collabPresenceStore (zero <App /> re-renders)
  useEffect(() => {
    const syncPresenceSideEffects = () => {
      const users = collabPresenceStore.getOnlineUsers();
      if (collabProviderInstance) {
        const localSessionId = presenceManagerRef.current?.sessionId || '';
        const election = electCompactionLeader(users, localSessionId);
        collabProviderInstance.setCompactionElectionState({
          isLeader: election.isLeader,
          activeEditorCount: election.activeEditorCount,
        });
      }

      const fUid = followingUidRef.current;
      if (fUid && users.length > 0) {
        const target = users.find((u) => u.uid === fUid) || null;
        if (!target) {
          setFollowingUid(null);
        } else if (
          activeLanguagesRef.current.includes(target.tab) &&
          activeTabRef.current !== target.tab
        ) {
          setActiveTab(target.tab);
        }
      }
    };

    syncPresenceSideEffects();
    return collabPresenceStore.subscribeOnlineUsers(syncPresenceSideEffects);
  }, [collabProviderInstance]);

  // Track browser online/offline state for connection-lost banner
  useEffect(() => {
    const handleOnline = () => setIsBrowserOnline(true);
    const handleOffline = () => setIsBrowserOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Ensure RTDB presenceMeta exists and only overwrite when permission/invite fields actually change
  const collabPresenceMetaSig = useMemo(() => {
    if (!activeCollabProject?.id) return '';
    const memberSig = Object.entries(activeCollabProject.members || {})
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([uid, role]) => `${uid}:${role}`)
      .join(',');
    return [
      activeCollabProject.id,
      activeCollabProject.ownerId,
      activeCollabProject.inviteEnabled ? '1' : '0',
      activeCollabProject.inviteToken || '',
      activeCollabProject.inviteRole === 'viewer' ? 'viewer' : 'editor',
      memberSig,
    ].join('|');
  }, [
    activeCollabProject?.id,
    activeCollabProject?.ownerId,
    activeCollabProject?.inviteEnabled,
    activeCollabProject?.inviteToken,
    activeCollabProject?.inviteRole,
    activeCollabProject?.members,
  ]);

  const activeCollabProjectRef = useRef<CollabProject | null>(activeCollabProject);
  activeCollabProjectRef.current = activeCollabProject;

  useEffect(() => {
    const project = activeCollabProjectRef.current;
    if (isCollabOwner && project && collabPresenceMetaSig && rtdb) {
      syncCollabPresenceMeta(project).catch(() => {});
    }
  }, [isCollabOwner, collabPresenceMetaSig]);

  // Mount & lifecycle for Stage 3 PresenceManager (RTDB path: presence/{projectId}/{sessionId})
  useEffect(() => {
    const projectId = activeCollabProject?.id;
    const uid = currentUser?.uid;
    if (!projectId || !uid || isSharedView) {
      remoteSessionsRef.current = [];
      collabPresenceStore.resetPresence();
      setFollowingUid(null);
      setJumpTarget(null);
      return;
    }

    let isCancelled = false;
    const initialRole = activeCollabProject.members[uid] || 'viewer';
    const initialName = getPresenceDisplayName(
      currentUser,
      activeCollabProject.memberProfiles[uid]
    );
    const initialPhoto =
      currentUser.photoURL || activeCollabProject.memberProfiles[uid]?.photoURL || null;
    const color = getUserPresenceColor(projectId, uid);

    const formatJoinLeaveToast = (notice: PresenceJoinLeaveNotice): string => {
      const action = notice.type === 'join' ? 'đã tham gia' : 'đã rời đi';
      if (notice.users.length === 1) {
        return `${notice.users[0].name} ${action}`;
      }
      if (notice.users.length === 2) {
        return `${notice.users[0].name}, ${notice.users[1].name} ${action}`;
      }
      return `${notice.users[0].name} và ${notice.users.length - 1} người khác ${action}`;
    };

    let lockManager: CollabEditLockManager | null = null;

    const manager = new PresenceManager({
      projectId,
      uid,
      name: initialName,
      photoURL: initialPhoto,
      color,
      role: initialRole,
      initialTab: activeTab,
      hideOwnCursor,
      onStateChange: ({ onlineUsers: nextUsers, remoteSessions: nextRemote }) => {
        if (isCancelled) return;
        remoteSessionsRef.current = nextRemote;
        collabPresenceStore.setPresenceState(nextUsers, nextRemote);
        const selfSessions = nextUsers.find((u) => u.uid === uid)?.sessions || [];
        lockManager?.updateSessionsForUid(selfSessions);
      },
      onConnectionChange: (connected) => {
        if (isCancelled) return;
        collabPresenceStore.setIsConnected(connected);
      },
      onJoinLeaveNotice: (notice) => {
        if (isCancelled) return;
        showToast(formatJoinLeaveToast(notice), 'info');
      },
      onPermissionError: () => {
        if (isCancelled) return;
        console.warn('[Presence] Bị từ chối quyền ghi Realtime Database — hãy kiểm tra database.rules.json');
      },
    });

    lockManager = new CollabEditLockManager({
      projectId,
      uid,
      localSessionId: manager.sessionId,
      role: initialRole,
      singleEditorPerAccount: activeCollabProject.singleEditorPerAccount !== false,
      onSyncPresenceLock: (isLockHolder, lockClaimedAt) => {
        manager.updateEditLockClaim(isLockHolder, lockClaimedAt);
      },
      onStateChange: (result) => {
        if (isCancelled) return;
        collabPresenceStore.setEditLock(result.snapshot);
        collabProviderRef.current?.setCanEdit(result.canEdit);
      },
      onPreempted: () => {
        if (isCancelled) return;
        showToast('Quyền chỉnh sửa đã được chuyển sang phiên khác của bạn', 'info');
      },
    });

    presenceManagerRef.current = manager;
    editLockManagerRef.current = lockManager;
    manager.start();
    lockManager.reconcile();

    return () => {
      isCancelled = true;
      presenceManagerRef.current = null;
      editLockManagerRef.current = null;
      remoteSessionsRef.current = [];
      lockManager?.destroy();
      collabPresenceStore.resetPresence();
      setFollowingUid(null);
      setJumpTarget(null);
      void manager.destroy();
    };
    // Chỉ khởi tạo lại khi đổi dự án hoặc tài khoản — cập nhật tab/role/tên qua các hàm patch bên dưới
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCollabProject?.id, currentUser?.uid, isSharedView]);

  // Đồng bộ cấu hình khóa phiên chỉnh sửa khi owner bật/tắt cài đặt hoặc đổi vai trò/tab
  useEffect(() => {
    editLockManagerRef.current?.updateConfig({
      role: activeCollabRole,
      singleEditorPerAccount: activeCollabProject?.singleEditorPerAccount !== false,
      tab: activeTab,
    });
  }, [activeCollabRole, activeCollabProject?.singleEditorPerAccount, activeTab]);

  // Đồng bộ vai trò, tên hiển thị và tab đang mở lên PresenceManager mà không ngắt kết nối
  useEffect(() => {
    if (activeCollabRole) {
      presenceManagerRef.current?.updateRole(activeCollabRole);
    }
  }, [activeCollabRole]);

  useEffect(() => {
    if (!activeCollabProject || !currentUser) return;
    const name = getPresenceDisplayName(
      currentUser,
      activeCollabProject.memberProfiles[currentUser.uid]
    );
    const photoURL =
      currentUser.photoURL || activeCollabProject.memberProfiles[currentUser.uid]?.photoURL || null;
    presenceManagerRef.current?.updateIdentity(name, photoURL);
  }, [
    activeCollabProject?.memberProfiles,
    currentUser?.displayName,
    currentUser?.email,
    currentUser?.photoURL,
    currentUser?.uid,
  ]);

  useEffect(() => {
    presenceManagerRef.current?.updateTab(activeTab);
  }, [activeTab]);

  useEffect(() => {
    if (!isCollabMode || !isVfsMode) {
      presenceManagerRef.current?.updateActiveFile(null, null);
      return;
    }
    const fileId = activeVfsWorkspace.activeFileId;
    const node = fileId ? activeVfsWorkspace.nodes[fileId] : null;
    const filePath = node && node.type === 'file' ? getNodePath(activeVfsWorkspace.nodes, node.id) : null;
    presenceManagerRef.current?.updateActiveFile(fileId, filePath);
  }, [isCollabMode, isVfsMode, activeVfsWorkspace.activeFileId, activeVfsWorkspace.nodes]);

  useEffect(() => {
    presenceManagerRef.current?.setHideOwnCursor(hideOwnCursor);
  }, [hideOwnCursor]);

  // Stage 4: Lắng nghe bình luận theo dòng & trò chuyện nhóm khi mở dự án nhóm
  useEffect(() => {
    const projectId = activeCollabProject?.id;
    const uid = currentUser?.uid;
    setSyncPreviewEnabled(false);
    setSyncedPreviewState(null);

    if (!projectId || !uid || isSharedView) {
      setCollabLineComments([]);
      setCollabChatMessages([]);
      return;
    }

    const unsubComments = subscribeCollabComments(projectId, setCollabLineComments);
    const unsubMessages = subscribeCollabMessages(projectId, setCollabChatMessages);

    return () => {
      unsubComments();
      unsubMessages();
    };
  }, [activeCollabProject?.id, currentUser?.uid, isSharedView]);

  // Stage 4: Lắng nghe đồng bộ chế độ xem trước (chỉ bật khi người dùng chọn)
  useEffect(() => {
    const projectId = activeCollabProject?.id;
    const uid = currentUser?.uid;
    if (!projectId || !uid || isSharedView || !syncPreviewEnabled) {
      setSyncedPreviewState(null);
      return;
    }
    const unsubPreview = subscribeCollabPreviewSync(projectId, setSyncedPreviewState);
    return () => unsubPreview();
  }, [activeCollabProject?.id, currentUser?.uid, isSharedView, syncPreviewEnabled]);

  // Theo dõi tương tác cục bộ trên cửa sổ để reset bộ đếm "Vắng mặt 2 phút"
  useEffect(() => {
    if (!activeCollabProject?.id || !currentUser?.uid || isSharedView) return;
    const handleActivity = () => {
      presenceManagerRef.current?.markActivity();
    };
    window.addEventListener('pointerdown', handleActivity, { passive: true });
    window.addEventListener('keydown', handleActivity, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', handleActivity);
      window.removeEventListener('keydown', handleActivity);
    };
  }, [activeCollabProject?.id, currentUser?.uid, isSharedView]);

  // Chế độ Theo dõi (Follow mode) khi chuyển tab thủ công sẽ do tab handlers & subscriber xử lý

  const handleToggleFollowUser = useCallback(
    (user: PresenceUser) => {
      if (user.uid === currentUser?.uid) return;
      setFollowingUid((prev) => {
        if (prev === user.uid) return null;
        if (activeLanguages.includes(user.tab)) {
          setActiveTab(user.tab);
        }
        return user.uid;
      });
    },
    [currentUser?.uid, activeLanguages]
  );

  const handleJumpToUser = useCallback(
    (user: PresenceUser) => {
      if (user.uid === currentUser?.uid) return;
      setFollowingUid(null);
      if (activeLanguages.includes(user.tab)) {
        setActiveTab(user.tab);
      }
      setJumpTarget({ uid: user.uid, tab: user.tab, nonce: Date.now() });
    },
    [currentUser?.uid, activeLanguages]
  );

  const handleEditorTabChange = useCallback(
    (nextTab: EditorTab) => {
      if (followingUid) {
        setFollowingUid(null);
      }
      setActiveTab(nextTab);
    },
    [followingUid]
  );

  const handleLocalCursorChange = useCallback(
    (tab: EditorTab, anchor: number, head: number) => {
      if (!collabProviderInstance) return;
      const activeFileId = collabVfsWorkspaceRef.current.activeFileId;
      const ytext = activeFileId
        ? collabProviderInstance.getFileYText(activeFileId)
        : collabProviderInstance.getYText(tab);
      if (!ytext) return;
      presenceManagerRef.current?.updateCursor(tab, anchor, head, ytext);
    },
    [collabProviderInstance]
  );

  const handleLocalTyping = useCallback((tab: EditorTab) => {
    templateReplaceUndoRef.current = null;
    presenceManagerRef.current?.notifyTyping(tab);
  }, []);

  const handleEditorHtmlChange = useCallback((val: string) => {
    templateReplaceUndoRef.current = null;
    setHtmlCode(val);
  }, []);

  const handleEditorCssChange = useCallback((val: string) => {
    templateReplaceUndoRef.current = null;
    setCssCode(val);
  }, []);

  const handleEditorJsChange = useCallback((val: string) => {
    templateReplaceUndoRef.current = null;
    setJsCode(val);
  }, []);

  const handleLocalEditorInteraction = useCallback(() => {
    setFollowingUid((prev) => (prev ? null : prev));
  }, []);

  const handleChangeCollabMemberRole = useCallback(
    async (targetUid: string, role: CollabInviteRole) => {
      if (!activeCollabProject) return;
      await changeCollabMemberRole(activeCollabProject.id, targetUid, role);
      showToast('Đã cập nhật vai trò thành viên');
    },
    [activeCollabProject, showToast]
  );

  // Stage 4: Privacy, Cursor, IME Composition, Comments, Chat & Preview Sync handlers
  const handleToggleHideRemoteCursors = useCallback(() => {
    updateSettings({ collabHideRemoteCursors: !hideRemoteCursors });
  }, [hideRemoteCursors, updateSettings]);

  const handleToggleHideOwnCursor = useCallback(() => {
    updateSettings({ collabHideOwnCursor: !hideOwnCursor });
  }, [hideOwnCursor, updateSettings]);

  const handleToggleChatSound = useCallback(() => {
    updateSettings({ collabChatSound: !chatSoundEnabled });
  }, [chatSoundEnabled, updateSettings]);

  const handleDismissPrivacyNotice = useCallback(() => {
    setShowCollabPrivacyNotice(false);
    try {
      localStorage.setItem(STORAGE_KEYS.COLLAB_PRIVACY_NOTICE_SEEN, '1');
    } catch {}
  }, []);

  const handleCompositionChange = useCallback(
    (isComposing: boolean) => {
      collabProviderInstance?.setLocalComposing(isComposing);
    },
    [collabProviderInstance]
  );

  const currentCollabIdentity = useMemo(() => {
    if (!activeCollabProject || !currentUser) return null;
    const name = getPresenceDisplayName(
      currentUser,
      activeCollabProject.memberProfiles[currentUser.uid]
    );
    const color = getUserPresenceColor(activeCollabProject.id, currentUser.uid);
    const photoURL =
      currentUser.photoURL || activeCollabProject.memberProfiles[currentUser.uid]?.photoURL || null;
    return { name, color, photoURL };
  }, [activeCollabProject, currentUser]);

  const handleAddLineComment = useCallback(
    async (tab: EditorTab, lineNumber: number, relPosJson: string | null, text: string) => {
      if (!activeCollabProject || !currentUser || !currentCollabIdentity) return;
      await addCollabLineComment({
        projectId: activeCollabProject.id,
        tab,
        lineNumber,
        relPosJson,
        authorId: currentUser.uid,
        authorName: currentCollabIdentity.name,
        authorColor: currentCollabIdentity.color,
        text,
      });
    },
    [activeCollabProject, currentUser, currentCollabIdentity]
  );

  const handleReplyLineComment = useCallback(
    async (commentId: string, text: string) => {
      if (!activeCollabProject || !currentUser || !currentCollabIdentity) return;
      await replyCollabLineComment({
        projectId: activeCollabProject.id,
        commentId,
        authorId: currentUser.uid,
        authorName: currentCollabIdentity.name,
        authorColor: currentCollabIdentity.color,
        text,
      });
    },
    [activeCollabProject, currentUser, currentCollabIdentity]
  );

  const handleToggleResolveLineComment = useCallback(
    async (commentId: string, nextResolved: boolean) => {
      if (!activeCollabProject || !currentCollabIdentity) return;
      await toggleResolveCollabComment({
        projectId: activeCollabProject.id,
        commentId,
        resolved: nextResolved,
        resolvedByName: currentCollabIdentity.name,
      });
    },
    [activeCollabProject, currentCollabIdentity]
  );

  const handleDeleteLineComment = useCallback(
    async (commentId: string) => {
      if (!activeCollabProject) return;
      await deleteCollabLineComment(activeCollabProject.id, commentId);
    },
    [activeCollabProject]
  );

  const handleSendChatMessage = useCallback(
    async (text: string) => {
      if (!activeCollabProject || !currentUser || !currentCollabIdentity) return;
      await sendCollabMessage({
        projectId: activeCollabProject.id,
        authorId: currentUser.uid,
        authorName: currentCollabIdentity.name,
        authorColor: currentCollabIdentity.color,
        photoURL: currentCollabIdentity.photoURL,
        text,
      });
    },
    [activeCollabProject, currentUser, currentCollabIdentity]
  );

  const handleDeleteChatMessage = useCallback(
    async (messageId: string) => {
      if (!activeCollabProject) return;
      await deleteCollabMessage(activeCollabProject.id, messageId);
    },
    [activeCollabProject]
  );

  const handlePublishPreviewSync = useCallback(
    (device: DeviceMode, refreshNonce: number) => {
      if (!activeCollabProject || !currentUser || !currentCollabIdentity || !syncPreviewEnabled) {
        return;
      }
      void publishCollabPreviewSync({
        projectId: activeCollabProject.id,
        device,
        refreshNonce,
        updatedByUid: currentUser.uid,
        updatedByName: currentCollabIdentity.name,
      });
    },
    [activeCollabProject, currentUser, currentCollabIdentity, syncPreviewEnabled]
  );

  const currentTabViewKey = useMemo(
    () =>
      getTabViewStorageKey({
        isSharedView,
        collabProjectId: activeCollabProject?.id,
        projectId: activeProject?.id,
        userId: currentUser?.uid,
      }),
    [isSharedView, activeCollabProject?.id, activeProject?.id, currentUser?.uid]
  );

  const previewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lintDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lintIdleHandleRef = useRef<number | null>(null);
  const lintFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelScheduledPreviewAndChecks = useCallback(() => {
    if (previewTimerRef.current) {
      clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    if (lintDebounceTimerRef.current) {
      clearTimeout(lintDebounceTimerRef.current);
      lintDebounceTimerRef.current = null;
    }
    if (lintIdleHandleRef.current !== null && typeof window !== 'undefined' && 'cancelIdleCallback' in window) {
      (window as any).cancelIdleCallback(lintIdleHandleRef.current);
      lintIdleHandleRef.current = null;
    }
    if (lintFallbackTimerRef.current) {
      clearTimeout(lintFallbackTimerRef.current);
      lintFallbackTimerRef.current = null;
    }
  }, []);

  const applyVfsPreviewNow = useCallback(
    (vfs: VfsWorkspaceState, clearErrors = true) => {
      const previewHtmlNode =
        (vfs.activePreviewHtmlId ? vfs.nodes[vfs.activePreviewHtmlId] : null) ||
        pickPrimaryHtmlFile(vfs.nodes);
      const legacy = extractCanonicalTabCodesFromVfs(vfs);
      const effHtml = previewHtmlNode?.content ?? legacy.htmlCode;
      setPreviewVfsSnapshot({
        nodes: vfs.nodes,
        activeHtmlId: previewHtmlNode?.id ?? vfs.activePreviewHtmlId ?? null,
      });
      updatePreviewSnapshot(effHtml, legacy.cssCode, legacy.jsCode, clearErrors);
    },
    [updatePreviewSnapshot]
  );

  const scheduleVfsPreviewAndChecks = useCallback(
    (vfs: VfsWorkspaceState, immediatePreview = false) => {
      if (previewTimerRef.current) {
        clearTimeout(previewTimerRef.current);
        previewTimerRef.current = null;
      }

      if (immediatePreview) {
        applyVfsPreviewNow(vfs, true);
      } else {
        previewTimerRef.current = setTimeout(() => {
          previewTimerRef.current = null;
          applyVfsPreviewNow(vfs, true);
        }, 700);
      }

      if (lintDebounceTimerRef.current) {
        clearTimeout(lintDebounceTimerRef.current);
        lintDebounceTimerRef.current = null;
      }
      if (lintIdleHandleRef.current !== null && typeof window !== 'undefined' && 'cancelIdleCallback' in window) {
        (window as any).cancelIdleCallback(lintIdleHandleRef.current);
        lintIdleHandleRef.current = null;
      }
      if (lintFallbackTimerRef.current) {
        clearTimeout(lintFallbackTimerRef.current);
        lintFallbackTimerRef.current = null;
      }

      if (isVfsWorkspaceEmpty(vfs)) {
        setStaticIssues((prev) => (prev.length === 0 ? prev : []));
        return;
      }

      lintDebounceTimerRef.current = setTimeout(() => {
        lintDebounceTimerRef.current = null;
        const runLint = () => {
          lintIdleHandleRef.current = null;
          lintFallbackTimerRef.current = null;
          const allFiles = listAllFiles(vfs.nodes);
          const combined: StaticIssue[] = [];
          const seen = new Set<string>();
          for (const { node, path } of allFiles) {
            if (node.kind && node.kind !== 'text') continue;
            const lang = getFileLanguageFromName(node.name);
            const rawIssues =
              lang === 'html'
                ? lintHtmlCode(node.content || '')
                : lang === 'css'
                ? lintCssCode(node.content || '')
                : [];
            for (const issue of rawIssues) {
              const dedupKey = `${path}:${issue.tab}:${issue.line}:${issue.col}:${issue.ruleId}:${issue.message}`;
              if (seen.has(dedupKey)) continue;
              seen.add(dedupKey);
              combined.push({
                ...issue,
                id: `${path}:${issue.id}`,
                fileId: node.id,
                filePath: path,
              });
            }
          }
          // Chạy kiểm tra liên kết đa tệp (missing, case-mismatch, circular @import, unused, unreachable)
          const projectFiles = vfsNodesToProjectFiles(vfs.nodes);
          const linkIssues = runProjectLinkDiagnostics(
            projectFiles,
            vfs.entry || 'index.html',
            vfs.autoLink !== false
          );
          for (const issue of linkIssues) {
            const dedupKey = `${issue.filePath}:${issue.line}:${issue.col}:${issue.ruleId}:${issue.message}`;
            if (seen.has(dedupKey)) continue;
            seen.add(dedupKey);
            combined.push(issue);
          }
          setStaticIssues(combined);
        };
        if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
          lintIdleHandleRef.current = (window as any).requestIdleCallback(runLint, { timeout: 500 });
        } else {
          lintFallbackTimerRef.current = setTimeout(runLint, 120);
        }
      }, 450);
    },
    [applyVfsPreviewNow]
  );

  const scheduleVfsPreviewAndChecksRef = useRef(scheduleVfsPreviewAndChecks);
  scheduleVfsPreviewAndChecksRef.current = scheduleVfsPreviewAndChecks;

  const schedulePreviewAndChecks = useCallback(
    (rawCodes: { html: string; css: string; js: string }, immediatePreview = false) => {
      const eff = getEffectivePreviewCodes(
        rawCodes,
        activeLanguagesRef.current,
        runHiddenTabsRef.current
      );

      if (previewTimerRef.current) {
        clearTimeout(previewTimerRef.current);
        previewTimerRef.current = null;
      }

      const applyPreviewIfChanged = () => {
        const prev = lastCompiledCodesRef.current;
        if (prev.html === eff.html && prev.css === eff.css && prev.js === eff.js) {
          return;
        }
        updatePreviewSnapshot(eff.html, eff.css, eff.js, true);
      };

      if (immediatePreview) {
        applyPreviewIfChanged();
      } else {
        previewTimerRef.current = setTimeout(() => {
          previewTimerRef.current = null;
          applyPreviewIfChanged();
        }, 700);
      }

      if (lintDebounceTimerRef.current) {
        clearTimeout(lintDebounceTimerRef.current);
        lintDebounceTimerRef.current = null;
      }
      if (lintIdleHandleRef.current !== null && typeof window !== 'undefined' && 'cancelIdleCallback' in window) {
        (window as any).cancelIdleCallback(lintIdleHandleRef.current);
        lintIdleHandleRef.current = null;
      }
      if (lintFallbackTimerRef.current) {
        clearTimeout(lintFallbackTimerRef.current);
        lintFallbackTimerRef.current = null;
      }

      if (!eff.html && !eff.css && !eff.js) {
        setStaticIssues((prev) => (prev.length === 0 ? prev : []));
        return;
      }

      lintDebounceTimerRef.current = setTimeout(() => {
        lintDebounceTimerRef.current = null;
        const runLint = () => {
          lintIdleHandleRef.current = null;
          lintFallbackTimerRef.current = null;
          setStaticIssues(runStaticChecks(eff.html, eff.css));
        };
        if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
          lintIdleHandleRef.current = (window as any).requestIdleCallback(runLint, { timeout: 500 });
        } else {
          lintFallbackTimerRef.current = setTimeout(runLint, 120);
        }
      }, 450);
    },
    [updatePreviewSnapshot]
  );

  const schedulePreviewAndChecksRef = useRef(schedulePreviewAndChecks);
  schedulePreviewAndChecksRef.current = schedulePreviewAndChecks;

  useEffect(() => {
    return () => cancelScheduledPreviewAndChecks();
  }, [cancelScheduledPreviewAndChecks]);

  // Real-time preview (~700ms debounce) & idle static checks for VFS (Personal + Collab) or Shared mode
  useEffect(() => {
    if (isCollabMode) {
      return;
    }
    if (isVfsMode) {
      scheduleVfsPreviewAndChecks(vfsWorkspace);
      return;
    }
    schedulePreviewAndChecks({ html: htmlCode, css: cssCode, js: jsCode });
  }, [
    isCollabMode,
    isSharedView,
    isVfsMode,
    vfsWorkspace,
    htmlCode,
    cssCode,
    jsCode,
    schedulePreviewAndChecks,
    scheduleVfsPreviewAndChecks,
  ]);

  // Persist VFS workspace in localStorage & keep canonical html/css/js synced for Cloud Save / single-HTML download
  useEffect(() => {
    if (!isVfsMode || isCollabMode || authLoading) return;
    if (currentVfsStorageKey && hydratedVfsKeyRef.current === currentVfsStorageKey) {
      saveVfsWorkspace(currentVfsStorageKey, vfsWorkspace);
    }
    const canonical = extractCanonicalTabCodesFromVfs(vfsWorkspace);
    setHtmlCode((prev) => (prev === canonical.htmlCode ? prev : canonical.htmlCode));
    setCssCode((prev) => (prev === canonical.cssCode ? prev : canonical.cssCode));
    setJsCode((prev) => (prev === canonical.jsCode ? prev : canonical.jsCode));
  }, [isVfsMode, isCollabMode, authLoading, currentVfsStorageKey, vfsWorkspace]);

  // Ghi lại quá trình gõ code cục bộ (chỉ dành cho dự án cá nhân, không bật ở dự án nhóm hoặc chia sẻ)
  const personalReplayTexts = useMemo(() => {
    const canonical = extractCanonicalTabCodesFromVfs(vfsWorkspace);
    return {
      html: canonical.htmlCode,
      css: canonical.cssCode,
      js: canonical.jsCode,
    };
  }, [vfsWorkspace]);

  const isPersonalTimelineReady =
    !authLoading &&
    !isSharedView &&
    !isCollabMode &&
    Boolean(activeProject?.id) &&
    hydratedVfsKeyRef.current === currentVfsStorageKey;

  const personalTimelineEnabled =
    !isSharedView && !isCollabMode && settings.recordTypingHistory !== false;

  const {
    isSessionOnly: isTimelineSessionOnly,
    flushNow: flushTimelineNow,
    markPendingKind,
  } = useTimelineRecorder(
    !isSharedView && !isCollabMode ? activeProject?.id ?? null : null,
    personalReplayTexts,
    {
      ready: isPersonalTimelineReady,
      enabled: personalTimelineEnabled,
      recorderUid: currentUser?.uid || 'guest',
    }
  );

  const replayRequestSeqRef = useRef<number>(0);

  const [replayModalState, setReplayModalState] = useState<{
    isOpen: boolean;
    projectTitle: string;
    timeline: Timeline | null;
    isLoading: boolean;
    loadingMessage: string;
    error: string | null;
    isTeamProject: boolean;
    collabProject: CollabProject | null;
    replayNote: string | null;
    pendingConfirmChunks: number | null;
    presentationContext: ReplayPresentationContext | null;
  }>({
    isOpen: false,
    projectTitle: '',
    timeline: null,
    isLoading: false,
    loadingMessage: 'Đang tải lịch sử...',
    error: null,
    isTeamProject: false,
    collabProject: null,
    replayNote: null,
    pendingConfirmChunks: null,
    presentationContext: null,
  });

  // Tạm dừng hiệu ứng canvas nền khi lớp phủ toàn màn hình đang che kín viewport
  useEffect(() => {
    const covered =
      isLearningOpen ||
      isTemplatesDrawerOpen ||
      Boolean(previewingTemplate) ||
      replayModalState.isOpen;
    setFullOverlayPaused('main-overlay', covered);
    return () => setFullOverlayPaused('main-overlay', false);
  }, [
    isLearningOpen,
    isTemplatesDrawerOpen,
    previewingTemplate,
    replayModalState.isOpen,
  ]);

  const handleOpenPersonalReplay = useCallback(
    async (targetProject?: Project) => {
      const target = targetProject ?? activeProject;
      if (!target) {
        showToast('Hãy chọn hoặc lưu một dự án cá nhân để xem lại quá trình.', 'info');
        return;
      }
      const viewerId = currentUser?.uid || 'guest';
      const viewerDisplayName = currentUser?.displayName || null;
      const basePresentationContext: ReplayPresentationContext = {
        projectId: target.id,
        projectType: isSharedView ? 'shared' : 'personal',
        role: !isSharedView && target.userId === viewerId ? 'owner' : 'none',
        projectOwnerId: target.userId,
        viewerUserId: viewerId,
        viewerDisplayName,
        recorderUserId: null,
        isSharedOrInvitePath: isSharedView,
        hasForeignAuthors: false,
      };
      const reqId = ++replayRequestSeqRef.current;
      setReplayModalState({
        isOpen: true,
        projectTitle: target.title,
        timeline: null,
        isLoading: true,
        loadingMessage: 'Đang tải lịch sử...',
        error: null,
        isTeamProject: false,
        collabProject: null,
        replayNote: null,
        pendingConfirmChunks: null,
        presentationContext: basePresentationContext,
      });
      try {
        if (target.id === activeProject?.id) {
          await flushTimelineNow();
        }
        const loaded = await loadTimeline(target.id);
        if (replayRequestSeqRef.current !== reqId) return;
        const hasForeign = hasForeignAuthorsInTimeline(loaded, [
          viewerDisplayName,
          viewerId,
        ]);
        const recorderUserId = loaded
          ? loaded.recorderUid ??
            (!isSharedView && target.userId === viewerId && !hasForeign ? viewerId : null)
          : null;
        setReplayModalState({
          isOpen: true,
          projectTitle: target.title,
          timeline: loaded,
          isLoading: false,
          loadingMessage: 'Đang tải lịch sử...',
          error: null,
          isTeamProject: false,
          collabProject: null,
          replayNote: null,
          pendingConfirmChunks: null,
          presentationContext: {
            ...basePresentationContext,
            recorderUserId,
            hasForeignAuthors: hasForeign,
          },
        });
      } catch (err: any) {
        if (replayRequestSeqRef.current !== reqId) return;
        setReplayModalState({
          isOpen: true,
          projectTitle: target.title,
          timeline: null,
          isLoading: false,
          loadingMessage: 'Đang tải lịch sử...',
          error: err?.message || 'Không thể đọc lịch sử cục bộ của dự án này.',
          isTeamProject: false,
          collabProject: null,
          replayNote: null,
          pendingConfirmChunks: null,
          presentationContext: basePresentationContext,
        });
      }
    },
    [
      activeProject,
      currentUser?.displayName,
      currentUser?.uid,
      flushTimelineNow,
      isSharedView,
      showToast,
    ]
  );

  const handleOpenCollabReplay = useCallback(
    async (
      targetCollab?: CollabProject,
      options?: { forceRefresh?: boolean; confirmLargeLoad?: boolean }
    ) => {
      const target = targetCollab ?? activeCollabProject;
      if (!target) {
        showToast('Hãy chọn hoặc mở một dự án nhóm để xem lại quá trình.', 'info');
        return;
      }
      const rawRole = currentUser?.uid ? target.members?.[currentUser.uid] : undefined;
      const memberRole: ReplayMemberRole =
        rawRole === 'owner' || rawRole === 'editor' || rawRole === 'viewer'
          ? rawRole
          : 'none';
      const teamPresentationContext: ReplayPresentationContext = {
        projectId: target.id,
        projectType: 'collab',
        role: memberRole,
        projectOwnerId: target.ownerId,
        viewerUserId: currentUser?.uid || null,
        viewerDisplayName: currentUser?.displayName || null,
        recorderUserId: null,
        isSharedOrInvitePath: isSharedView,
        hasForeignAuthors: true,
      };
      const reqId = ++replayRequestSeqRef.current;
      setReplayModalState({
        isOpen: true,
        projectTitle: target.title,
        timeline: null,
        isLoading: true,
        loadingMessage: 'Đang tải lịch sử...',
        error: null,
        isTeamProject: true,
        collabProject: target,
        replayNote: null,
        pendingConfirmChunks: null,
        presentationContext: teamPresentationContext,
      });
      try {
        const result = await loadCollabProjectReplayTimeline(target, {
          currentUserId: currentUser?.uid,
          currentUserName: currentUser?.displayName || undefined,
          forceRefresh: options?.forceRefresh,
          confirmLargeLoad: options?.confirmLargeLoad,
          onProgress: (msg) => {
            if (replayRequestSeqRef.current !== reqId) return;
            setReplayModalState((prev) => ({
              ...prev,
              loadingMessage: msg,
            }));
          },
        });
        if (replayRequestSeqRef.current !== reqId) return;

        if (result.status === 'needs_confirmation') {
          setReplayModalState({
            isOpen: true,
            projectTitle: target.title,
            timeline: null,
            isLoading: false,
            loadingMessage: 'Đang tải lịch sử...',
            error: null,
            isTeamProject: true,
            collabProject: target,
            replayNote: null,
            pendingConfirmChunks: result.chunkCount,
            presentationContext: teamPresentationContext,
          });
          return;
        }

        const replayNote = result.usedSnapshotBase
          ? result.chunkCount > 0
            ? 'Bắt đầu từ bản chụp nén gần nhất của dự án nhóm.'
            : 'Mọi thay đổi cũ đã được nén vào bản chụp hiện tại.'
          : null;

        setReplayModalState({
          isOpen: true,
          projectTitle: target.title,
          timeline: result.timeline,
          isLoading: false,
          loadingMessage: 'Đang tải lịch sử...',
          error: null,
          isTeamProject: true,
          collabProject: target,
          replayNote,
          pendingConfirmChunks: null,
          presentationContext: teamPresentationContext,
        });
      } catch (err: any) {
        if (replayRequestSeqRef.current !== reqId) return;
        setReplayModalState({
          isOpen: true,
          projectTitle: target.title,
          timeline: null,
          isLoading: false,
          loadingMessage: 'Đang tải lịch sử...',
          error: err?.message || 'Không thể tải lịch sử của dự án nhóm.',
          isTeamProject: true,
          collabProject: target,
          replayNote: null,
          pendingConfirmChunks: null,
          presentationContext: teamPresentationContext,
        });
      }
    },
    [activeCollabProject, currentUser?.displayName, currentUser?.uid, isSharedView, showToast]
  );

  const isPreviewEmpty = isVfsMode
    ? !compiledPreview.srcDoc
    : !previewSnapshot.html && !previewSnapshot.css && !previewSnapshot.js;

  const resetToBlankEditor = useCallback(() => {
    cancelScheduledPreviewAndChecks();
    const blankVfs = createVfsFromTabCodes('', '', '');
    const scratchKey = getVfsStorageKey({
      isSharedView: false,
      collabProjectId: null,
      projectId: null,
      userId: currentUser?.uid,
    });
    setActiveCollabProject(null);
    setActiveProject(null);
    setProjectTitle('Dự án chưa đặt tên');
    hydratedVfsKeyRef.current = scratchKey;
    commitVfsWorkspace(blankVfs);
    setPreviewVfsSnapshot({
      nodes: blankVfs.nodes,
      activeHtmlId: blankVfs.activePreviewHtmlId,
    });
    setPreviewNavHistory([]);
    hasGuestEditedVfsRef.current = false;
    setHtmlCode('');
    setCssCode('');
    setJsCode('');
    setIsCollabCodeEmpty(true);
    setActiveTemplateId(undefined);
    setActiveLanguages(['html', 'css', 'js']);
    setRunHiddenTabs({ css: true, js: true });
    setActiveTab('html');
    updatePreviewSnapshot('', '', '', true);
    setStaticIssues([]);
    setCloudSaveStatus('idle');
    setHasUnsavedChanges(false);
  }, [cancelScheduledPreviewAndChecks, commitVfsWorkspace, currentUser?.uid, updatePreviewSnapshot]);

  // Load saved guest drafts list without wiping current persisted VFS workspace
  useEffect(() => {
    if (authLoading || currentUser || isSharedView) return;
    if (hasCapturedGuestDraftRef.current) return;
    hasCapturedGuestDraftRef.current = true;
    setGuestDrafts(getGuestDrafts());
  }, [authLoading, currentUser, isSharedView]);

  // Track unsaved changes when editing scratch code outside any saved project
  useEffect(() => {
    if (authLoading || activeProject || activeCollabProject || isSharedView) return;
    if (isVfsMode) {
      setHasUnsavedChanges(hasGuestEditedVfsRef.current && !isCodeEmpty);
    } else {
      setHasUnsavedChanges(!isCodeEmpty);
    }
  }, [authLoading, activeProject, activeCollabProject, isSharedView, isVfsMode, isCodeEmpty]);

  // Auto-save for personal projects (Cloud Firestore when signed in, localStorage when guest; debounce 1.5s)
  useEffect(() => {
    if (!activeProject || activeCollabProject || isSharedView) return;

    const canonical = extractCanonicalTabCodesFromVfs(vfsWorkspace);
    const sanitizedNodes = sanitizeVfsNodesMap(vfsWorkspace.nodes);
    const baselineNodes =
      activeProject.vfsNodes && Object.keys(activeProject.vfsNodes).length > 0
        ? sanitizeVfsNodesMap(activeProject.vfsNodes)
        : sanitizeVfsNodesMap(
            createVfsFromTabCodes(
              activeProject.htmlCode,
              activeProject.cssCode || '',
              activeProject.jsCode || ''
            ).nodes
          );

    const hasChanged =
      canonical.htmlCode !== activeProject.htmlCode ||
      canonical.cssCode !== (activeProject.cssCode || '') ||
      canonical.jsCode !== (activeProject.jsCode || '') ||
      projectTitle !== activeProject.title ||
      getVfsNodesSignature(sanitizedNodes) !== getVfsNodesSignature(baselineNodes);

    if (!hasChanged) {
      setHasUnsavedChanges(false);
      return;
    }

    const targetUserId = currentUser?.uid || 'guest';
    const targetProjectId = activeProject.id;
    setHasUnsavedChanges(true);
    setCloudSaveStatus('saving');

    const timer = setTimeout(async () => {
      try {
        const nowIso = new Date().toISOString();
        await updateProject(targetUserId, targetProjectId, {
          title: projectTitle,
          htmlCode: canonical.htmlCode,
          cssCode: canonical.cssCode,
          jsCode: canonical.jsCode,
          vfsNodes: sanitizedNodes,
        });
        setActiveProject((prev) =>
          prev && prev.id === targetProjectId
            ? {
                ...prev,
                title: projectTitle,
                htmlCode: canonical.htmlCode,
                cssCode: canonical.cssCode,
                jsCode: canonical.jsCode,
                vfsNodes: sanitizedNodes,
                updatedAt: nowIso,
              }
            : prev
        );
        setProjects((prev) =>
          prev.map((p) =>
            p.id === targetProjectId
              ? {
                  ...p,
                  title: projectTitle,
                  htmlCode: canonical.htmlCode,
                  cssCode: canonical.cssCode,
                  jsCode: canonical.jsCode,
                  vfsNodes: sanitizedNodes,
                  updatedAt: nowIso,
                }
              : p
          )
        );
        setCloudSaveStatus('saved');
        setHasUnsavedChanges(false);
      } catch (err) {
        console.error('Lỗi tự động lưu dự án:', err);
        setCloudSaveStatus('error');
      }
    }, 1500);

    return () => clearTimeout(timer);
  }, [vfsWorkspace, projectTitle, currentUser?.uid, activeProject, activeCollabProject, isSharedView]);

  // Load guest projects list when not logged in (never auto-open on startup)
  useEffect(() => {
    if (authLoading || currentUser || isSharedView) return;
    setProjects(getGuestProjects());
  }, [currentUser, authLoading, isSharedView]);

  // Load user projects and handle auth transitions + pending collab invite join
  useEffect(() => {
    if (authLoading || isSharedView) return;

    const currentUid = currentUser?.uid || null;
    const prevUid = prevUserRef.current;
    prevUserRef.current = currentUid;
    const isFirstAuthResolution = !hasResolvedInitialAuthRef.current;
    hasResolvedInitialAuthRef.current = true;

    const pendingInvite = getPendingCollabInvite();

    // Guest opened an invite link -> ask to sign in/sign up first
    if (!currentUid && pendingInvite) {
      setAuthModalInitialMode('login');
      setIsAuthModalOpen(true);
      showToast('Vui lòng đăng nhập hoặc đăng ký để tham gia dự án nhóm');
      return;
    }

    // Initial page load while already signed in: hydrate user's projects & persisted scratch VFS
    if (isFirstAuthResolution && currentUid) {
      const userScratchKey = getVfsStorageKey({
        isSharedView: false,
        collabProjectId: null,
        projectId: null,
        userId: currentUid,
      });
      const savedUserVfs = loadVfsWorkspace(userScratchKey);
      hydratedVfsKeyRef.current = userScratchKey;
      if (savedUserVfs) {
        commitVfsWorkspace(savedUserVfs);
        applyVfsPreviewNow(savedUserVfs, true);
      }
      loadUserProjectsAndLastActive(currentUid);
      return;
    }

    // Logged In from Guest mid-session
    if (currentUid && !prevUid) {
      if (pendingInvite) {
        loadUserProjectsAndLastActive(currentUid);
      } else if (pendingOpenJoinByCodeRef.current) {
        pendingOpenJoinByCodeRef.current = false;
        loadUserProjectsAndLastActive(currentUid);
        setPendingJoinWaitState(null);
        setIsJoinByCodeModalOpen(true);
      } else {
        const live = extractCanonicalTabCodesFromVfs(vfsWorkspaceRef.current);
        const hasGuestWork =
          hasGuestEditedVfsRef.current &&
          Boolean(
            live.htmlCode.trim() ||
              live.cssCode.trim() ||
              live.jsCode.trim() ||
              !isVfsWorkspaceEmpty(vfsWorkspaceRef.current)
          );
        if (hasGuestWork) {
          guestCodeSnapshotRef.current = {
            html: live.htmlCode,
            css: live.cssCode,
            js: live.jsCode,
          };
          setIsGuestPromptOpen(true);
        } else {
          const userScratchKey = getVfsStorageKey({
            isSharedView: false,
            collabProjectId: null,
            projectId: null,
            userId: currentUid,
          });
          const savedUserVfs = loadVfsWorkspace(userScratchKey);
          hydratedVfsKeyRef.current = userScratchKey;
          if (savedUserVfs) {
            commitVfsWorkspace(savedUserVfs);
            applyVfsPreviewNow(savedUserVfs, true);
          }
          loadUserProjectsAndLastActive(currentUid);
        }
      }
    }
    // Logged Out
    else if (!currentUid && prevUid) {
      const guestProjects = getGuestProjects();
      setProjects(guestProjects);
      setCollabProjects([]);
      clearCollabReplaySessionCache();
      setRecentProjects([]);
      const guestKey = getVfsStorageKey({
        isSharedView: false,
        collabProjectId: null,
        projectId: null,
        userId: null,
      });
      hydratedVfsKeyRef.current = guestKey;
      resetToBlankEditor();
      localStorage.removeItem(STORAGE_KEYS.TABS_CODE);
      localStorage.removeItem(STORAGE_KEYS.LEGACY_CODE);
      if (guestKey) localStorage.removeItem(guestKey);
    }
  }, [currentUser, authLoading, isSharedView]);

  // Process pending collaborative invite once signed in
  useEffect(() => {
    if (authLoading || !currentUser || isSharedView) return;
    const pending = getPendingCollabInvite();
    if (!pending) return;

    clearPendingCollabInvite();
    window.history.replaceState({}, '', `${window.location.pathname}#/`);

    joinCollabProjectByInvite(pending.projectId || '', pending.token, currentUser)
      .then(async (result) => {
        if (result.status === 'joined' || result.status === 'already_member') {
          await handleSelectCollabProject(result.project);
          showToast(`Đã mở dự án nhóm "${result.project.title}"`);
        } else {
          setPendingJoinWaitState({
            projectId: result.projectId,
            projectTitle: result.projectTitle,
            requestedRole: result.requestedRole,
            source: result.source,
          });
          setIsJoinByCodeModalOpen(true);
          showToast('Đã gửi yêu cầu. Đang chờ chủ dự án chấp nhận.', 'info');
        }
      })
      .catch((err: any) => {
        console.error('Lỗi tham gia dự án nhóm:', err);
        showToast(err?.message || 'Không thể tham gia dự án nhóm qua liên kết này');
      });
  }, [currentUser, authLoading, isSharedView]);

  // Load projects from Firestore without auto-opening or auto-creating a starter project
  const loadUserProjectsAndLastActive = async (uid: string) => {
    setIsProjectsLoading(true);
    setProjectsLoadError(null);
    try {
      const userProjects = await getUserProjects(uid);
      setProjects(userProjects);
      setRecentProjects(getRecentProjects(uid));
    } catch (err: any) {
      console.error('Lỗi tải danh sách dự án:', err);
      setProjectsLoadError('Không thể tải danh sách dự án đám mây. Vui lòng thử lại.');
    } finally {
      setIsProjectsLoading(false);
    }
  };

  // Guest Prompt Handlers
  const handleSaveGuestCodeAsNew = async () => {
    if (!currentUser) return;
    try {
      setIsGuestPromptOpen(false);
      setCloudSaveStatus('saving');
      const guestVfsCopy = { ...vfsWorkspaceRef.current };
      const sanitizedGuestNodes = sanitizeVfsNodesMap(guestVfsCopy.nodes);
      const snap = guestCodeSnapshotRef.current;
      const newProj = await saveProject(currentUser.uid, {
        title: 'Dự án từ phiên khách',
        languages: activeLanguages,
        htmlCode: snap.html || htmlCode,
        cssCode: snap.css || cssCode,
        jsCode: snap.js || jsCode,
        vfsNodes: sanitizedGuestNodes,
        authorEmail: formatPublicEmailOrUsername(currentUser.email) || undefined,
      });
      const projVfsKey = getVfsStorageKey({
        isSharedView: false,
        projectId: newProj.id,
        userId: currentUser.uid,
      });
      saveVfsWorkspace(projVfsKey, guestVfsCopy);
      hydratedVfsKeyRef.current = projVfsKey;
      hasGuestEditedVfsRef.current = false;

      const updatedList = await getUserProjects(currentUser.uid);
      setProjects(updatedList);
      setActiveProject(newProj);
      commitVfsWorkspace(guestVfsCopy);
      applyVfsPreviewNow(guestVfsCopy, true);
      setProjectTitle(newProj.title);
      setHtmlCode(newProj.htmlCode);
      setCssCode(newProj.cssCode || '');
      setJsCode(newProj.jsCode || '');
      setRecentProjects(
        recordRecentProject(currentUser.uid, {
          id: newProj.id,
          kind: 'personal',
          title: newProj.title,
        })
      );
      localStorage.setItem(`${STORAGE_KEYS.LAST_PROJECT_PREFIX}${currentUser.uid}`, newProj.id);
      localStorage.removeItem(STORAGE_KEYS.TABS_CODE);
      localStorage.removeItem(STORAGE_KEYS.LEGACY_CODE);
      const guestScratchKey = getVfsStorageKey({ isSharedView: false, userId: null });
      if (guestScratchKey) localStorage.removeItem(guestScratchKey);
      setCloudSaveStatus('saved');
      setHasUnsavedChanges(false);
      showToast('Đã lưu mã từ phiên khách thành dự án mới');
    } catch (err) {
      console.error('Lỗi khi lưu mã từ phiên khách:', err);
      setCloudSaveStatus('error');
    }
  };

  const handleDiscardGuestCode = () => {
    setIsGuestPromptOpen(false);
    resetToBlankEditor();
    localStorage.removeItem(STORAGE_KEYS.TABS_CODE);
    localStorage.removeItem(STORAGE_KEYS.LEGACY_CODE);
    if (currentUser) {
      loadUserProjectsAndLastActive(currentUser.uid);
    }
  };

  // Manual Save (Cloud for logged-in personal & Collab flush/compaction, modal prompt for unsaved scratch code)
  const handleManualSave = async () => {
    if (isEditorReadOnly) return;

    if (activeCollabProject && currentUser && collabProviderInstance) {
      setCloudSaveStatus('saving');
      try {
        await collabProviderInstance.flushAndCompact();
        if (isCollabOwner && projectTitle !== activeCollabProject.title) {
          await updateCollabProjectMeta(
            activeCollabProject.id,
            { title: projectTitle },
            activeCollabProject.inviteToken,
            activeCollabProject.joinCode
          );
        }
        setCloudSaveStatus('saved');
        setHasUnsavedChanges(false);
        showToast('Đã đồng bộ và nén ảnh chụp dự án nhóm');
      } catch (err) {
        console.error('Lỗi khi đồng bộ dự án nhóm:', err);
        setCloudSaveStatus('error');
      }
      return;
    }

    if (!activeProject) {
      if (isCodeEmpty) {
        showToast('Chưa có code để lưu. Hãy nhập code trước khi lưu dự án.', 'info');
        return;
      }
      setIsSavingScratchToNewProject(true);
      setProjectModalMode('create');
      setEditingProject(null);
      setEditingCollabProject(null);
      setDefaultNewProjectType('personal');
      setIsProjectModalOpen(true);
      return;
    }

    const targetUid = currentUser?.uid || 'guest';
    const currentVfs = vfsWorkspaceRef.current;
    const canonical = extractCanonicalTabCodesFromVfs(currentVfs);
    const sanitizedNodes = sanitizeVfsNodesMap(currentVfs.nodes);
    setCloudSaveStatus('saving');
    try {
      const nowIso = new Date().toISOString();
      await updateProject(targetUid, activeProject.id, {
        title: projectTitle,
        htmlCode: canonical.htmlCode,
        cssCode: canonical.cssCode,
        jsCode: canonical.jsCode,
        vfsNodes: sanitizedNodes,
        languages: activeLanguages,
      });
      setActiveProject((prev) =>
        prev
          ? {
              ...prev,
              title: projectTitle,
              htmlCode: canonical.htmlCode,
              cssCode: canonical.cssCode,
              jsCode: canonical.jsCode,
              vfsNodes: sanitizedNodes,
              languages: activeLanguages,
              updatedAt: nowIso,
            }
          : null
      );
      const updatedList = currentUser ? await getUserProjects(currentUser.uid) : getGuestProjects();
      setProjects(updatedList);
      setCloudSaveStatus('saved');
      setHasUnsavedChanges(false);
      showToast('Đã lưu dự án thành công');
    } catch (err) {
      console.error('Lỗi khi lưu dự án:', err);
      setCloudSaveStatus('error');
    }
  };

  // Select personal project from panel
  const handleSelectProject = useCallback(
    (project: Project) => {
      const projVfsKey = getVfsStorageKey({
        isSharedView: false,
        projectId: project.id,
        userId: currentUser?.uid,
      });
      const restoredVfs = resolvePersonalProjectVfs(project, currentUser?.uid);
      const legacy = extractCanonicalTabCodesFromVfs(restoredVfs);

      setActiveCollabProject(null);
      setActiveProject(project);
      setActiveTemplateId(undefined);
      setProjectTitle(project.title);
      saveVfsWorkspace(projVfsKey, restoredVfs);
      hydratedVfsKeyRef.current = projVfsKey;
      commitVfsWorkspace(restoredVfs);
      setPreviewNavHistory([]);
      hasGuestEditedVfsRef.current = false;
      setHtmlCode(legacy.htmlCode);
      setCssCode(legacy.cssCode);
      setJsCode(legacy.jsCode);
      const viewSettings = loadTabViewSettings(
        getTabViewStorageKey({ isSharedView: false, projectId: project.id, userId: currentUser?.uid }),
        normalizeLanguages(project.languages)
      );
      setActiveLanguages(viewSettings.languages);
      setRunHiddenTabs(viewSettings.runHiddenTabs);
      if (!viewSettings.languages.includes(activeTab)) {
        setActiveTab('html');
      }
      applyVfsPreviewNow(restoredVfs, true);
      setCloudSaveStatus('idle');
      setHasUnsavedChanges(false);
      if (currentUser) {
        localStorage.setItem(`${STORAGE_KEYS.LAST_PROJECT_PREFIX}${currentUser.uid}`, project.id);
        setRecentProjects(
          recordRecentProject(currentUser.uid, {
            id: project.id,
            kind: 'personal',
            title: project.title,
          })
        );
      } else {
        localStorage.setItem('coderlive_last_guest_project', project.id);
      }
    },
    [activeTab, currentUser, applyVfsPreviewNow, commitVfsWorkspace, resolvePersonalProjectVfs]
  );

  // Select collaborative team project (CollabProvider streams Y.Doc state live; visible tabs stay local per user)
  const handleSelectCollabProject = useCallback(
    async (collabProj: CollabProject) => {
      setActiveProject(null);
      setActiveCollabProject(collabProj);
      setActiveTemplateId(undefined);
      setProjectTitle(collabProj.title);
      const viewSettings = loadTabViewSettings(
        getTabViewStorageKey({
          isSharedView: false,
          collabProjectId: collabProj.id,
          userId: currentUser?.uid,
        }),
        normalizeLanguages(collabProj.languages)
      );
      setActiveLanguages(viewSettings.languages);
      setRunHiddenTabs(viewSettings.runHiddenTabs);
      if (!viewSettings.languages.includes(activeTab)) {
        setActiveTab('html');
      }
      if (currentUser) {
        setRecentProjects(
          recordRecentProject(currentUser.uid, {
            id: collabProj.id,
            kind: 'collab',
            title: collabProj.title,
          })
        );
      }
      setCloudSaveStatus('saved');
      setHasUnsavedChanges(false);
    },
    [activeTab, currentUser]
  );

  const handleOpenRecentProject = useCallback(
    async (item: RecentProjectRef) => {
      if (item.kind === 'collab') {
        const target = collabProjects.find((cp) => cp.id === item.id);
        if (target) {
          await handleSelectCollabProject(target);
        }
      } else {
        const target = projects.find((p) => p.id === item.id);
        if (target) {
          handleSelectProject(target);
        }
      }
    },
    [collabProjects, projects, handleSelectCollabProject, handleSelectProject]
  );

  const handleRestoreGuestDraft = useCallback(
    (draft: GuestDraft) => {
      const nextVfs = createVfsFromTabCodes(draft.htmlCode, draft.cssCode, draft.jsCode);
      const scratchKey = getVfsStorageKey({
        isSharedView: false,
        collabProjectId: null,
        projectId: null,
        userId: currentUser?.uid,
      });
      setActiveCollabProject(null);
      setActiveProject(null);
      setActiveTemplateId(undefined);
      setProjectTitle(
        draft.title && draft.title !== 'Bản nháp chưa đặt tên'
          ? draft.title
          : 'Dự án chưa đặt tên'
      );
      hydratedVfsKeyRef.current = scratchKey;
      commitVfsWorkspace(nextVfs);
      setPreviewNavHistory([]);
      hasGuestEditedVfsRef.current = true;
      setHtmlCode(draft.htmlCode);
      setCssCode(draft.cssCode);
      setJsCode(draft.jsCode);
      const langs = normalizeLanguages(draft.languages);
      setActiveLanguages(langs);
      setRunHiddenTabs({ css: true, js: true });
      setActiveTab('html');
      applyVfsPreviewNow(nextVfs, true);
      setRefreshTrigger((prev) => prev + 1);
      setCloudSaveStatus('idle');
      setHasUnsavedChanges(Boolean(draft.htmlCode || draft.cssCode || draft.jsCode));
      showToast(`Đã khôi phục bản nháp "${draft.title}"`);
    },
    [applyVfsPreviewNow, commitVfsWorkspace, currentUser?.uid, showToast]
  );

  const handleDeleteGuestDraft = useCallback(
    (draftId: string) => {
      setGuestDrafts(deleteGuestDraft(draftId));
      showToast('Đã xóa bản nháp');
    },
    [showToast]
  );

  // Convert personal project into team project (keeps personal copy until user confirms removal)
  const handleConvertPersonalToCollab = async (personalProj: Project) => {
    if (!currentUser) {
      openAuth('login');
      showToast('Vui lòng đăng nhập để chuyển thành dự án nhóm');
      return;
    }
    try {
      const projVfsKey = getVfsStorageKey({
        isSharedView: false,
        projectId: personalProj.id,
        userId: currentUser.uid,
      });
      const sourceVfs = resolvePersonalProjectVfs(personalProj, currentUser.uid);
      const created = await convertPersonalToCollabProject(
        currentUser,
        personalProj,
        sourceVfs.nodes
      );
      clearPresentationPreference(currentUser.uid, personalProj.id);
      await handleSelectCollabProject(created);
      setIsProjectsPanelOpen(false);
      setPendingRemovePersonalAfterConvert(personalProj);
      showToast(`Đã tạo dự án nhóm "${created.title}"`);
    } catch (err) {
      console.error('Lỗi chuyển thành dự án nhóm:', err);
      showToast('Không thể chuyển đổi dự án thành dự án nhóm');
    }
  };

  // Submit handler for Create or Edit Project form (Personal or Collab)
  const handleProjectFormSubmit = async (formData: ProjectFormData) => {
    const targetUserId = currentUser?.uid || 'guest';

    if (projectModalMode === 'create') {
      const fromScratch = isSavingScratchToNewProject;
      setIsSavingScratchToNewProject(false);

      // 1. Auto-save current personal project if it has unsaved changes
      if (!fromScratch && hasUnsavedChanges && activeProject && !activeCollabProject) {
        try {
          const prevCanonical = extractCanonicalTabCodesFromVfs(vfsWorkspaceRef.current);
          await updateProject(targetUserId, activeProject.id, {
            title: projectTitle,
            htmlCode: prevCanonical.htmlCode,
            cssCode: prevCanonical.cssCode,
            jsCode: prevCanonical.jsCode,
            vfsNodes: sanitizeVfsNodesMap(vfsWorkspaceRef.current.nodes),
            languages: activeLanguages,
          });
        } catch (err) {
          console.warn('Lỗi khi tự động lưu dự án cũ:', err);
        }
      }

      const liveScratch = getLiveCodes();

      // 2. Starter templates matching selected types (or current scratch code if triggered by Save button)
      const minimalHtml = fromScratch
        ? liveScratch.html
        : `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${formData.title}</title>
</head>
<body>
  <h1>Xin chào!</h1>
  <p>Bắt đầu viết mã HTML của bạn tại đây.</p>
</body>
</html>`;

      const cssStarter = fromScratch
        ? liveScratch.css
        : formData.languages.includes('css')
        ? `/* Viết mã CSS để tùy biến giao diện tại đây */\n`
        : '';
      const jsStarter = fromScratch
        ? liveScratch.js
        : formData.languages.includes('js')
        ? `// Viết mã JavaScript để tạo tương tác tại đây\n`
        : '';

      if (formData.projectType === 'collab') {
        if (!currentUser) {
          throw new Error('Vui lòng đăng nhập để tạo dự án nhóm');
        }
        const initialCollabVfsNodes = fromScratch
          ? vfsWorkspaceRef.current.nodes
          : createVfsFromTabCodes(minimalHtml, cssStarter, jsStarter).nodes;
        const newCollab = await createCollabProject(currentUser, {
          title: formData.title,
          description: formData.description,
          languages: formData.languages,
          htmlCode: minimalHtml,
          cssCode: cssStarter,
          jsCode: jsStarter,
          vfsNodes: initialCollabVfsNodes,
          singleEditorPerAccount: formData.singleEditorPerAccount,
        });
        await handleSelectCollabProject(newCollab);
        localStorage.removeItem(STORAGE_KEYS.TABS_CODE);
        localStorage.removeItem(STORAGE_KEYS.LEGACY_CODE);
        setIsProjectsPanelOpen(false);
        showToast(`Đã tạo dự án nhóm "${newCollab.title}"`);
        return;
      }

      try {
        const targetVfs = fromScratch
          ? { ...vfsWorkspaceRef.current }
          : createVfsFromTabCodes(minimalHtml, cssStarter, jsStarter);
        const sanitizedTargetNodes = sanitizeVfsNodesMap(targetVfs.nodes);
        const newProj = await saveProject(targetUserId, {
          title: formData.title,
          description: formData.description,
          languages: formData.languages,
          htmlCode: minimalHtml,
          cssCode: cssStarter,
          jsCode: jsStarter,
          vfsNodes: sanitizedTargetNodes,
          authorEmail: formatPublicEmailOrUsername(currentUser?.email) || undefined,
        });

        const newProjVfsKey = getVfsStorageKey({
          isSharedView: false,
          projectId: newProj.id,
          userId: currentUser?.uid,
        });
        saveVfsWorkspace(newProjVfsKey, targetVfs);
        hydratedVfsKeyRef.current = newProjVfsKey;
        hasGuestEditedVfsRef.current = false;

        let updatedList: Project[] = [];
        if (currentUser) {
          updatedList = await getUserProjects(currentUser.uid);
        } else {
          updatedList = getGuestProjects();
        }
        setProjects(updatedList);

        handleSelectProject(newProj);
        localStorage.removeItem(STORAGE_KEYS.TABS_CODE);
        localStorage.removeItem(STORAGE_KEYS.LEGACY_CODE);
        setIsProjectsPanelOpen(false);
        showToast(fromScratch ? 'Đã lưu dự án thành công' : `Đã tạo dự án "${newProj.title}"`);
      } catch (err) {
        console.error('Lỗi khi tạo dự án mới:', err);
        throw err;
      }
    } else {
      // Edit mode (Collab vs Personal)
      const targetCollab =
        editingCollabProject || (!editingProject && activeCollabProject ? activeCollabProject : null);

      if (targetCollab) {
        if (!currentUser || targetCollab.ownerId !== currentUser.uid) {
          throw new Error('Chỉ chủ sở hữu mới có thể chỉnh sửa cài đặt dự án nhóm');
        }
        await updateCollabProjectMeta(
          targetCollab.id,
          {
            title: formData.title,
            description: formData.description,
            languages: formData.languages,
            singleEditorPerAccount: formData.singleEditorPerAccount,
          },
          targetCollab.inviteToken,
          targetCollab.joinCode
        );
        if (activeCollabProject && activeCollabProject.id === targetCollab.id) {
          setProjectTitle(formData.title);
          const nextLangs = normalizeLanguages(formData.languages);
          setActiveLanguages(nextLangs);
          saveTabViewSettings(
            getTabViewStorageKey({
              isSharedView: false,
              collabProjectId: targetCollab.id,
              userId: currentUser.uid,
            }),
            { languages: nextLangs, runHiddenTabs }
          );
          if (!nextLangs.includes(activeTab)) {
            setActiveTab('html');
          }
        }
        showToast(`Đã cập nhật dự án nhóm "${formData.title}"`);
        return;
      }

      const projId = editingProject?.id || activeProject?.id;
      if (!projId) return;

      try {
        await updateProject(targetUserId, projId, {
          title: formData.title,
          description: formData.description,
          languages: formData.languages,
        });

        let updatedList: Project[] = [];
        if (currentUser) {
          updatedList = await getUserProjects(currentUser.uid);
        } else {
          updatedList = getGuestProjects();
        }
        setProjects(updatedList);

        if (activeProject && activeProject.id === projId) {
          const nextLangs = normalizeLanguages(formData.languages);
          setActiveProject((prev) =>
            prev
              ? {
                  ...prev,
                  title: formData.title,
                  description: formData.description,
                  languages: nextLangs,
                  updatedAt: new Date().toISOString(),
                }
              : null
          );
          setProjectTitle(formData.title);
          setActiveLanguages(nextLangs);
          saveTabViewSettings(
            getTabViewStorageKey({
              isSharedView: false,
              projectId: projId,
              userId: currentUser?.uid,
            }),
            { languages: nextLangs, runHiddenTabs }
          );
          if (!nextLangs.includes(activeTab)) {
            setActiveTab('html');
          }
        }

        showToast(`Đã cập nhật dự án "${formData.title}"`);
      } catch (err) {
        console.error('Lỗi khi cập nhật thông tin dự án:', err);
        throw err;
      }
    }
  };

  // Restore / add language tab (CSS or JS) in canonical order without deleting code
  const handleAddLanguage = useCallback(
    async (lang: 'html' | 'css' | 'js') => {
      if (isSharedView) return;
      if (activeLanguages.includes(lang)) {
        setActiveTab(lang);
        return;
      }

      const newLangs = normalizeLanguages([...activeLanguages, lang]);
      const nextRunHidden: RunHiddenTabs =
        lang === 'css' || lang === 'js'
          ? { ...runHiddenTabs, [lang]: true }
          : runHiddenTabs;

      setActiveLanguages(newLangs);
      setRunHiddenTabs(nextRunHidden);
      setActiveTab(lang);

      saveTabViewSettings(currentTabViewKey, {
        languages: newLangs,
        runHiddenTabs: nextRunHidden,
      });

      const eff = getEffectivePreviewCodes(getLiveCodes(), newLangs, nextRunHidden);
      updatePreviewSnapshot(eff.html, eff.css, eff.js, false);
      setRefreshTrigger((prev) => prev + 1);

      const label = lang === 'css' ? 'CSS' : lang === 'js' ? 'JS' : 'HTML';
      showToast(`Đã mở lại tab ${label}`);

      // Personal project persists enabled languages to project record; team project keeps visible tabs local per user
      if (activeProject && !activeCollabProject) {
        try {
          const targetUserId = currentUser?.uid || 'guest';
          await updateProject(targetUserId, activeProject.id, {
            languages: newLangs,
          });
          setActiveProject((prev) => (prev ? { ...prev, languages: newLangs } : null));
          setProjects((prev) =>
            prev.map((p) => (p.id === activeProject.id ? { ...p, languages: newLangs } : p))
          );
        } catch (err) {
          console.error('Lỗi khi lưu danh sách tab dự án:', err);
        }
      }
    },
    [
      isSharedView,
      activeLanguages,
      runHiddenTabs,
      currentTabViewKey,
      getLiveCodes,
      updatePreviewSnapshot,
      activeProject,
      activeCollabProject,
      currentUser,
      showToast,
    ]
  );

  // Execute hiding of language tab while ALWAYS preserving code
  const executeRemoveLanguage = useCallback(
    async (lang: 'css' | 'js', keepCodeInPreview: boolean) => {
      if (isSharedView) return;

      const newLangs = normalizeLanguages(activeLanguages.filter((l) => l !== lang));
      const nextRunHidden: RunHiddenTabs = {
        ...runHiddenTabs,
        [lang]: keepCodeInPreview,
      };
      const nextTab = getNearestVisibleTab(activeLanguages, lang, activeTab);

      setActiveLanguages(newLangs);
      setRunHiddenTabs(nextRunHidden);
      if (activeTab === lang) {
        setActiveTab(nextTab);
      }

      saveTabViewSettings(currentTabViewKey, {
        languages: newLangs,
        runHiddenTabs: nextRunHidden,
      });

      const eff = getEffectivePreviewCodes(getLiveCodes(), newLangs, nextRunHidden);
      updatePreviewSnapshot(eff.html, eff.css, eff.js, false);
      setRefreshTrigger((prev) => prev + 1);

      const label = lang === 'css' ? 'CSS' : 'JS';
      showToast(
        keepCodeInPreview
          ? `Đã ẩn tab ${label} (mã vẫn chạy trong xem trước)`
          : `Đã ẩn tab ${label} (đã tạm tắt khỏi xem trước)`
      );

      // Personal project persists enabled languages; team project keeps visible tabs strictly local per user
      if (activeProject && !activeCollabProject) {
        try {
          const targetUserId = currentUser?.uid || 'guest';
          await updateProject(targetUserId, activeProject.id, {
            languages: newLangs,
          });
          setActiveProject((prev) => (prev ? { ...prev, languages: newLangs } : null));
          setProjects((prev) =>
            prev.map((p) => (p.id === activeProject.id ? { ...p, languages: newLangs } : p))
          );
        } catch (err) {
          console.error('Lỗi khi cập nhật tab ngôn ngữ:', err);
        }
      }
    },
    [
      isSharedView,
      activeLanguages,
      runHiddenTabs,
      activeTab,
      currentTabViewKey,
      getLiveCodes,
      updatePreviewSnapshot,
      activeProject,
      activeCollabProject,
      currentUser,
      showToast,
    ]
  );

  // Request hiding language tab via confirmation modal (with option to keep running hidden tab code)
  const handleRequestRemoveLanguage = useCallback(
    (lang: 'css' | 'js') => {
      if (isSharedView) return;
      setKeepHiddenCodeInPreview(true);
      setPendingRemoveLang(lang);
      setIsConfirmRemoveTabOpen(true);
    },
    [isSharedView]
  );

  // Rename personal project
  const handleRenameProject = async (projectId: string, newTitle: string) => {
    try {
      const targetUid = currentUser?.uid || 'guest';
      await updateProject(targetUid, projectId, { title: newTitle });
      if (activeProject && activeProject.id === projectId) {
        setActiveProject((prev) => (prev ? { ...prev, title: newTitle } : null));
        setProjectTitle(newTitle);
      }
      setProjects((prev) => prev.map((p) => (p.id === projectId ? { ...p, title: newTitle } : p)));
      showToast(`Đã đổi tên dự án thành "${newTitle}"`);
    } catch (err) {
      console.error('Lỗi đổi tên dự án:', err);
    }
  };

  // Rename team project (owner only)
  const handleRenameCollabProject = async (projectId: string, newTitle: string) => {
    const target = collabProjects.find((p) => p.id === projectId) || activeCollabProject;
    if (!currentUser || !target || target.ownerId !== currentUser.uid) {
      showToast('Chỉ chủ sở hữu mới có thể đổi tên dự án nhóm');
      return;
    }
    try {
      await updateCollabProjectMeta(
        projectId,
        { title: newTitle },
        target.inviteToken,
        target.joinCode
      );
      if (activeCollabProject?.id === projectId) {
        setProjectTitle(newTitle);
      }
      showToast(`Đã đổi tên dự án nhóm thành "${newTitle}"`);
    } catch (err) {
      console.error('Lỗi đổi tên dự án nhóm:', err);
      showToast('Không thể đổi tên dự án nhóm');
    }
  };

  // Delete personal project
  const handleDeleteProject = async (projectId: string) => {
    try {
      const targetUid = currentUser?.uid || 'guest';
      await deleteProject(targetUid, projectId);
      void deleteTimeline(projectId);
      const remaining = projects.filter((p) => p.id !== projectId);
      setProjects(remaining);
      if (currentUser) {
        setRecentProjects(removeRecentProject(currentUser.uid, projectId, 'personal'));
      }

      if (activeProject && activeProject.id === projectId) {
        if (remaining.length > 0) {
          handleSelectProject(remaining[0]);
        } else {
          resetToBlankEditor();
        }
      }
      showToast('Đã xóa dự án');
    } catch (err) {
      console.error('Lỗi khi xóa dự án:', err);
    }
  };

  const handleDeleteProjectHistory = useCallback(
    async (projectId: string, targetTitle: string) => {
      try {
        await deleteTimeline(projectId);
        showToast(`Đã xóa lịch sử quá trình của "${targetTitle}"`);
      } catch (err) {
        console.error('Lỗi khi xóa lịch sử quá trình:', err);
        showToast('Không thể xóa lịch sử quá trình của dự án này', 'danger');
      }
    },
    [showToast]
  );

  // Delete team project (owner only)
  const handleDeleteCollabProject = async (collabProj: CollabProject) => {
    if (!currentUser || collabProj.ownerId !== currentUser.uid) {
      showToast('Chỉ chủ sở hữu mới có thể xóa dự án nhóm');
      return;
    }
    try {
      await deleteCollabProject(collabProj);
      clearCollabReplaySessionCache(collabProj.id);
      setRecentProjects(removeRecentProject(currentUser.uid, collabProj.id, 'collab'));
      if (activeCollabProject?.id === collabProj.id) {
        setActiveCollabProject(null);
        if (projects.length > 0) {
          handleSelectProject(projects[0]);
        } else {
          resetToBlankEditor();
        }
      }
      showToast(`Đã xóa dự án nhóm "${collabProj.title}"`);
    } catch (err) {
      console.error('Lỗi khi xóa dự án nhóm:', err);
      showToast('Không thể xóa dự án nhóm');
    }
  };

  // Leave team project (non-owner)
  const handleLeaveCollabProject = async (collabProj: CollabProject) => {
    if (!currentUser || collabProj.ownerId === currentUser.uid) return;
    try {
      await leaveCollabProject(collabProj.id, currentUser.uid);
      clearCollabReplaySessionCache(collabProj.id);
      setRecentProjects(removeRecentProject(currentUser.uid, collabProj.id, 'collab'));
      if (activeCollabProject?.id === collabProj.id) {
        setActiveCollabProject(null);
        if (projects.length > 0) {
          handleSelectProject(projects[0]);
        } else {
          resetToBlankEditor();
        }
      }
      showToast(`Đã rời khỏi dự án nhóm "${collabProj.title}"`);
    } catch (err) {
      console.error('Lỗi khi rời dự án nhóm:', err);
      showToast('Không thể rời khỏi dự án nhóm');
    }
  };

  // Toggle Sharing on current project
  const handleToggleShare = async (shared: boolean) => {
    if (!currentUser || !activeProject) return;
    try {
      await toggleShareProject(
        currentUser.uid,
        activeProject.id,
        shared,
        formatPublicEmailOrUsername(currentUser.email) || undefined
      );
      setActiveProject((prev) => (prev ? { ...prev, isShared: shared } : null));
      setProjects((prev) =>
        prev.map((p) => (p.id === activeProject.id ? { ...p, isShared: shared } : p))
      );
    } catch (err) {
      console.error('Lỗi khi đổi trạng thái chia sẻ:', err);
    }
  };

  // Fork shared project into current user's account
  const handleForkProject = async () => {
    if (!sharedProjectData) return;

    if (!currentUser) {
      // If guest, prompt to sign in or fork locally
      setAuthModalInitialMode('login');
      setIsAuthModalOpen(true);
      return;
    }

    try {
      const forked = await forkProject(
        currentUser.uid,
        formatPublicEmailOrUsername(currentUser.email) || '',
        sharedProjectData
      );
      const updatedList = await getUserProjects(currentUser.uid);
      setProjects(updatedList);
      setIsSharedView(false);
      setSharedProjectData(null);
      // Clean query parameters from URL
      window.history.replaceState({}, '', window.location.pathname);
      handleSelectProject(forked);
    } catch (err) {
      console.error('Lỗi sao chép dự án:', err);
    }
  };

  // Exit shared read-only view
  const handleExitSharedView = () => {
    setIsSharedView(false);
    setSharedProjectData(null);
    window.history.replaceState({}, '', window.location.pathname);
    resetToBlankEditor();
    if (currentUser) {
      loadUserProjectsAndLastActive(currentUser.uid);
    }
  };

  // Tiếp nhận thông báo đã xác thực từ PreviewPane & gộp các lỗi/cảnh báo trùng lặp kèm bộ đếm
  const handleRuntimeMessage = useCallback((newMsg: ConsoleMessage) => {
    setConsoleMessages((prev) => {
      if (newMsg.type === 'error' || newMsg.type === 'warn') {
        const existingIdx = prev.findIndex(
          (m) =>
            m.type === newMsg.type &&
            m.message === newMsg.message &&
            (m.tab ?? null) === (newMsg.tab ?? null) &&
            (m.line ?? null) === (newMsg.line ?? null) &&
            (m.col ?? null) === (newMsg.col ?? null)
        );
        if (existingIdx !== -1) {
          const next = [...prev];
          const existing = next[existingIdx];
          next[existingIdx] = {
            ...existing,
            count: (existing.count ?? 1) + 1,
            time: newMsg.time,
          };
          return next;
        }
      }
      return [...prev.slice(-99), newMsg];
    });
  }, []);

  // Virtual File System handlers (Personal/Scratch local state & Team Project CRDT state)
  const handleVfsToggleExplorer = useCallback(() => {
    if (isCollabMode) {
      commitCollabVfsWorkspace((prev) => ({
        ...prev,
        isExplorerOpen: !prev.isExplorerOpen,
      }));
      return;
    }
    commitVfsWorkspace((prev) => ({
      ...prev,
      isExplorerOpen: !prev.isExplorerOpen,
    }));
  }, [isCollabMode, commitCollabVfsWorkspace, commitVfsWorkspace]);

  const handleVfsSelectFile = useCallback(
    (fileId: string) => {
      const activeNodes = isCollabMode
        ? collabVfsWorkspaceRef.current.nodes
        : vfsWorkspaceRef.current.nodes;
      const clickedNode = activeNodes[fileId];
      if (!clickedNode || clickedNode.type !== 'file') return;

      const isMediaBinary = Boolean(clickedNode.kind && clickedNode.kind !== 'text');
      if (isMediaBinary) {
        setMediaPreviewNodeId(fileId);
        setShowCodeWhileViewingMedia(false);
        if (!isSplitDesktop) {
          setMobileTab('preview');
        }
        return;
      }

      // Clicking a text file brings back the code editor on the left side
      setShowCodeWhileViewingMedia(true);

      const computeSelect = (prev: VfsWorkspaceState): VfsWorkspaceState => {
        const node = prev.nodes[fileId];
        if (!node || node.type !== 'file') return prev;
        const nextOpen = prev.openFileIds.includes(fileId)
          ? prev.openFileIds
          : [...prev.openFileIds, fileId];
        const isHtml = isHtmlFileName(node.name);
        const nextPreviewId = isHtml && previewFollowsActiveFile ? fileId : prev.activePreviewHtmlId;
        return {
          ...prev,
          activeFileId: fileId,
          openFileIds: nextOpen,
          activePreviewHtmlId: nextPreviewId,
        };
      };

      if (isCollabMode) {
        const prev = collabVfsWorkspaceRef.current;
        const nextState = computeSelect(prev);
        if (nextState === prev) return;
        commitCollabVfsWorkspace(nextState);
        const node = nextState.nodes[fileId];
        if (node && node.type === 'file') {
          setActiveTab(getEditorTabForLanguage(getFileLanguageFromName(node.name)));
          if (previewFollowsActiveFile && isHtmlFileName(node.name) && prev.activePreviewHtmlId !== fileId) {
            setPreviewNavHistory([]);
            setPreviewForwardHistory([]);
            scheduleVfsPreviewAndChecks(nextState, true);
          }
        }
        return;
      }

      const prev = vfsWorkspaceRef.current;
      const nextState = computeSelect(prev);
      if (nextState === prev) return;
      commitVfsWorkspace(nextState);
      const node = nextState.nodes[fileId];
      if (
        previewFollowsActiveFile &&
        node &&
        node.type === 'file' &&
        isHtmlFileName(node.name) &&
        prev.activePreviewHtmlId !== fileId
      ) {
        setPreviewNavHistory([]);
        setPreviewForwardHistory([]);
        scheduleVfsPreviewAndChecks(nextState, true);
      }
    },
    [
      isCollabMode,
      isSplitDesktop,
      previewFollowsActiveFile,
      commitCollabVfsWorkspace,
      commitVfsWorkspace,
      scheduleVfsPreviewAndChecks,
    ]
  );

  const handleVfsCloseOpenFile = useCallback(
    (fileId: string) => {
      const computeClose = (prev: VfsWorkspaceState): VfsWorkspaceState => {
        const idx = prev.openFileIds.indexOf(fileId);
        if (idx === -1) return prev;
        const nextOpen = prev.openFileIds.filter((id) => id !== fileId);
        let nextActive = prev.activeFileId;
        if (prev.activeFileId === fileId) {
          nextActive = nextOpen[idx] || nextOpen[idx - 1] || nextOpen[0] || null;
        }
        return {
          ...prev,
          openFileIds: nextOpen,
          activeFileId: nextActive,
        };
      };

      if (isCollabMode) {
        const prev = collabVfsWorkspaceRef.current;
        const nextState = computeClose(prev);
        if (nextState === prev) return;
        commitCollabVfsWorkspace(nextState);
        if (nextState.activeFileId && nextState.nodes[nextState.activeFileId]) {
          setActiveTab(
            getEditorTabForLanguage(
              getFileLanguageFromName(nextState.nodes[nextState.activeFileId].name)
            )
          );
        }
        return;
      }

      const prev = vfsWorkspaceRef.current;
      const nextState = computeClose(prev);
      if (nextState === prev) return;
      commitVfsWorkspace(nextState);
    },
    [isCollabMode, commitCollabVfsWorkspace, commitVfsWorkspace]
  );

  const handleVfsCodeChange = useCallback(
    (fileId: string, content: string) => {
      templateReplaceUndoRef.current = null;
      if (isCollabMode) {
        if (isEditorReadOnly) return;
        collabProviderRef.current?.setFileCode(fileId, content);
        return;
      }
      hasGuestEditedVfsRef.current = true;
      commitVfsWorkspace((prev) => {
        const existing = prev.nodes[fileId];
        if (!existing || existing.type !== 'file') return prev;
        if (existing.content === content) return prev;
        return {
          ...prev,
          nodes: {
            ...prev.nodes,
            [fileId]: {
              ...existing,
              content,
              updatedAt: Date.now(),
            },
          },
        };
      });
    },
    [isCollabMode, isEditorReadOnly, commitVfsWorkspace]
  );

  const handleVfsToggleFolder = useCallback(
    (folderId: string) => {
      const computeToggle = (prev: VfsWorkspaceState): VfsWorkspaceState => ({
        ...prev,
        expandedFolderIds: {
          ...prev.expandedFolderIds,
          [folderId]: !prev.expandedFolderIds[folderId],
        },
      });

      if (isCollabMode) {
        commitCollabVfsWorkspace(computeToggle);
        return;
      }
      commitVfsWorkspace(computeToggle);
    },
    [isCollabMode, commitCollabVfsWorkspace, commitVfsWorkspace]
  );

  const handleVfsCreateNode = useCallback(
    (
      parentId: string | null,
      type: VfsNodeType,
      rawName: string
    ): { ok: boolean; error?: string; id?: string } => {
      if (isCollabMode) {
        if (isEditorReadOnly) {
          return { ok: false, error: 'Bạn đang ở chế độ chỉ xem, không thể tạo tệp hoặc thư mục.' };
        }
        const provider = collabProviderRef.current;
        if (!provider) {
          return { ok: false, error: 'Đang kết nối đồng bộ dự án nhóm, vui lòng thử lại sau.' };
        }
        const res = provider.createVfsNodeAtPath(parentId, type, rawName);
        if (!res.ok) {
          return { ok: false, error: res.error };
        }

        templateReplaceUndoRef.current = null;
        const latestNodes = provider.getVfsNodesSnapshot().nodes;
        const current = collabVfsWorkspaceRef.current;
        const isHtml = type === 'file' && isHtmlFileName(res.finalName);
        const nextOpen =
          type === 'file' && !current.openFileIds.includes(res.id)
            ? [...current.openFileIds, res.id]
            : current.openFileIds;
        const nextActiveFile = type === 'file' ? res.id : current.activeFileId;
        const nextPreviewHtmlId = isHtml
          ? res.id
          : current.activePreviewHtmlId || pickPrimaryHtmlFile(latestNodes)?.id || null;

        const nextState: VfsWorkspaceState = {
          ...current,
          nodes: latestNodes,
          expandedFolderIds: {
            ...current.expandedFolderIds,
            ...res.expandedFolderIds,
          },
          openFileIds: nextOpen,
          activeFileId: nextActiveFile,
          activePreviewHtmlId: nextPreviewHtmlId,
        };
        collabVfsWorkspaceRef.current = nextState;
        setCollabVfsWorkspace(nextState);
        setIsCollabCodeEmpty(isVfsWorkspaceEmpty(nextState));

        if (type === 'file') {
          const createdNode = latestNodes[res.id];
          if (createdNode) {
            setActiveTab(getEditorTabForLanguage(getFileLanguageFromName(createdNode.name)));
          }
          if (isHtml) setPreviewNavHistory([]);
          scheduleVfsPreviewAndChecks(nextState, true);
        }
        showToast(
          type === 'folder'
            ? `Đã tạo thư mục "${res.finalName}"`
            : `Đã tạo tệp "${res.finalName}"`,
          'success'
        );
        return { ok: true, id: res.id };
      }

      const current = vfsWorkspaceRef.current;
      const result = createNodesAtPath(current.nodes, parentId, type, rawName);
      if (!result.ok) {
        return { ok: false, error: result.error };
      }

      hasGuestEditedVfsRef.current = true;
      templateReplaceUndoRef.current = null;

      const nextNodes = result.nodes;
      const nextExpanded = {
        ...current.expandedFolderIds,
        ...result.expandedFolderIds,
      };
      const nextOpen =
        type === 'file' && !current.openFileIds.includes(result.targetId)
          ? [...current.openFileIds, result.targetId]
          : current.openFileIds;
      const nextActiveFile = type === 'file' ? result.targetId : current.activeFileId;
      const isHtml = type === 'file' && isHtmlFileName(result.finalName);
      const nextPreviewHtmlId = isHtml
        ? result.targetId
        : current.activePreviewHtmlId || pickPrimaryHtmlFile(nextNodes)?.id || null;

      const nextState: VfsWorkspaceState = {
        ...current,
        nodes: nextNodes,
        expandedFolderIds: nextExpanded,
        openFileIds: nextOpen,
        activeFileId: nextActiveFile,
        activePreviewHtmlId: nextPreviewHtmlId,
      };

      commitVfsWorkspace(nextState);
      if (type === 'file') {
        if (isHtml) setPreviewNavHistory([]);
        scheduleVfsPreviewAndChecks(nextState, true);
      }
      showToast(
        type === 'folder'
          ? `Đã tạo thư mục "${result.finalName}"`
          : `Đã tạo tệp "${result.finalName}"`,
        'success'
      );
      return { ok: true, id: result.targetId };
    },
    [isCollabMode, isEditorReadOnly, commitVfsWorkspace, scheduleVfsPreviewAndChecks, showToast]
  );

  const launchCloudUploadTask = useCallback(
    (params: {
      assetId: string;
      blob: Blob;
      name: string;
      mime: string;
      oldLocalAssetId?: string;
    }) => {
      if (!activeMediaProjectId) return;
      startCloudMediaUpload({
        assetId: params.assetId,
        blob: params.blob,
        name: params.name,
        mime: params.mime,
        isCollab: isCollabMode,
        userId: currentUser?.uid,
        projectId: activeMediaProjectId,
        onComplete: ({ assetId: realAssetId, pendingAssetId, downloadUrl }) => {
          const cleanupIds: string[] = [];
          if (pendingAssetId && pendingAssetId !== realAssetId) cleanupIds.push(pendingAssetId);
          if (params.oldLocalAssetId && params.oldLocalAssetId !== realAssetId) {
            cleanupIds.push(params.oldLocalAssetId);
          }
          if (cleanupIds.length > 0) {
            void deleteLocalMediaBlobs(cleanupIds);
          }

          if (isCollabMode) {
            const provider = collabProviderRef.current;
            const latestCollab = collabVfsWorkspaceRef.current;
            if (provider) {
              let matchedNode: VfsNode | null = null;
              for (const n of Object.values(latestCollab.nodes)) {
                if (n.type === 'file' && (n.assetId === pendingAssetId || n.assetId === realAssetId)) {
                  matchedNode = n;
                  break;
                }
              }
              if (matchedNode) {
                const matchedPath = getNodePath(latestCollab.nodes, matchedNode.id);
                const res = provider.importVfsFiles(
                  [
                    {
                      name: matchedNode.name,
                      relativePath: matchedPath,
                      content: '',
                      kind: matchedNode.kind || 'other',
                      mime: matchedNode.mime || params.mime || 'application/octet-stream',
                      data: downloadUrl || '',
                      size: matchedNode.size || params.blob.size,
                      assetId: realAssetId,
                    },
                  ],
                  null
                );
                if (res.ok) {
                  const latestNodes = provider.getVfsNodesSnapshot().nodes;
                  const nextState: VfsWorkspaceState = {
                    ...latestCollab,
                    nodes: latestNodes,
                  };
                  collabVfsWorkspaceRef.current = nextState;
                  setCollabVfsWorkspace(nextState);
                  scheduleVfsPreviewAndChecks(nextState, true);
                }
              }
            }
          } else {
            const latest = vfsWorkspaceRef.current;
            let matchedId: string | null = null;
            for (const [id, n] of Object.entries(latest.nodes)) {
              if (n.type === 'file' && (n.assetId === pendingAssetId || n.assetId === realAssetId)) {
                matchedId = id;
                break;
              }
            }
            if (matchedId) {
              const nextState: VfsWorkspaceState = {
                ...latest,
                nodes: {
                  ...latest.nodes,
                  [matchedId]: {
                    ...latest.nodes[matchedId],
                    assetId: realAssetId,
                    data: downloadUrl || '',
                    updatedAt: Date.now(),
                  },
                },
              };
              commitVfsWorkspace(nextState);
              scheduleVfsPreviewAndChecks(nextState, true);
            }
          }
          setLocalMediaRefreshTick((t) => t + 1);
          showToast(`Đã lưu "${params.name}" lên Google Drive.`, 'success');
        },
        onError: (errorMessage) => {
          setLocalMediaRefreshTick((t) => t + 1);
          showToast(errorMessage, 'warning');
        },
      });
    },
    [
      activeMediaProjectId,
      isCollabMode,
      currentUser?.uid,
      commitVfsWorkspace,
      scheduleVfsPreviewAndChecks,
      showToast,
    ]
  );

  const handleVfsImportFiles = useCallback(
    (
      files: ImportedVfsFileItem[],
      targetParentId: string | null
    ): { ok: boolean; count: number; error?: string } => {
      if (!files || files.length === 0) {
        return { ok: false, count: 0, error: 'Chưa chọn tệp nào.' };
      }

      const pendingCloudUploads: Array<{
        assetId: string;
        blob: Blob;
        name: string;
        mime: string;
      }> = [];
      const preparedFiles: ImportedVfsFileItem[] = files.map((item) => {
        if (!item.blob) return item;
        if (canUseCloudStorage && activeMediaProjectId) {
          const cloudAssetId =
            item.assetId && isCloudAssetId(item.assetId)
              ? item.assetId
              : generateCloudAssetId();
          pendingCloudUploads.push({
            assetId: cloudAssetId,
            blob: item.blob,
            name: item.name,
            mime: item.mime || 'application/octet-stream',
          });
          void saveLocalMediaBlob(cloudAssetId, item.blob, {
            name: item.name,
            mime: item.mime || 'application/octet-stream',
            projectId: activeMediaProjectId,
          }).then(() => setLocalMediaRefreshTick((t) => t + 1));
          return {
            ...item,
            assetId: cloudAssetId,
            data: '',
            content: '',
            size: item.size || item.blob.size,
            blob: undefined,
          };
        }
        const localAssetId =
          item.assetId && isLocalAssetId(item.assetId)
            ? item.assetId
            : generateLocalAssetId();
        void saveLocalMediaBlob(localAssetId, item.blob, {
          name: item.name,
          mime: item.mime || 'application/octet-stream',
          projectId: activeMediaProjectId,
        }).then(() => setLocalMediaRefreshTick((t) => t + 1));
        return {
          ...item,
          assetId: localAssetId,
          data: '',
          content: '',
          size: item.size || item.blob.size,
          blob: undefined,
        };
      });

      if (isCollabMode) {
        if (isEditorReadOnly) {
          const msg = 'Bạn đang ở chế độ chỉ xem, không thể thêm tệp.';
          showToast(msg, 'warning');
          return { ok: false, count: 0, error: msg };
        }
        const provider = collabProviderRef.current;
        if (!provider) {
          const msg = 'Đang kết nối đồng bộ dự án nhóm, vui lòng thử lại sau.';
          showToast(msg, 'warning');
          return { ok: false, count: 0, error: msg };
        }
        const prevNodes = collabVfsWorkspaceRef.current.nodes;
        const res = provider.importVfsFiles(preparedFiles, targetParentId);
        if (!res.ok) {
          const msg = res.error || 'Không thể nhập tệp.';
          showToast(msg, 'warning');
          return { ok: false, count: 0, error: msg };
        }

        templateReplaceUndoRef.current = null;
        const latestNodes = provider.getVfsNodesSnapshot().nodes;
        const current = collabVfsWorkspaceRef.current;
        const nextOpen = [...current.openFileIds];
        let firstImportedMediaId: string | null = null;
        if (res.firstImportedId) {
          const firstNode = latestNodes[res.firstImportedId];
          if (firstNode && firstNode.kind && firstNode.kind !== 'text') {
            firstImportedMediaId = res.firstImportedId;
          } else if (!nextOpen.includes(res.firstImportedId)) {
            nextOpen.push(res.firstImportedId);
          }
        }
        for (const [id, node] of Object.entries(latestNodes)) {
          if (
            node.type === 'file' &&
            !prevNodes[id] &&
            (!node.kind || node.kind === 'text') &&
            !nextOpen.includes(id)
          ) {
            nextOpen.push(id);
          }
        }

        const nextActiveFile = firstImportedMediaId
          ? current.activeFileId
          : res.firstImportedId || current.activeFileId;
        const nextPreviewHtmlId =
          res.firstImportedHtmlId ||
          current.activePreviewHtmlId ||
          pickPrimaryHtmlFile(latestNodes)?.id ||
          null;

        const nextState: VfsWorkspaceState = {
          ...current,
          nodes: latestNodes,
          expandedFolderIds: {
            ...current.expandedFolderIds,
            ...res.expandedFolderIds,
          },
          openFileIds: nextOpen,
          activeFileId: nextActiveFile,
          activePreviewHtmlId: nextPreviewHtmlId,
        };
        if (res.firstImportedHtmlId) setPreviewNavHistory([]);
        collabVfsWorkspaceRef.current = nextState;
        setCollabVfsWorkspace(nextState);
        setIsCollabCodeEmpty(isVfsWorkspaceEmpty(nextState));
        if (!firstImportedMediaId && nextActiveFile && latestNodes[nextActiveFile]) {
          setActiveTab(
            getEditorTabForLanguage(getFileLanguageFromName(latestNodes[nextActiveFile].name))
          );
        }
        scheduleVfsPreviewAndChecks(nextState, true);
        if (firstImportedMediaId && !res.firstImportedHtmlId) {
          setMediaPreviewNodeId(firstImportedMediaId);
          setShowCodeWhileViewingMedia(false);
          if (!isSplitDesktop) setMobileTab('preview');
        }
        for (const up of pendingCloudUploads) {
          launchCloudUploadTask(up);
        }
        showToast(
          pendingCloudUploads.length > 0
            ? `Đang tải ${pendingCloudUploads.length} tệp media lên Google Drive...`
            : `Đã thêm ${res.count} tệp vào dự án`,
          'success'
        );
        return { ok: true, count: res.count };
      }

      const current = vfsWorkspaceRef.current;
      let nextNodes = { ...current.nodes };
      let nextExpanded = { ...current.expandedFolderIds };
      const nextOpen = [...current.openFileIds];
      let firstImportedTextId: string | null = null;
      let firstImportedMediaId: string | null = null;
      let firstImportedHtmlId: string | null = null;
      let importedCount = 0;

      for (const item of preparedFiles) {
        const pathInput = item.relativePath && item.relativePath.trim() ? item.relativePath : item.name;
        const isBinary = Boolean(item.kind && item.kind !== 'text');
        const res = createNodesAtPath(nextNodes, targetParentId, 'file', pathInput, {
          contentOverride: isBinary ? '' : item.content,
          overwriteExistingFile: true,
        });
        if (!res.ok) continue;

        if (isBinary && res.nodes[res.targetId]) {
          const isExternalRef = isLocalAssetId(item.assetId) || isCloudAssetId(item.assetId);
          res.nodes[res.targetId] = {
            ...res.nodes[res.targetId],
            content: '',
            kind: item.kind,
            mime: item.mime || 'application/octet-stream',
            data: isExternalRef ? '' : item.data || '',
            size: item.size || 0,
            ...(item.assetId ? { assetId: item.assetId } : {}),
            updatedAt: Date.now(),
          };
          if (!firstImportedMediaId) firstImportedMediaId = res.targetId;
        } else {
          if (!nextOpen.includes(res.targetId)) {
            nextOpen.push(res.targetId);
          }
          if (!firstImportedTextId) firstImportedTextId = res.targetId;
        }

        nextNodes = res.nodes;
        nextExpanded = { ...nextExpanded, ...res.expandedFolderIds };
        if (!firstImportedHtmlId && isHtmlFileName(res.finalName)) {
          firstImportedHtmlId = res.targetId;
        }
        importedCount += 1;
      }

      if (importedCount === 0) {
        showToast('Không thể nhập tệp (tên tệp không hợp lệ hoặc bị trùng thư mục)', 'warning');
        return { ok: false, count: 0, error: 'Không thể nhập tệp.' };
      }

      hasGuestEditedVfsRef.current = true;
      templateReplaceUndoRef.current = null;

      const nextState: VfsWorkspaceState = {
        ...current,
        nodes: nextNodes,
        expandedFolderIds: nextExpanded,
        openFileIds: nextOpen,
        activeFileId: firstImportedTextId || current.activeFileId,
        activePreviewHtmlId:
          firstImportedHtmlId ||
          current.activePreviewHtmlId ||
          pickPrimaryHtmlFile(nextNodes)?.id ||
          null,
      };

      if (firstImportedHtmlId) setPreviewNavHistory([]);
      commitVfsWorkspace(nextState);
      scheduleVfsPreviewAndChecks(nextState, true);
      if (firstImportedMediaId && !firstImportedHtmlId) {
        setMediaPreviewNodeId(firstImportedMediaId);
        setShowCodeWhileViewingMedia(false);
        if (!isSplitDesktop) setMobileTab('preview');
      }
      for (const up of pendingCloudUploads) {
        launchCloudUploadTask(up);
      }
      showToast(
        pendingCloudUploads.length > 0
          ? `Đang tải ${pendingCloudUploads.length} tệp media lên Google Drive...`
          : `Đã thêm ${importedCount} tệp vào dự án`,
        'success'
      );
      return { ok: true, count: importedCount };
    },
    [
      canUseCloudStorage,
      activeMediaProjectId,
      isCollabMode,
      isEditorReadOnly,
      isSplitDesktop,
      launchCloudUploadTask,
      commitVfsWorkspace,
      scheduleVfsPreviewAndChecks,
      showToast,
    ]
  );

  const handleSyncLocalMediaToCloud = useCallback(
    async (node: VfsNode, filePath: string) => {
      if (!activeMediaProjectId) {
        showToast('Vui lòng mở một dự án trước khi lưu tệp lên Google Drive.', 'warning');
        return;
      }
      if (!isDriveConnected) {
        try {
          const token = await connectGoogleDrive();
          if (!token) {
            showToast('Chưa nhận được quyền Google Drive. Vui lòng thử lại và tích chọn cấp quyền.', 'warning');
            return;
          }
        } catch (err: any) {
          const code = String(err?.code || '');
          if (code !== 'auth/popup-closed-by-user' && code !== 'auth/cancelled-popup-request') {
            showToast('Không thể kết nối Google Drive. Vui lòng thử lại.', 'warning');
          }
          return;
        }
      }
      if (!node.assetId || !isLocalAssetId(node.assetId)) return;
      const oldLocalAssetId = node.assetId;
      const rec = await getLocalMediaRecord(oldLocalAssetId);
      if (!rec) {
        showToast('Chưa có tệp gốc trên thiết bị này để tải lên Google Drive.', 'warning');
        return;
      }
      const cloudAssetId = generateCloudAssetId();
      await saveLocalMediaBlob(cloudAssetId, rec.blob, {
        name: node.name,
        mime: node.mime || rec.mime || 'application/octet-stream',
        projectId: activeMediaProjectId,
      });

      if (isCollabMode) {
        const provider = collabProviderRef.current;
        if (!provider) return;
        const res = provider.importVfsFiles(
          [
            {
              name: node.name,
              relativePath: filePath,
              content: '',
              kind: node.kind || 'other',
              mime: node.mime || rec.mime || 'application/octet-stream',
              data: '',
              size: node.size || rec.blob.size,
              assetId: cloudAssetId,
            },
          ],
          null
        );
        if (!res.ok) {
          void deleteLocalMediaBlobs([cloudAssetId]);
          showToast(res.error || 'Không thể cập nhật tệp nhóm.', 'warning');
          return;
        }
        const latestNodes = provider.getVfsNodesSnapshot().nodes;
        const nextState: VfsWorkspaceState = {
          ...collabVfsWorkspaceRef.current,
          nodes: latestNodes,
        };
        collabVfsWorkspaceRef.current = nextState;
        setCollabVfsWorkspace(nextState);
      } else {
        const latest = vfsWorkspaceRef.current;
        if (!latest.nodes[node.id]) return;
        const nextState: VfsWorkspaceState = {
          ...latest,
          nodes: {
            ...latest.nodes,
            [node.id]: {
              ...latest.nodes[node.id],
              assetId: cloudAssetId,
              data: '',
              updatedAt: Date.now(),
            },
          },
        };
        commitVfsWorkspace(nextState);
      }

      launchCloudUploadTask({
        assetId: cloudAssetId,
        blob: rec.blob,
        name: node.name,
        mime: node.mime || rec.mime || 'application/octet-stream',
        oldLocalAssetId,
      });
      showToast(`Đang tải "${node.name}" lên Google Drive...`, 'info');
    },
    [
      isDriveConnected,
      connectGoogleDrive,
      activeMediaProjectId,
      isCollabMode,
      commitVfsWorkspace,
      launchCloudUploadTask,
      showToast,
    ]
  );

  const handleVfsRenameNode = useCallback(
    (nodeId: string, rawNewName: string): { ok: boolean; error?: string } => {
      if (isCollabMode) {
        if (isEditorReadOnly) {
          return { ok: false, error: 'Bạn đang ở chế độ chỉ xem, không thể đổi tên.' };
        }
        const provider = collabProviderRef.current;
        if (!provider) {
          return { ok: false, error: 'Đang kết nối đồng bộ dự án nhóm, vui lòng thử lại sau.' };
        }
        const res = provider.renameVfsNode(nodeId, rawNewName);
        if (!res.ok) {
          return { ok: false, error: res.error };
        }

        templateReplaceUndoRef.current = null;
        const latestNodes = provider.getVfsNodesSnapshot().nodes;
        const current = collabVfsWorkspaceRef.current;
        const nextPreviewHtmlId =
          current.activePreviewHtmlId &&
          latestNodes[current.activePreviewHtmlId] &&
          isHtmlFileName(latestNodes[current.activePreviewHtmlId].name)
            ? current.activePreviewHtmlId
            : pickPrimaryHtmlFile(latestNodes)?.id || null;

        const nextState: VfsWorkspaceState = {
          ...current,
          nodes: latestNodes,
          activePreviewHtmlId: nextPreviewHtmlId,
        };
        collabVfsWorkspaceRef.current = nextState;
        setCollabVfsWorkspace(nextState);
        if (nextState.activeFileId === nodeId && latestNodes[nodeId]?.type === 'file') {
          setActiveTab(getEditorTabForLanguage(getFileLanguageFromName(latestNodes[nodeId].name)));
        }
        scheduleVfsPreviewAndChecks(nextState, true);
        showToast(`Đã đổi tên thành "${res.name || rawNewName.trim()}"`, 'success');
        return { ok: true };
      }

      const current = vfsWorkspaceRef.current;
      const target = current.nodes[nodeId];
      if (!target) return { ok: false, error: 'Không tìm thấy mục cần đổi tên.' };

      const validation = validateNodeName(
        current.nodes,
        rawNewName,
        target.parentId,
        nodeId
      );
      if (!validation.valid) {
        return { ok: false, error: validation.error };
      }

      hasGuestEditedVfsRef.current = true;
      templateReplaceUndoRef.current = null;

      const nextNodes = {
        ...current.nodes,
        [nodeId]: {
          ...target,
          name: validation.name,
          updatedAt: Date.now(),
        },
      };
      const nextPreviewHtmlId =
        current.activePreviewHtmlId &&
        nextNodes[current.activePreviewHtmlId] &&
        isHtmlFileName(nextNodes[current.activePreviewHtmlId].name)
          ? current.activePreviewHtmlId
          : pickPrimaryHtmlFile(nextNodes)?.id || null;

      const nextState: VfsWorkspaceState = {
        ...current,
        nodes: nextNodes,
        activePreviewHtmlId: nextPreviewHtmlId,
      };

      commitVfsWorkspace(nextState);
      scheduleVfsPreviewAndChecks(nextState, true);
      showToast(`Đã đổi tên thành "${validation.name}"`, 'success');
      return { ok: true };
    },
    [isCollabMode, isEditorReadOnly, commitVfsWorkspace, scheduleVfsPreviewAndChecks, showToast]
  );

  const handleVfsMoveNode = useCallback(
    (nodeId: string, targetParentId: string | null): { ok: boolean; error?: string } => {
      if (isCollabMode) {
        if (isEditorReadOnly) {
          return { ok: false, error: 'Bạn đang ở chế độ chỉ xem, không thể di chuyển.' };
        }
        const provider = collabProviderRef.current;
        if (!provider) {
          return { ok: false, error: 'Đang kết nối đồng bộ dự án nhóm, vui lòng thử lại sau.' };
        }
        const res = provider.moveVfsNode(nodeId, targetParentId);
        if (!res.ok) {
          return { ok: false, error: res.error };
        }

        templateReplaceUndoRef.current = null;
        const latestNodes = provider.getVfsNodesSnapshot().nodes;
        const current = collabVfsWorkspaceRef.current;
        const normalizedParent = targetParentId || null;
        const nextState: VfsWorkspaceState = {
          ...current,
          nodes: latestNodes,
          expandedFolderIds: {
            ...current.expandedFolderIds,
            ...(normalizedParent ? { [normalizedParent]: true } : {}),
          },
        };
        collabVfsWorkspaceRef.current = nextState;
        setCollabVfsWorkspace(nextState);
        scheduleVfsPreviewAndChecks(nextState, true);
        if (res.name) {
          showToast(`Đã di chuyển "${res.name}"`, 'success');
        }
        return { ok: true };
      }

      const current = vfsWorkspaceRef.current;
      const target = current.nodes[nodeId];
      if (!target) return { ok: false, error: 'Không tìm thấy mục cần di chuyển.' };

      const normalizedParent = targetParentId || null;
      if ((target.parentId || null) === normalizedParent) {
        return { ok: true };
      }
      if (target.type === 'folder' && isDescendantOrSelf(current.nodes, nodeId, normalizedParent)) {
        return { ok: false, error: 'Không thể di chuyển thư mục vào chính nó hoặc thư mục con.' };
      }

      const validation = validateNodeName(
        current.nodes,
        target.name,
        normalizedParent,
        nodeId
      );
      if (!validation.valid) {
        return { ok: false, error: validation.error };
      }

      hasGuestEditedVfsRef.current = true;
      templateReplaceUndoRef.current = null;

      const nextState: VfsWorkspaceState = {
        ...current,
        nodes: {
          ...current.nodes,
          [nodeId]: {
            ...target,
            parentId: normalizedParent,
            updatedAt: Date.now(),
          },
        },
        expandedFolderIds: {
          ...current.expandedFolderIds,
          ...(normalizedParent ? { [normalizedParent]: true } : {}),
        },
      };

      commitVfsWorkspace(nextState);
      scheduleVfsPreviewAndChecks(nextState, true);
      showToast(`Đã di chuyển "${target.name}"`, 'success');
      return { ok: true };
    },
    [isCollabMode, isEditorReadOnly, commitVfsWorkspace, scheduleVfsPreviewAndChecks, showToast]
  );

  const handleVfsDeleteNodes = useCallback(
    (nodeIds: string[]) => {
      if (isCollabMode) {
        if (isEditorReadOnly) {
          showToast('Bạn đang ở chế độ chỉ xem, không thể xóa tệp hoặc thư mục.', 'warning');
          return;
        }
        const provider = collabProviderRef.current;
        if (!provider) {
          showToast('Đang kết nối đồng bộ dự án nhóm, vui lòng thử lại sau.', 'warning');
          return;
        }
        const prevNodesSnapshot = collabVfsWorkspaceRef.current.nodes;
        const deletedLocalAssetIds: string[] = [];
        const deletedCloudAssetIds: string[] = [];
        for (const tid of nodeIds) {
          const target = prevNodesSnapshot[tid];
          if (!target) continue;
          if (isLocalAssetId(target.assetId) && target.assetId) {
            deletedLocalAssetIds.push(target.assetId);
          } else if (isCloudAssetId(target.assetId) && target.assetId) {
            deletedCloudAssetIds.push(target.assetId);
          }
          if (target.type === 'folder') {
            for (const descId of getFolderDescendantIds(prevNodesSnapshot, target.id)) {
              const desc = prevNodesSnapshot[descId];
              if (desc && isLocalAssetId(desc.assetId) && desc.assetId) {
                deletedLocalAssetIds.push(desc.assetId);
              } else if (desc && isCloudAssetId(desc.assetId) && desc.assetId) {
                deletedCloudAssetIds.push(desc.assetId);
              }
            }
          }
        }
        const res = provider.deleteVfsNodes(nodeIds);
        if (res.deletedIds.length === 0) return;
        const localCleanupIds = [...deletedLocalAssetIds, ...deletedCloudAssetIds];
        if (localCleanupIds.length > 0) {
          void deleteLocalMediaBlobs(localCleanupIds);
        }
        if (deletedCloudAssetIds.length > 0 && activeMediaProjectId) {
          for (const cid of deletedCloudAssetIds) {
            void deleteCloudMediaObject({
              assetId: cid,
              isCollab: true,
              projectId: activeMediaProjectId,
              confirmedByUser: true,
            }).then((delRes) => {
              if (!delRes.ok && isGDriveRealAssetId(cid) && delRes.error) {
                showToast(delRes.error, 'warning');
              }
            });
          }
        }
        if (mediaPreviewNodeId && res.deletedIds.includes(mediaPreviewNodeId)) {
          setMediaPreviewNodeId(null);
        }

        templateReplaceUndoRef.current = null;
        const latestNodes = provider.getVfsNodesSnapshot().nodes;
        const current = collabVfsWorkspaceRef.current;
        const removedSet = new Set(res.deletedIds);
        const nextState = reconcileCollabVfsState(current, latestNodes, false);
        collabVfsWorkspaceRef.current = nextState;
        setCollabVfsWorkspace(nextState);
        setIsCollabCodeEmpty(isVfsWorkspaceEmpty(nextState));
        setPreviewNavHistory((prev) =>
          prev.filter((id) => !removedSet.has(id) && Boolean(latestNodes[id]))
        );
        if (nextState.activeFileId && latestNodes[nextState.activeFileId]) {
          setActiveTab(
            getEditorTabForLanguage(
              getFileLanguageFromName(latestNodes[nextState.activeFileId].name)
            )
          );
        }
        scheduleVfsPreviewAndChecks(nextState, true);
        if (res.deletedNames.length === 1) {
          showToast(`Đã xóa "${res.deletedNames[0]}"`, 'info');
        } else {
          showToast(`Đã xóa ${res.deletedNames.length} mục đã chọn`, 'info');
        }
        return;
      }

      const current = vfsWorkspaceRef.current;
      const existingTargets = nodeIds
        .map((id) => current.nodes[id])
        .filter((n): n is NonNullable<typeof n> => Boolean(n));
      if (existingTargets.length === 0) return;

      const removedIds = new Set<string>();
      const localIdsToDelete: string[] = [];
      const cloudIdsToDelete: string[] = [];
      for (const target of existingTargets) {
        removedIds.add(target.id);
        if (isLocalAssetId(target.assetId) && target.assetId) {
          localIdsToDelete.push(target.assetId);
        } else if (isCloudAssetId(target.assetId) && target.assetId) {
          cloudIdsToDelete.push(target.assetId);
        }
        if (target.type === 'folder') {
          for (const descId of getFolderDescendantIds(current.nodes, target.id)) {
            removedIds.add(descId);
            const desc = current.nodes[descId];
            if (desc && isLocalAssetId(desc.assetId) && desc.assetId) {
              localIdsToDelete.push(desc.assetId);
            } else if (desc && isCloudAssetId(desc.assetId) && desc.assetId) {
              cloudIdsToDelete.push(desc.assetId);
            }
          }
        }
      }
      const allLocalCleanup = [...localIdsToDelete, ...cloudIdsToDelete];
      if (allLocalCleanup.length > 0) {
        void deleteLocalMediaBlobs(allLocalCleanup);
      }
      if (cloudIdsToDelete.length > 0 && activeMediaProjectId) {
        for (const cid of cloudIdsToDelete) {
          void deleteCloudMediaObject({
            assetId: cid,
            isCollab: false,
            userId: currentUser?.uid,
            projectId: activeMediaProjectId,
            confirmedByUser: true,
          }).then((delRes) => {
            if (!delRes.ok && isGDriveRealAssetId(cid) && delRes.error) {
              showToast(delRes.error, 'warning');
            }
          });
        }
      }
      if (mediaPreviewNodeId && removedIds.has(mediaPreviewNodeId)) {
        setMediaPreviewNodeId(null);
      }

      hasGuestEditedVfsRef.current = true;
      templateReplaceUndoRef.current = null;

      const nextNodes: VfsWorkspaceState['nodes'] = {};
      for (const [id, node] of Object.entries(current.nodes)) {
        if (!removedIds.has(id)) {
          nextNodes[id] = node;
        }
      }

      const nextOpen = current.openFileIds.filter((id) => !removedIds.has(id) && Boolean(nextNodes[id]));
      let nextActiveFile = current.activeFileId;
      if (!nextActiveFile || removedIds.has(nextActiveFile) || !nextNodes[nextActiveFile]) {
        nextActiveFile =
          nextOpen[0] ||
          pickPrimaryHtmlFile(nextNodes)?.id ||
          listAllFiles(nextNodes)[0]?.node.id ||
          null;
        if (nextActiveFile && !nextOpen.includes(nextActiveFile)) {
          nextOpen.unshift(nextActiveFile);
        }
      }

      const nextExpanded: Record<string, boolean> = {};
      for (const [fid, exp] of Object.entries(current.expandedFolderIds)) {
        if (!removedIds.has(fid) && nextNodes[fid]) {
          nextExpanded[fid] = exp;
        }
      }

      const nextPreviewHtmlId =
        current.activePreviewHtmlId &&
        !removedIds.has(current.activePreviewHtmlId) &&
        nextNodes[current.activePreviewHtmlId]
          ? current.activePreviewHtmlId
          : pickPrimaryHtmlFile(nextNodes)?.id || null;

      const nextState: VfsWorkspaceState = {
        ...current,
        nodes: nextNodes,
        openFileIds: nextOpen,
        activeFileId: nextActiveFile,
        expandedFolderIds: nextExpanded,
        activePreviewHtmlId: nextPreviewHtmlId,
      };

      setPreviewNavHistory((prev) => prev.filter((id) => !removedIds.has(id) && Boolean(nextNodes[id])));
      commitVfsWorkspace(nextState);
      scheduleVfsPreviewAndChecks(nextState, true);
      if (existingTargets.length === 1) {
        showToast(`Đã xóa "${existingTargets[0].name}"`, 'info');
      } else {
        showToast(`Đã xóa ${existingTargets.length} mục đã chọn`, 'info');
      }
    },
    [
      isCollabMode,
      isEditorReadOnly,
      activeMediaProjectId,
      currentUser?.uid,
      mediaPreviewNodeId,
      reconcileCollabVfsState,
      commitVfsWorkspace,
      scheduleVfsPreviewAndChecks,
      showToast,
    ]
  );

  const handleVfsDeleteNode = useCallback(
    (nodeId: string) => {
      handleVfsDeleteNodes([nodeId]);
    },
    [handleVfsDeleteNodes]
  );

  const handleConfirmResetSampleProject = useCallback(() => {
    const starter = createStarterVfsWorkspace();
    starter.isExplorerOpen = true;
    templateReplaceUndoRef.current = null;
    setIsResetSampleModalOpen(false);
    setPreviewNavHistory([]);
    setConsoleMessages([]);

    if (isCollabMode) {
      if (isEditorReadOnly) {
        showToast('Bạn đang ở chế độ chỉ xem, không thể khôi phục dự án mẫu.', 'warning');
        return;
      }
      const provider = collabProviderRef.current;
      if (!provider) {
        showToast('Đang kết nối đồng bộ dự án nhóm, vui lòng thử lại sau.', 'warning');
        return;
      }
      provider.replaceVfsWorkspaceNodes(starter.nodes);
      collabVfsWorkspaceRef.current = starter;
      setCollabVfsWorkspace(starter);
      setIsCollabCodeEmpty(isVfsWorkspaceEmpty(starter));
      setActiveTab('html');
      applyVfsPreviewNow(starter, true);
      setRefreshTrigger((prev) => prev + 1);
      showToast('Đã khôi phục dự án mẫu (index.html, about.html, css/style.css, js/main.js)', 'success');
      return;
    }

    if (!isSharedView) {
      markPendingKind('tool');
    }
    hasGuestEditedVfsRef.current = false;
    commitVfsWorkspace(starter);
    applyVfsPreviewNow(starter, true);
    setRefreshTrigger((prev) => prev + 1);
    showToast('Đã khôi phục dự án mẫu (index.html, about.html, css/style.css, js/main.js)', 'success');
  }, [isCollabMode, isEditorReadOnly, isSharedView, markPendingKind, commitVfsWorkspace, applyVfsPreviewNow, showToast]);

  const handleRequestResetSampleProject = useCallback(() => {
    if (!isVfsMode) {
      showToast('Chỉ hỗ trợ khôi phục dự án mẫu ở chế độ trình soạn thảo tệp', 'info');
      return;
    }
    if (isEditorReadOnly) {
      showToast('Bạn đang ở chế độ chỉ xem, không thể khôi phục dự án mẫu.', 'warning');
      return;
    }
    if (isVfsWorkspaceEmpty(activeVfsWorkspaceRef.current)) {
      handleConfirmResetSampleProject();
      return;
    }
    setIsResetSampleModalOpen(true);
  }, [isVfsMode, isEditorReadOnly, activeVfsWorkspaceRef, handleConfirmResetSampleProject, showToast]);

  const handleExportZip = useCallback(async () => {
    if (isExportingZip) return;
    setIsExportingZip(true);
    try {
      let count = 0;
      if (isVfsMode) {
        const missingCount = Object.values(activeVfsWorkspaceRef.current.nodes).filter(
          (n) => n.type === 'file' && isLocalAssetId(n.assetId) && n.assetId && missingLocalAssetIds.has(n.assetId)
        ).length;
        const skippedCloudPaths: string[] = [];
        count = await exportVfsProjectToZip(activeVfsWorkspaceRef.current.nodes, projectTitle, {
          isCollab: isCollabMode,
          userId: currentUser?.uid,
          projectId: activeMediaProjectId,
          onSkippedCloudAsset: (p) => skippedCloudPaths.push(p),
        });
        if (skippedCloudPaths.length > 0 || missingCount > 0) {
          const parts: string[] = [];
          if (missingCount > 0) {
            parts.push(`${missingCount} tệp cục bộ chưa có trên thiết bị`);
          }
          if (skippedCloudPaths.length > 0) {
            parts.push(
              `${skippedCloudPaths.length} tệp Google Drive chưa tải được (hãy kết nối Google Drive để đưa vào .zip)`
            );
          }
          showToast(`Đã xuất ${count} tệp vào .zip (bỏ qua ${parts.join(', ')}).`, 'warning');
          return;
        }
      } else {
        const live = getLiveCodes();
        count = await exportTabProjectToZip(live.html, live.css, live.js, projectTitle);
      }
      showToast(`Đã xuất ${count} tệp vào gói .zip`, 'success');
    } catch (err) {
      console.error('Lỗi xuất ZIP:', err);
      showToast('Không thể tạo tệp .zip. Vui lòng thử lại.', 'danger');
    } finally {
      setIsExportingZip(false);
    }
  }, [
    isExportingZip,
    isVfsMode,
    isCollabMode,
    currentUser?.uid,
    activeMediaProjectId,
    activeVfsWorkspaceRef,
    projectTitle,
    getLiveCodes,
    showToast,
    missingLocalAssetIds,
  ]);

  const handleToggleAutoLink = useCallback(() => {
    if (!isVfsMode || isCollabMode || isEditorReadOnly) return;
    const nextAuto = !(vfsWorkspaceRef.current.autoLink ?? true);
    const nextState: VfsWorkspaceState = {
      ...vfsWorkspaceRef.current,
      autoLink: nextAuto,
    };
    commitVfsWorkspace(nextState);
    applyVfsPreviewNow(nextState, true);
    showToast(
      nextAuto
        ? 'Đã bật tự động nhúng style.css và script.js'
        : 'Đã tắt tự động nhúng CSS/JS — chỉ nạp tệp có liên kết rõ ràng',
      'info'
    );
  }, [isVfsMode, isCollabMode, isEditorReadOnly, commitVfsWorkspace, applyVfsPreviewNow, showToast]);

  const handleVfsDuplicateNode = useCallback(
    (nodeId: string) => {
      if (!isVfsMode || isEditorReadOnly) return;
      const current = activeVfsWorkspaceRef.current;
      const target = current.nodes[nodeId];
      if (!target || target.type !== 'file') return;
      const dotIdx = target.name.lastIndexOf('.');
      const base = dotIdx > 0 ? target.name.slice(0, dotIdx) : target.name;
      const ext = dotIdx > 0 ? target.name.slice(dotIdx) : '';
      let copyIdx = 1;
      let candidateName = `${base}-copy${ext}`;
      while (!validateNodeName(current.nodes, candidateName, target.parentId).valid && copyIdx < 50) {
        copyIdx += 1;
        candidateName = `${base}-copy-${copyIdx}${ext}`;
      }

      if (isCollabMode) {
        const provider = collabProviderRef.current;
        if (!provider) {
          showToast('Đang kết nối đồng bộ dự án nhóm, vui lòng thử lại sau.', 'warning');
          return;
        }
        const res = provider.createVfsNodeAtPath(target.parentId, 'file', candidateName);
        if (!res.ok) {
          showToast(res.error || 'Không thể nhân bản tệp.', 'warning');
          return;
        }
        if (!target.kind || target.kind === 'text') {
          provider.setFileCode(res.id, target.content || '');
        }
        commitCollabVfsWorkspace((prev) => ({
          ...prev,
          openFileIds: prev.openFileIds.includes(res.id) ? prev.openFileIds : [...prev.openFileIds, res.id],
          activeFileId: res.id,
          expandedFolderIds: { ...prev.expandedFolderIds, ...res.expandedFolderIds },
        }));
        showToast(`Đã nhân bản thành "${res.finalName}"`, 'success');
        return;
      }

      const res = createNodesAtPath(current.nodes, target.parentId, 'file', candidateName, {
        contentOverride: target.content || '',
      });
      if (!res.ok) {
        showToast(res.error || 'Không thể nhân bản tệp.', 'warning');
        return;
      }
      if (target.kind && target.kind !== 'text' && res.nodes[res.targetId]) {
        res.nodes[res.targetId] = {
          ...res.nodes[res.targetId],
          kind: target.kind,
          mime: target.mime,
          data: target.data,
          size: target.size,
        };
      }
      const nextState: VfsWorkspaceState = {
        ...current,
        nodes: res.nodes,
        openFileIds: current.openFileIds.includes(res.targetId)
          ? current.openFileIds
          : [...current.openFileIds, res.targetId],
        activeFileId: res.targetId,
      };
      commitVfsWorkspace(nextState);
      scheduleVfsPreviewAndChecks(nextState, true);
      showToast(`Đã nhân bản thành "${candidateName}"`, 'success');
    },
    [
      isVfsMode,
      isCollabMode,
      isEditorReadOnly,
      activeVfsWorkspaceRef,
      commitCollabVfsWorkspace,
      commitVfsWorkspace,
      scheduleVfsPreviewAndChecks,
      showToast,
    ]
  );

  const getVfsReferenceCount = useCallback((nodeId: string): number => {
    const current = activeVfsWorkspaceRef.current;
    const node = current.nodes[nodeId];
    if (!node || node.type !== 'file') return 0;
    const files = vfsNodesToProjectFiles(current.nodes);
    const targetFile = files.find((f) => f.id === nodeId);
    if (!targetFile) return 0;
    return findReferencesToPath(files, targetFile.path).length;
  }, [activeVfsWorkspaceRef]);

  const issueCountsByFileId = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const issue of staticIssues) {
      if (issue.fileId) {
        counts[issue.fileId] = (counts[issue.fileId] ?? 0) + 1;
      }
    }
    return counts;
  }, [staticIssues]);

  const handleApplyIssueQuickFix = useCallback(
    (issue: StaticIssue) => {
      if (!isVfsMode || isEditorReadOnly || !issue.quickFix) return;
      const current = activeVfsWorkspaceRef.current;
      const qf = issue.quickFix;
      if (qf.kind === 'create-file' && qf.targetPath) {
        const res = createNodesAtPath(current.nodes, null, 'file', qf.targetPath, {
          contentOverride: '',
        });
        if (!res.ok) {
          showToast(res.error || 'Không thể tạo tệp.', 'warning');
          return;
        }
        const nextState: VfsWorkspaceState = {
          ...current,
          nodes: res.nodes,
          expandedFolderIds: { ...current.expandedFolderIds, ...res.expandedFolderIds },
          openFileIds: current.openFileIds.includes(res.targetId)
            ? current.openFileIds
            : [...current.openFileIds, res.targetId],
          activeFileId: res.targetId,
        };
        commitVfsWorkspace(nextState);
        scheduleVfsPreviewAndChecks(nextState, true);
        showToast(`Đã tạo tệp "${qf.targetPath}"`, 'success');
        return;
      }
      if (qf.kind === 'replace-path' && issue.fileId && qf.replacement) {
        const targetNode = current.nodes[issue.fileId];
        if (!targetNode || targetNode.type !== 'file') return;
        const originalContent = targetNode.content || '';
        const rawRef = qf.rawRef;
        if (!rawRef) {
          showToast('Không thể áp dụng sửa nhanh tại dòng này.', 'warning');
          return;
        }
        const nextContent = applyPathQuickFix(originalContent, issue.line, rawRef, qf.replacement);
        if (nextContent === originalContent) {
          showToast('Không thể áp dụng sửa nhanh tại dòng này.', 'warning');
          return;
        }
        if (isCollabMode) {
          const provider = collabProviderRef.current;
          if (!provider) return;
          const yText = provider.getFileYText(targetNode.id);
          if (yText) {
            yText.doc?.transact(() => {
              yText.delete(0, yText.length);
              yText.insert(0, nextContent);
            });
          }
          return;
        }
        const nextState: VfsWorkspaceState = {
          ...current,
          nodes: {
            ...current.nodes,
            [targetNode.id]: {
              ...targetNode,
              content: nextContent,
              updatedAt: Date.now(),
            },
          },
        };
        commitVfsWorkspace(nextState);
        scheduleVfsPreviewAndChecks(nextState, true);
        showToast(`Đã cập nhật đường dẫn thành "${qf.replacement}"`, 'success');
      }
    },
    [isVfsMode, isCollabMode, isEditorReadOnly, activeVfsWorkspaceRef, commitVfsWorkspace, scheduleVfsPreviewAndChecks, showToast]
  );

  const handleGlobalReplaceAll = useCallback(
    (updates: Array<{ fileId: string; nextContent: string; count: number }>) => {
      if (!isVfsMode || isEditorReadOnly || updates.length === 0) return;
      if (isCollabMode) {
        const provider = collabProviderRef.current;
        if (!provider) return;
        const total = updates.reduce((s, u) => s + u.count, 0);
        for (const u of updates) {
          const yText = provider.getFileYText(u.fileId);
          if (yText) {
            yText.doc?.transact(() => {
              yText.delete(0, yText.length);
              yText.insert(0, u.nextContent);
            });
          }
        }
        showToast(`Đã thay thế ${total} kết quả trong ${updates.length} tệp.`, 'success');
        return;
      }
      const current = vfsWorkspaceRef.current;
      const nextNodes = { ...current.nodes };
      let total = 0;
      for (const u of updates) {
        const node = nextNodes[u.fileId];
        if (!node || node.type !== 'file') continue;
        nextNodes[u.fileId] = {
          ...node,
          content: u.nextContent,
          updatedAt: Date.now(),
        };
        total += u.count;
      }
      const nextState: VfsWorkspaceState = { ...current, nodes: nextNodes };
      commitVfsWorkspace(nextState);
      scheduleVfsPreviewAndChecks(nextState, true);
      showToast(`Đã thay thế ${total} kết quả trong ${updates.length} tệp.`, 'success');
    },
    [isVfsMode, isCollabMode, isEditorReadOnly, commitVfsWorkspace, scheduleVfsPreviewAndChecks, showToast]
  );

  const handleZipFilePicked = useCallback(
    async (file: File) => {
      try {
        const buf = await file.arrayBuffer();
        const result = await parseAndValidateZipBuffer(buf);
        if (!result.ok || result.files.length === 0) {
          showToast(result.error || 'Tệp .zip không có dữ liệu hợp lệ.', 'warning');
          return;
        }
        const items: ImportedVfsFileItem[] = [];
        let localBlobCount = 0;
        for (const f of result.files) {
          let assetId: string | undefined;
          let data = f.data;
          if (f.blob) {
            if (canUseCloudStorage && activeMediaProjectId) {
              items.push({
                name: f.path.split('/').pop() || f.path,
                relativePath: f.path,
                content: '',
                kind: f.kind,
                mime: f.mime,
                data: '',
                size: f.size,
                blob: f.blob,
              });
              continue;
            }
            const localId = generateLocalAssetId();
            const saveRes = await saveLocalMediaBlob(localId, f.blob, {
              name: f.path.split('/').pop() || f.path,
              mime: f.mime,
              projectId: activeMediaProjectId,
            });
            if (!saveRes.ok) {
              showToast(saveRes.error || `Không thể lưu cục bộ ${f.path}`, 'warning');
              continue;
            }
            assetId = localId;
            data = '';
            localBlobCount += 1;
          }
          items.push({
            name: f.path.split('/').pop() || f.path,
            relativePath: f.path,
            content: f.kind === 'text' ? f.content ?? '' : '',
            kind: f.kind,
            mime: f.mime,
            data,
            size: f.size,
            ...(assetId ? { assetId } : {}),
          });
        }
        handleVfsImportFiles(items, null);
        if (localBlobCount > 0) {
          showToast(
            `Đã lưu cục bộ ${localBlobCount} tệp media lớn từ gói .zip trên thiết bị này.`,
            'info'
          );
        }
        if (result.skipped.length > 0) {
          showToast(
            `Đã bỏ qua ${result.skipped.length} mục không hợp lệ/quá giới hạn trong .zip`,
            'info'
          );
        }
      } catch (err) {
        console.error('Lỗi nhập ZIP:', err);
        showToast('Không thể đọc tệp .zip này.', 'danger');
      }
    },
    [handleVfsImportFiles, showToast, canUseCloudStorage, activeMediaProjectId]
  );

  const handleInsertMediaSnippet = useCallback(
    (snippet: string) => {
      if (isEditorReadOnly) {
        showToast('Bạn đang ở chế độ chỉ xem, không thể chèn mã.', 'warning');
        return;
      }
      setShowCodeWhileViewingMedia(true);
      if (isVfsMode) {
        const ws = activeVfsWorkspaceRef.current;
        const activeNode = ws.activeFileId ? ws.nodes[ws.activeFileId] : null;
        if (!activeNode || activeNode.type !== 'file' || (activeNode.kind && activeNode.kind !== 'text')) {
          const fallbackHtmlId = ws.activePreviewHtmlId || pickPrimaryHtmlFile(ws.nodes)?.id || null;
          if (fallbackHtmlId && fallbackHtmlId !== ws.activeFileId) {
            handleVfsSelectFile(fallbackHtmlId);
          }
        }
      }
      insertSnippetNonceRef.current += 1;
      setInsertSnippetRequest({ snippet, nonce: insertSnippetNonceRef.current });
      if (mobileTab === 'preview') setMobileTab('code');
    },
    [isEditorReadOnly, isVfsMode, activeVfsWorkspaceRef, handleVfsSelectFile, mobileTab, showToast]
  );

  const handleQuickInsertMedia = useCallback(
    (node: VfsNode, filePath: string) => {
      const ws = activeVfsWorkspaceRef.current;
      const activeNode = ws.activeFileId ? ws.nodes[ws.activeFileId] : null;
      const isTextEditorActive =
        activeNode && activeNode.type === 'file' && (!activeNode.kind || activeNode.kind === 'text');
      const targetHtmlNode = !isTextEditorActive
        ? (ws.activePreviewHtmlId && ws.nodes[ws.activePreviewHtmlId]) || pickPrimaryHtmlFile(ws.nodes)
        : activeNode;
      const editorPath = targetHtmlNode ? getNodePath(ws.nodes, targetHtmlNode.id) : null;
      const snippet = buildQuickMediaSnippet({
        targetFilePath: filePath,
        targetMime: node.mime,
        activeEditorFilePath: editorPath,
        activeEditorTab: activeTab,
      });
      handleInsertMediaSnippet(snippet);
      showToast(`Đã chèn thẻ media cho "${node.name}".`, 'success');
    },
    [activeVfsWorkspaceRef, activeTab, handleInsertMediaSnippet, showToast]
  );

  const handleOpenInsertMediaModal = useCallback((node?: VfsNode) => {
    setMediaInsertModalState({
      isOpen: true,
      initialNodeId: node?.id || null,
    });
  }, []);

  const handleCopyMediaPath = useCallback(
    (filePath: string) => {
      navigator.clipboard
        ?.writeText(filePath)
        .then(() => showToast(`Đã sao chép đường dẫn: ${filePath}`, 'info'))
        .catch(() => showToast('Không thể sao chép đường dẫn.', 'warning'));
    },
    [showToast]
  );

  const handleTriggerImportZip = useCallback(() => {
    if (isEditorReadOnly) {
      showToast('Bạn đang ở chế độ chỉ xem, không thể nhập tệp .zip.', 'warning');
      return;
    }
    if (zipImportInputRef.current) {
      zipImportInputRef.current.value = '';
      zipImportInputRef.current.click();
    }
  }, [isEditorReadOnly, showToast]);

  const handleSelectPreviewHtmlPage = useCallback(
    (fileId: string) => {
      if (!isVfsMode) return;
      const current = activeVfsWorkspaceRef.current;
      const target = current.nodes[fileId];
      if (!target || target.type !== 'file' || !isHtmlFileName(target.name)) return;
      if (current.activePreviewHtmlId && current.activePreviewHtmlId !== fileId) {
        setPreviewNavHistory((prev) => [...prev.slice(-29), current.activePreviewHtmlId!]);
        setPreviewForwardHistory([]);
      }
      const nextState: VfsWorkspaceState = {
        ...current,
        activePreviewHtmlId: fileId,
      };
      if (isCollabMode) {
        commitCollabVfsWorkspace(nextState);
      } else {
        commitVfsWorkspace(nextState);
      }
      applyVfsPreviewNow(nextState, true);
    },
    [
      isVfsMode,
      isCollabMode,
      activeVfsWorkspaceRef,
      commitCollabVfsWorkspace,
      commitVfsWorkspace,
      applyVfsPreviewNow,
    ]
  );

  const handleNavigatePreviewBack = useCallback(() => {
    if (!isVfsMode) return;
    setPreviewNavHistory((prev) => {
      const nextHist = [...prev];
      const current = activeVfsWorkspaceRef.current;
      while (nextHist.length > 0) {
        const targetId = nextHist.pop()!;
        const node = current.nodes[targetId];
        if (node && node.type === 'file' && isHtmlFileName(node.name)) {
          if (current.activePreviewHtmlId) {
            setPreviewForwardHistory((f) => [...f.slice(-29), current.activePreviewHtmlId!]);
          }
          const nextState: VfsWorkspaceState = {
            ...current,
            activePreviewHtmlId: targetId,
          };
          if (isCollabMode) {
            commitCollabVfsWorkspace(nextState);
          } else {
            commitVfsWorkspace(nextState);
          }
          applyVfsPreviewNow(nextState, true);
          return nextHist;
        }
      }
      return nextHist;
    });
  }, [
    isVfsMode,
    isCollabMode,
    activeVfsWorkspaceRef,
    commitCollabVfsWorkspace,
    commitVfsWorkspace,
    applyVfsPreviewNow,
  ]);

  const handleNavigatePreviewForward = useCallback(() => {
    if (!isVfsMode) return;
    setPreviewForwardHistory((prev) => {
      const nextFwd = [...prev];
      const current = activeVfsWorkspaceRef.current;
      while (nextFwd.length > 0) {
        const targetId = nextFwd.pop()!;
        const node = current.nodes[targetId];
        if (node && node.type === 'file' && isHtmlFileName(node.name)) {
          if (current.activePreviewHtmlId) {
            setPreviewNavHistory((b) => [...b.slice(-29), current.activePreviewHtmlId!]);
          }
          const nextState: VfsWorkspaceState = {
            ...current,
            activePreviewHtmlId: targetId,
          };
          if (isCollabMode) {
            commitCollabVfsWorkspace(nextState);
          } else {
            commitVfsWorkspace(nextState);
          }
          applyVfsPreviewNow(nextState, true);
          return nextFwd;
        }
      }
      return nextFwd;
    });
  }, [
    isVfsMode,
    isCollabMode,
    activeVfsWorkspaceRef,
    commitCollabVfsWorkspace,
    commitVfsWorkspace,
    applyVfsPreviewNow,
  ]);

  const handleNavigateRelativeLink = useCallback(
    (href: string, fromPath: string) => {
      if (!isVfsMode) return;
      const current = activeVfsWorkspaceRef.current;
      const basePath = fromPath || compiledPreview.activeHtmlPath || 'index.html';
      const targetPath = resolveRelativeVfsPath(basePath, href);
      let targetNode = targetPath ? findNodeByPath(current.nodes, targetPath, 'file') : null;
      if (!targetNode && targetPath) {
        const trimmedNoHash = href.split('#')[0].split('?')[0].trim();
        if (trimmedNoHash.endsWith('/')) {
          targetNode = findNodeByPath(current.nodes, `${targetPath}/index.html`, 'file');
        } else if (!/\.[a-z0-9]+$/i.test(targetPath)) {
          targetNode =
            findNodeByPath(current.nodes, `${targetPath}/index.html`, 'file') ||
            findNodeByPath(current.nodes, `${targetPath}.html`, 'file');
        }
      }

      if (!targetNode) {
        const msg = `Không tìm thấy tệp "${targetPath || href}" trong dự án.`;
        showToast(msg, 'warning');
        handleRuntimeMessage({
          id: `vfs_nav_${Date.now()}`,
          type: 'warn',
          message: msg,
          filePath: basePath,
          tab: 'html',
          time: new Date().toLocaleTimeString('vi-VN'),
        });
        return;
      }

      if (!isHtmlFileName(targetNode.name)) {
        const nextOpen = current.openFileIds.includes(targetNode.id)
          ? current.openFileIds
          : [...current.openFileIds, targetNode.id];
        const nextState: VfsWorkspaceState = {
          ...current,
          openFileIds: nextOpen,
          activeFileId: targetNode.id,
        };
        if (isCollabMode) {
          commitCollabVfsWorkspace(nextState);
        } else {
          commitVfsWorkspace(nextState);
        }
        showToast(`Đã mở tệp "${targetPath || targetNode.name}" trong trình soạn thảo.`, 'info');
        return;
      }

      if (current.activePreviewHtmlId && current.activePreviewHtmlId !== targetNode.id) {
        setPreviewNavHistory((prev) => [...prev.slice(-29), current.activePreviewHtmlId!]);
        setPreviewForwardHistory([]);
      }
      const nextState: VfsWorkspaceState = {
        ...current,
        activePreviewHtmlId: targetNode.id,
      };
      if (isCollabMode) {
        commitCollabVfsWorkspace(nextState);
      } else {
        commitVfsWorkspace(nextState);
      }
      applyVfsPreviewNow(nextState, true);
    },
    [
      isVfsMode,
      isCollabMode,
      activeVfsWorkspaceRef,
      compiledPreview.activeHtmlPath,
      commitCollabVfsWorkspace,
      commitVfsWorkspace,
      showToast,
      handleRuntimeMessage,
      applyVfsPreviewNow,
    ]
  );

  // Nhảy tới đúng tab/tệp, dòng và cột khi bấm vào lỗi, vấn đề hoặc nút Cây DOM
  const handleJumpToLocation = useCallback(
    (loc: {
      tab: EditorTab;
      filePath?: string | null;
      line: number;
      col?: number;
      selectOpeningTag?: boolean;
      flashLine?: boolean;
    }) => {
      setExpandedPane((prev) => (prev === 'preview' ? null : prev));

      if (isVfsMode) {
        const current = activeVfsWorkspaceRef.current;
        let targetNode = loc.filePath ? findNodeByPath(current.nodes, loc.filePath, 'file') : null;
        if (!targetNode) {
          const allFiles = listAllFiles(current.nodes);
          targetNode =
            allFiles.find(
              ({ node }) => getEditorTabForLanguage(getFileLanguageFromName(node.name)) === loc.tab
            )?.node || null;
        }
        if (targetNode) {
          const resolvedPath = getNodePath(current.nodes, targetNode.id);
          const resolvedTab = getEditorTabForLanguage(getFileLanguageFromName(targetNode.name));
          const applyJumpState = (prev: VfsWorkspaceState): VfsWorkspaceState => ({
            ...prev,
            activeFileId: targetNode!.id,
            openFileIds: prev.openFileIds.includes(targetNode!.id)
              ? prev.openFileIds
              : [...prev.openFileIds, targetNode!.id],
          });
          if (isCollabMode) {
            commitCollabVfsWorkspace(applyJumpState);
            setActiveTab(resolvedTab);
          } else {
            commitVfsWorkspace(applyJumpState);
          }
          setMobileTab('code');
          setCursorJumpTarget({
            tab: resolvedTab,
            filePath: resolvedPath,
            line: loc.line,
            col: loc.col ?? 1,
            nonce: Date.now() + Math.random(),
            selectOpeningTag: loc.selectOpeningTag,
            flashLine: loc.flashLine,
          });
          return;
        }
      }

      if (!activeLanguages.includes(loc.tab)) {
        const nextLangs = normalizeLanguages([...activeLanguages, loc.tab]);
        const nextRunHidden = { ...runHiddenTabs, [loc.tab]: true };
        setActiveLanguages(nextLangs);
        setRunHiddenTabs(nextRunHidden);
        saveTabViewSettings(currentTabViewKey, {
          languages: nextLangs,
          runHiddenTabs: nextRunHidden,
        });
      }
      setActiveTab(loc.tab);
      setMobileTab('code');
      setCursorJumpTarget({
        tab: loc.tab,
        line: loc.line,
        col: loc.col ?? 1,
        nonce: Date.now() + Math.random(),
        selectOpeningTag: loc.selectOpeningTag,
        flashLine: loc.flashLine,
      });
    },
    [isVfsMode, isCollabMode, activeVfsWorkspaceRef, activeLanguages, runHiddenTabs, currentTabViewKey]
  );

  // Run manually (Auto-clears console & stale runtime errors on each run)
  const handleRun = useCallback(() => {
    setMediaPreviewNodeId(null);
    setShowCodeWhileViewingMedia(true);
    if (isVfsMode) {
      const current = activeVfsWorkspaceRef.current;
      const isEmpty = isVfsWorkspaceEmpty(current);
      applyVfsPreviewNow(current, true);
      setRefreshTrigger((prev) => prev + 1);
      if (expandedPaneRef.current === 'code') {
        showToast('Đã chạy. Thu nhỏ khung code để xem kết quả.', 'info');
      }
      if (isEmpty) {
        setConsoleMessages([]);
        return;
      }
      const nextToken = `run_${Date.now()}`;
      const compiledCheck = compileVirtualProjectPreview(
        current.nodes,
        current.activePreviewHtmlId,
        nextToken,
        { fallbackInjectLegacyStyleAndScript: isCollabMode }
      );
      const msgs: ConsoleMessage[] = [
        {
          id: Math.random().toString(36).substring(2, 9),
          type: 'info',
          message: 'Đã làm mới mã nguồn và xóa sạch nhật ký cũ.',
          time: new Date().toLocaleTimeString('vi-VN'),
        },
      ];
      for (const missing of compiledCheck.missingReferences) {
        msgs.push({
          id: `missing_${missing.sourceFilePath}_${missing.line}_${missing.rawRef}`,
          type: 'warn',
          message: `Không tìm thấy tệp liên kết "${missing.rawRef}" trong dự án.`,
          filePath: missing.sourceFilePath,
          tab: missing.sourceFilePath.endsWith('.css') ? 'css' : 'html',
          line: missing.line,
          time: new Date().toLocaleTimeString('vi-VN'),
        });
      }
      setConsoleMessages(msgs);
      return;
    }

    const eff = getEffectivePreviewCodes(getLiveCodes(), activeLanguages, runHiddenTabs);
    const isEffectiveEmpty = !eff.html && !eff.css && !eff.js;

    updatePreviewSnapshot(eff.html, eff.css, eff.js, isEffectiveEmpty);
    setRefreshTrigger((prev) => prev + 1);
    if (expandedPaneRef.current === 'code') {
      showToast('Đã chạy. Thu nhỏ khung code để xem kết quả.', 'info');
    }
    if (isEffectiveEmpty) {
      setConsoleMessages([]);
      return;
    }
    setConsoleMessages([
      {
        id: Math.random().toString(36).substring(2, 9),
        type: 'info',
        message: 'Đã làm mới mã nguồn và xóa sạch nhật ký cũ.',
        time: new Date().toLocaleTimeString('vi-VN'),
      },
    ]);
  }, [
    isVfsMode,
    isCollabMode,
    activeVfsWorkspaceRef,
    applyVfsPreviewNow,
    getLiveCodes,
    activeLanguages,
    runHiddenTabs,
    updatePreviewSnapshot,
    showToast,
  ]);

  // Clear code
  const handleConfirmClear = useCallback(() => {
    if (isEditorReadOnly) {
      setIsClearModalOpen(false);
      return;
    }
    if (activeCollabProject && collabProviderInstance) {
      const targetId = collabVfsWorkspaceRef.current.activeFileId;
      if (targetId) {
        collabProviderInstance.setFileCode(targetId, '');
      } else {
        collabProviderInstance.setTabCode(activeTab, '');
      }
    } else if (isVfsMode) {
      const targetId = vfsWorkspaceRef.current.activeFileId;
      if (targetId) {
        handleVfsCodeChange(targetId, '');
      }
    } else {
      if (activeTab === 'html') setHtmlCode('');
      else if (activeTab === 'css') setCssCode('');
      else if (activeTab === 'js') setJsCode('');
    }

    setConsoleMessages([]);
    setIsClearModalOpen(false);
  }, [activeTab, isEditorReadOnly, activeCollabProject, collabProviderInstance, isVfsMode, handleVfsCodeChange]);

  // Copy combined code
  const handleCopy = useCallback(async () => {
    const live = getLiveCodes();
    if (!live.html && !live.css && !live.js) {
      showToast('Chưa có code', 'info');
      return;
    }
    const fullCode = combineCode(live.html, live.css, live.js);
    try {
      await navigator.clipboard.writeText(fullCode);
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2000);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = fullCode;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), 2000);
    }
  }, [getLiveCodes, showToast]);

  // Toggle layout
  const handleToggleLayout = useCallback(() => {
    setExpandedPane(null);
    setLayout((prev) => (prev === 'horizontal' ? 'vertical' : 'horizontal'));
  }, []);

  const handleToggleFavoriteTemplate = useCallback(
    (templateId: string) => {
      setTemplatePrefs((prev) => {
        const next = toggleFavoriteTemplateId(prev, templateId);
        void saveCloudTemplatePrefs(next, currentUser?.uid);
        return next;
      });
    },
    [currentUser?.uid]
  );

  const markTemplateUsed = useCallback(
    (templateId: string) => {
      setTemplatePrefs((prev) => {
        const next = recordRecentTemplateId(prev, templateId);
        void saveCloudTemplatePrefs(next, currentUser?.uid);
        return next;
      });
    },
    [currentUser?.uid]
  );

  const handleUndoTemplateReplace = useCallback((): boolean => {
    const snap = templateReplaceUndoRef.current;
    if (!snap || isEditorReadOnly) return false;
    if (snap.isCollab && snap.collabProjectId !== (activeCollabProject?.id || null)) {
      templateReplaceUndoRef.current = null;
      return false;
    }

    templateReplaceUndoRef.current = null;

    setActiveLanguages(snap.activeLanguages);
    setRunHiddenTabs(snap.runHiddenTabs);
    setActiveTab(snap.activeTab);
    setActiveTemplateId(snap.activeTemplateId);
    saveTabViewSettings(currentTabViewKey, {
      languages: snap.activeLanguages,
      runHiddenTabs: snap.runHiddenTabs,
    });
    if (!snap.isCollab || isCollabOwner) {
      setProjectTitle(snap.projectTitle);
    }

    if (snap.isCollab && activeCollabProject && collabProviderInstance) {
      if (snap.vfsSnapshot) {
        collabProviderInstance.replaceVfsWorkspaceNodes(snap.vfsSnapshot.nodes);
        collabVfsWorkspaceRef.current = snap.vfsSnapshot;
        setCollabVfsWorkspace(snap.vfsSnapshot);
        setIsCollabCodeEmpty(isVfsWorkspaceEmpty(snap.vfsSnapshot));
        setPreviewNavHistory([]);
        applyVfsPreviewNow(snap.vfsSnapshot, true);
      } else {
        const undone = collabProviderInstance.undoTabs(['html', 'css', 'js']);
        if (!undone) {
          collabProviderInstance.setAllCode({
            htmlCode: snap.htmlCode,
            cssCode: snap.cssCode,
            jsCode: snap.jsCode,
          });
        }
        const eff = getEffectivePreviewCodes(
          { html: snap.htmlCode, css: snap.cssCode, js: snap.jsCode },
          snap.activeLanguages,
          snap.runHiddenTabs
        );
        updatePreviewSnapshot(eff.html, eff.css, eff.js, true);
      }
    } else if (snap.vfsSnapshot && isVfsMode) {
      if (!isSharedView) {
        markPendingKind('tool');
      }
      commitVfsWorkspace(snap.vfsSnapshot);
      setPreviewNavHistory([]);
      applyVfsPreviewNow(snap.vfsSnapshot, true);
    } else {
      if (!isSharedView) {
        markPendingKind('tool');
      }
      setHtmlCode(snap.htmlCode);
      setCssCode(snap.cssCode);
      setJsCode(snap.jsCode);
      const eff = getEffectivePreviewCodes(
        { html: snap.htmlCode, css: snap.cssCode, js: snap.jsCode },
        snap.activeLanguages,
        snap.runHiddenTabs
      );
      updatePreviewSnapshot(eff.html, eff.css, eff.js, true);
    }

    setRefreshTrigger((prev) => prev + 1);
    showToast('Đã hoàn tác thay thế mẫu', 'info');
    return true;
  }, [
    isEditorReadOnly,
    activeCollabProject,
    collabProviderInstance,
    isVfsMode,
    isSharedView,
    markPendingKind,
    currentTabViewKey,
    isCollabOwner,
    applyVfsPreviewNow,
    updatePreviewSnapshot,
    showToast,
  ]);

  const applyTemplateImmediately = useCallback(
    (template: CodeTemplate, captureUndo = false) => {
      if (captureUndo) {
        const live = getLiveCodes();
        templateReplaceUndoRef.current = {
          htmlCode: live.html,
          cssCode: live.css,
          jsCode: live.js,
          vfsSnapshot: isVfsMode ? { ...activeVfsWorkspaceRef.current } : null,
          activeLanguages: [...activeLanguages],
          runHiddenTabs: { ...runHiddenTabs },
          activeTab,
          projectTitle,
          activeTemplateId,
          isCollab: Boolean(activeCollabProject && !isSharedView),
          collabProjectId: activeCollabProject?.id || null,
        };
      } else {
        templateReplaceUndoRef.current = null;
      }

      const nextHtml = template.htmlCode;
      const nextCss = template.cssCode || '';
      const nextJs = template.jsCode || '';

      // Khôi phục các tab bị ẩn nếu mẫu có sử dụng CSS/JS
      const requiredLangs: LanguageId[] = ['html'];
      if (nextCss.trim()) requiredLangs.push('css');
      if (nextJs.trim()) requiredLangs.push('js');
      const nextLanguages = normalizeLanguages([...activeLanguages, ...requiredLangs]);
      const nextRunHidden: RunHiddenTabs = {
        css: requiredLangs.includes('css') ? true : runHiddenTabs.css,
        js: requiredLangs.includes('js') ? true : runHiddenTabs.js,
      };

      setActiveLanguages(nextLanguages);
      setRunHiddenTabs(nextRunHidden);
      saveTabViewSettings(currentTabViewKey, {
        languages: nextLanguages,
        runHiddenTabs: nextRunHidden,
      });
      if (!nextLanguages.includes(activeTab)) {
        setActiveTab('html');
      }

      const buildTemplateVfs = (isExplorerOpen: boolean): VfsWorkspaceState => {
        if (template.files && template.files.length > 0) {
          let nodes: Record<string, VfsNode> = {};
          let expanded: Record<string, boolean> = {};
          let indexId: string | null = null;
          for (const f of template.files) {
            const res = createNodesAtPath(nodes, null, 'file', f.path, {
              contentOverride: f.kind && f.kind !== 'text' ? '' : f.content ?? '',
              overwriteExistingFile: true,
            });
            if (!res.ok) continue;
            if (f.kind && f.kind !== 'text' && res.nodes[res.targetId]) {
              res.nodes[res.targetId] = {
                ...res.nodes[res.targetId],
                kind: f.kind,
                mime: f.mime,
                data: f.data,
                size: f.size,
              };
            }
            nodes = res.nodes;
            expanded = { ...expanded, ...res.expandedFolderIds };
            if (f.path.toLowerCase() === 'index.html') indexId = res.targetId;
          }
          const primaryId = indexId || pickPrimaryHtmlFile(nodes)?.id || Object.keys(nodes)[0] || null;
          return {
            version: 1,
            nodes,
            activeFileId: primaryId,
            openFileIds: primaryId ? [primaryId] : [],
            expandedFolderIds: expanded,
            activePreviewHtmlId: indexId || pickPrimaryHtmlFile(nodes)?.id || null,
            isExplorerOpen: true,
            entry: 'index.html',
            autoLink: template.autoLink ?? false,
          };
        }
        return createVfsFromTabCodes(nextHtml, nextCss, nextJs, { isExplorerOpen });
      };

      if (activeCollabProject && collabProviderInstance) {
        const nextVfs = buildTemplateVfs(collabVfsWorkspaceRef.current.isExplorerOpen);
        collabProviderInstance.replaceVfsWorkspaceNodes(nextVfs.nodes);
        collabVfsWorkspaceRef.current = nextVfs;
        setCollabVfsWorkspace(nextVfs);
        setIsCollabCodeEmpty(isVfsWorkspaceEmpty(nextVfs));
        setPreviewNavHistory([]);
        setPreviewForwardHistory([]);
        applyVfsPreviewNow(nextVfs, true);
      } else if (isVfsMode) {
        if (!isSharedView) {
          markPendingKind('tool');
        }
        const nextVfs = buildTemplateVfs(vfsWorkspaceRef.current.isExplorerOpen);
        hasGuestEditedVfsRef.current = true;
        commitVfsWorkspace(nextVfs);
        setPreviewNavHistory([]);
        setPreviewForwardHistory([]);
        applyVfsPreviewNow(nextVfs, true);
      } else {
        if (!isSharedView) {
          markPendingKind('tool');
        }
        setHtmlCode(nextHtml);
        setCssCode(nextCss);
        setJsCode(nextJs);
        const eff = getEffectivePreviewCodes(
          { html: nextHtml, css: nextCss, js: nextJs },
          nextLanguages,
          nextRunHidden
        );
        updatePreviewSnapshot(eff.html, eff.css, eff.js, true);
      }

      setActiveTemplateId(template.id);
      setConsoleMessages([]);
      setRefreshTrigger((prev) => prev + 1);
      if (!activeCollabProject || isCollabOwner) {
        setProjectTitle(template.name);
      }
      setHasUnsavedChanges(true);
      markTemplateUsed(template.id);

      if (captureUndo) {
        showToast(`Đã áp dụng mẫu '${template.name}'`, 'success', {
          durationMs: 6000,
          actionLabel: 'Hoàn tác',
          onAction: () => {
            handleUndoTemplateReplace();
          },
        });
      } else {
        showToast(`Đã áp dụng mẫu '${template.name}'`, 'success');
      }
    },
    [
      getLiveCodes,
      isVfsMode,
      activeVfsWorkspaceRef,
      activeLanguages,
      runHiddenTabs,
      activeTab,
      projectTitle,
      activeTemplateId,
      activeCollabProject,
      isSharedView,
      markPendingKind,
      currentTabViewKey,
      collabProviderInstance,
      isCollabOwner,
      applyVfsPreviewNow,
      updatePreviewSnapshot,
      markTemplateUsed,
      showToast,
      handleUndoTemplateReplace,
    ]
  );

  const handleCreateNewProjectFromTemplate = useCallback(
    async (template: CodeTemplate) => {
      const targetUserId = currentUser?.uid || 'guest';

      // Tự động lưu dự án cá nhân hiện tại nếu có thay đổi chưa lưu để không mất bài làm
      if (hasUnsavedChanges && activeProject && !activeCollabProject && !isSharedView) {
        try {
          const prevCanonical = extractCanonicalTabCodesFromVfs(vfsWorkspaceRef.current);
          await updateProject(targetUserId, activeProject.id, {
            title: projectTitle,
            htmlCode: prevCanonical.htmlCode,
            cssCode: prevCanonical.cssCode,
            jsCode: prevCanonical.jsCode,
            vfsNodes: sanitizeVfsNodesMap(vfsWorkspaceRef.current.nodes),
            languages: activeLanguages,
          });
        } catch (err) {
          console.error('Lỗi tự động lưu trước khi tạo dự án từ mẫu:', err);
        }
      }

      const templateLangs = normalizeLanguages([
        'html',
        ...(template.cssCode?.trim() ? (['css'] as LanguageId[]) : []),
        ...(template.jsCode?.trim() ? (['js'] as LanguageId[]) : []),
      ]);

      try {
        const templateVfs = (() => {
          if (template.files && template.files.length > 0) {
            let nodes: Record<string, VfsNode> = {};
            let expanded: Record<string, boolean> = {};
            let indexId: string | null = null;
            for (const f of template.files) {
              const res = createNodesAtPath(nodes, null, 'file', f.path, {
                contentOverride: f.kind && f.kind !== 'text' ? '' : f.content ?? '',
                overwriteExistingFile: true,
              });
              if (!res.ok) continue;
              if (f.kind && f.kind !== 'text' && res.nodes[res.targetId]) {
                res.nodes[res.targetId] = {
                  ...res.nodes[res.targetId],
                  kind: f.kind,
                  mime: f.mime,
                  data: f.data,
                  size: f.size,
                };
              }
              nodes = res.nodes;
              expanded = { ...expanded, ...res.expandedFolderIds };
              if (f.path.toLowerCase() === 'index.html') indexId = res.targetId;
            }
            const primaryId = indexId || pickPrimaryHtmlFile(nodes)?.id || Object.keys(nodes)[0] || null;
            return {
              version: 1 as const,
              nodes,
              activeFileId: primaryId,
              openFileIds: primaryId ? [primaryId] : [],
              expandedFolderIds: expanded,
              activePreviewHtmlId: indexId || pickPrimaryHtmlFile(nodes)?.id || null,
              isExplorerOpen: true,
              entry: 'index.html',
              autoLink: template.autoLink ?? false,
            };
          }
          return createVfsFromTabCodes(
            template.htmlCode,
            template.cssCode || '',
            template.jsCode || ''
          );
        })();
        const created = await saveProject(targetUserId, {
          title: template.name.slice(0, 60),
          description: template.description || '',
          languages: templateLangs,
          htmlCode: template.htmlCode,
          cssCode: template.cssCode || '',
          jsCode: template.jsCode || '',
          entry: template.files ? 'index.html' : undefined,
          autoLink: template.autoLink,
          vfsNodes: sanitizeVfsNodesMap(templateVfs.nodes),
          authorEmail: currentUser
            ? formatPublicEmailOrUsername(currentUser.email) || undefined
            : undefined,
        });
        const updatedList = currentUser
          ? await getUserProjects(currentUser.uid)
          : getGuestProjects();
        setProjects(updatedList);
        if (isSharedView) {
          setIsSharedView(false);
          setSharedProjectData(null);
        }
        handleSelectProject(created);
        setActiveTemplateId(template.id);
        markTemplateUsed(template.id);
        setPendingTemplate(null);
        setPreviewingTemplate(null);
        setIsTemplatesDrawerOpen(false);
        showToast(`Đã tạo dự án mới từ mẫu '${template.name}'`, 'success');
      } catch (err) {
        console.error('Lỗi tạo dự án từ mẫu:', err);
        showToast('Không thể tạo dự án mới từ mẫu này', 'danger');
      }
    },
    [
      currentUser,
      hasUnsavedChanges,
      activeProject,
      activeCollabProject,
      isSharedView,
      projectTitle,
      htmlCode,
      cssCode,
      jsCode,
      activeLanguages,
      handleSelectProject,
      markTemplateUsed,
      showToast,
    ]
  );

  // Select sample template (confirm before overwriting non-empty code)
  const handleSelectTemplate = useCallback(
    (template: CodeTemplate) => {
      if (isEditorReadOnly) {
        showToast('Bạn đang ở chế độ chỉ xem, không thể áp dụng mẫu', 'warning');
        return;
      }
      if (!isCodeEmpty) {
        setPendingTemplate(template);
        return;
      }
      applyTemplateImmediately(template, false);
      setPreviewingTemplate(null);
      setIsTemplatesDrawerOpen(false);
    },
    [isEditorReadOnly, isCodeEmpty, applyTemplateImmediately, showToast]
  );

  const handleOpenRelatedLessonFromTemplate = useCallback(
    (lesson: TemplateRelatedLesson) => {
      setPreviewingTemplate(null);
      setIsTemplatesDrawerOpen(false);
      setLearningTarget({
        courseId: lesson.courseId,
        slug: lesson.slug,
        nonce: Date.now(),
      });
      setIsLearningOpen(true);
    },
    []
  );

  // Resizer drag
  const handleResize = useCallback(
    (delta: number) => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const dimension = layout === 'horizontal' ? rect.width : rect.height;
      if (dimension <= 0) return;

      const deltaRatio = delta / dimension;
      setSplitRatio((prev) => {
        const next = prev + deltaRatio;
        return Math.min(Math.max(next, 0.18), 0.82);
      });
    },
    [layout]
  );

  // Format code helper for active tab or active VFS file
  const handleFormatCode = useCallback(() => {
    if (isEditorReadOnly) return;
    try {
      const live = getLiveCodes();
      const currentVfs = activeVfsWorkspaceRef.current;
      const activeVfsId = isVfsMode ? currentVfs.activeFileId : null;
      const activeVfsNode = activeVfsId ? currentVfs.nodes[activeVfsId] : null;
      const current =
        isVfsMode && activeVfsNode && activeVfsNode.type === 'file'
          ? activeVfsNode.content || ''
          : activeTab === 'html'
          ? live.html
          : activeTab === 'css'
          ? live.css
          : live.js;

      const lines = current.split('\n');
      let indentLevel = 0;
      const formattedLines = lines.map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return '';

        if (trimmed.startsWith('</') || trimmed.startsWith('}')) {
          indentLevel = Math.max(0, indentLevel - 1);
        }

        const indent = '  '.repeat(indentLevel);
        const result = `${indent}${trimmed}`;

        const isOpeningTag =
          trimmed.startsWith('<') &&
          !trimmed.startsWith('</') &&
          !trimmed.endsWith('/>') &&
          !trimmed.startsWith('<!') &&
          !trimmed.includes('</');
        const isOpeningBrace = trimmed.endsWith('{');

        if (isOpeningTag || isOpeningBrace) {
          indentLevel++;
        }

        return result;
      });

      const formatted = formattedLines.join('\n');
      if (activeCollabProject && collabProviderInstance) {
        if (activeVfsId) {
          collabProviderInstance.setFileCode(activeVfsId, formatted);
        } else {
          collabProviderInstance.setTabCode(activeTab, formatted);
        }
      } else if (isVfsMode && activeVfsId) {
        if (!isSharedView) {
          markPendingKind('tool', activeTab);
        }
        handleVfsCodeChange(activeVfsId, formatted);
      } else {
        if (!isSharedView) {
          markPendingKind('tool', activeTab);
        }
        if (activeTab === 'html') setHtmlCode(formatted);
        else if (activeTab === 'css') setCssCode(formatted);
        else if (activeTab === 'js') setJsCode(formatted);
      }
    } catch {}
  }, [
    activeTab,
    getLiveCodes,
    isEditorReadOnly,
    isSharedView,
    markPendingKind,
    activeCollabProject,
    collabProviderInstance,
    isVfsMode,
    activeVfsWorkspaceRef,
    handleVfsCodeChange,
  ]);

  // Unified global keyboard shortcuts
  useGlobalKeyboardShortcuts(
    {
      onToggleCommandPalette: () => setIsCommandPaletteOpen((prev) => !prev),
      onToggleQuickOpen: () => setIsQuickOpenOpen((prev) => !prev),
      onToggleGlobalSearch: () => setIsGlobalSearchOpen((prev) => !prev),
      onToggleExplorer: () => {
        if (isCollabMode) {
          commitCollabVfsWorkspace((prev) => ({ ...prev, isExplorerOpen: !prev.isExplorerOpen }));
        } else {
          commitVfsWorkspace((prev) => ({ ...prev, isExplorerOpen: !prev.isExplorerOpen }));
        }
      },
      onNewProject: handleOpenNewProjectModal,
      onToggleExpandCode: handleToggleExpandCode,
      onToggleExpandPreview: handleToggleExpandPreview,
      onCollapseExpandedPane: () => {
        setExpandedPane(null);
        setEditorFocusNonce((n) => n + 1);
      },
      onRun: handleRun,
      onSave: handleManualSave,
      onFormat: handleFormatCode,
    },
    {
      isLearningOpen,
      isVfsMode,
      hasExpandedPane: expandedPaneRef.current !== null,
      isAnyOverlayOpen:
        isCommandPaletteOpen ||
        isProjectsPanelOpen ||
        isTemplatesDrawerOpen ||
        isPersonalizeOpen,
    }
  );

  const openAuth = useCallback((mode: 'login' | 'signup') => {
    setAuthModalInitialMode(mode);
    setIsAuthModalOpen(true);
  }, []);

  const handleOpenJoinByCode = useCallback(() => {
    setPendingJoinWaitState(null);
    if (!currentUser) {
      pendingOpenJoinByCodeRef.current = true;
      openAuth('login');
      showToast('Vui lòng đăng nhập hoặc đăng ký để tham gia bằng mã dự án', 'info');
      return;
    }
    setIsJoinByCodeModalOpen(true);
  }, [currentUser, openAuth, showToast]);

  const handleLearnRouteStateChange = useCallback(
    (info: { courseId: CourseId; tab: 'lessons' | 'cheatSheet'; lessonSlug?: string }) => {
      const nextHash =
        info.tab === 'cheatSheet'
          ? window.location.hash.startsWith('#tra-cuu/')
            ? window.location.hash
            : `#/learn/${info.courseId}`
          : info.lessonSlug
          ? `#/learn/${info.courseId}/${info.lessonSlug}`
          : `#/learn/${info.courseId}`;
      learnRouteHashRef.current = nextHash;

      if (
        isLearningOpen &&
        !isApplyingHashRouteRef.current &&
        typeof window !== 'undefined' &&
        window.location.hash !== nextHash
      ) {
        const baseHref = `${window.location.pathname}${window.location.search}`;
        window.history.replaceState(null, '', `${baseHref}${nextHash}`);
      }
    },
    [isLearningOpen]
  );

  // Hash routing: support deep links & browser Back/Forward navigation
  const applyHashRoute = useCallback(
    (rawHash: string) => {
      const hash = rawHash || '#/';
      isApplyingHashRouteRef.current = true;
      try {
        if (hash.startsWith('#/join/')) {
          const parts = hash.slice('#/join/'.length).split('/').filter(Boolean);
          const parsedProjectId = parts.length >= 2 ? decodeURIComponent(parts[0]) : '';
          const parsedToken =
            parts.length >= 2
              ? decodeURIComponent(parts[1])
              : parts[0]
              ? decodeURIComponent(parts[0])
              : '';
          if (parsedToken) {
            if (currentUser && !isSharedView) {
              const baseHref = `${window.location.pathname}${window.location.search}`;
              window.history.replaceState(null, '', `${baseHref}#/`);
              joinCollabProjectByInvite(parsedProjectId, parsedToken, currentUser)
                .then(async (result) => {
                  if (result.status === 'joined' || result.status === 'already_member') {
                    await handleSelectCollabProject(result.project);
                    showToast(`Đã mở dự án nhóm "${result.project.title}"`);
                  } else {
                    setPendingJoinWaitState({
                      projectId: result.projectId,
                      projectTitle: result.projectTitle,
                      requestedRole: result.requestedRole,
                      source: result.source,
                    });
                    setIsJoinByCodeModalOpen(true);
                    showToast('Đã gửi yêu cầu. Đang chờ chủ dự án chấp nhận.', 'info');
                  }
                })
                .catch((err: any) => {
                  showToast(
                    err?.message || 'Không thể tham gia dự án nhóm qua liên kết này',
                    'danger'
                  );
                });
            } else {
              savePendingCollabInvite({ projectId: parsedProjectId, token: parsedToken });
              if (!authLoading) {
                openAuth('login');
                showToast('Vui lòng đăng nhập hoặc đăng ký để tham gia dự án nhóm', 'info');
              }
            }
          }
          return;
        }

        if (hash.startsWith('#tra-cuu/')) {
          const parts = hash.slice('#tra-cuu/'.length).split('/').filter(Boolean);
          const coursePart = parts[0] as CourseId | undefined;
          const entryPart = parts[1] ? decodeURIComponent(parts[1]) : '';
          if (coursePart === 'html' || coursePart === 'css' || coursePart === 'js') {
            setHasMountedLearn(true);
            setIsLearningOpen(true);
            if (entryPart) {
              setCheatSheetTarget({
                courseId: coursePart,
                entryId: entryPart,
                nonce: Date.now() + Math.random(),
              });
            }
            setIsPersonalizeOpen(false);
            setIsProjectsPanelOpen(false);
            setIsTemplatesDrawerOpen(false);
            setInviteModalProjectId(null);
          }
          return;
        }

        if (hash === '#/learn' || hash.startsWith('#/learn/')) {
          const parts = hash.slice('#/learn'.length).split('/').filter(Boolean);
          const coursePart = parts[0] as CourseId | undefined;
          const slugPart = parts[1] ? decodeURIComponent(parts[1]) : '';
          if (
            (coursePart === 'html' || coursePart === 'css' || coursePart === 'js') &&
            slugPart
          ) {
            setLearningTarget({
              courseId: coursePart,
              slug: slugPart,
              nonce: Date.now() + Math.random(),
            });
          }
          setHasMountedLearn(true);
          setIsLearningOpen(true);
          setIsPersonalizeOpen(false);
          setIsProjectsPanelOpen(false);
          setIsTemplatesDrawerOpen(false);
          setInviteModalProjectId(null);
          return;
        }

        if (hash === '#/personalize') {
          setIsLearningOpen(false);
          setIsPersonalizeOpen(true);
          setIsProjectsPanelOpen(false);
          setIsTemplatesDrawerOpen(false);
          setInviteModalProjectId(null);
          return;
        }

        if (hash === '#/projects') {
          setIsLearningOpen(false);
          setIsProjectsPanelOpen(true);
          setIsPersonalizeOpen(false);
          setIsTemplatesDrawerOpen(false);
          setInviteModalProjectId(null);
          return;
        }

        if (hash === '#/templates') {
          setIsLearningOpen(false);
          setIsTemplatesDrawerOpen(true);
          setIsPersonalizeOpen(false);
          setIsProjectsPanelOpen(false);
          setInviteModalProjectId(null);
          return;
        }

        if (hash.startsWith('#/invite/')) {
          const pid = decodeURIComponent(hash.slice('#/invite/'.length).split('/')[0] || '');
          if (pid) {
            setIsLearningOpen(false);
            setInviteModalProjectId(pid);
            setIsPersonalizeOpen(false);
            setIsProjectsPanelOpen(false);
            setIsTemplatesDrawerOpen(false);
            return;
          }
        }

        if (hash === '#/' || hash === '#' || hash === '') {
          setIsLearningOpen(false);
          setIsPersonalizeOpen(false);
          setIsProjectsPanelOpen(false);
          setIsTemplatesDrawerOpen(false);
          setInviteModalProjectId(null);
          setMembersModalProjectId(null);
          setIsCommandPaletteOpen(false);
        }
      } finally {
        requestAnimationFrame(() => {
          isApplyingHashRouteRef.current = false;
        });
      }
    },
    [currentUser, authLoading, isSharedView, handleSelectCollabProject, openAuth, showToast]
  );

  const applyHashRouteRef = useRef(applyHashRoute);
  applyHashRouteRef.current = applyHashRoute;

  useEffect(() => {
    applyHashRouteRef.current(window.location.hash);
    const onHashOrPop = () => {
      applyHashRouteRef.current(window.location.hash);
    };
    window.addEventListener('hashchange', onHashOrPop);
    window.addEventListener('popstate', onHashOrPop);
    return () => {
      window.removeEventListener('hashchange', onHashOrPop);
      window.removeEventListener('popstate', onHashOrPop);
    };
  }, []);

  // Sync active screen/route drawer to URL hash (push on open, replace on closing via X)
  const prevRouteHashRef = useRef<string>('');
  useEffect(() => {
    if (typeof window === 'undefined' || isApplyingHashRouteRef.current) return;
    if (window.location.hash.startsWith('#/join/')) return;

    let desiredHash = '#/';
    if (isLearningOpen) {
      desiredHash = window.location.hash.startsWith('#tra-cuu/')
        ? window.location.hash
        : learnRouteHashRef.current || '#/learn';
    } else if (inviteModalProjectId) {
      desiredHash = `#/invite/${encodeURIComponent(inviteModalProjectId)}`;
    } else if (isPersonalizeOpen) {
      desiredHash = '#/personalize';
    } else if (isProjectsPanelOpen) {
      desiredHash = '#/projects';
    } else if (isTemplatesDrawerOpen) {
      desiredHash = '#/templates';
    }

    const baseHref = `${window.location.pathname}${window.location.search}`;
    const currentHash = window.location.hash || '#/';

    if (currentHash !== desiredHash) {
      if (desiredHash === '#/') {
        window.history.replaceState(null, '', `${baseHref}#/`);
      } else if (prevRouteHashRef.current === '#/' || prevRouteHashRef.current === '') {
        window.history.pushState(null, '', `${baseHref}${desiredHash}`);
      } else {
        window.history.replaceState(null, '', `${baseHref}${desiredHash}`);
      }
    }
    prevRouteHashRef.current = desiredHash;
  }, [
    isLearningOpen,
    inviteModalProjectId,
    isPersonalizeOpen,
    isProjectsPanelOpen,
    isTemplatesDrawerOpen,
  ]);

  // Open code from learning section directly into the 3-tab editor
  const handleOpenLessonInEditor = useCallback((code: string) => {
    const scratchKey = getVfsStorageKey({
      isSharedView: false,
      collabProjectId: null,
      projectId: null,
      userId: currentUser?.uid,
    });
    setActiveCollabProject(null);
    setActiveProject(null);
    hydratedVfsKeyRef.current = scratchKey;
    setActiveLanguages(['html', 'css', 'js']);
    setRunHiddenTabs({ css: true, js: true });
    saveTabViewSettings(
      getTabViewStorageKey({
        isSharedView: false,
        collabProjectId: null,
        projectId: null,
        userId: currentUser?.uid,
      }),
      { languages: ['html', 'css', 'js'], runHiddenTabs: { css: true, js: true } }
    );

    const isPureJs =
      !code.trim().startsWith('<') &&
      (code.includes('console.log') ||
        code.includes('let ') ||
        code.includes('const ') ||
        code.includes('function') ||
        code.includes('alert('));

    if (isPureJs) {
      const lessonHtml =
        '<div style="font-family: sans-serif; padding: 20px; text-align: center;">\n  <h2>Thực hành JavaScript</h2>\n  <p>Mở tệp <strong>js/main.js</strong> bên trái để xem mã, và xem kết quả in ra ở <strong>Bảng điều khiển (Console)</strong> bên dưới!</p>\n</div>';
      const lessonVfs = createVfsFromTabCodes(lessonHtml, '', code);
      const jsFile = Object.values(lessonVfs.nodes).find((n) => n.type === 'file' && n.name.endsWith('.js'));
      if (jsFile) {
        lessonVfs.activeFileId = jsFile.id;
      }
      hasGuestEditedVfsRef.current = true;
      commitVfsWorkspace(lessonVfs);
      setPreviewNavHistory([]);
      setJsCode(code);
      setHtmlCode(lessonHtml);
      setCssCode('');
      setActiveTab('js');
      setProjectTitle('Thực hành bài học JavaScript');
      applyVfsPreviewNow(lessonVfs, true);
    } else {
      let extractedHtml = code;
      let extractedCss = '';
      let extractedJs = '';

      const styleMatch = code.match(/<style[^>]*>([\s\S]*?)<\/style>/i);
      if (styleMatch) {
        extractedCss = styleMatch[1].trim();
        extractedHtml = extractedHtml.replace(styleMatch[0], '').trim();
      }

      const scriptMatch = code.match(/<script[^>]*>([\s\S]*?)<\/script>/i);
      if (scriptMatch) {
        extractedJs = scriptMatch[1].trim();
        extractedHtml = extractedHtml.replace(scriptMatch[0], '').trim();
      }

      const lessonVfs = createVfsFromTabCodes(extractedHtml, extractedCss, extractedJs);
      if (extractedJs) {
        const jsFile = Object.values(lessonVfs.nodes).find((n) => n.type === 'file' && n.name.endsWith('.js'));
        if (jsFile) lessonVfs.activeFileId = jsFile.id;
      }
      hasGuestEditedVfsRef.current = true;
      commitVfsWorkspace(lessonVfs);
      setPreviewNavHistory([]);
      setHtmlCode(extractedHtml);
      setCssCode(extractedCss);
      setJsCode(extractedJs);
      setActiveTab(extractedJs ? 'js' : 'html');
      setProjectTitle('Thực hành bài học lập trình');
      applyVfsPreviewNow(lessonVfs, true);
    }

    setRefreshTrigger((prev) => prev + 1);
    setHasUnsavedChanges(true);
    setIsLearningOpen(false);
  }, [applyVfsPreviewNow, commitVfsWorkspace, currentUser?.uid]);

  // Share URL calculation
  const currentShareUrl = useMemo(() => {
    if (!currentUser || !activeProject) return '';
    return `${window.location.origin}${window.location.pathname}?share=${currentUser.uid}&project=${activeProject.id}`;
  }, [currentUser, activeProject]);

  const isCollabChatVisible =
    !isLearningOpen &&
    Boolean(activeCollabProject && currentUser && !isSharedView) &&
    !viewport.isKeyboardOpen;

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.dataset.collabChat = isCollabChatVisible ? 'visible' : 'hidden';
    return () => {
      delete document.documentElement.dataset.collabChat;
    };
  }, [isCollabChatVisible]);

  return (
    <>
      <BackgroundLayer isTestPatternActive={isTestPatternActive} />
      <FpsMeter
        enabled={isFpsVisible}
        corner={settings.fpsCorner || 'bottom-right'}
        isDesktop={isSplitDesktop}
        hasLeftActivityBar={!isLearningOpen && !isSharedView && isActivityBarVisible}
        hasMobileBottomNav={!isLearningOpen && !viewport.isKeyboardOpen}
        isCollabStripVisible={isCollabChatVisible}
        isMobileRunVisible={false}
        hasSecondaryTopBar={isLearningOpen || !isSplitDesktop}
      />

      <div
        id="app-content-wrapper"
        className="relative z-[1] bg-transparent h-viewport w-full max-w-full flex flex-col overflow-hidden text-primary font-sans transition-colors duration-200"
      >
        {hasMountedLearn && (
          <div className={isLearningOpen ? 'flex-1 min-h-0 overflow-hidden' : 'hidden'}>
            <Suspense fallback={null}>
              <LearnPage
                onBackToEditor={() => setIsLearningOpen(false)}
                onGoHome={handleGoHome}
                onOpenInEditor={handleOpenLessonInEditor}
                theme={theme}
                onToggleTheme={handleToggleTheme}
                initialTarget={learningTarget}
                cheatSheetTarget={cheatSheetTarget}
                closeMenusNonce={closeMenusNonce}
                onRouteStateChange={handleLearnRouteStateChange}
              />
            </Suspense>
          </div>
        )}
        <div
          className={
            isLearningOpen
              ? 'hidden'
              : 'flex-1 min-h-0 flex flex-col overflow-hidden'
          }
        >
            {/* Firebase Config Missing Warning Banner */}
      {!isFirebaseConfigValid && (
        <div className="bg-warning-soft border-b border-[var(--color-warning)]/30 text-warning px-4 pl-safe pr-safe py-1.5 text-xs font-medium flex items-center justify-between gap-2 z-30 flex-shrink-0 animate-in fade-in">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-warning flex-shrink-0" />
            <span className="min-w-0 break-words">
              <strong>Chưa cấu hình Firebase:</strong> {firebaseConfigError || 'Thiếu thông tin kết nối.'} Ứng dụng đang chạy ở chế độ Khách (Guest mode).
            </span>
          </div>
          <button
            onClick={() => setIsCloudDiagnosticOpen(true)}
            className="touch-target-h px-2.5 py-0.5 rounded bg-elevated hover:bg-hover text-primary border border-[var(--color-warning)]/40 text-[11px] font-semibold transition-all cursor-pointer flex-shrink-0"
          >
            Kiểm tra
          </button>
        </div>
      )}

      {/* Top Header Toolbar (Slim 48px height) */}
      <Header
        onRun={handleRun}
        onClear={() => setIsClearModalOpen(true)}
        onCopy={handleCopy}
        onOpenDownload={() => {
          if (!isCodeEmpty) setIsDownloadModalOpen(true);
        }}
        onExportZip={handleExportZip}
        onResetSampleProject={isVfsMode ? handleRequestResetSampleProject : undefined}
        onFormatCode={handleFormatCode}
        layout={layout}
        onToggleLayout={handleToggleLayout}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        onSelectTemplate={handleSelectTemplate}
        onOpenTemplates={() => setIsTemplatesDrawerOpen(true)}
        isCopied={isCopied}
        isCodeEmpty={isCodeEmpty}
        activeTemplateId={activeTemplateId}
        activePreset={workspacePreset}
        onSetWorkspacePreset={handleSetWorkspacePreset}
        activeView={isLearningOpen ? 'learn' : 'editor'}
        onViewChange={(v) => {
          if (v === 'learn') {
            setHasMountedLearn(true);
          }
          setIsLearningOpen(v === 'learn');
        }}
        onOpenLearn={() => {
          setHasMountedLearn(true);
          setIsLearningOpen(true);
        }}
        onOpenPersonalize={() => setIsPersonalizeOpen(true)}
        onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        onGoHome={handleGoHome}
        closeMenusNonce={closeMenusNonce}
        isActivityBarVisible={isActivityBarVisible}
        onToggleActivityBar={handleToggleActivityBar}
          currentProjectTitle={projectTitle}
          currentProjectDescription={activeCollabProject?.description || activeProject?.description}
          onUpdateProjectTitle={(t) => {
            if (activeCollabProject && !isCollabOwner) return;
            setProjectTitle(t);
            if (activeCollabProject && isCollabOwner) {
              updateCollabProjectMeta(
                activeCollabProject.id,
                { title: t },
                activeCollabProject.inviteToken,
                activeCollabProject.joinCode
              ).catch(() => {});
            } else {
              setHasUnsavedChanges(true);
            }
          }}
          onManualSave={handleManualSave}
          cloudSaveStatus={cloudSaveStatus}
          hasUnsavedChanges={hasUnsavedChanges}
          onOpenProjects={() => setIsProjectsPanelOpen(true)}
          projectCount={projects.length + collabProjects.length}
          onOpenAuth={openAuth}
          isProjectShared={activeProject?.isShared}
          onOpenShare={() => setIsShareModalOpen(true)}
          isSharedView={isSharedView}
          sharedAuthorEmail={sharedAuthorEmail}
          onForkProject={handleForkProject}
          onExitSharedView={handleExitSharedView}
          onOpenCloudDiagnostic={() => setIsCloudDiagnosticOpen(true)}
          onOpenReplay={
            !isSharedView && (activeCollabProject || activeProject)
              ? () => {
                  if (activeCollabProject) {
                    void handleOpenCollabReplay(activeCollabProject);
                  } else if (activeProject) {
                    void handleOpenPersonalReplay(activeProject);
                  }
                }
              : undefined
          }
          isCollabProject={!!activeCollabProject}
          collabRole={activeCollabRole}
          collabMemberCount={activeCollabProject ? Object.keys(activeCollabProject.members).length : 0}
          collabSyncState={collabSyncState}
          canEditTitle={!activeCollabProject || isCollabOwner}
          pendingJoinRequestsCount={activeOwnerPendingRequestsCount}
          pendingUserInvitesCount={userInviteInbox.length}
          onOpenUserInvites={() => setIsUserInvitesModalOpen(true)}
          onOpenJoinByCode={handleOpenJoinByCode}
          onOpenCollabInvite={() => {
            if (activeCollabProject) setInviteModalProjectId(activeCollabProject.id);
          }}
          onOpenCollabMembers={() => {
            if (activeCollabProject) setMembersModalProjectId(activeCollabProject.id);
          }}
          collabProject={activeCollabProject}
          followingUid={followingUid}
          onToggleFollow={handleToggleFollowUser}
          onJumpToUser={handleJumpToUser}
          onChangeCollabRole={handleChangeCollabMemberRole}
          hideRemoteCursors={hideRemoteCursors}
          onToggleHideRemoteCursors={handleToggleHideRemoteCursors}
          hideOwnCursor={hideOwnCursor}
          onToggleHideOwnCursor={handleToggleHideOwnCursor}
        />

      {/* Connection-lost calm banner for collaborative projects */}
      <CollabConnectionBanner
        isCollabActive={Boolean(activeCollabProject && !isSharedView)}
        isBrowserOnline={isBrowserOnline}
        collabSyncState={collabSyncState}
        hasRtdb={Boolean(rtdb)}
      />

      {/* Single-editor-per-account read-only lock banner */}
      <CollabEditLockBanner
        isCollabActive={Boolean(activeCollabProject && !isSharedView)}
        isViewer={isCollabViewer}
        onClaimEditLock={() => {
          editLockManagerRef.current?.claimEditLock();
          showToast('Đã tiếp quản quyền chỉnh sửa trên phiên này', 'success');
        }}
      />

      {/* One-time Privacy Notice in collaborative mode */}
      {activeCollabProject && !isSharedView && showCollabPrivacyNotice && (
        <div
          role="region"
          aria-label="Thông báo quyền riêng tư cộng tác"
          className="bg-accent-soft border-b border-[var(--accent-base)]/25 text-primary px-4 pl-safe pr-safe py-1.5 text-xs flex flex-wrap items-center justify-between gap-2 sm:gap-3 z-20 flex-shrink-0"
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <ShieldCheck className="w-4 h-4 text-accent flex-shrink-0" strokeWidth={1.75} />
            <span className="min-w-0 break-words">
              Thành viên nhóm sẽ thấy tên và vị trí con trỏ của bạn khi bạn chỉnh sửa.
            </span>
          </div>
          <div className="flex items-center touch-gap gap-1.5 flex-shrink-0">
            <button
              type="button"
              onClick={handleToggleHideOwnCursor}
              aria-pressed={hideOwnCursor}
              className={`touch-target-h h-6 px-2 rounded-[var(--radius-xs)] border text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap focus-visible:ring-2 focus-visible:ring-[var(--accent-base)] focus-visible:outline-none ${
                hideOwnCursor
                  ? 'bg-accent text-accent-on border-transparent'
                  : 'bg-elevated border-default text-secondary hover:text-primary'
              }`}
            >
              <EyeOff className="w-3 h-3" />
              <span>{hideOwnCursor ? 'Đang ẩn vị trí con trỏ' : 'Ẩn vị trí con trỏ của tôi'}</span>
            </button>
            <button
              type="button"
              onClick={handleDismissPrivacyNotice}
              aria-label="Đã hiểu thông báo quyền riêng tư"
              className="touch-target-h h-6 px-2.5 rounded-[var(--radius-xs)] bg-elevated border border-default hover:border-[var(--accent-base)] text-[11px] font-medium text-primary transition-colors cursor-pointer whitespace-nowrap focus-visible:ring-2 focus-visible:ring-[var(--accent-base)] focus-visible:outline-none"
            >
              Đã hiểu
            </button>
            <button
              type="button"
              onClick={handleDismissPrivacyNotice}
              aria-label="Đóng thông báo"
              className="touch-target p-1 rounded-[var(--radius-xs)] text-muted hover:text-primary cursor-pointer flex items-center justify-center"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Mobile Mode Tabs (<768px): Code | Xem trước */}
      <div className="md:hidden min-h-[44px] py-1 pl-[max(0.75rem,var(--safe-left))] pr-[max(0.75rem,var(--safe-right))] bg-elevated border-b border-subtle flex items-center justify-between gap-2 flex-shrink-0 z-20">
        <div className="touch-gap inline-flex p-0.5 bg-[var(--border-subtle)] rounded-[var(--radius-sm)] border border-default text-xs font-medium">
          <button
            type="button"
            onClick={() => setMobileTab('code')}
            className={`touch-target-h px-3.5 py-1 rounded-[calc(var(--radius-sm)-2px)] transition-all cursor-pointer ${
              mobileTab === 'code'
                ? 'bg-accent text-accent-on shadow-xs font-semibold'
                : 'text-secondary hover:text-primary'
            }`}
          >
            Code
          </button>
          <button
            type="button"
            onClick={() => setMobileTab('preview')}
            className={`touch-target-h px-3.5 py-1 rounded-[calc(var(--radius-sm)-2px)] transition-all cursor-pointer ${
              mobileTab === 'preview'
                ? 'bg-accent text-accent-on shadow-xs font-semibold'
                : 'text-secondary hover:text-primary'
            }`}
          >
            Xem trước
          </button>
        </div>
        <span className="text-[11px] text-muted font-mono truncate">
          {mobileTab === 'code'
            ? isVfsMode
              ? activeVfsFileNode
                ? getNodePath(activeVfsWorkspace.nodes, activeVfsFileNode.id)
                : 'Chưa chọn tệp'
              : `Tab: ${activeTab.toUpperCase()}`
            : 'Xem trước trực tiếp'}
        </span>
      </div>

      {/* Main Body with Activity Bar + Workspaces */}
      <div className="flex-1 flex flex-col md:flex-row overflow-hidden relative min-h-0">
        {/* Activity Bar on Left (Desktop/Tablet >=768px) or Bottom Bar (<768px) */}
        <ActivityBar
          activeView={isLearningOpen ? 'learn' : 'editor'}
          onViewChange={(v) => setIsLearningOpen(v === 'learn')}
          onOpenProjects={() => setIsProjectsPanelOpen(true)}
          onOpenTemplates={() => setIsTemplatesDrawerOpen(true)}
          onOpenPersonalize={() => setIsPersonalizeOpen(true)}
          onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
          onToggleActivityBar={handleToggleActivityBar}
          isCollapsed={!isActivityBarVisible}
          isProjectsOpen={isProjectsPanelOpen}
          isTemplatesOpen={isTemplatesDrawerOpen}
          isPersonalizeOpen={isPersonalizeOpen}
          hideMobileNav={viewport.isKeyboardOpen}
          pendingJoinRequestsCount={totalOwnerPendingRequestsCount}
        />

        {/* Split Container */}
        <div
          ref={containerRef}
          className={`flex-1 flex min-w-0 min-h-0 overflow-hidden relative order-1 md:order-2 ${
            expandedPane === 'code' || layout !== 'horizontal'
              ? 'flex-col'
              : 'flex-col md:flex-row'
          }`}
        >
          {/* Editor Pane (Left or Top) */}
          <div
            style={
              !isSplitDesktop
                ? { flex: '1 1 100%', minWidth: 0, minHeight: 0 }
                : expandedPane === 'code'
                ? { flex: '1 1 0%', minWidth: 0, minHeight: 0 }
                : expandedPane === 'preview'
                ? { minWidth: 0, minHeight: 0 }
                : mediaPreviewData && !showCodeWhileViewingMedia
                ? {
                    flex: '0 0 260px',
                    minWidth: '220px',
                    maxWidth: '300px',
                    minHeight: 0,
                  }
                : {
                    flex: `0 0 ${splitRatio * 100}%`,
                    minWidth: layout === 'horizontal' ? (viewport.width < 1024 ? '190px' : '240px') : 0,
                    minHeight: layout === 'vertical' ? '140px' : 0,
                  }
            }
            className={`flex-col overflow-hidden transition-[flex-basis] duration-75 relative z-10 min-w-0 min-h-0 ${
              expandedPane === 'preview' && isSplitDesktop
                ? 'hidden'
                : mobileTab === 'preview'
                ? 'hidden md:flex'
                : 'flex'
            }`}
          >
            <EditorPane
              activeTab={activeTab}
              onTabChange={handleEditorTabChange}
              htmlCode={htmlCode}
              cssCode={cssCode}
              jsCode={jsCode}
              onHtmlChange={handleEditorHtmlChange}
              onCssChange={handleEditorCssChange}
              onJsChange={handleEditorJsChange}
              theme={theme}
              onFormatCode={handleFormatCode}
              isReadOnly={isEditorReadOnly}
              canCustomizeTabs={!isSharedView}
              readOnlyBadgeText={
                isCollabViewer
                  ? 'Chế độ chỉ xem'
                  : isCollabLockReadOnly
                  ? 'Chỉ xem (phiên khác đang sửa)'
                  : 'Chỉ đọc'
              }
              enabledLanguages={activeLanguages}
              onAddLanguage={handleAddLanguage}
              onRemoveLanguage={handleRequestRemoveLanguage}
              autoFocusDesktop={!isSharedView && !isLearningOpen}
              isExpanded={expandedPane === 'code'}
              onToggleExpand={handleToggleExpandCode}
              focusNonce={editorFocusNonce}
              closeMenusNonce={closeMenusNonce}
              projectScopeId={activeMediaProjectId || 'scratch'}
              collabProjectId={activeCollabProject?.id}
              collabYDoc={collabProviderInstance?.ydoc ?? null}
              collabSyncReady={collabDocReady}
              collabUndoManagers={collabProviderInstance?.undoManagers ?? null}
              getCollabFileYText={
                collabProviderInstance
                  ? (fileId) => collabProviderInstance.getFileYText(fileId)
                  : undefined
              }
              getCollabFileUndoManager={
                collabProviderInstance
                  ? (fileId) => collabProviderInstance.getFileUndoManager(fileId)
                  : undefined
              }
              currentUserId={currentUser?.uid || ''}
              followingUid={followingUid}
              onStopFollowing={() => setFollowingUid(null)}
              jumpTarget={jumpTarget}
              cursorJumpTarget={cursorJumpTarget}
              appliedHighlightTarget={appliedHighlightTarget}
              onLocalCursorChange={handleLocalCursorChange}
              onLocalTyping={handleLocalTyping}
              onLocalInteraction={handleLocalEditorInteraction}
              onEditorEditKind={markPendingKind}
              hideRemoteCursors={hideRemoteCursors}
              onCompositionChange={handleCompositionChange}
              lineComments={collabLineComments}
              projectOwnerId={activeCollabProject?.ownerId || ''}
              onAddLineComment={handleAddLineComment}
              onReplyLineComment={handleReplyLineComment}
              onToggleResolveLineComment={handleToggleResolveLineComment}
              onDeleteLineComment={handleDeleteLineComment}
              onInterceptUndo={handleUndoTemplateReplace}
              isVfsMode={isVfsMode}
              vfsState={activeVfsWorkspace}
              isExplorerOpen={activeVfsWorkspace.isExplorerOpen}
              onToggleExplorer={handleVfsToggleExplorer}
              onVfsSelectFile={handleVfsSelectFile}
              onVfsCloseOpenFile={handleVfsCloseOpenFile}
              onVfsCodeChange={handleVfsCodeChange}
              onVfsToggleFolder={handleVfsToggleFolder}
              onVfsCreateNode={handleVfsCreateNode}
              onVfsRenameNode={handleVfsRenameNode}
              onVfsMoveNode={handleVfsMoveNode}
              onVfsDeleteNode={handleVfsDeleteNode}
              onVfsDeleteNodes={handleVfsDeleteNodes}
              onVfsImportFiles={handleVfsImportFiles}
              onVfsResetSample={handleRequestResetSampleProject}
              onVfsExportZip={handleExportZip}
              onVfsDuplicateNode={isVfsMode && !isEditorReadOnly ? handleVfsDuplicateNode : undefined}
              onVfsOpenZipImport={isVfsMode ? handleTriggerImportZip : undefined}
              getVfsReferenceCount={isVfsMode ? getVfsReferenceCount : undefined}
              issueCountsByFileId={isVfsMode ? issueCountsByFileId : undefined}
              missingLocalAssetIds={missingLocalAssetIds}
              onQuickInsertMedia={isVfsMode && !isEditorReadOnly ? handleQuickInsertMedia : undefined}
              onOpenInsertMediaModal={isVfsMode && !isEditorReadOnly ? handleOpenInsertMediaModal : undefined}
              onCopyMediaPath={isVfsMode ? handleCopyMediaPath : undefined}
              insertSnippetRequest={insertSnippetRequest}
              autoLink={currentAutoLink}
              onToggleAutoLink={isVfsMode && !isCollabMode ? handleToggleAutoLink : undefined}
              onNoticeToast={(msg, variant) => showToast(msg, variant || 'info')}
              isExportingZip={isExportingZip}
              treeOnlyMode={Boolean(
                isSplitDesktop && !expandedPane && mediaPreviewData && !showCodeWhileViewingMedia
              )}
              activeMediaNodeId={mediaPreviewData?.node.id ?? null}
              canUseCloudStorage={canUseCloudStorage}
            />
          </div>

          {/* Draggable Resizer (Desktop only in split view) */}
          <div
            className={
              expandedPane !== null ||
              (isSplitDesktop && mediaPreviewData && !showCodeWhileViewingMedia)
                ? 'hidden'
                : 'hidden md:flex flex-shrink-0'
            }
          >
            <Resizer layout={layout} theme={theme} onResize={handleResize} />
          </div>

          {/* Preview Pane (Right or Bottom; Console & Issues stay visible full-width when code pane is expanded) */}
          <div
            style={
              !isSplitDesktop
                ? { flex: '1 1 100%', minWidth: 0, minHeight: 0 }
                : expandedPane === 'code'
                ? { flex: '0 0 auto', width: '100%', minWidth: 0, minHeight: 0 }
                : expandedPane === 'preview'
                ? { flex: '1 1 100%', minWidth: 0, minHeight: 0 }
                : mediaPreviewData && !showCodeWhileViewingMedia
                ? { flex: '1 1 auto', minWidth: 0, minHeight: 0 }
                : {
                    flex: `0 0 ${(1 - splitRatio) * 100}%`,
                    minWidth: layout === 'horizontal' ? (viewport.width < 1024 ? '190px' : '240px') : 0,
                    minHeight: layout === 'vertical' ? '160px' : 0,
                  }
            }
            className={`flex-col overflow-hidden relative z-10 min-w-0 min-h-0 ${
              expandedPane === 'code' && isSplitDesktop
                ? 'flex w-full flex-shrink-0'
                : expandedPane === 'preview' && isSplitDesktop
                ? 'flex flex-1'
                : mobileTab === 'code'
                ? 'hidden md:flex flex-1'
                : 'flex flex-1'
            }`}
          >
            <PreviewPane
              compiledSrcDoc={compiledPreview.srcDoc}
              sourceMap={compiledPreview.sourceMap}
              channelToken={compiledPreview.token}
              domNonce={compiledPreview.domNonce ?? null}
              activeHtmlPath={compiledPreview.activeHtmlPath}
              previewCodes={previewSnapshot}
              isEmptyPreview={isPreviewEmpty}
              theme={theme}
              layoutMode={layout}
              onRefresh={handleRun}
              refreshTrigger={refreshTrigger}
              consoleMessages={consoleMessages}
              staticIssues={mergedStaticIssues}
              onRuntimeMessage={handleRuntimeMessage}
              onClearConsole={() => setConsoleMessages([])}
              onJumpToLocation={handleJumpToLocation}
              onInspectorToast={(msg, variant) => showToast(msg, variant || 'info')}
              onNoticeToast={(msg, variant) => showToast(msg, variant || 'info')}
              fileIndexMap={compiledPreview.fileIndexMap}
              htmlPages={vfsHtmlPages}
              activeHtmlPageId={compiledPreview.activeHtmlId ?? activeVfsWorkspace.activePreviewHtmlId}
              canNavigateBack={previewNavHistory.length > 0}
              onNavigateBack={handleNavigatePreviewBack}
              canNavigateForward={previewForwardHistory.length > 0}
              onNavigateForward={handleNavigatePreviewForward}
              previewFollowsActiveFile={previewFollowsActiveFile}
              onTogglePreviewFollowsActiveFile={() => setPreviewFollowsActiveFile((p) => !p)}
              onSelectHtmlPage={handleSelectPreviewHtmlPage}
              onNavigateRelativeLink={handleNavigateRelativeLink}
              onApplyIssueQuickFix={isVfsMode ? handleApplyIssueQuickFix : undefined}
              isCollabMode={Boolean(activeCollabProject && !isSharedView)}
              syncPreviewEnabled={syncPreviewEnabled}
              onToggleSyncPreview={() => setSyncPreviewEnabled((prev) => !prev)}
              syncedPreviewState={syncedPreviewState}
              currentUserId={currentUser?.uid || ''}
              onPublishPreviewSync={handlePublishPreviewSync}
              isExpanded={expandedPane === 'preview'}
              onToggleExpand={handleToggleExpandPreview}
              isPreviewBodyHidden={isSplitDesktop && expandedPane === 'code'}
              mediaPreview={mediaPreviewData}
              mediaProjectId={activeMediaProjectId}
              mediaUserId={currentUser?.uid}
              mediaIsReadOnly={isEditorReadOnly}
              mediaCanSyncToCloud={canUseCloudStorage}
              onExitMediaPreview={() => {
                setMediaPreviewNodeId(null);
                setShowCodeWhileViewingMedia(true);
              }}
              onSyncLocalToCloud={handleSyncLocalMediaToCloud}
              onQuickInsertMedia={isVfsMode && !isEditorReadOnly ? handleQuickInsertMedia : undefined}
              onOpenInsertMediaModal={isVfsMode && !isEditorReadOnly ? handleOpenInsertMediaModal : undefined}
              onCopyMediaPath={isVfsMode ? handleCopyMediaPath : undefined}
            />
          </div>

        </div>
      </div>
      </div>

      {/* Confirmation Modal for Clearing Code */}
      <ConfirmModal
        isOpen={isClearModalOpen}
        title={
          isVfsMode && activeVfsFileNode
            ? `Xóa trắng nội dung "${activeVfsFileNode.name}"?`
            : `Xóa trắng mã nguồn tab ${activeTab.toUpperCase()}?`
        }
        message={
          isVfsMode && activeVfsFileNode
            ? `Hành động này sẽ xóa toàn bộ nội dung trong tệp ${getNodePath(
                activeVfsWorkspace.nodes,
                activeVfsFileNode.id
              )}. Bạn có thể dùng Ctrl+Z để hoàn tác.`
            : `Hành động này sẽ xóa toàn bộ nội dung trong tab ${activeTab.toUpperCase()}. Bạn có thể dùng Ctrl+Z để hoàn tác.`
        }
        confirmText={isVfsMode ? 'Xóa nội dung tệp' : 'Xóa tab này'}
        cancelText="Hủy bỏ"
        isDangerous={true}
        onConfirm={handleConfirmClear}
        onCancel={() => setIsClearModalOpen(false)}
      />

      {/* Confirmation Modal for Resetting Sample Multi-file Project */}
      <ConfirmModal
        isOpen={isResetSampleModalOpen}
        title="Khôi phục dự án mẫu?"
        message="Thao tác này sẽ thay thế cấu trúc thư mục và các tệp hiện tại bằng dự án mẫu nhiều tệp (index.html, about.html, css/style.css, js/main.js)."
        confirmText="Khôi phục dự án mẫu"
        cancelText="Hủy bỏ"
        isDangerous={true}
        onConfirm={handleConfirmResetSampleProject}
        onCancel={() => setIsResetSampleModalOpen(false)}
      />

      {/* Dialog khi editor đang có code và người dùng chọn áp dụng mẫu */}
      <TemplateApplyConflictModal
        template={pendingTemplate}
        isOpen={!!pendingTemplate}
        onCancel={() => setPendingTemplate(null)}
        onCreateNewProject={(tmpl) => {
          void handleCreateNewProjectFromTemplate(tmpl);
        }}
        onReplaceCurrentCode={(tmpl) => {
          setPendingTemplate(null);
          setPreviewingTemplate(null);
          setIsTemplatesDrawerOpen(false);
          applyTemplateImmediately(tmpl, true);
        }}
      />

      {/* Authentication Modal */}
      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={() => {
          setIsAuthModalOpen(false);
          if (!currentUser) {
            pendingOpenJoinByCodeRef.current = false;
          }
        }}
        initialMode={authModalInitialMode}
        onWarning={(msg) => showToast(msg)}
        onSuccess={(msg) => showToast(msg)}
      />

      {/* Cloud Diagnostic Modal (lazy) */}
      {isCloudDiagnosticOpen && (
        <Suspense fallback={null}>
          <CloudDiagnosticModal
            isOpen={isCloudDiagnosticOpen}
            onClose={() => setIsCloudDiagnosticOpen(false)}
            activeCollabProject={activeCollabProject}
            ownedCollabProjects={collabProjects.filter((p) => p.ownerId === currentUser?.uid)}
          />
        </Suspense>
      )}

      {/* Projects Drawer Panel */}
      <ProjectsPanel
        isOpen={isProjectsPanelOpen}
        onClose={() => setIsProjectsPanelOpen(false)}
        projects={projects}
        activeProjectId={activeProject?.id}
        onSelectProject={handleSelectProject}
        onCreateNewProject={handleOpenNewProjectModal}
        onRenameProject={handleRenameProject}
        onDeleteProject={handleDeleteProject}
        onOpenProjectReplay={(proj) => {
          setIsProjectsPanelOpen(false);
          void handleOpenPersonalReplay(proj);
        }}
        onDeleteProjectHistory={handleDeleteProjectHistory}
        onEditProject={handleOpenEditProjectModal}
        onConvertToCollab={handleConvertPersonalToCollab}
        collabProjects={collabProjects}
        activeCollabProjectId={activeCollabProject?.id}
        currentUserId={currentUser?.uid || ''}
        onSelectCollabProject={handleSelectCollabProject}
        onRenameCollabProject={handleRenameCollabProject}
        onDeleteCollabProject={handleDeleteCollabProject}
        onEditCollabProject={handleOpenEditCollabProjectModal}
        onOpenCollabInvite={(cp) => setInviteModalProjectId(cp.id)}
        onOpenCollabMembers={(cp) => setMembersModalProjectId(cp.id)}
        onOpenCollabReplay={(cp) => {
          setIsProjectsPanelOpen(false);
          void handleOpenCollabReplay(cp);
        }}
        onLeaveCollabProject={handleLeaveCollabProject}
        isLoading={isProjectsLoading}
        error={projectsLoadError}
        isGuest={!currentUser}
        onOpenAuth={() => openAuth('login')}
        guestDrafts={guestDrafts}
        onRestoreDraft={handleRestoreGuestDraft}
        onDeleteDraft={handleDeleteGuestDraft}
        recentProjects={recentProjects}
        onOpenRecentProject={handleOpenRecentProject}
        onOpenJoinByCode={handleOpenJoinByCode}
        pendingUserInvitesCount={userInviteInbox.length}
        onOpenUserInvites={() => setIsUserInvitesModalOpen(true)}
        pendingJoinRequestsByProject={pendingJoinRequestCountsByProject}
        onRetry={() => {
          if (currentUser) {
            loadUserProjectsAndLastActive(currentUser.uid);
          } else {
            setProjects(getGuestProjects());
          }
        }}
      />

      {/* Template Browser & Preview Modal (lazy) */}
      {isTemplatesDrawerOpen && (
        <Suspense fallback={null}>
          <TemplatesDrawer
            isOpen={isTemplatesDrawerOpen}
            onClose={() => setIsTemplatesDrawerOpen(false)}
            onSelectTemplate={handleSelectTemplate}
            onOpenTemplatePreview={(tmpl) => setPreviewingTemplate(tmpl)}
            activeTemplateId={activeTemplateId}
            favoriteIds={templatePrefs.favorites}
            recentIds={templatePrefs.recentIds}
            onToggleFavorite={handleToggleFavoriteTemplate}
          />
        </Suspense>
      )}

      {previewingTemplate && (
        <Suspense fallback={null}>
          <TemplatePreviewModal
            template={previewingTemplate}
            isOpen={!!previewingTemplate}
            onClose={() => setPreviewingTemplate(null)}
            onUseTemplate={handleSelectTemplate}
            onCreateProjectFromTemplate={(tmpl) => {
              void handleCreateNewProjectFromTemplate(tmpl);
            }}
            isFavorite={Boolean(
              previewingTemplate && templatePrefs.favorites.includes(previewingTemplate.id)
            )}
            onToggleFavorite={handleToggleFavoriteTemplate}
            onOpenRelatedLesson={handleOpenRelatedLessonFromTemplate}
            isApplyDisabled={isEditorReadOnly}
            applyDisabledReason={
              isCollabViewer
                ? 'Thành viên chỉ xem không thể áp dụng mẫu vào dự án nhóm'
                : isCollabLockReadOnly
                ? 'Phiên chỉnh sửa khác đang giữ khóa dự án này'
                : 'Bạn đang ở chế độ chỉ đọc'
            }
          />
        </Suspense>
      )}

      {/* Personalization Drawer (lazy) */}
      {isPersonalizeOpen && (
        <Suspense fallback={null}>
          <PersonalizationDrawer
            isOpen={isPersonalizeOpen}
            onClose={() => setIsPersonalizeOpen(false)}
            onTriggerTestPattern={handleTriggerTestPattern}
          />
        </Suspense>
      )}

      {/* Command Palette */}
      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        onRun={handleRun}
        onSave={handleManualSave}
        onNewProject={() => handleOpenNewProjectModal('personal')}
        onFormatCode={handleFormatCode}
        onCopy={handleCopy}
        onDownload={() => {
          if (!isCodeEmpty) setIsDownloadModalOpen(true);
        }}
        onShare={() => setIsShareModalOpen(true)}
        onClear={() => setIsClearModalOpen(true)}
        onToggleTheme={handleToggleTheme}
        theme={theme}
        onToggleFps={handleToggleFps}
        isFpsVisible={isFpsVisible}
        onSetWorkspacePreset={handleSetWorkspacePreset}
        activePreset={workspacePreset}
        expandedPane={expandedPane}
        onToggleExpandCode={handleToggleExpandCode}
        onToggleExpandPreview={handleToggleExpandPreview}
        onToggleExplorer={isVfsMode ? handleVfsToggleExplorer : undefined}
        isExplorerOpen={activeVfsWorkspace.isExplorerOpen}
        onExportZip={handleExportZip}
        onResetSampleProject={isVfsMode ? handleRequestResetSampleProject : undefined}
        onToggleActivityBar={handleToggleActivityBar}
        isActivityBarVisible={isActivityBarVisible}
        onOpenPersonalize={() => setIsPersonalizeOpen(true)}
        onOpenProjects={() => setIsProjectsPanelOpen(true)}
        onOpenJoinByCode={handleOpenJoinByCode}
        onOpenTemplates={() => setIsTemplatesDrawerOpen(true)}
        onOpenLearn={(lessonSlug, courseId) => {
          if (lessonSlug) {
            setLearningTarget({
              courseId: courseId || 'html',
              slug: lessonSlug,
              nonce: Date.now() + Math.random(),
            });
          }
          setHasMountedLearn(true);
          setIsLearningOpen(true);
          setIsCommandPaletteOpen(false);
        }}
        onOpenReplay={
          !isSharedView && (activeCollabProject || activeProject)
            ? () => {
                if (activeCollabProject) {
                  void handleOpenCollabReplay(activeCollabProject);
                } else if (activeProject) {
                  void handleOpenPersonalReplay(activeProject);
                }
              }
            : undefined
        }
        onOpenQuickOpen={isVfsMode ? () => setIsQuickOpenOpen(true) : undefined}
        onOpenGlobalSearch={isVfsMode ? () => setIsGlobalSearchOpen(true) : undefined}
        projects={projects}
        onSelectProject={handleSelectProject}
        isCodeEmpty={isCodeEmpty}
      />

      {/* Project Creation & Edit Modal */}
      <ProjectModal
        isOpen={isProjectModalOpen}
        onClose={() => {
          setIsProjectModalOpen(false);
          setIsSavingScratchToNewProject(false);
          setEditingProject(null);
          setEditingCollabProject(null);
        }}
        mode={projectModalMode}
        defaultProjectType={defaultNewProjectType}
        initialData={
          isSavingScratchToNewProject
            ? {
                title: projectTitle !== 'Dự án chưa đặt tên' ? projectTitle : '',
                languages: activeLanguages,
              }
            : editingCollabProject ||
              editingProject ||
              (projectModalMode === 'edit' ? activeCollabProject || activeProject : null)
        }
        existingProjects={projects}
        onSubmit={handleProjectFormSubmit}
        isGuest={!currentUser}
        onOpenAuth={() => openAuth('login')}
      />

      {/* Invite Member Modal */}
      <InviteMemberModal
        isOpen={!!resolvedInviteModalProject}
        onClose={() => setInviteModalProjectId(null)}
        project={resolvedInviteModalProject}
        currentUserId={currentUser?.uid || ''}
        currentUserEmail={currentUser ? getAccountIdentity(currentUser).publicEmail : null}
        currentUserSearchHint={
          currentUser
            ? (() => {
                const ident = getAccountIdentity(currentUser);
                if (ident.username) return `@${ident.username}`;
                return getVerifiedPublicEmail(currentUser) || currentUser.displayName || null;
              })()
            : null
        }
        onUpdateInvite={async (options) => {
          if (!resolvedInviteModalProject || !currentUser) return;
          await updateCollabInviteSettings(resolvedInviteModalProject, currentUser, options);
          if (options.regenerateToken) {
            showToast('Đã tạo liên kết mời mới');
          }
        }}
        onUpdateJoinCode={async (options) => {
          if (!resolvedInviteModalProject || !currentUser) return;
          await updateCollabJoinCodeSettings(resolvedInviteModalProject, currentUser, options);
          if (options.regenerateCode) {
            showToast('Đã tạo mã dự án 4 chữ số mới');
          }
        }}
        onChangeRole={async (targetUid, role: CollabInviteRole) => {
          if (!resolvedInviteModalProject) return;
          await changeCollabMemberRole(resolvedInviteModalProject.id, targetUid, role);
          showToast('Đã cập nhật vai trò thành viên');
        }}
        onRemoveMember={async (targetUid) => {
          if (!resolvedInviteModalProject) return;
          await removeCollabMember(resolvedInviteModalProject.id, targetUid);
          showToast('Đã xóa thành viên khỏi dự án nhóm');
        }}
        pendingRequests={inviteModalPendingRequests}
        sentInvites={projectSentInvites}
        blockedUsers={blockedCollabUsers}
        onApproveRequest={async (req, role) => {
          if (!resolvedInviteModalProject || !currentUser) return;
          await approveJoinRequest(resolvedInviteModalProject, req, role, currentUser.uid);
          showToast(`Đã chấp nhận ${req.requesterName} vào dự án`, 'success');
        }}
        onRejectRequest={async (req) => {
          if (!resolvedInviteModalProject || !currentUser) return;
          await rejectJoinRequest(resolvedInviteModalProject.id, req.requesterUid, currentUser.uid);
          showToast(`Đã từ chối yêu cầu của ${req.requesterName}`, 'info');
        }}
        onBlockRequest={async (req) => {
          if (!resolvedInviteModalProject || !currentUser) return;
          await blockAndRejectJoinRequest(
            resolvedInviteModalProject.id,
            req,
            currentUser.uid
          );
          showToast(`Đã chặn ${req.requesterName} khỏi dự án`, 'warning');
        }}
        onUnblockUser={async (targetUid) => {
          if (!resolvedInviteModalProject) return;
          await unblockCollabUser(resolvedInviteModalProject.id, targetUid);
          showToast('Đã bỏ chặn người dùng', 'success');
        }}
        onSearchUsers={handleSearchUsersForInvite}
        onSendDirectInvite={async (target, role) => {
          if (!resolvedInviteModalProject || !currentUser) return;
          await sendDirectCollabInvite(resolvedInviteModalProject, currentUser, target, role);
          showToast(`Đã gửi lời mời tới ${target.displayName}`, 'success');
        }}
        onRevokeSentInvite={async (targetUid) => {
          if (!resolvedInviteModalProject) return;
          await revokeDirectCollabInvite(resolvedInviteModalProject.id, targetUid);
          showToast('Đã thu hồi lời mời', 'info');
        }}
        onShowToast={(message, type) => showToast(message, type)}
      />

      {/* User Direct Invites Inbox Modal */}
      <UserInvitesModal
        isOpen={isUserInvitesModalOpen}
        onClose={() => setIsUserInvitesModalOpen(false)}
        invites={userInviteInbox}
        onAcceptInvite={async (invite) => {
          if (!currentUser) return;
          const joinedProj = await acceptUserCollabInvite(invite, currentUser);
          await handleSelectCollabProject(joinedProj);
          showToast(`Đã tham gia dự án "${joinedProj.title}"`, 'success');
        }}
        onDeclineInvite={async (invite) => {
          if (!currentUser) return;
          await declineUserCollabInvite(invite, currentUser.uid);
          showToast(`Đã từ chối lời mời vào "${invite.projectTitle}"`, 'info');
        }}
      />

      {/* Join By 4-digit Project Code / Pending Approval Modal */}
      <JoinByCodeModal
        isOpen={isJoinByCodeModalOpen}
        onClose={() => {
          setIsJoinByCodeModalOpen(false);
          setPendingJoinWaitState(null);
        }}
        currentUser={currentUser}
        onOpenAuth={() => openAuth('login')}
        initialPendingState={pendingJoinWaitState}
        onJoinedProject={async (joinedProject) => {
          await handleSelectCollabProject(joinedProject);
        }}
        onShowToast={(message, type) => showToast(message, type)}
      />

      {/* Member Management Modal */}
      <MemberManagementModal
        isOpen={!!resolvedMembersModalProject}
        onClose={() => setMembersModalProjectId(null)}
        project={resolvedMembersModalProject}
        currentUserId={currentUser?.uid || ''}
        currentUserEmail={currentUser ? getAccountIdentity(currentUser).publicEmail : null}
        onChangeRole={async (targetUid, role: CollabInviteRole) => {
          if (!resolvedMembersModalProject) return;
          await changeCollabMemberRole(resolvedMembersModalProject.id, targetUid, role);
          showToast('Đã cập nhật vai trò thành viên');
        }}
        onRemoveMember={async (targetUid) => {
          if (!resolvedMembersModalProject) return;
          await removeCollabMember(resolvedMembersModalProject.id, targetUid);
          showToast('Đã xóa thành viên khỏi dự án nhóm');
        }}
        onTransferOwnership={async (newOwnerUid) => {
          if (!resolvedMembersModalProject || !currentUser) return;
          await transferCollabOwnership(resolvedMembersModalProject, currentUser.uid, newOwnerUid);
          showToast('Đã chuyển quyền chủ sở hữu dự án');
        }}
        onLeaveProject={async () => {
          if (!resolvedMembersModalProject) return;
          await handleLeaveCollabProject(resolvedMembersModalProject);
        }}
        onOpenInvite={() => {
          if (resolvedMembersModalProject) {
            setInviteModalProjectId(resolvedMembersModalProject.id);
          }
        }}
        onToggleSingleEditor={async (enabled) => {
          if (!resolvedMembersModalProject) return;
          await updateCollabProjectMeta(
            resolvedMembersModalProject.id,
            { singleEditorPerAccount: enabled },
            resolvedMembersModalProject.inviteToken
          );
          showToast(
            enabled
              ? 'Đã bật giới hạn 1 phiên chỉnh sửa mỗi tài khoản'
              : 'Đã cho phép một tài khoản sửa đồng thời nhiều tab'
          );
        }}
      />

      {/* Stage 3: Single-editor-per-account conflict / takeover modal */}
      <CollabEditLockModal
        lockState={editLockState}
        onChooseReadOnly={() => editLockManagerRef.current?.chooseReadOnly()}
        onClaimEditLock={() => {
          editLockManagerRef.current?.claimEditLock();
          showToast('Đã tiếp quản quyền chỉnh sửa trên phiên này', 'success');
        }}
      />

      {/* Confirmation Modal to optionally delete old personal copy after converting to team project */}
      <ConfirmModal
        isOpen={!!pendingRemovePersonalAfterConvert}
        title="Đã chuyển thành dự án nhóm"
        message={`Dự án "${pendingRemovePersonalAfterConvert?.title || ''}" đã được sao chép sang mục Dự án nhóm. Bạn có muốn xóa bản cá nhân cũ hay giữ lại?`}
        confirmText="Xóa bản cá nhân cũ"
        cancelText="Giữ lại bản cá nhân"
        isDangerous={true}
        onConfirm={async () => {
          const target = pendingRemovePersonalAfterConvert;
          setPendingRemovePersonalAfterConvert(null);
          if (target) {
            await handleDeleteProject(target.id);
          }
        }}
        onCancel={() => setPendingRemovePersonalAfterConvert(null)}
      />

      {/* Confirmation Modal for Hiding Language Tab */}
      <ConfirmModal
        isOpen={isConfirmRemoveTabOpen}
        title={`Ẩn tab ${pendingRemoveLang === 'css' ? 'CSS' : 'JavaScript'}?`}
        message={`Tab ${
          pendingRemoveLang === 'css' ? 'CSS' : 'JavaScript'
        } sẽ được ẩn khỏi thanh tab nhưng mã nguồn bên trong vẫn được giữ nguyên vẹn. Bạn có thể mở lại bất cứ lúc nào qua nút "+".`}
        confirmText="Ẩn tab"
        cancelText="Giữ lại"
        isDangerous={false}
        checkbox={{
          label: 'Vẫn dùng code của tab này khi chạy',
          checked: keepHiddenCodeInPreview,
          onChange: setKeepHiddenCodeInPreview,
        }}
        onConfirm={() => {
          if (pendingRemoveLang) {
            executeRemoveLanguage(pendingRemoveLang, keepHiddenCodeInPreview);
            setPendingRemoveLang(null);
          }
          setIsConfirmRemoveTabOpen(false);
        }}
        onCancel={() => {
          setPendingRemoveLang(null);
          setIsConfirmRemoveTabOpen(false);
        }}
      />

      {/* Global Toast Notification */}
      <Toast
        message={toastMessage}
        isVisible={isToastVisible}
        type={toastType}
        actionLabel={toastActionLabel}
        onAction={() => {
          const cb = toastActionCallbackRef.current;
          setIsToastVisible(false);
          setToastActionLabel(undefined);
          toastActionCallbackRef.current = undefined;
          cb?.();
        }}
      />

      {/* Download Modal */}
      <DownloadModal
        isOpen={isDownloadModalOpen}
        onClose={() => setIsDownloadModalOpen(false)}
        defaultTitle={projectTitle}
        isMultiFileProject={isMultiFileProject}
        getCode={() => {
          const live = getLiveCodes();
          return combineCode(live.html, live.css, live.js);
        }}
        getSingleHtmlCode={
          isVfsMode
            ? () => {
                const hasLocalMedia = Object.values(activeVfsWorkspaceRef.current.nodes).some(
                  (n) => n.type === 'file' && isLocalAssetId(n.assetId)
                );
                if (hasLocalMedia) {
                  showToast(
                    'Dự án có tệp media lớn lưu cục bộ — hãy chọn "Xuất ZIP" để giữ nguyên ảnh, GIF, âm thanh và video.',
                    'info'
                  );
                }
                return buildSingleFileHtmlExport(
                  activeVfsWorkspaceRef.current.nodes,
                  activeVfsWorkspaceRef.current.entry || 'index.html',
                  currentAutoLink
                );
              }
            : undefined
        }
        onExportZip={handleExportZip}
        onTriggerImportZip={isVfsMode && !isEditorReadOnly ? handleTriggerImportZip : undefined}
      />

      {/* Hidden ZIP import picker */}
      <input
        ref={zipImportInputRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            void handleZipFilePicked(file);
          }
        }}
      />

      {/* Quick Open Modal (Ctrl+P) */}
      <QuickOpenModal
        isOpen={isQuickOpenOpen}
        onClose={() => setIsQuickOpenOpen(false)}
        files={activeProjectFiles}
        activeFileId={activeVfsWorkspace.activeFileId}
        onSelectFile={handleVfsSelectFile}
      />

      {/* Global Search & Replace Modal (Ctrl+Shift+F) */}
      <GlobalSearchModal
        isOpen={isGlobalSearchOpen}
        onClose={() => setIsGlobalSearchOpen(false)}
        files={activeProjectFiles}
        canReplace={isVfsMode && !isEditorReadOnly}
        onJumpToMatch={(fileId, line, col) => {
          const target = activeVfsWorkspaceRef.current.nodes[fileId];
          if (!target) return;
          handleVfsSelectFile(fileId);
          const fPath = activeProjectFiles.find((f) => f.id === fileId)?.path || target.name;
          handleJumpToLocation({
            tab: getEditorTabForLanguage(getFileLanguageFromName(target.name)),
            filePath: fPath,
            line,
            col,
          });
        }}
        onReplaceAll={handleGlobalReplaceAll}
      />

      {/* Guest-to-Login Prompt Modal */}
      <GuestPromptModal
        isOpen={isGuestPromptOpen}
        onSaveAsNew={handleSaveGuestCodeAsNew}
        onDiscard={handleDiscardGuestCode}
      />

      {/* Share Modal */}
      <ShareModal
        isOpen={isShareModalOpen}
        onClose={() => setIsShareModalOpen(false)}
        isShared={!!activeProject?.isShared}
        shareUrl={currentShareUrl}
        onToggleShare={handleToggleShare}
        projectTitle={projectTitle}
      />

      {/* Time-lapse Replay Player Modal (lazy) */}
      {replayModalState.isOpen && (
        <Suspense fallback={null}>
          <ReplayPlayerModal
            isOpen={replayModalState.isOpen}
            onClose={() => {
              replayRequestSeqRef.current += 1;
              setReplayModalState((prev) => ({
                ...prev,
                isOpen: false,
                isLoading: false,
                pendingConfirmChunks: null,
              }));
            }}
        projectTitle={replayModalState.projectTitle}
        timeline={replayModalState.timeline}
        isLoading={replayModalState.isLoading}
        loadingMessage={replayModalState.loadingMessage}
        error={replayModalState.error}
        isSessionOnly={isTimelineSessionOnly}
        isTeamProject={replayModalState.isTeamProject}
        replayNote={replayModalState.replayNote}
        pendingConfirmChunks={replayModalState.pendingConfirmChunks}
        presentationContext={replayModalState.presentationContext}
        onConfirmLargeLoad={
          replayModalState.collabProject
            ? () => {
                void handleOpenCollabReplay(replayModalState.collabProject!, {
                  forceRefresh: true,
                  confirmLargeLoad: true,
                });
              }
            : undefined
        }
        onRefresh={
          replayModalState.isTeamProject && replayModalState.collabProject
            ? () => {
                void handleOpenCollabReplay(replayModalState.collabProject!, {
                  forceRefresh: true,
                });
              }
            : undefined
        }
      />
        </Suspense>
      )}

      {/* Team Chat Strip (Stage 4) */}
      {!isLearningOpen && activeCollabProject && currentUser && !isSharedView && (
        <CollabChatStrip
          projectId={activeCollabProject.id}
          currentUserId={currentUser.uid}
          projectOwnerId={activeCollabProject.ownerId}
          messages={collabChatMessages}
          soundEnabled={chatSoundEnabled}
          onToggleSound={handleToggleChatSound}
          onSendMessage={handleSendChatMessage}
          onDeleteMessage={handleDeleteChatMessage}
          isKeyboardOpen={viewport.isKeyboardOpen}
          liftAboveMobileRun={false}
        />
      )}

      {/* Media Insert Modal */}
      {isVfsMode && (
        <MediaInsertModal
          isOpen={mediaInsertModalState.isOpen}
          onClose={() => setMediaInsertModalState((prev) => ({ ...prev, isOpen: false }))}
          nodes={activeVfsWorkspace.nodes}
          initialSelectedNodeId={mediaInsertModalState.initialNodeId}
          activeEditorFilePath={(() => {
            const activeNode = activeVfsWorkspace.activeFileId
              ? activeVfsWorkspace.nodes[activeVfsWorkspace.activeFileId]
              : null;
            if (activeNode && activeNode.type === 'file' && (!activeNode.kind || activeNode.kind === 'text')) {
              return getNodePath(activeVfsWorkspace.nodes, activeNode.id);
            }
            const fallbackHtml =
              (activeVfsWorkspace.activePreviewHtmlId &&
                activeVfsWorkspace.nodes[activeVfsWorkspace.activePreviewHtmlId]) ||
              pickPrimaryHtmlFile(activeVfsWorkspace.nodes);
            return fallbackHtml ? getNodePath(activeVfsWorkspace.nodes, fallbackHtml.id) : null;
          })()}
          activeEditorTab={activeTab}
          projectId={activeMediaProjectId}
          userId={currentUser?.uid}
          isCollabMode={isCollabMode}
          canUseCloudStorage={canUseCloudStorage}
          missingLocalAssetIds={missingLocalAssetIds}
          onInsertSnippet={(snippet) => {
            handleInsertMediaSnippet(snippet);
            showToast('Đã chèn thẻ media vào mã nguồn.', 'success');
          }}
          onImportFiles={handleVfsImportFiles}
          onNoticeToast={(msg, variant) => showToast(msg, variant || 'info')}
        />
      )}

        {/* Global Website Credit Footer */}
        <footer
          role="contentinfo"
          className={`${
            isLearningOpen
              ? 'flex min-h-[calc(24px+var(--safe-bottom))] pb-safe'
              : 'hidden md:flex h-6'
          } px-4 bg-elevated glass-panel border-t border-subtle items-center justify-center text-[11px] text-muted select-none flex-shrink-0 z-20`}
        >
          <span className="truncate">Được tạo bởi tổ 4 — 12C6 — 2024-2027</span>
        </footer>
      </div>
    </>
  );
}
