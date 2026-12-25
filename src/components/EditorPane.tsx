import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from 'react';
import CodeMirror, { getDefaultExtensions } from '@uiw/react-codemirror';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { javascript } from '@codemirror/lang-javascript';
import { Decoration, DecorationSet, EditorView, keymap } from '@codemirror/view';
import { EditorState, Extension, Prec, RangeSetBuilder, StateEffect, StateField } from '@codemirror/state';
import { yCollab, ySyncAnnotation, ySyncFacet, yUndoManagerKeymap } from 'y-codemirror.next';
import * as Y from 'yjs';
import { AlignLeft, Eye, FolderOpen, FolderTree, Image as ImageIcon, Link2, Loader2, Lock, Maximize2, MessageSquare, Minimize2, PanelLeftOpen, Plus, Redo2, Undo2, X } from 'lucide-react';
import {
  ThemeMode,
  EditorTab,
  PresenceSession,
  PresenceUser,
  RemoteInsertFlash,
  CollabLineComment,
  VfsNode,
  VfsNodeType,
  VfsWorkspaceState,
} from '../types';
import { EditOpKind } from '../lib/replay/timelineEngine';
import { useTheme } from '../contexts/ThemeContext';
import { useIsMobile, useIsTouch } from '../hooks/useViewport';
import { getHiddenLanguages } from '../lib/editorWorkspaceUtils';
import { getFileLanguageFromName, getNodePath } from '../lib/vfsUtils';
import { getYTextNameForVfsFile } from '../lib/collabYjsHelpers';
import {
  computeRelativePathSuggestions,
  detectPathContext,
} from '../lib/cmPathAutocomplete';
import { vfsNodesToProjectFiles } from '../lib/projectFileRules';
import { buildQuickMediaSnippet, MEDIA_DRAG_MIME } from '../lib/mediaSnippetBuilder';
import { FileExplorer, ImportedVfsFileItem } from './FileExplorer';
import {
  addInsertFlashesEffect,
  createCollabPresenceExtension,
  pruneExpiredFlashesEffect,
  resolveCommentLineNumber,
  updatePresenceStateEffect,
} from '../lib/cmPresenceExtension';
import { getInitials } from '../lib/presenceIdentity';
import { getContrastingText } from '../lib/themeEngine';
import { collabPresenceStore, useCollabOnlineUsers } from '../lib/collabPresenceStore';
import {
  LineCommentsPopover,
  ResolvedLineCommentItem,
} from './collab/LineCommentsPopover';
import { Dropdown, DropdownItem } from './ui/Dropdown';

const PRESENCE_DISPATCH_THROTTLE_MS = 100;

function countLinesFast(text: string): number {
  if (!text) return 1;
  let count = 1;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) count++;
  }
  return count;
}

const TabPresencePills: React.FC<{
  tab: EditorTab;
  currentUserId: string;
  isCollabMode: boolean;
}> = React.memo(({ tab, currentUserId, isCollabMode }) => {
  const onlineUsers = useCollabOnlineUsers();
  if (!isCollabMode || onlineUsers.length === 0) return null;

  const usersInTab = onlineUsers.filter(
    (u) => u.uid !== currentUserId && u.tab === tab
  );
  if (usersInTab.length === 0) return null;

  const typingUsers = usersInTab.filter((u) => u.isTyping);
  const visible = usersInTab.slice(0, 3);
  const overflow = usersInTab.length - visible.length;
  const summaryLabel = `${usersInTab.map((u) => u.name).join(', ')} đang ở tab ${tab.toUpperCase()}${
    typingUsers.length > 0 ? ', đang gõ' : ''
  }`;

  return (
    <span
      aria-label={summaryLabel}
      className="inline-flex items-center gap-1 ml-0.5 flex-shrink-0"
    >
      <span className="inline-flex items-center -space-x-1">
        {visible.map((u) => (
          <span
            key={u.uid}
            title={`${u.name}${u.isTyping ? ' (đang gõ...)' : ''}`}
            className={`w-4 h-4 rounded-full flex items-center justify-center text-[8px] font-bold ring-1 ring-[var(--bg-elevated)] overflow-hidden ${
              u.isIdle ? 'opacity-60' : ''
            }`}
            style={{ backgroundColor: u.color, color: getContrastingText(u.color) }}
          >
            {u.photoURL ? (
              <img
                src={u.photoURL}
                alt={u.name}
                className="w-full h-full object-cover"
                referrerPolicy="no-referrer"
              />
            ) : (
              getInitials(u.name).slice(0, 1)
            )}
          </span>
        ))}
        {overflow > 0 && (
          <span className="w-4 h-4 rounded-full bg-panel border border-default text-[8px] font-mono text-primary flex items-center justify-center">
            +{overflow}
          </span>
        )}
      </span>
      {typingUsers.length > 0 && (
        <span
          className="text-[10px] font-normal text-accent italic whitespace-nowrap"
          title={`${typingUsers.map((u) => u.name).join(', ')} đang gõ...`}
        >
          đang gõ...
        </span>
      )}
    </span>
  );
});

const FollowModeBanner: React.FC<{
  isCollabMode: boolean;
  followingUid?: string | null;
  followingUserProp?: PresenceUser | null;
  onStopFollowing?: () => void;
}> = React.memo(({ isCollabMode, followingUid, followingUserProp, onStopFollowing }) => {
  const onlineUsers = useCollabOnlineUsers();
  if (!isCollabMode) return null;

  const resolvedUser =
    followingUserProp ??
    (followingUid ? onlineUsers.find((u) => u.uid === followingUid) || null : null);
  if (!resolvedUser) return null;

  return (
    <div className="px-3 py-1.5 bg-accent-soft border-b border-[var(--accent-base)]/30 flex items-center justify-between gap-2 text-xs text-primary flex-shrink-0">
      <div className="flex items-center gap-2 min-w-0">
        <span
          className="w-2.5 h-2.5 rounded-full flex-shrink-0"
          style={{ backgroundColor: resolvedUser.color }}
        />
        <Eye className="w-3.5 h-3.5 text-accent flex-shrink-0" strokeWidth={1.5} />
        <span className="truncate">
          Đang theo dõi <strong className="font-semibold">{resolvedUser.name}</strong> (Tab{' '}
          {resolvedUser.tab.toUpperCase()})
        </span>
        <span className="hidden sm:inline text-[11px] text-muted truncate">
          · Nhấp hoặc gõ vào trình soạn thảo để dừng
        </span>
      </div>
      {onStopFollowing && (
        <button
          type="button"
          onClick={onStopFollowing}
          className="touch-target-h px-2 py-0.5 rounded-[var(--radius-xs)] bg-elevated border border-default hover:border-[var(--accent-base)] text-[11px] font-medium text-secondary hover:text-primary transition-colors cursor-pointer whitespace-nowrap flex-shrink-0"
        >
          Dừng theo dõi
        </button>
      )}
    </div>
  );
});

const EditorStatsDisplay: React.FC<{
  variant: 'desktop' | 'mobile';
  isCollabEditorReady: boolean;
  yText: Y.Text | null;
  fallbackCode: string;
}> = React.memo(({ variant, isCollabEditorReady, yText, fallbackCode }) => {
  const [collabStats, setCollabStats] = useState<{ lines: number; chars: number }>(() => {
    if (!isCollabEditorReady || !yText) {
      return { lines: countLinesFast(fallbackCode), chars: fallbackCode.length };
    }
    const text = yText.toString();
    return { lines: countLinesFast(text), chars: text.length };
  });

  useEffect(() => {
    if (!isCollabEditorReady || !yText) return;
    const updateNow = () => {
      const text = yText.toString();
      setCollabStats({ lines: countLinesFast(text), chars: text.length });
    };
    updateNow();

    let timer: ReturnType<typeof setTimeout> | null = null;
    const observer = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        updateNow();
      }, 180);
    };
    yText.observe(observer);
    return () => {
      yText.unobserve(observer);
      if (timer) clearTimeout(timer);
    };
  }, [isCollabEditorReady, yText]);

  const stats = isCollabEditorReady
    ? collabStats
    : { lines: countLinesFast(fallbackCode), chars: fallbackCode.length };

  if (variant === 'mobile') {
    return <span className="sm:hidden">• {stats.lines} dòng</span>;
  }

  return (
    <div className="hidden sm:flex items-center gap-2 font-mono text-[11px] text-muted whitespace-nowrap">
      <span>{stats.lines} dòng</span>
      <span>•</span>
      <span>{stats.chars} ký tự</span>
    </div>
  );
});

interface CollabCodeMirrorSurfaceProps {
  yText: Y.Text | null;
  theme: 'light' | 'dark';
  extensions: Extension[];
  readOnly: boolean;
  lineNumbers: boolean;
  onCreateEditor: (view: EditorView) => void;
  onDestroyEditor: (view: EditorView) => void;
}

const CollabCodeMirrorSurface: React.FC<CollabCodeMirrorSurfaceProps> = ({
  yText,
  theme,
  extensions,
  readOnly,
  lineNumbers,
  onCreateEditor,
  onDestroyEditor,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const initialYTextRef = useRef(yText);
  const onCreateEditorRef = useRef(onCreateEditor);
  onCreateEditorRef.current = onCreateEditor;
  const onDestroyEditorRef = useRef(onDestroyEditor);
  onDestroyEditorRef.current = onDestroyEditor;
  const hasReconfigureMountedRef = useRef(false);

  const dimensionTheme = useMemo(
    () =>
      EditorView.theme({
        '&': { height: '100%' },
        '& .cm-scroller': { height: '100% !important' },
      }),
    []
  );

  const fullExtensions = useMemo(() => {
    const defaults = getDefaultExtensions({
      theme,
      editable: !readOnly,
      readOnly,
      indentWithTab: true,
      basicSetup: {
        lineNumbers,
        highlightActiveLineGutter: true,
        highlightSpecialChars: true,
        history: false,
        foldGutter: true,
        drawSelection: true,
        dropCursor: true,
        allowMultipleSelections: true,
        indentOnInput: true,
        syntaxHighlighting: true,
        bracketMatching: true,
        closeBrackets: true,
        autocompletion: true,
        rectangularSelection: true,
        crosshairCursor: true,
        highlightActiveLine: true,
        highlightSelectionMatches: true,
        closeBracketsKeymap: true,
        defaultKeymap: true,
        searchKeymap: true,
        historyKeymap: false,
        foldKeymap: true,
        completionKeymap: true,
        lintKeymap: true,
        tabSize: 2,
      },
    });
    return [dimensionTheme, ...defaults, ...extensions];
  }, [dimensionTheme, theme, readOnly, lineNumbers, extensions]);

  const fullExtensionsRef = useRef(fullExtensions);
  fullExtensionsRef.current = fullExtensions;

  useLayoutEffect(() => {
    const parent = containerRef.current;
    if (!parent) return;

    const initialDoc = initialYTextRef.current ? initialYTextRef.current.toString() : '';
    const state = EditorState.create({
      doc: initialDoc,
      extensions: fullExtensionsRef.current,
    });
    const view = new EditorView({
      state,
      parent,
    });
    viewRef.current = view;
    onCreateEditorRef.current(view);

    return () => {
      onDestroyEditorRef.current(view);
      view.destroy();
      if (viewRef.current === view) {
        viewRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!hasReconfigureMountedRef.current) {
      hasReconfigureMountedRef.current = true;
      return;
    }
    const view = viewRef.current;
    if (!view) return;
    try {
      view.dispatch({
        effects: StateEffect.reconfigure.of(fullExtensions),
      });
    } catch {
      // Ignore if editor view was just destroyed
    }
  }, [fullExtensions]);

  return <div ref={containerRef} className="h-full font-mono" />;
};

interface EditorPaneProps {
  activeTab: EditorTab;
  onTabChange: (tab: EditorTab) => void;
  htmlCode: string;
  cssCode: string;
  jsCode: string;
  onHtmlChange: (val: string) => void;
  onCssChange: (val: string) => void;
  onJsChange: (val: string) => void;
  theme?: ThemeMode;
  onFormatCode?: () => void;
  isReadOnly?: boolean;
  canCustomizeTabs?: boolean;
  readOnlyBadgeText?: string;
  enabledLanguages?: ('html' | 'css' | 'js')[];
  onAddLanguage?: (lang: 'html' | 'css' | 'js') => void;
  onRemoveLanguage?: (lang: 'css' | 'js') => void;
  autoFocusDesktop?: boolean;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
  focusNonce?: number;
  closeMenusNonce?: number;
  projectScopeId?: string;
  // Collaborative CRDT bindings
  collabProjectId?: string;
  collabYDoc?: Y.Doc | null;
  collabSyncReady?: boolean;
  collabUndoManagers?: Record<EditorTab, Y.UndoManager> | null;
  getCollabFileYText?: (fileId: string) => Y.Text | null;
  getCollabFileUndoManager?: (fileId: string) => Y.UndoManager | null;
  collabAwareness?: any;
  // Stage 3 Presence & Follow bindings
  onlineUsers?: PresenceUser[];
  remoteSessions?: PresenceSession[];
  currentUserId?: string;
  followingUid?: string | null;
  followingUser?: PresenceUser | null;
  onStopFollowing?: () => void;
  jumpTarget?: { uid: string; tab: EditorTab; nonce: number } | null;
  cursorJumpTarget?: {
    tab: EditorTab;
    filePath?: string | null;
    line: number;
    col?: number;
    nonce: number;
    selectOpeningTag?: boolean;
    flashLine?: boolean;
  } | null;
  appliedHighlightTarget?: {
    tab: EditorTab;
    ranges: Array<{ fromLine: number; toLine: number }>;
    nonce: number;
  } | null;
  remoteInsertFlashes?: RemoteInsertFlash[];
  onLocalCursorChange?: (tab: EditorTab, anchor: number, head: number) => void;
  onLocalTyping?: (tab: EditorTab) => void;
  onLocalInteraction?: () => void;
  onEditorEditKind?: (kind: EditOpKind, tab?: EditorTab) => void;
  // Stage 4: Privacy, IME composition & Line Comments
  hideRemoteCursors?: boolean;
  onCompositionChange?: (isComposing: boolean) => void;
  lineComments?: CollabLineComment[];
  projectOwnerId?: string;
  onAddLineComment?: (
    tab: EditorTab,
    lineNumber: number,
    relPosJson: string | null,
    text: string
  ) => Promise<void>;
  onReplyLineComment?: (commentId: string, text: string) => Promise<void>;
  onToggleResolveLineComment?: (commentId: string, nextResolved: boolean) => Promise<void>;
  onDeleteLineComment?: (commentId: string) => Promise<void>;
  onInterceptUndo?: () => boolean;
  // Virtual File System props
  isVfsMode?: boolean;
  vfsState?: VfsWorkspaceState;
  isExplorerOpen?: boolean;
  onToggleExplorer?: () => void;
  onVfsSelectFile?: (fileId: string) => void;
  onVfsCloseOpenFile?: (fileId: string) => void;
  onVfsCodeChange?: (fileId: string, content: string) => void;
  onVfsToggleFolder?: (folderId: string) => void;
  onVfsCreateNode?: (
    parentId: string | null,
    type: VfsNodeType,
    name: string
  ) => { ok: boolean; error?: string; id?: string };
  onVfsRenameNode?: (nodeId: string, newName: string) => { ok: boolean; error?: string };
  onVfsMoveNode?: (nodeId: string, targetParentId: string | null) => { ok: boolean; error?: string };
  onVfsDeleteNode?: (nodeId: string) => void;
  onVfsDeleteNodes?: (nodeIds: string[]) => void;
  onVfsImportFiles?: (
    files: ImportedVfsFileItem[],
    targetParentId: string | null
  ) => { ok: boolean; count: number; error?: string };
  onVfsResetSample?: () => void;
  onVfsExportZip?: () => void;
  onVfsDuplicateNode?: (nodeId: string) => void;
  onVfsOpenZipImport?: () => void;
  getVfsReferenceCount?: (nodeId: string) => number;
  issueCountsByFileId?: Record<string, number>;
  missingLocalAssetIds?: Set<string>;
  onQuickInsertMedia?: (node: VfsNode, filePath: string) => void;
  onOpenInsertMediaModal?: (node?: VfsNode, filePath?: string) => void;
  onCopyMediaPath?: (filePath: string) => void;
  insertSnippetRequest?: { snippet: string; nonce: number } | null;
  autoLink?: boolean;
  onToggleAutoLink?: () => void;
  onNoticeToast?: (message: string, variant?: 'info' | 'warning') => void;
  isExportingZip?: boolean;
  treeOnlyMode?: boolean;
  activeMediaNodeId?: string | null;
  canUseCloudStorage?: boolean;
}

const EditorPaneInner: React.FC<EditorPaneProps> = ({
  activeTab,
  onTabChange,
  htmlCode,
  cssCode,
  jsCode,
  onHtmlChange,
  onCssChange,
  onJsChange,
  onFormatCode,
  isReadOnly = false,
  canCustomizeTabs,
  readOnlyBadgeText = 'Chỉ đọc',
  enabledLanguages = ['html', 'css', 'js'],
  onAddLanguage,
  onRemoveLanguage,
  autoFocusDesktop = false,
  isExpanded = false,
  onToggleExpand,
  focusNonce = 0,
  closeMenusNonce = 0,
  projectScopeId = 'scratch',
  collabProjectId,
  collabYDoc = null,
  collabSyncReady = false,
  collabUndoManagers = null,
  getCollabFileYText,
  getCollabFileUndoManager,
  remoteSessions: remoteSessionsProp,
  currentUserId = '',
  followingUid = null,
  followingUser = null,
  onStopFollowing,
  jumpTarget = null,
  cursorJumpTarget = null,
  appliedHighlightTarget = null,
  remoteInsertFlashes: remoteInsertFlashesProp,
  onLocalCursorChange,
  onLocalTyping,
  onLocalInteraction,
  onEditorEditKind,
  hideRemoteCursors = false,
  onCompositionChange,
  lineComments = [],
  projectOwnerId = '',
  onAddLineComment,
  onReplyLineComment,
  onToggleResolveLineComment,
  onDeleteLineComment,
  onInterceptUndo,
  isVfsMode = false,
  vfsState,
  isExplorerOpen = false,
  onToggleExplorer,
  onVfsSelectFile,
  onVfsCloseOpenFile,
  onVfsCodeChange,
  onVfsToggleFolder,
  onVfsCreateNode,
  onVfsRenameNode,
  onVfsMoveNode,
  onVfsDeleteNode,
  onVfsDeleteNodes,
  onVfsImportFiles,
  onVfsResetSample,
  onVfsExportZip,
  onVfsDuplicateNode,
  onVfsOpenZipImport,
  getVfsReferenceCount,
  issueCountsByFileId,
  missingLocalAssetIds,
  onQuickInsertMedia,
  onOpenInsertMediaModal,
  onCopyMediaPath,
  insertSnippetRequest,
  autoLink = true,
  onToggleAutoLink,
  onNoticeToast,
  isExportingZip = false,
  treeOnlyMode = false,
  activeMediaNodeId = null,
  canUseCloudStorage,
}) => {
  const onInterceptUndoRef = useRef(onInterceptUndo);
  onInterceptUndoRef.current = onInterceptUndo;
  const { settings } = useTheme();
  const isTouch = useIsTouch();
  const isMobile = useIsMobile();
  const allowTabCustomize = canCustomizeTabs ?? !isReadOnly;
  const hiddenLanguages = useMemo(
    () => getHiddenLanguages(enabledLanguages),
    [enabledLanguages]
  );
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [commentPopover, setCommentPopover] = useState<{
    lineNumber: number;
    anchorY: number | null;
  } | null>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const editorViewRef = useRef<EditorView | null>(null);
  const hasDesktopFocusedRef = useRef<boolean>(false);
  const seenFlashIdsRef = useRef<Set<string>>(new Set());
  const lastFollowedSigRef = useRef<string | null>(null);
  const lastJumpNonceRef = useRef<number>(0);
  const lastCursorJumpNonceRef = useRef<number>(0);
  const lastAppliedHighlightNonceRef = useRef<number>(0);
  const lastInsertSnippetNonceRef = useRef<number>(0);
  const cursorFlashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [isMediaDragOverEditor, setIsMediaDragOverEditor] = useState(false);

  useEffect(() => {
    if (closeMenusNonce <= 0) return;
    setShowAddMenu(false);
    setCommentPopover(null);
  }, [closeMenusNonce]);

  useEffect(() => {
    if (focusNonce <= 0) return;
    if (isReadOnly || isTouch || isMobile) return;
    if (typeof window === 'undefined' || window.innerWidth < 768) return;
    requestAnimationFrame(() => {
      if (!document.querySelector('[role="dialog"]')) {
        editorViewRef.current?.focus();
      }
    });
  }, [focusNonce, isReadOnly, isTouch, isMobile]);

  const jumpHighlightExt = useMemo(() => {
    const setLinesEffect = StateEffect.define<Array<{ fromLine: number; toLine: number }>>();
    const field = StateField.define<DecorationSet>({
      create() {
        return Decoration.none;
      },
      update(decos, tr) {
        let next = decos.map(tr.changes);
        for (const eff of tr.effects) {
          if (eff.is(setLinesEffect)) {
            const builder = new RangeSetBuilder<Decoration>();
            const lineNums = new Set<number>();
            for (const r of eff.value) {
              const start = Math.max(1, Math.min(r.fromLine, tr.state.doc.lines));
              const end = Math.max(start, Math.min(r.toLine, tr.state.doc.lines));
              for (let ln = start; ln <= end; ln++) {
                lineNums.add(ln);
              }
            }
            const sorted = Array.from(lineNums).sort((a, b) => a - b);
            for (const ln of sorted) {
              const lineObj = tr.state.doc.line(ln);
              builder.add(
                lineObj.from,
                lineObj.from,
                Decoration.line({ class: 'cm-jump-flash-line' })
              );
            }
            next = builder.finish();
          }
        }
        return next;
      },
      provide: (f) => EditorView.decorations.from(f),
    });
    return { setLinesEffect, field };
  }, []);

  const isCollabMode = Boolean(collabProjectId && collabYDoc);
  const isCollabEditorReady = Boolean(isCollabMode && collabSyncReady && collabYDoc);
  const highlightInserts = settings.collabHighlightInserts !== false;

  // Refs ổn định để không tái tạo CodeMirror extension khi callback hoặc tab thay đổi
  const activeTabRef = useRef<EditorTab>(activeTab);
  activeTabRef.current = activeTab;
  const onLocalCursorChangeRef = useRef(onLocalCursorChange);
  onLocalCursorChangeRef.current = onLocalCursorChange;
  const onLocalTypingRef = useRef(onLocalTyping);
  onLocalTypingRef.current = onLocalTyping;
  const onLocalInteractionRef = useRef(onLocalInteraction);
  onLocalInteractionRef.current = onLocalInteraction;
  const onEditorEditKindRef = useRef(onEditorEditKind);
  onEditorEditKindRef.current = onEditorEditKind;
  const onCompositionChangeRef = useRef(onCompositionChange);
  onCompositionChangeRef.current = onCompositionChange;
  const onFormatCodeRef = useRef(onFormatCode);
  onFormatCodeRef.current = onFormatCode;
  const isReadOnlyRef = useRef(isReadOnly);
  isReadOnlyRef.current = isReadOnly;

  useEffect(() => {
    setCommentPopover(null);
  }, [collabProjectId, activeTab, isCollabMode]);

  // Auto-switch to an active tab if current tab is not enabled
  useEffect(() => {
    if (enabledLanguages && !enabledLanguages.includes(activeTab)) {
      const fallback = enabledLanguages[0] || 'html';
      onTabChange(fallback);
    }
  }, [enabledLanguages, activeTab, onTabChange]);

  // Close add menu if all tabs are visible
  useEffect(() => {
    if (hiddenLanguages.length === 0 && showAddMenu) {
      setShowAddMenu(false);
    }
  }, [hiddenLanguages.length, showAddMenu]);

  const addMenuItems: DropdownItem[] = useMemo(() => {
    if (!onAddLanguage) return [];
    return hiddenLanguages.map((lang) => ({
      id: lang,
      label: lang === 'css' ? 'CSS' : 'JS',
      hint: lang === 'css' ? 'Giao diện' : 'Tương tác',
      icon: (
        <span
          className={`w-2 h-2 rounded-full flex-shrink-0 ${
            lang === 'css' ? 'bg-[var(--accent-2)]' : 'bg-accent'
          }`}
        />
      ),
      onSelect: () => {
        onAddLanguage(lang);
      },
    }));
  }, [hiddenLanguages, onAddLanguage]);

  // Keep active cursor visible above mobile on-screen keyboard when visualViewport shrinks
  useEffect(() => {
    if (typeof window === 'undefined' || (!isTouch && !isMobile)) return;
    const vv = window.visualViewport;
    if (!vv) return;

    const handleVvResize = () => {
      const view = editorViewRef.current;
      if (!view || !view.hasFocus) return;
      requestAnimationFrame(() => {
        try {
          const head = view.state.selection.main.head;
          view.dispatch({
            effects: EditorView.scrollIntoView(head, { y: 'nearest' }),
          });
        } catch {}
      });
    };

    vv.addEventListener('resize', handleVvResize, { passive: true });
    return () => vv.removeEventListener('resize', handleVvResize);
  }, [isTouch, isMobile]);

  // Dynamic theme extension generated from CSS variables
  const editorThemeExtension = useMemo(() => {
    return EditorView.theme({
      '&': {
        height: '100%',
        backgroundColor: 'var(--bg-editor-surface, var(--code-bg))',
        color: 'var(--text-primary)',
        fontFamily: settings.editorFontFamily || 'var(--font-mono)',
        fontSize: `${settings.editorFontSize}px`,
      },
      '.cm-content': {
        fontFamily: settings.editorFontFamily || 'var(--font-mono)',
        caretColor: 'var(--accent)',
      },
      '.cm-scroller': {
        fontFamily: settings.editorFontFamily || 'var(--font-mono)',
        lineHeight: 'var(--code-line-height)',
      },
      '.cm-cursor, &.cm-focused .cm-cursor': {
        borderLeftColor: 'var(--accent)',
        borderLeftWidth: '2px',
      },
      '.cm-gutters': {
        backgroundColor: 'var(--bg-editor-surface, var(--code-gutter))',
        color: 'var(--text-muted)',
        borderRight: '1px solid var(--border-subtle)',
      },
      '.cm-activeLineGutter': {
        backgroundColor: 'var(--bg-hover)',
        color: 'var(--accent)',
        fontWeight: 'bold',
      },
      '.cm-activeLine': {
        backgroundColor: 'var(--code-line-highlight)',
      },
      '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': {
        backgroundColor: 'var(--code-selection)',
      },
    });
  }, [settings.editorFontFamily, settings.editorFontSize]);

  // Extensions per tab
  const htmlExtensions = useMemo(() => [html({ autoCloseTags: true, matchClosingTags: true })], []);
  const cssExtensions = useMemo(() => [css()], []);
  const jsExtensions = useMemo(() => [javascript({ jsx: false, typescript: false })], []);

  const useVfsEditor = Boolean(isVfsMode && vfsState);
  const activeVfsNode = useMemo(() => {
    if (!useVfsEditor || !vfsState?.activeFileId) return null;
    const node = vfsState.nodes[vfsState.activeFileId];
    return node && node.type === 'file' ? node : null;
  }, [useVfsEditor, vfsState]);
  const activeVfsFileId = activeVfsNode?.id || null;

  const activeVfsPath = useMemo(() => {
    if (!useVfsEditor || !vfsState || !activeVfsNode) return null;
    return getNodePath(vfsState.nodes, activeVfsNode.id);
  }, [useVfsEditor, vfsState, activeVfsNode]);

  const activeVfsLanguage = useMemo(() => {
    if (!activeVfsNode) return 'html';
    return getFileLanguageFromName(activeVfsNode.name);
  }, [activeVfsNode]);

  const activeVfsFileForViewer = useMemo(() => {
    if (!useVfsEditor || !activeVfsNode || !activeVfsPath) return null;
    const kind = activeVfsNode.kind || 'text';
    if (kind === 'text') return null;
    return {
      id: activeVfsNode.id,
      path: activeVfsPath,
      kind,
      mime: activeVfsNode.mime || 'application/octet-stream',
      data: activeVfsNode.data || '',
      size: activeVfsNode.size || 0,
      updatedAt: activeVfsNode.updatedAt || Date.now(),
    };
  }, [useVfsEditor, activeVfsNode, activeVfsPath]);

  const allVfsFilesForCompletion = useMemo(() => {
    if (!useVfsEditor || !vfsState) return [];
    return vfsNodesToProjectFiles(vfsState.nodes);
  }, [useVfsEditor, vfsState]);

  const allVfsFilesRef = useRef(allVfsFilesForCompletion);
  allVfsFilesRef.current = allVfsFilesForCompletion;
  const activeVfsPathRef = useRef(activeVfsPath);
  activeVfsPathRef.current = activeVfsPath;

  const pathAutocompleteExt = useMemo(() => {
    return EditorState.languageData.of(() => [
      {
        autocomplete: (context: any) => {
          const currentPath = activeVfsPathRef.current;
          const files = allVfsFilesRef.current;
          if (!currentPath || files.length < 2) return null;
          const line = context.state.doc.lineAt(context.pos);
          const before = line.text.slice(0, context.pos - line.from);
          const detected = detectPathContext(before, context.pos);
          if (!detected) return null;
          const suggestions = computeRelativePathSuggestions({
            fromFilePath: currentPath,
            allFilePaths: files.map((f) => f.path),
            kind: detected.kind,
            typedPrefix: detected.typedPrefix,
          });
          if (suggestions.length === 0) return null;
          return {
            from: detected.from,
            validFor: /^[^"'?#)]*$/,
            options: suggestions.map((s) => ({
              label: s.label,
              type: 'text',
              detail: s.detail,
              boost: s.boost,
            })),
          };
        },
      },
    ]);
  }, []);

  const syntaxLanguageMode: 'html' | 'css' | 'js' | 'plain' = useMemo(() => {
    if (useVfsEditor) {
      if (activeVfsLanguage === 'css') return 'css';
      if (activeVfsLanguage === 'js' || activeVfsLanguage === 'json') return 'js';
      if (activeVfsLanguage === 'md' || activeVfsLanguage === 'txt') return 'plain';
      return 'html';
    }
    return activeTab;
  }, [useVfsEditor, activeVfsLanguage, activeTab]);

  // Chèn đoạn mã tại vị trí con trỏ hiện tại khi người dùng bấm "Chèn nhanh" hoặc từ MediaInsertModal
  useEffect(() => {
    if (!insertSnippetRequest || insertSnippetRequest.nonce === lastInsertSnippetNonceRef.current) {
      return;
    }
    const view = editorViewRef.current;
    if (!view || isReadOnlyRef.current) return;
    lastInsertSnippetNonceRef.current = insertSnippetRequest.nonce;
    try {
      const sel = view.state.selection.main;
      const snippet = insertSnippetRequest.snippet;
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert: snippet },
        selection: { anchor: sel.from + snippet.length },
        scrollIntoView: true,
        userEvent: 'input.complete',
      });
      view.focus();
    } catch {}
  }, [insertSnippetRequest, activeVfsFileId, activeTab]);

  const handleEditorDragOver = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (isReadOnly || activeVfsFileForViewer) return;
      if (!e.dataTransfer.types?.includes(MEDIA_DRAG_MIME)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      if (!isMediaDragOverEditor) setIsMediaDragOverEditor(true);
    },
    [isReadOnly, activeVfsFileForViewer, isMediaDragOverEditor]
  );

  const handleEditorDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setIsMediaDragOverEditor(false);
    }
  }, []);

  const handleEditorDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      const raw = e.dataTransfer.getData(MEDIA_DRAG_MIME);
      setIsMediaDragOverEditor(false);
      if (!raw || isReadOnly || activeVfsFileForViewer) return;
      e.preventDefault();
      e.stopPropagation();
      try {
        const payload = JSON.parse(raw) as { path?: string; mime?: string };
        if (!payload.path) return;
        const snippet = buildQuickMediaSnippet({
          targetFilePath: payload.path,
          targetMime: payload.mime,
          activeEditorFilePath: activeVfsPath,
          activeEditorTab: activeTab,
        });
        const view = editorViewRef.current;
        if (view) {
          const dropPos = view.posAtCoords({ x: e.clientX, y: e.clientY });
          const pos = typeof dropPos === 'number' ? dropPos : view.state.selection.main.head;
          view.dispatch({
            changes: { from: pos, to: pos, insert: snippet },
            selection: { anchor: pos + snippet.length },
            scrollIntoView: true,
            userEvent: 'input.drop',
          });
          view.focus();
          onNoticeToast?.(`Đã chèn ${payload.path} vào mã nguồn.`, 'info');
        }
      } catch {}
    },
    [isReadOnly, activeVfsFileForViewer, activeVfsPath, activeTab, onNoticeToast]
  );

  const activeCollabYText = useMemo(() => {
    if (!isCollabEditorReady || !collabYDoc) return null;
    if (useVfsEditor) {
      if (!activeVfsFileId) return null;
      return getCollabFileYText
        ? getCollabFileYText(activeVfsFileId)
        : collabYDoc.getText(getYTextNameForVfsFile(activeVfsFileId));
    }
    return collabYDoc.getText(activeTab);
  }, [isCollabEditorReady, collabYDoc, useVfsEditor, activeVfsFileId, getCollabFileYText, activeTab]);

  const activeCollabUndoManager = useMemo(() => {
    if (!isCollabEditorReady) return null;
    if (useVfsEditor) {
      if (!activeVfsFileId || !getCollabFileUndoManager) return null;
      return getCollabFileUndoManager(activeVfsFileId);
    }
    if (!collabUndoManagers) return null;
    return collabUndoManagers[activeTab] || null;
  }, [isCollabEditorReady, useVfsEditor, activeVfsFileId, getCollabFileUndoManager, collabUndoManagers, activeTab]);

  // Truyền null thay vì awareness để tắt con trỏ mặc định của y-codemirror.next, dùng extension tùy biến Stage 3
  const collabExtension = useMemo(() => {
    if (!activeCollabYText) return null;
    const undoOpt = activeCollabUndoManager ?? false;
    const ext = [yCollab(activeCollabYText, null, { undoManager: undoOpt })];
    if (!isReadOnly && activeCollabUndoManager) {
      ext.push(keymap.of(yUndoManagerKeymap));
    }
    return ext;
  }, [activeCollabYText, activeCollabUndoManager, isReadOnly]);

  const presenceExtension = useMemo(() => {
    if (!isCollabEditorReady) return null;
    return createCollabPresenceExtension({
      onLocalCursorChange: (anchor, head) => {
        onLocalCursorChangeRef.current?.(activeTabRef.current, anchor, head);
      },
      onLocalTyping: () => {
        onLocalTypingRef.current?.(activeTabRef.current);
      },
      onLocalInteraction: () => {
        onLocalInteractionRef.current?.();
      },
      onCompositionChange: (isComposing) => {
        onCompositionChangeRef.current?.(isComposing);
      },
      onLineNumberClick: (lineNumber, clientY) => {
        setCommentPopover({ lineNumber, anchorY: clientY });
      },
    });
  }, [isCollabEditorReady]);

  const activeExtensions = useMemo(() => {
    const list: any[] = [editorThemeExtension];
    if (settings.editorWordWrap || syntaxLanguageMode === 'plain') {
      list.push(EditorView.lineWrapping);
    }
    switch (syntaxLanguageMode) {
      case 'css':
        list.push(...cssExtensions);
        break;
      case 'js':
        list.push(...jsExtensions);
        break;
      case 'plain':
        break;
      case 'html':
      default:
        list.push(...htmlExtensions);
        break;
    }
    if (collabExtension) {
      list.push(...collabExtension);
    }
    if (presenceExtension) {
      list.push(presenceExtension);
    }
    list.push(
      Prec.highest(
        keymap.of([
          {
            key: 'Mod-z',
            run: () => onInterceptUndoRef.current?.() ?? false,
          },
        ])
      ),
      keymap.of([
        {
          key: 'Alt-Shift-f',
          run: () => {
            if (!isReadOnlyRef.current && onFormatCodeRef.current) {
              onFormatCodeRef.current();
              return true;
            }
            return false;
          },
        },
      ])
    );
    const syntaxLanguageModeRefTab: EditorTab | undefined =
      syntaxLanguageMode === 'css'
        ? 'css'
        : syntaxLanguageMode === 'js'
        ? 'js'
        : syntaxLanguageMode === 'html'
        ? 'html'
        : undefined;

    list.push(
      EditorView.updateListener.of((update) => {
        if (!update.docChanged || isReadOnlyRef.current || isCollabModeRef.current) return;
        const cb = onEditorEditKindRef.current;
        if (!cb) return;
        const targetTab = syntaxLanguageModeRefTab ?? activeTabRef.current;
        for (const tr of update.transactions) {
          if (!tr.docChanged || tr.annotation(ySyncAnnotation)) continue;
          if (tr.isUserEvent('input.paste')) {
            cb('paste', targetTab);
            return;
          }
          if (tr.isUserEvent('input.drop')) {
            cb('drop', targetTab);
            return;
          }
          if (tr.isUserEvent('input.complete')) {
            cb('tool', targetTab);
            return;
          }
          if (tr.isUserEvent('input.type')) {
            cb('type', targetTab);
            return;
          }
        }
      }),
      EditorView.domEventHandlers({
        paste: () => {
          if (!isReadOnlyRef.current && !isCollabModeRef.current) {
            onEditorEditKindRef.current?.('paste', syntaxLanguageModeRefTab ?? activeTabRef.current);
          }
          return false;
        },
        drop: () => {
          if (!isReadOnlyRef.current && !isCollabModeRef.current) {
            onEditorEditKindRef.current?.('drop', syntaxLanguageModeRefTab ?? activeTabRef.current);
          }
          return false;
        },
      })
    );
    list.push(pathAutocompleteExt);
    list.push(jumpHighlightExt.field);
    return list;
  }, [
    syntaxLanguageMode,
    editorThemeExtension,
    settings.editorWordWrap,
    htmlExtensions,
    cssExtensions,
    jsExtensions,
    collabExtension,
    presenceExtension,
    pathAutocompleteExt,
    jumpHighlightExt,
  ]);

  const editorKey = isCollabEditorReady
    ? useVfsEditor
      ? `collab:${collabProjectId}:${activeVfsNode?.id || 'none'}`
      : `collab:${collabProjectId}:${activeTab}`
    : useVfsEditor
    ? `vfs:${projectScopeId}:${activeVfsNode?.id || 'none'}`
    : `personal-editor:${projectScopeId}`;

  // Xóa ref view cũ khi đổi editorKey
  useEffect(() => {
    return () => {
      editorViewRef.current = null;
    };
  }, [editorKey]);

  // Hàm đẩy snapshot hiện diện mới nhất vào CodeMirror via StateEffect (không remount editor)
  const dispatchPresenceSnapshot = useCallback(
    (sessions: PresenceSession[]) => {
      const view = editorViewRef.current;
      if (!view || !isCollabEditorReady) return;
      try {
        view.dispatch({
          effects: updatePresenceStateEffect.of({
            remoteSessions: sessions,
            activeTab,
            ydoc: collabYDoc,
            ytext: activeCollabYText,
            highlightInserts,
            hideRemoteCursors,
            lineComments,
          }),
        });
      } catch {
        // Bỏ qua nếu editor vừa unmount
      }
    },
    [
      isCollabEditorReady,
      activeTab,
      collabYDoc,
      activeCollabYText,
      highlightInserts,
      hideRemoteCursors,
      lineComments,
    ]
  );

  // Đẩy ngay khi đổi tab, comment hoặc cài đặt hiển thị
  useEffect(() => {
    const sessions = remoteSessionsProp ?? collabPresenceStore.getRemoteSessions();
    dispatchPresenceSnapshot(sessions);
  }, [remoteSessionsProp, dispatchPresenceSnapshot]);

  // Đăng ký trực tiếp từ collabPresenceStore với tiết lưu ~10Hz để không re-render React khi con trỏ từ xa di chuyển
  const followingUidRef = useRef<string | null>(followingUid || followingUser?.uid || null);
  followingUidRef.current = followingUid || followingUser?.uid || null;

  const scrollToSessionPosition = useCallback(
    (sessions: PresenceSession[], uid: string, tab: EditorTab, fallbackZero = false) => {
      const view = editorViewRef.current;
      if (!view || !isCollabEditorReady || !collabYDoc || !activeCollabYText) return;

      const matching = sessions
        .filter((s) => s.uid === uid && s.tab === tab && s.cursor?.head)
        .sort((a, b) => b.lastActive - a.lastActive);
      const sess = matching[0];
      let pos: number | null = null;
      if (sess?.cursor?.head) {
        try {
          const rel = Y.createRelativePositionFromJSON(sess.cursor.head);
          const abs = Y.createAbsolutePositionFromRelativePosition(rel, collabYDoc);
          if (abs && abs.type === activeCollabYText) {
            pos = Math.max(0, Math.min(abs.index, view.state.doc.length));
          }
        } catch {
          pos = null;
        }
      }
      if (pos === null) {
        if (!fallbackZero) return;
        pos = 0;
      }

      const sig = `${uid}:${tab}:${pos}`;
      if (!fallbackZero && lastFollowedSigRef.current === sig) return;
      lastFollowedSigRef.current = sig;
      try {
        view.dispatch({
          effects: EditorView.scrollIntoView(pos, { y: 'center' }),
        });
      } catch {}
    },
    [isCollabEditorReady, collabYDoc, activeCollabYText]
  );

  useEffect(() => {
    if (!isCollabEditorReady || remoteSessionsProp !== undefined) return;

    let throttleTimer: ReturnType<typeof setTimeout> | null = null;
    let lastDispatchedAt = 0;

    const flushSessions = () => {
      lastDispatchedAt = Date.now();
      const sessions = collabPresenceStore.getRemoteSessions();
      dispatchPresenceSnapshot(sessions);

      const activeFollowUid = followingUidRef.current;
      if (activeFollowUid) {
        const users = collabPresenceStore.getOnlineUsers();
        const followed = users.find((u) => u.uid === activeFollowUid);
        if (followed && followed.tab === activeTab) {
          scrollToSessionPosition(sessions, activeFollowUid, activeTab, false);
        }
      }
    };

    const unsub = collabPresenceStore.subscribeRemoteSessions(() => {
      const elapsed = Date.now() - lastDispatchedAt;
      if (elapsed >= PRESENCE_DISPATCH_THROTTLE_MS) {
        if (throttleTimer) {
          clearTimeout(throttleTimer);
          throttleTimer = null;
        }
        flushSessions();
      } else if (!throttleTimer) {
        throttleTimer = setTimeout(() => {
          throttleTimer = null;
          flushSessions();
        }, PRESENCE_DISPATCH_THROTTLE_MS - elapsed);
      }
    });

    return () => {
      unsub();
      if (throttleTimer) {
        clearTimeout(throttleTimer);
        throttleTimer = null;
      }
    };
  }, [
    isCollabEditorReady,
    remoteSessionsProp,
    activeTab,
    dispatchPresenceSnapshot,
    scrollToSessionPosition,
  ]);

  // Đăng ký hiệu ứng sáng nhẹ khi thành viên khác vừa chèn văn bản (~1 giây)
  const applyRemoteInsertFlashes = useCallback(
    (flashes: RemoteInsertFlash[]) => {
      const view = editorViewRef.current;
      if (!view || !isCollabEditorReady || !highlightInserts || flashes.length === 0) return;

      const fresh = flashes.filter((f) => {
        if (seenFlashIdsRef.current.has(f.id)) return false;
        if (useVfsEditor && f.fileId) {
          return f.fileId === activeVfsFileId;
        }
        return f.tab === activeTab;
      });
      if (fresh.length === 0) return;

      for (const f of fresh) {
        seenFlashIdsRef.current.add(f.id);
      }
      if (seenFlashIdsRef.current.size > 120) {
        const keep = Array.from(seenFlashIdsRef.current).slice(-60);
        seenFlashIdsRef.current = new Set(keep);
      }

      try {
        view.dispatch({
          effects: addInsertFlashesEffect.of(fresh),
        });
      } catch {
        return;
      }

      setTimeout(() => {
        const currentView = editorViewRef.current;
        if (!currentView) return;
        try {
          currentView.dispatch({
            effects: pruneExpiredFlashesEffect.of(Date.now()),
          });
        } catch {}
      }, 1100);
    },
    [activeTab, useVfsEditor, activeVfsFileId, isCollabEditorReady, highlightInserts]
  );

  useEffect(() => {
    if (remoteInsertFlashesProp && remoteInsertFlashesProp.length > 0) {
      applyRemoteInsertFlashes(remoteInsertFlashesProp);
    }
  }, [remoteInsertFlashesProp, applyRemoteInsertFlashes]);

  useEffect(() => {
    if (!isCollabEditorReady || !highlightInserts || remoteInsertFlashesProp !== undefined) return;
    return collabPresenceStore.subscribeInsertFlashes(() => {
      applyRemoteInsertFlashes(collabPresenceStore.getInsertFlashes());
    });
  }, [isCollabEditorReady, highlightInserts, remoteInsertFlashesProp, applyRemoteInsertFlashes]);

  // Chế độ Theo dõi (Follow mode) & Chuyển đến vị trí của thành viên
  useEffect(() => {
    const activeFollowUid = followingUid || followingUser?.uid || null;
    if (!activeFollowUid) {
      lastFollowedSigRef.current = null;
    }

    if (!isCollabEditorReady) return;
    const sessions = remoteSessionsProp ?? collabPresenceStore.getRemoteSessions();

    if (jumpTarget && jumpTarget.tab === activeTab && jumpTarget.nonce !== lastJumpNonceRef.current) {
      lastJumpNonceRef.current = jumpTarget.nonce;
      scrollToSessionPosition(sessions, jumpTarget.uid, activeTab, true);
      return;
    }

    if (activeFollowUid) {
      const targetUser =
        followingUser ??
        collabPresenceStore.getOnlineUsers().find((u) => u.uid === activeFollowUid) ??
        null;
      if (targetUser && targetUser.tab === activeTab) {
        scrollToSessionPosition(sessions, activeFollowUid, activeTab, false);
      }
    }
  }, [
    followingUid,
    followingUser,
    jumpTarget,
    remoteSessionsProp,
    activeTab,
    isCollabEditorReady,
    scrollToSessionPosition,
  ]);

  useEffect(() => {
    return () => {
      if (cursorFlashTimerRef.current) {
        clearTimeout(cursorFlashTimerRef.current);
        cursorFlashTimerRef.current = null;
      }
    };
  }, []);

  const applyCursorJump = useCallback(
    (
      view: EditorView,
      line: number,
      col?: number,
      options?: { selectOpeningTag?: boolean; flashLine?: boolean }
    ) => {
      try {
        const safeLine = Math.max(1, Math.min(line, view.state.doc.lines));
        const docLine = view.state.doc.line(safeLine);
        const safeCol = Math.max(1, col ?? 1);
        const pos = Math.min(docLine.from + (safeCol - 1), docLine.to);

        let headPos = pos;
        if (options?.selectOpeningTag) {
          const docText = view.state.doc.toString();
          if (docText.charCodeAt(pos) === 60 /* '<' */) {
            let quote = 0;
            let p = pos + 1;
            const limit = Math.min(docText.length, pos + 4096);
            while (p < limit) {
              const ch = docText.charCodeAt(p);
              if (quote) {
                if (ch === quote) quote = 0;
              } else if (ch === 34 /* '"' */ || ch === 39 /* "'" */) {
                quote = ch;
              } else if (ch === 62 /* '>' */) {
                headPos = p + 1;
                break;
              }
              p++;
            }
          }
        }

        const effects: any[] = [EditorView.scrollIntoView(pos, { y: 'center' })];
        if (options?.flashLine) {
          effects.push(jumpHighlightExt.setLinesEffect.of([{ fromLine: safeLine, toLine: safeLine }]));
          if (cursorFlashTimerRef.current) {
            clearTimeout(cursorFlashTimerRef.current);
          }
          cursorFlashTimerRef.current = setTimeout(() => {
            cursorFlashTimerRef.current = null;
            if (editorViewRef.current === view) {
              try {
                view.dispatch({ effects: jumpHighlightExt.setLinesEffect.of([]) });
              } catch {}
            }
          }, 1400);
        }

        view.dispatch({
          selection: { anchor: pos, head: headPos },
          effects,
        });
        view.focus();
      } catch {
        // Bỏ qua nếu tài liệu vừa thay đổi
      }
    },
    [jumpHighlightExt]
  );

  // Nhảy tới đúng tab/tệp, dòng và cột khi người dùng bấm vào thông báo lỗi / vấn đề / Cây DOM
  useEffect(() => {
    if (!cursorJumpTarget) return;
    if (useVfsEditor) {
      if (cursorJumpTarget.filePath && cursorJumpTarget.filePath !== activeVfsPath) return;
    } else if (cursorJumpTarget.tab !== activeTab) {
      return;
    }
    if (cursorJumpTarget.nonce === lastCursorJumpNonceRef.current) return;
    if (isCollabMode && !isCollabEditorReady) return;

    const view = editorViewRef.current;
    if (!view) return;

    lastCursorJumpNonceRef.current = cursorJumpTarget.nonce;
    const rafId = requestAnimationFrame(() => {
      if (editorViewRef.current === view) {
        applyCursorJump(view, cursorJumpTarget.line, cursorJumpTarget.col, {
          selectOpeningTag: cursorJumpTarget.selectOpeningTag,
          flashLine: cursorJumpTarget.flashLine,
        });
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [cursorJumpTarget, activeTab, useVfsEditor, activeVfsPath, isCollabMode, isCollabEditorReady, applyCursorJump]);

  // Làm nổi bật ngắn hạn các dòng được đánh dấu
  useEffect(() => {
    if (!appliedHighlightTarget) return;
    if (appliedHighlightTarget.tab !== activeTab) return;
    if (appliedHighlightTarget.nonce === lastAppliedHighlightNonceRef.current) return;
    if (isCollabMode && !isCollabEditorReady) return;

    const view = editorViewRef.current;
    if (!view) return;

    lastAppliedHighlightNonceRef.current = appliedHighlightTarget.nonce;
    let clearTimer: ReturnType<typeof setTimeout> | null = null;
    const rafId = requestAnimationFrame(() => {
      if (editorViewRef.current !== view) return;
      try {
        view.dispatch({
          effects: jumpHighlightExt.setLinesEffect.of(appliedHighlightTarget.ranges),
        });
        clearTimer = setTimeout(() => {
          if (editorViewRef.current === view) {
            try {
              view.dispatch({
                effects: jumpHighlightExt.setLinesEffect.of([]),
              });
            } catch {}
          }
        }, 2300);
      } catch {}
    });
    return () => {
      cancelAnimationFrame(rafId);
      if (clearTimer) clearTimeout(clearTimer);
    };
  }, [
    appliedHighlightTarget,
    activeTab,
    isCollabMode,
    isCollabEditorReady,
    jumpHighlightExt,
  ]);

  const handleEditorCreated = useCallback(
    (view: EditorView) => {
      editorViewRef.current = view;
      if (isCollabEditorReady && activeCollabYText) {
        try {
          const yStr = activeCollabYText.toString();
          const currentStr = view.state.doc.toString();
          if (currentStr !== yStr) {
            const syncConf = view.state.facet(ySyncFacet);
            view.dispatch({
              changes: { from: 0, to: view.state.doc.length, insert: yStr },
              annotations: [ySyncAnnotation.of(syncConf)],
            });
          }
        } catch {
          // Bỏ qua nếu ySync chưa sẵn sàng
        }
      }
      if (isCollabEditorReady) {
        try {
          view.dispatch({
            effects: updatePresenceStateEffect.of({
              remoteSessions: remoteSessionsProp ?? collabPresenceStore.getRemoteSessions(),
              activeTab,
              ydoc: collabYDoc,
              ytext: activeCollabYText,
              highlightInserts,
              hideRemoteCursors,
              lineComments,
            }),
          });
        } catch {}
      }
      if (
        cursorJumpTarget &&
        cursorJumpTarget.nonce !== lastCursorJumpNonceRef.current &&
        (useVfsEditor
          ? !cursorJumpTarget.filePath || cursorJumpTarget.filePath === activeVfsPath
          : cursorJumpTarget.tab === activeTab)
      ) {
        lastCursorJumpNonceRef.current = cursorJumpTarget.nonce;
        requestAnimationFrame(() => {
          if (editorViewRef.current === view) {
            applyCursorJump(view, cursorJumpTarget.line, cursorJumpTarget.col, {
              selectOpeningTag: cursorJumpTarget.selectOpeningTag,
              flashLine: cursorJumpTarget.flashLine,
            });
          }
        });
      } else if (
        autoFocusDesktop &&
        activeTab === 'html' &&
        !hasDesktopFocusedRef.current &&
        !isReadOnly &&
        !isTouch &&
        !isMobile &&
        typeof window !== 'undefined' &&
        window.innerWidth >= 768
      ) {
        hasDesktopFocusedRef.current = true;
        requestAnimationFrame(() => {
          if (editorViewRef.current === view && !document.querySelector('[role="dialog"]')) {
            view.focus();
          }
        });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isCollabEditorReady, activeTab, useVfsEditor, activeVfsPath, collabYDoc, activeCollabYText, cursorJumpTarget, applyCursorJump, autoFocusDesktop, isReadOnly, isTouch, isMobile]
  );

  const handleEditorDestroyed = useCallback((destroyedView: EditorView) => {
    if (editorViewRef.current === destroyedView) {
      editorViewRef.current = null;
    }
  }, []);

  // Current code and change handler (VFS / personal mode + stats)
  const currentCode = useMemo(() => {
    if (useVfsEditor) {
      return activeVfsNode?.content ?? '';
    }
    switch (activeTab) {
      case 'css':
        return cssCode;
      case 'js':
        return jsCode;
      case 'html':
      default:
        return htmlCode;
    }
  }, [useVfsEditor, activeVfsNode, activeTab, htmlCode, cssCode, jsCode]);

  const isCollabModeRef = useRef(isCollabMode);
  isCollabModeRef.current = isCollabMode;
  const useVfsEditorRef = useRef(useVfsEditor);
  useVfsEditorRef.current = useVfsEditor;
  const activeVfsFileIdRef = useRef(activeVfsFileId);
  activeVfsFileIdRef.current = activeVfsFileId;
  const onVfsCodeChangeRef = useRef(onVfsCodeChange);
  onVfsCodeChangeRef.current = onVfsCodeChange;
  const onHtmlChangeRef = useRef(onHtmlChange);
  onHtmlChangeRef.current = onHtmlChange;
  const onCssChangeRef = useRef(onCssChange);
  onCssChangeRef.current = onCssChange;
  const onJsChangeRef = useRef(onJsChange);
  onJsChangeRef.current = onJsChange;

  const handleCodeChange = useCallback((val: string) => {
    if (isReadOnlyRef.current || isCollabModeRef.current) return;
    if (useVfsEditorRef.current && activeVfsFileIdRef.current && onVfsCodeChangeRef.current) {
      onVfsCodeChangeRef.current(activeVfsFileIdRef.current, val);
      return;
    }
    switch (activeTabRef.current) {
      case 'css':
        onCssChangeRef.current(val);
        break;
      case 'js':
        onJsChangeRef.current(val);
        break;
      case 'html':
      default:
        onHtmlChangeRef.current(val);
        break;
    }
  }, []);

  // Danh sách bình luận cho tab hiện tại, neo lại dòng theo Yjs RelativePosition (không phụ thuộc state code từng phím)
  const resolvedTabComments: ResolvedLineCommentItem[] = useMemo(() => {
    if (!isCollabMode || !lineComments || lineComments.length === 0) return [];
    const view = editorViewRef.current;
    const filtered = lineComments.filter((c) => c.tab === activeTab);
    if (!view || !commentPopover) {
      return filtered.map((c) => ({ comment: c, resolvedLine: c.lineNumber || 1 }));
    }
    return filtered.map((c) => ({
      comment: c,
      resolvedLine: resolveCommentLineNumber(c, view.state.doc, collabYDoc, activeCollabYText),
    }));
  }, [isCollabMode, lineComments, activeTab, collabYDoc, activeCollabYText, commentPopover]);

  const openCommentCount = useMemo(
    () => resolvedTabComments.filter((item) => !item.comment.resolved).length,
    [resolvedTabComments]
  );

  const handleOpenHeaderComments = useCallback(() => {
    const view = editorViewRef.current;
    let targetLine = 1;
    if (view) {
      try {
        const pos = view.state.selection.main.head;
        targetLine = view.state.doc.lineAt(pos).number;
      } catch {}
    } else if (resolvedTabComments.length > 0) {
      targetLine = resolvedTabComments[0].resolvedLine;
    }
    setCommentPopover((prev) => (prev ? null : { lineNumber: targetLine, anchorY: null }));
  }, [resolvedTabComments]);

  const handleSelectCommentLine = useCallback((lineNum: number) => {
    setCommentPopover((prev) => ({ lineNumber: lineNum, anchorY: prev?.anchorY ?? null }));
    const view = editorViewRef.current;
    if (!view) return;
    try {
      const safeLine = Math.max(1, Math.min(lineNum, view.state.doc.lines));
      const line = view.state.doc.line(safeLine);
      view.dispatch({
        effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
      });
    } catch {}
  }, []);

  const handleCreateLineComment = useCallback(
    async (lineNumber: number, text: string) => {
      if (!onAddLineComment) return;
      let relPosJson: string | null = null;
      const view = editorViewRef.current;
      if (view && activeCollabYText) {
        try {
          const safeLine = Math.max(1, Math.min(lineNumber, view.state.doc.lines));
          const line = view.state.doc.line(safeLine);
          const relPos = Y.createRelativePositionFromTypeIndex(activeCollabYText, line.from);
          relPosJson = JSON.stringify(Y.relativePositionToJSON(relPos));
        } catch {}
      }
      await onAddLineComment(activeTab, lineNumber, relPosJson, text);
    },
    [onAddLineComment, activeCollabYText, activeTab]
  );

  // Quick-insert & Undo/Redo actions for touch accessory bar (preserves focus / keyboard)
  const handleQuickInsert = useCallback(
    (snippet: string, backOffset = 0) => {
      if (isReadOnly) return;
      const view = editorViewRef.current;
      if (!view) return;
      const { from, to } = view.state.selection.main;
      const nextCursor = from + snippet.length - backOffset;
      view.dispatch({
        changes: { from, to, insert: snippet },
        selection: { anchor: nextCursor, head: nextCursor },
        scrollIntoView: true,
      });
      view.focus();
    },
    [isReadOnly]
  );

  const handleEditorUndo = useCallback(() => {
    if (isReadOnly) return;
    if (onInterceptUndoRef.current?.()) {
      editorViewRef.current?.focus();
      return;
    }
    if (isCollabEditorReady && activeCollabUndoManager) {
      activeCollabUndoManager.undo();
      editorViewRef.current?.focus();
      return;
    }
    const view = editorViewRef.current;
    if (!view) return;
    const bindings = view.state.facet(keymap).flat();
    const undoBinding = bindings.find((b) => b.key === 'Mod-z' && typeof b.run === 'function');
    undoBinding?.run?.(view);
    view.focus();
  }, [isReadOnly, isCollabEditorReady, activeCollabUndoManager]);

  const handleEditorRedo = useCallback(() => {
    if (isReadOnly) return;
    if (isCollabEditorReady && activeCollabUndoManager) {
      activeCollabUndoManager.redo();
      editorViewRef.current?.focus();
      return;
    }
    const view = editorViewRef.current;
    if (!view) return;
    const bindings = view.state.facet(keymap).flat();
    const redoBinding = bindings.find(
      (b) => (b.key === 'Mod-y' || b.key === 'Mod-Shift-z') && typeof b.run === 'function'
    );
    if (redoBinding?.run) {
      redoBinding.run(view);
    } else {
      const modZ = bindings.find((b) => b.key === 'Mod-z' && typeof b.shift === 'function');
      modZ?.shift?.(view);
    }
    view.focus();
  }, [isReadOnly, isCollabEditorReady, activeCollabUndoManager]);

  const quickCodingSymbols = useMemo(() => {
    if (activeTab === 'html') {
      return [
        { label: '<>', insert: '<>', back: 1, aria: 'Chèn cặp dấu ngoặc nhọn' },
        { label: '</>', insert: '</>', back: 0, aria: 'Chèn thẻ đóng' },
        { label: '""', insert: '""', back: 1, aria: 'Chèn dấu ngoặc kép' },
        { label: '=', insert: '=', back: 0, aria: 'Chèn dấu bằng' },
        { label: '/', insert: '/', back: 0, aria: 'Chèn dấu gạch chéo' },
        { label: '<', insert: '<', back: 0, aria: 'Chèn dấu nhỏ hơn' },
        { label: '>', insert: '>', back: 0, aria: 'Chèn dấu lớn hơn' },
        { label: '{}', insert: '{}', back: 1, aria: 'Chèn ngoặc nhọn' },
        { label: '()', insert: '()', back: 1, aria: 'Chèn ngoặc đơn' },
        { label: ';', insert: ';', back: 0, aria: 'Chèn dấu chấm phẩy' },
        { label: ':', insert: ':', back: 0, aria: 'Chèn dấu hai chấm' },
      ];
    }
    if (activeTab === 'css') {
      return [
        { label: '{}', insert: '{}', back: 1, aria: 'Chèn cặp ngoặc nhọn' },
        { label: ':', insert: ': ', back: 0, aria: 'Chèn dấu hai chấm' },
        { label: ';', insert: ';', back: 0, aria: 'Chèn dấu chấm phẩy' },
        { label: '#', insert: '#', back: 0, aria: 'Chèn dấu thăng' },
        { label: '.', insert: '.', back: 0, aria: 'Chèn dấu chấm' },
        { label: '()', insert: '()', back: 1, aria: 'Chèn ngoặc đơn' },
        { label: '""', insert: '""', back: 1, aria: 'Chèn ngoặc kép' },
        { label: '-', insert: '-', back: 0, aria: 'Chèn dấu gạch nối' },
        { label: 'px', insert: 'px', back: 0, aria: 'Chèn đơn vị px' },
        { label: '%', insert: '%', back: 0, aria: 'Chèn phần trăm' },
      ];
    }
    return [
      { label: '()', insert: '()', back: 1, aria: 'Chèn ngoặc đơn' },
      { label: '{}', insert: '{}', back: 1, aria: 'Chèn ngoặc nhọn' },
      { label: '=>', insert: ' => ', back: 0, aria: 'Chèn mũi tên hàm' },
      { label: ';', insert: ';', back: 0, aria: 'Chèn dấu chấm phẩy' },
      { label: '""', insert: '""', back: 1, aria: 'Chèn ngoặc kép' },
      { label: "''", insert: "''", back: 1, aria: 'Chèn ngoặc đơn nháy' },
      { label: '``', insert: '``', back: 1, aria: 'Chèn dấu backtick' },
      { label: '[]', insert: '[]', back: 1, aria: 'Chèn ngoặc vuông' },
      { label: '=', insert: ' = ', back: 0, aria: 'Chèn dấu bằng' },
      { label: '.', insert: '.', back: 0, aria: 'Chèn dấu chấm' },
    ];
  }, [activeTab]);

  if (treeOnlyMode && vfsState) {
    return (
      <div className="flex flex-col h-full w-full overflow-hidden select-none bg-transparent text-primary">
        <FileExplorer
          nodes={vfsState.nodes}
          activeFileId={activeMediaNodeId || vfsState.activeFileId}
          expandedFolderIds={vfsState.expandedFolderIds}
          isReadOnly={isReadOnly}
          isCollabVirtualMode={!useVfsEditor}
          activeCollabTab={activeTab}
          onSelectCollabTab={(t) => {
            onTabChange(t);
          }}
          onSelectFile={(fid) => {
            onVfsSelectFile?.(fid);
          }}
          onToggleFolder={(fid) => onVfsToggleFolder?.(fid)}
          onCreateNode={(pid, type, name) =>
            onVfsCreateNode ? onVfsCreateNode(pid, type, name) : { ok: false }
          }
          onRenameNode={(nid, name) =>
            onVfsRenameNode ? onVfsRenameNode(nid, name) : { ok: false }
          }
          onMoveNode={(nid, targetPid) =>
            onVfsMoveNode ? onVfsMoveNode(nid, targetPid) : { ok: false }
          }
          onDeleteNode={(nid) => onVfsDeleteNode?.(nid)}
          onDeleteNodes={(nids) => onVfsDeleteNodes?.(nids)}
          onImportFiles={onVfsImportFiles}
          onResetSample={() => onVfsResetSample?.()}
          onExportZip={() => onVfsExportZip?.()}
          onDuplicateNode={onVfsDuplicateNode}
          onOpenZipImport={onVfsOpenZipImport}
          getReferenceCount={getVfsReferenceCount}
          issueCountsByFileId={issueCountsByFileId}
          missingLocalAssetIds={missingLocalAssetIds}
          projectId={projectScopeId}
          onQuickInsertMedia={onQuickInsertMedia}
          onOpenInsertMediaModal={onOpenInsertMediaModal}
          onCopyMediaPath={onCopyMediaPath}
          isCollabMode={isCollabMode}
          currentUserId={currentUserId}
          canUseCloudStorage={canUseCloudStorage}
          onNoticeToast={onNoticeToast}
          onCollapse={() => onToggleExplorer?.()}
          isExportingZip={isExportingZip}
          className="border-r-0"
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full w-full overflow-hidden select-none bg-transparent text-primary">
      {/* Editor Top Bar (Explorer Toggle + Tabs) */}
      <div className="h-11 px-2 flex items-center justify-between gap-1.5 border-b border-subtle bg-elevated text-xs">
        {/* Toggle File Explorer button */}
        {onToggleExplorer && (
          <button
            type="button"
            onClick={onToggleExplorer}
            aria-pressed={isExplorerOpen}
            aria-label={isExplorerOpen ? 'Ẩn cây thư mục' : 'Mở cây thư mục'}
            title={isTouch ? undefined : `${isExplorerOpen ? 'Ẩn cây thư mục' : 'Mở cây thư mục'} (Ctrl+B)`}
            className={`touch-target-h flex items-center gap-1.5 px-2.5 py-1.5 rounded-[var(--radius-sm)] text-xs font-medium border transition-colors cursor-pointer flex-shrink-0 ${
              isExplorerOpen
                ? 'bg-accent-soft text-accent border-[var(--accent-base)]/40'
                : 'bg-panel border-default text-primary hover:border-[var(--accent-base)] hover:bg-[var(--border-subtle)]'
            }`}
          >
            {isExplorerOpen ? (
              <FolderTree className="w-3.5 h-3.5 flex-shrink-0" strokeWidth={1.75} />
            ) : (
              <PanelLeftOpen className="w-3.5 h-3.5 flex-shrink-0 text-accent" strokeWidth={1.75} />
            )}
            <span className="hidden sm:inline">{isExplorerOpen ? 'Tệp' : 'Mở tệp'}</span>
          </button>
        )}

        {/* Tabs: VFS Open Files OR HTML/CSS/JS */}
        <div className="flex flex-1 items-center touch-gap gap-1 min-w-0 overflow-x-auto no-scrollbar">
          {useVfsEditor && vfsState ? (
            <>
              {vfsState.openFileIds.map((fileId) => {
                const fileNode = vfsState.nodes[fileId];
                if (!fileNode || fileNode.type !== 'file') return null;
                const filePath = getNodePath(vfsState.nodes, fileId);
                const fileLang = getFileLanguageFromName(fileNode.name);
                const isActive = vfsState.activeFileId === fileId;
                const dotColorClass =
                  fileLang === 'css'
                    ? 'bg-info'
                    : fileLang === 'js'
                    ? 'bg-warning'
                    : fileLang === 'json'
                    ? 'bg-success'
                    : fileLang === 'html'
                    ? 'bg-accent'
                    : 'bg-muted';
                return (
                  <div
                    key={fileId}
                    className={`flex items-center group/tab rounded-[var(--radius-sm)] transition-all flex-shrink-0 ${
                      isActive
                        ? 'bg-accent-soft border border-[var(--accent-base)]/40 shadow-xs'
                        : 'hover:bg-[var(--border-subtle)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onVfsSelectFile?.(fileId)}
                      title={filePath}
                      className={`touch-target-h flex items-center gap-1.5 pl-2.5 pr-2 py-1.5 rounded-[var(--radius-sm)] text-xs font-medium transition-all cursor-pointer whitespace-nowrap ${
                        isActive ? 'text-accent font-semibold pr-1' : 'text-secondary hover:text-primary'
                      }`}
                    >
                      <span className={`w-2 h-2 rounded-full flex-shrink-0 ${dotColorClass}`} />
                      <span className="max-w-[140px] truncate">{fileNode.name}</span>
                    </button>
                    {vfsState.openFileIds.length > 1 && onVfsCloseOpenFile && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onVfsCloseOpenFile(fileId);
                        }}
                        className={`touch-target-h flex items-center justify-center px-1.5 sm:px-1 mr-0.5 rounded text-muted hover:text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)] transition-colors cursor-pointer ${
                          isActive ? 'opacity-80 hover:opacity-100' : 'hidden sm:group-hover/tab:flex opacity-60 hover:opacity-100'
                        }`}
                        title={`Đóng tab ${fileNode.name}`}
                        aria-label={`Đóng tab ${fileNode.name}`}
                      >
                        <X className="w-3 h-3" strokeWidth={1.5} />
                      </button>
                    )}
                  </div>
                );
              })}
            </>
          ) : (
            <>
              {/* HTML Tab */}
              <button
                type="button"
                onClick={() => onTabChange('html')}
                className={`touch-target-h flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius-sm)] text-xs font-semibold transition-all cursor-pointer whitespace-nowrap flex-shrink-0 ${
                  activeTab === 'html'
                    ? 'bg-accent-soft text-accent border border-[var(--accent-base)]/40 shadow-xs'
                    : 'text-secondary hover:text-primary hover:bg-[var(--border-subtle)]'
                }`}
              >
                <span className="w-2 h-2 rounded-full bg-accent flex-shrink-0" />
                <span>HTML</span>
                <TabPresencePills tab="html" currentUserId={currentUserId} isCollabMode={isCollabMode} />
              </button>

              {/* CSS Tab (if enabled) */}
              {enabledLanguages.includes('css') && (
                <div
                  className={`flex items-center group/tab rounded-[var(--radius-sm)] transition-colors flex-shrink-0 ${
                    activeTab === 'css'
                      ? 'bg-accent-soft border border-[var(--accent-base)]/40 shadow-xs'
                      : 'hover:bg-[var(--border-subtle)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onTabChange('css')}
                    className={`touch-target-h flex items-center gap-1.5 pl-3 pr-2.5 py-1.5 rounded-[var(--radius-sm)] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      activeTab === 'css' ? 'text-accent pr-1.5' : 'text-secondary hover:text-primary'
                    }`}
                  >
                    <span className="w-2 h-2 rounded-full bg-[var(--accent-2)] flex-shrink-0" />
                    <span>CSS</span>
                    <TabPresencePills tab="css" currentUserId={currentUserId} isCollabMode={isCollabMode} />
                  </button>
                  {onRemoveLanguage && allowTabCustomize && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveLanguage('css');
                      }}
                      className={`touch-target-h flex items-center justify-center px-1.5 sm:px-1 mr-0.5 rounded text-muted hover:text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)] transition-colors cursor-pointer ${
                        activeTab === 'css' ? 'opacity-80 hover:opacity-100' : 'hidden sm:group-hover/tab:flex opacity-60 hover:opacity-100'
                      }`}
                      title="Ẩn tab CSS"
                      aria-label="Ẩn tab CSS"
                    >
                      <X className="w-3 h-3" strokeWidth={1.5} />
                    </button>
                  )}
                </div>
              )}

              {/* JS Tab (if enabled) */}
              {enabledLanguages.includes('js') && (
                <div
                  className={`flex items-center group/tab rounded-[var(--radius-sm)] transition-colors flex-shrink-0 ${
                    activeTab === 'js'
                      ? 'bg-accent-soft border border-[var(--accent-base)]/40 shadow-xs'
                      : 'hover:bg-[var(--border-subtle)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onTabChange('js')}
                    className={`touch-target-h flex items-center gap-1.5 pl-3 pr-2.5 py-1.5 rounded-[var(--radius-sm)] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      activeTab === 'js' ? 'text-accent pr-1.5' : 'text-secondary hover:text-primary'
                    }`}
                  >
                    <span className="w-2 h-2 rounded-full bg-accent flex-shrink-0" />
                    <span>JS</span>
                    <TabPresencePills tab="js" currentUserId={currentUserId} isCollabMode={isCollabMode} />
                  </button>
                  {onRemoveLanguage && allowTabCustomize && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveLanguage('js');
                      }}
                      className={`touch-target-h flex items-center justify-center px-1.5 sm:px-1 mr-0.5 rounded text-muted hover:text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)] transition-colors cursor-pointer ${
                        activeTab === 'js' ? 'opacity-80 hover:opacity-100' : 'hidden sm:group-hover/tab:flex opacity-60 hover:opacity-100'
                      }`}
                      title="Ẩn tab JavaScript"
                      aria-label="Ẩn tab JavaScript"
                    >
                      <X className="w-3 h-3" strokeWidth={1.5} />
                    </button>
                  )}
                </div>
              )}

              {/* Add hidden/available language button (+) */}
              {allowTabCustomize && onAddLanguage && (
                <div className="relative flex-shrink-0">
                  <button
                    ref={addButtonRef}
                    type="button"
                    disabled={hiddenLanguages.length === 0}
                    onClick={() => {
                      if (hiddenLanguages.length === 0) return;
                      setShowAddMenu((prev) => !prev);
                    }}
                    onKeyDown={(e) => {
                      if (hiddenLanguages.length === 0) return;
                      if (e.key === 'ArrowDown' && !showAddMenu) {
                        e.preventDefault();
                        setShowAddMenu(true);
                      }
                    }}
                    className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:w-7 sm:h-7 flex items-center justify-center rounded-[var(--radius-sm)] text-muted hover:text-primary hover:bg-[var(--border-subtle)] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-muted transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-[var(--accent-base)] focus-visible:outline-none"
                    title={
                      hiddenLanguages.length === 0
                        ? 'Đã hiển thị tất cả tab'
                        : isTouch
                        ? undefined
                        : 'Thêm tab bị ẩn'
                    }
                    aria-label="Thêm tab"
                    aria-haspopup="menu"
                    aria-expanded={showAddMenu && hiddenLanguages.length > 0}
                  >
                    <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </button>

                  <Dropdown
                    isOpen={showAddMenu && hiddenLanguages.length > 0}
                    onClose={() => setShowAddMenu(false)}
                    triggerRef={addButtonRef}
                    title="Thêm tab"
                    ariaLabel="Danh sách tab có thể mở lại"
                    items={addMenuItems}
                    minWidth={184}
                  />
                </div>
              )}
            </>
          )}

          {isReadOnly && (
            <div className="flex items-center gap-1 ml-2 px-2 py-0.5 rounded-[var(--radius-xs)] text-[11px] bg-warning-soft text-warning border border-warning/40 font-medium whitespace-nowrap flex-shrink-0">
              <Lock className="w-3 h-3" />
              <span>{readOnlyBadgeText}</span>
            </div>
          )}
        </div>

        {/* Tab Actions & Stats */}
        <div className="editor-tab-actions-mobile-collapse flex items-center touch-gap gap-2 flex-shrink-0">
          {isCollabMode && onAddLineComment && (
            <button
              type="button"
              onClick={handleOpenHeaderComments}
              aria-expanded={Boolean(commentPopover)}
              aria-label={`Bình luận theo dòng (${openCommentCount} chưa xử lý)`}
              title={isTouch ? undefined : 'Nhấp vào số dòng ở lề trái hoặc bấm nút này để xem / thêm bình luận'}
              className={`touch-target-h flex items-center gap-1 px-2 py-1 rounded-[var(--radius-xs)] text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap focus-visible:ring-2 focus-visible:ring-[var(--accent-base)] focus-visible:outline-none ${
                commentPopover
                  ? 'bg-accent text-accent-on'
                  : openCommentCount > 0
                  ? 'bg-accent-soft text-accent border border-[var(--accent-base)]/30'
                  : 'text-secondary hover:text-primary hover:bg-[var(--border-subtle)]'
              }`}
            >
              <MessageSquare className="w-3 h-3" />
              <span className="hidden sm:inline">Bình luận</span>
              {resolvedTabComments.length > 0 && (
                <span className="font-mono text-[11px] tabular-nums">
                  ({openCommentCount > 0 ? openCommentCount : resolvedTabComments.length})
                </span>
              )}
            </button>
          )}

          {useVfsEditor && !isReadOnly && onToggleAutoLink && (
            <button
              type="button"
              onClick={onToggleAutoLink}
              aria-pressed={autoLink}
              title={
                autoLink
                  ? 'Đang bật: tự nhúng style.css và script.js nếu HTML chưa có thẻ link/script'
                  : 'Đang tắt: chỉ nạp các tệp được liên kết rõ ràng trong HTML'
              }
              className={`hidden md:flex touch-target-h items-center gap-1 px-2 py-1 rounded-[var(--radius-xs)] text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap border ${
                autoLink
                  ? 'bg-accent-soft text-accent border-[var(--accent-base)]/40'
                  : 'bg-panel text-muted border-default hover:text-primary'
              }`}
            >
              <Link2 className="w-3 h-3 flex-shrink-0" />
              <span className="hidden xl:inline">Tự nhúng CSS/JS</span>
              <span className="xl:hidden">Tự nhúng</span>
            </button>
          )}

          {useVfsEditor && !isReadOnly && onOpenInsertMediaModal && (
            <button
              type="button"
              onClick={() => onOpenInsertMediaModal()}
              className="touch-target-h flex items-center gap-1 px-2 py-1 rounded-[var(--radius-xs)] text-[11px] font-medium text-secondary hover:text-primary hover:bg-[var(--border-subtle)] transition-colors cursor-pointer whitespace-nowrap"
              title={isTouch ? undefined : 'Chèn hình ảnh, GIF, âm thanh hoặc video'}
              aria-label="Chèn media"
            >
              <ImageIcon className="w-3.5 h-3.5 text-accent flex-shrink-0" strokeWidth={1.75} />
              <span className="hidden sm:inline">Chèn media</span>
            </button>
          )}

          {!isReadOnly && onFormatCode && !activeVfsFileForViewer && (
            <button
              type="button"
              onClick={onFormatCode}
              className="touch-target-h flex items-center gap-1 px-2 py-1 rounded-[var(--radius-xs)] text-[11px] font-medium text-secondary hover:text-primary hover:bg-[var(--border-subtle)] transition-colors cursor-pointer whitespace-nowrap"
              title={isTouch ? undefined : 'Định dạng thụt lề tab hiện tại'}
              aria-label="Định dạng mã nguồn"
            >
              <AlignLeft className="w-3 h-3" />
              <span className="hidden sm:inline">Định dạng</span>
            </button>
          )}

          <EditorStatsDisplay
            variant="desktop"
            isCollabEditorReady={isCollabEditorReady}
            yText={activeCollabYText}
            fallbackCode={currentCode}
          />

          {onToggleExpand && (
            <button
              type="button"
              onClick={onToggleExpand}
              aria-pressed={isExpanded}
              aria-label={isExpanded ? 'Thu nhỏ' : 'Phóng to khung code'}
              title={
                isTouch
                  ? undefined
                  : `${isExpanded ? 'Thu nhỏ' : 'Phóng to khung code'} (Ctrl+Alt+E)`
              }
              className={`hidden sm:inline-flex items-center justify-center min-w-[44px] min-h-[44px] lg:min-w-0 lg:min-h-0 lg:w-7 lg:h-7 rounded-[var(--radius-xs)] border transition-colors cursor-pointer flex-shrink-0 focus-visible:ring-2 focus-visible:ring-[var(--accent-base)] focus-visible:outline-none ${
                isExpanded
                  ? 'bg-accent-soft text-accent border-[var(--accent-base)]/40'
                  : 'text-secondary hover:text-primary hover:bg-[var(--border-subtle)] border-transparent'
              }`}
            >
              {isExpanded ? (
                <Minimize2 className="w-3.5 h-3.5" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
            </button>
          )}
        </div>
      </div>

      {/* Follow Mode Banner */}
      <FollowModeBanner
        isCollabMode={isCollabMode}
        followingUid={followingUid}
        followingUserProp={followingUser}
        onStopFollowing={onStopFollowing}
      />

      {/* Main Workspace: Collapsible File Explorer + CodeMirror */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative bg-transparent">
        {/* File Explorer Sidebar (Desktop inline, Mobile slide-over) */}
        {isExplorerOpen && vfsState && onToggleExplorer && (
          <>
            {isMobile && (
              <div
                className="md:hidden fixed inset-0 z-20 bg-overlay/50"
                onClick={onToggleExplorer}
                aria-hidden="true"
              />
            )}
            <div
              className={`${
                isMobile
                  ? 'fixed inset-y-0 left-0 z-30 w-64 max-w-[82vw] shadow-[var(--shadow-overlay)] pt-safe pb-safe'
                  : 'w-56 lg:w-64 flex-shrink-0 h-full'
              }`}
            >
              <FileExplorer
                nodes={vfsState.nodes}
                activeFileId={activeMediaNodeId || vfsState.activeFileId}
                expandedFolderIds={vfsState.expandedFolderIds}
                isReadOnly={isReadOnly}
                isCollabVirtualMode={!useVfsEditor}
                activeCollabTab={activeTab}
                onSelectCollabTab={(t) => {
                  onTabChange(t);
                  if (isMobile) onToggleExplorer();
                }}
                onSelectFile={(fid) => {
                  onVfsSelectFile?.(fid);
                  if (isMobile) onToggleExplorer();
                }}
                onToggleFolder={(fid) => onVfsToggleFolder?.(fid)}
                onCreateNode={(pid, type, name) =>
                  onVfsCreateNode ? onVfsCreateNode(pid, type, name) : { ok: false }
                }
                onRenameNode={(nid, name) =>
                  onVfsRenameNode ? onVfsRenameNode(nid, name) : { ok: false }
                }
                onMoveNode={(nid, targetPid) =>
                  onVfsMoveNode ? onVfsMoveNode(nid, targetPid) : { ok: false }
                }
                onDeleteNode={(nid) => onVfsDeleteNode?.(nid)}
                onDeleteNodes={(nids) => onVfsDeleteNodes?.(nids)}
                onImportFiles={onVfsImportFiles}
                onResetSample={() => onVfsResetSample?.()}
                onExportZip={() => onVfsExportZip?.()}
                onDuplicateNode={onVfsDuplicateNode}
                onOpenZipImport={onVfsOpenZipImport}
                getReferenceCount={getVfsReferenceCount}
                issueCountsByFileId={issueCountsByFileId}
                missingLocalAssetIds={missingLocalAssetIds}
                projectId={projectScopeId}
                onQuickInsertMedia={onQuickInsertMedia}
                onOpenInsertMediaModal={onOpenInsertMediaModal}
                onCopyMediaPath={onCopyMediaPath}
                isCollabMode={isCollabMode}
                currentUserId={currentUserId}
                canUseCloudStorage={canUseCloudStorage}
                onNoticeToast={onNoticeToast}
                onCollapse={onToggleExplorer}
                isExportingZip={isExportingZip}
              />
            </div>
          </>
        )}

        {/* CodeMirror Editor Area */}
        <div
          className={`flex-1 min-w-0 overflow-hidden relative bg-transparent flex flex-col ${
            isCollabEditorReady ? 'cm-collab-editor' : ''
          }`}
        >
          {isCollabMode && !isCollabEditorReady ? (
            <div
              role="status"
              aria-live="polite"
              className="h-full w-full flex flex-col bg-panel p-4 gap-3 overflow-hidden"
            >
              <div className="flex items-center gap-2 text-secondary text-xs font-medium pb-2 border-b border-subtle">
                <Loader2 className="w-4 h-4 animate-spin text-accent flex-shrink-0" />
                <span>Đang tải dự án...</span>
              </div>
              <div className="flex-1 flex gap-3 overflow-hidden animate-pulse">
                <div className="w-8 flex flex-col gap-2.5 pt-0.5 flex-shrink-0">
                  <div className="h-3 w-5 rounded bg-elevated" />
                  <div className="h-3 w-4 rounded bg-elevated" />
                  <div className="h-3 w-5 rounded bg-elevated" />
                  <div className="h-3 w-4 rounded bg-elevated" />
                  <div className="h-3 w-6 rounded bg-elevated" />
                  <div className="h-3 w-4 rounded bg-elevated" />
                  <div className="h-3 w-5 rounded bg-elevated" />
                  <div className="h-3 w-4 rounded bg-elevated" />
                </div>
                <div className="flex-1 flex flex-col gap-2.5 pt-0.5">
                  <div className="h-3 w-3/5 rounded bg-elevated" />
                  <div className="h-3 w-2/5 rounded bg-elevated" />
                  <div className="h-3 w-4/5 rounded bg-elevated" />
                  <div className="h-3 w-1/2 rounded bg-elevated" />
                  <div className="h-3 w-3/4 rounded bg-elevated" />
                  <div className="h-3 w-1/3 rounded bg-elevated" />
                  <div className="h-3 w-2/3 rounded bg-elevated" />
                  <div className="h-3 w-2/5 rounded bg-elevated" />
                </div>
              </div>
            </div>
          ) : useVfsEditor && !activeVfsNode ? (
            <div className="h-full w-full flex flex-col items-center justify-center p-6 text-center bg-panel gap-3">
              <FolderOpen className="w-10 h-10 text-muted" strokeWidth={1.5} />
              <div className="space-y-1 max-w-xs">
                <p className="text-sm font-semibold text-primary">Chưa chọn tệp nào</p>
                <p className="text-xs text-secondary">
                  Chọn một tệp từ cây thư mục bên trái hoặc khôi phục dự án mẫu để bắt đầu.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {!isExplorerOpen && onToggleExplorer && (
                  <button
                    type="button"
                    onClick={onToggleExplorer}
                    className="px-3 py-1.5 rounded-[var(--radius-sm)] bg-accent text-accent-on text-xs font-semibold cursor-pointer"
                  >
                    Mở cây thư mục
                  </button>
                )}
                {onVfsResetSample && (
                  <button
                    type="button"
                    onClick={onVfsResetSample}
                    className="px-3 py-1.5 rounded-[var(--radius-sm)] bg-elevated border border-default text-xs font-medium text-primary hover:bg-hover cursor-pointer"
                  >
                    Khôi phục dự án mẫu
                  </button>
                )}
              </div>
            </div>
          ) : activeVfsFileForViewer && activeVfsNode ? (
            <div className="h-full w-full flex flex-col items-center justify-center p-6 text-center bg-panel gap-2">
              <FolderOpen className="w-8 h-8 text-accent" strokeWidth={1.5} />
              <p className="text-sm font-semibold text-primary truncate max-w-full">
                {activeVfsNode.name}
              </p>
              <p className="text-xs text-secondary max-w-xs">
                Tệp media đang hiển thị ở khung xem trước bên phải. Hãy chọn tệp mã nguồn (HTML/CSS/JS) để chỉnh sửa code.
              </p>
            </div>
          ) : (
            <div
              className="flex-1 min-h-0 overflow-hidden relative"
              onDragOver={handleEditorDragOver}
              onDragLeave={handleEditorDragLeave}
              onDrop={handleEditorDrop}
            >
              {isMediaDragOverEditor && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-2 z-20 rounded-[var(--radius-md)] border-2 border-dashed border-accent bg-accent-soft/20 flex items-center justify-center"
                >
                  <span className="px-3 py-1.5 rounded-[var(--radius-sm)] bg-elevated border border-accent text-xs font-semibold text-accent shadow-[var(--shadow-sm)]">
                    Thả vào đây để chèn thẻ media tại vị trí con trỏ
                  </span>
                </div>
              )}
              {isCollabEditorReady ? (
                <CollabCodeMirrorSurface
                  key={editorKey}
                  yText={activeCollabYText}
                  theme={settings.mode === 'dark' ? 'dark' : 'light'}
                  extensions={activeExtensions}
                  readOnly={isReadOnly}
                  lineNumbers={settings.editorLineNumbers}
                  onCreateEditor={handleEditorCreated}
                  onDestroyEditor={handleEditorDestroyed}
                />
              ) : (
                <CodeMirror
                  key={editorKey}
                  value={currentCode}
                  height="100%"
                  theme={settings.mode === 'dark' ? 'dark' : 'light'}
                  extensions={activeExtensions}
                  onCreateEditor={handleEditorCreated}
                  onChange={handleCodeChange}
                  readOnly={isReadOnly}
                  editable={!isReadOnly}
                  basicSetup={{
                    lineNumbers: settings.editorLineNumbers,
                    highlightActiveLineGutter: true,
                    highlightSpecialChars: true,
                    history: true,
                    foldGutter: true,
                    drawSelection: true,
                    dropCursor: true,
                    allowMultipleSelections: true,
                    indentOnInput: true,
                    syntaxHighlighting: true,
                    bracketMatching: true,
                    closeBrackets: true,
                    autocompletion: true,
                    rectangularSelection: true,
                    crosshairCursor: true,
                    highlightActiveLine: true,
                    highlightSelectionMatches: true,
                    closeBracketsKeymap: true,
                    defaultKeymap: true,
                    searchKeymap: true,
                    historyKeymap: true,
                    foldKeymap: true,
                    completionKeymap: true,
                    lintKeymap: true,
                    tabSize: 2,
                  }}
                  className="h-full font-mono"
                />
              )}
            </div>
          )}
        </div>
      </div>

      {/* Touch / Mobile Quick-Coding Accessory Bar (keeps on-screen keyboard open) */}
      {(isTouch || isMobile) && !isReadOnly && (
        <div
          className="h-12 px-2 pb-safe border-t border-subtle bg-panel flex items-center gap-1.5 overflow-x-auto no-scrollbar flex-shrink-0"
          role="toolbar"
          aria-label="Thanh ký tự lập trình nhanh"
        >
          <button
            type="button"
            onPointerDown={(e) => e.preventDefault()}
            onClick={handleEditorUndo}
            aria-label="Hoàn tác"
            className="min-w-[44px] h-10 px-2 rounded-[var(--radius-sm)] bg-elevated border border-default text-secondary active:bg-accent-soft active:text-accent active:scale-[0.96] flex items-center justify-center flex-shrink-0 cursor-pointer"
          >
            <Undo2 className="w-4 h-4" strokeWidth={1.75} />
          </button>
          <button
            type="button"
            onPointerDown={(e) => e.preventDefault()}
            onClick={handleEditorRedo}
            aria-label="Làm lại"
            className="min-w-[44px] h-10 px-2 rounded-[var(--radius-sm)] bg-elevated border border-default text-secondary active:bg-accent-soft active:text-accent active:scale-[0.96] flex items-center justify-center flex-shrink-0 cursor-pointer"
          >
            <Redo2 className="w-4 h-4" strokeWidth={1.75} />
          </button>

          <div className="h-5 w-px bg-[var(--border-default)] mx-0.5 flex-shrink-0" />

          <button
            type="button"
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => handleQuickInsert('  ', 0)}
            aria-label="Thụt lề 2 dấu cách"
            className="min-w-[44px] h-10 px-2.5 rounded-[var(--radius-sm)] bg-elevated border border-default text-primary font-mono text-xs font-semibold active:bg-accent-soft active:text-accent active:scale-[0.96] flex items-center justify-center flex-shrink-0 cursor-pointer"
          >
            Tab
          </button>

          {quickCodingSymbols.map((sym) => (
            <button
              key={sym.label}
              type="button"
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => handleQuickInsert(sym.insert, sym.back)}
              aria-label={sym.aria}
              className="min-w-[44px] h-10 px-2.5 rounded-[var(--radius-sm)] bg-elevated border border-default text-accent font-mono text-sm font-bold active:bg-accent active:text-accent-on active:scale-[0.96] flex items-center justify-center flex-shrink-0 cursor-pointer"
            >
              {sym.label}
            </button>
          ))}
        </div>
      )}

      {/* Editor Footer */}
      <div className="editor-status-footer h-6 px-3 flex items-center justify-between border-t border-subtle bg-elevated text-[11px] font-mono text-muted overflow-hidden flex-shrink-0">
        <div className="flex items-center gap-2 min-w-0 truncate">
          <span>
            {useVfsEditor && activeVfsPath
              ? `Tệp: ${activeVfsPath}`
              : `Tab: ${activeTab.toUpperCase()}`}
          </span>
          <span className="hidden sm:inline">•</span>
          <span className="hidden sm:inline">Thụt lề: 2 spaces</span>
          <span>•</span>
          <span>{settings.editorFontSize}px</span>
          <EditorStatsDisplay
            variant="mobile"
            isCollabEditorReady={isCollabEditorReady}
            yText={activeCollabYText}
            fallbackCode={currentCode}
          />
          {isCollabMode && (
            <>
              <span className="hidden sm:inline">•</span>
              <span className="hidden sm:inline text-secondary">
                Nhấp số dòng để bình luận
              </span>
            </>
          )}
        </div>
        <div className="shortcut-hint flex items-center gap-2 flex-shrink-0">
          <span>Ctrl+S: {isCollabMode ? 'Đồng bộ & Nén' : 'Lưu'} • Ctrl+Enter: Chạy</span>
        </div>
      </div>

      {/* Line Comments Popover (Stage 4) */}
      {isCollabMode && commentPopover && onAddLineComment && onReplyLineComment && onToggleResolveLineComment && onDeleteLineComment && (
        <LineCommentsPopover
          isOpen={Boolean(commentPopover)}
          onClose={() => setCommentPopover(null)}
          activeTab={activeTab}
          selectedLine={commentPopover.lineNumber}
          anchorY={commentPopover.anchorY}
          allTabComments={resolvedTabComments}
          currentUserId={currentUserId}
          projectOwnerId={projectOwnerId}
          onSelectLine={handleSelectCommentLine}
          onAddComment={handleCreateLineComment}
          onReply={onReplyLineComment}
          onToggleResolve={onToggleResolveLineComment}
          onDelete={onDeleteLineComment}
        />
      )}
    </div>
  );
};

export const EditorPane = React.memo(EditorPaneInner);

