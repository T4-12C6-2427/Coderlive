import React, { Profiler, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  StepBack,
  StepForward,
  RotateCw,
  RotateCcw,
  Copy,
  Check,
  History,
  Eye,
  EyeOff,
  Code2,
  Loader2,
  AlertCircle,
  Clock,
  User as UserIcon,
  Users,
  RefreshCw,
  Zap,
  ClipboardPaste,
  Wand2,
  Layers,
  Move,
  BarChart3,
  Keyboard,
  SlidersHorizontal,
  Info,
} from 'lucide-react';
import { EditorTab } from '../../types';
import { useAuth } from '../../contexts/AuthContext';
import {
  EditOpKind,
  REPLAY_DEFAULT_IDLE_CAP_MS,
  REPLAY_DEFAULT_KEYFRAME_EVERY,
  REPLAY_DEFAULT_MAX_OP_SEC,
  REPLAY_DEFAULT_MIN_ANIMATED_CHARS,
  REPLAY_DEFAULT_SIMULATION_CPS,
  REPLAY_DEFAULT_SIMULATION_STYLE,
  REPLAY_MAX_MAX_OP_SEC,
  REPLAY_MAX_SIMULATION_CPS,
  REPLAY_MIN_MAX_OP_SEC,
  REPLAY_MIN_SIMULATION_CPS,
  REPLAY_PACE_PRESETS,
  ReplayFrame,
  Replayer,
  resolveOpKind,
  SimulationStyle,
  Timeline,
} from '../../lib/replay/timelineEngine';
import { extractUniqueTimelineAuthors } from '../../lib/replay/collabReplayLoader';
import {
  evaluatePresentationEligibility,
  hasForeignAuthorsInTimeline,
  hasSeenPresentationDefaultNotice,
  loadPresentationPreferenceState,
  markPresentationDefaultNoticeSeen,
  PresentationEligibilityInput,
  PresentationPreferenceState,
  resetPresentationPreference,
  resolveEffectivePresentationMode,
  savePresentationPreferenceState,
} from '../../lib/replay/presentationMode';
import {
  createInitialTabHysteresis,
  evaluateTabSwitchHysteresis,
  ReplayCameraMode,
  TabHysteresisState,
} from '../../lib/replay/replayCamera';
import {
  DEFAULT_REPLAY_VIEWING_PREFERENCES,
  loadReplayViewingPreferences,
  resetReplayViewingPreferences,
  saveReplayViewingPreferences,
} from '../../lib/replay/replayPreferences';
import { compilePreviewDocument } from '../../lib/codeCompiler';
import {
  ReplayCodeViewer,
  ReplayCodeViewerHandle,
  ReplayGutterMarkerLine,
} from './ReplayCodeViewer';

export const PLAYBACK_SPEEDS = [1, 2, 4, 8, 10] as const;
export type ReplaySpeed = (typeof PLAYBACK_SPEEDS)[number];

const UNCOMPRESSED_IDLE_CAP_MS = 60 * 60 * 1000;
const PREVIEW_THROTTLE_MS = 240;
const UI_CHROME_COMMIT_MIN_MS = 140;

export interface ReplayPresentationContext extends PresentationEligibilityInput {
  projectId: string;
  viewerDisplayName?: string | null;
}

export interface ReplayPlayerModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectTitle: string;
  timeline: Timeline | null;
  isLoading?: boolean;
  loadingMessage?: string;
  error?: string | null;
  isSessionOnly?: boolean;
  isTeamProject?: boolean;
  replayNote?: string | null;
  pendingConfirmChunks?: number | null;
  onConfirmLargeLoad?: () => void;
  onRefresh?: () => void;
  presentationContext?: ReplayPresentationContext | null;
}

function formatDurationMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

function formatSavedIdleShort(ms: number): string {
  const secs = Math.round(ms / 1000);
  if (secs < 60) return `${secs} giây`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return rem > 0 ? `${mins}p ${rem}s` : `${mins} phút`;
}

function computeLineColAtOffset(text: string, offset: number): { line: number; col: number } {
  const safeOffset = Math.max(0, Math.min(text.length, offset));
  let line = 1;
  let lastNewline = -1;
  for (let i = 0; i < safeOffset; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      lastNewline = i;
    }
  }
  return {
    line,
    col: safeOffset - lastNewline,
  };
}

const TAB_LABELS: Record<EditorTab, string> = {
  html: 'HTML',
  css: 'CSS',
  js: 'JS',
};

const KIND_LABELS: Record<Exclude<EditOpKind, 'type'>, string> = {
  paste: 'Đã dán',
  drop: 'Kéo thả',
  tool: 'Công cụ',
  bulk: 'Chèn nhanh',
};

const SIMULATION_STYLE_LABELS: Record<SimulationStyle, string> = {
  char: 'Tự nhiên',
  line: 'Từng dòng',
  instant: 'Tức thì',
};

const PACE_PRESET_ITEMS: ReadonlyArray<{
  key: keyof typeof REPLAY_PACE_PRESETS;
  label: string;
  cps: number;
}> = [
  { key: 'slow', label: 'Chậm', cps: REPLAY_PACE_PRESETS.slow },
  { key: 'natural', label: 'Tự nhiên', cps: REPLAY_PACE_PRESETS.natural },
  { key: 'fast', label: 'Nhanh', cps: REPLAY_PACE_PRESETS.fast },
];

const CAMERA_MODE_ITEMS: ReadonlyArray<{
  mode: ReplayCameraMode;
  label: string;
}> = [
  { mode: 'smooth', label: 'Mượt' },
  { mode: 'center', label: 'Bám sát' },
  { mode: 'off', label: 'Tắt' },
];

function renderKindIcon(kind: Exclude<EditOpKind, 'type'>) {
  switch (kind) {
    case 'paste':
      return <ClipboardPaste className="w-3 h-3 flex-shrink-0" />;
    case 'drop':
      return <Move className="w-3 h-3 flex-shrink-0" />;
    case 'tool':
      return <Wand2 className="w-3 h-3 flex-shrink-0" />;
    case 'bulk':
    default:
      return <Layers className="w-3 h-3 flex-shrink-0" />;
  }
}

export const ReplayPlayerModal: React.FC<ReplayPlayerModalProps> = ({
  isOpen,
  onClose,
  projectTitle,
  timeline,
  isLoading = false,
  loadingMessage = 'Đang tải lịch sử...',
  error = null,
  isSessionOnly = false,
  isTeamProject = false,
  replayNote = null,
  pendingConfirmChunks = null,
  onConfirmLargeLoad,
  onRefresh,
  presentationContext = null,
}) => {
  const { currentUser } = useAuth();
  const viewerPrefsKeyId = presentationContext?.viewerUserId || currentUser?.uid || 'guest';

  const [speed, setSpeed] = useState<ReplaySpeed>(1);
  const [compressIdle, setCompressIdle] = useState<boolean>(
    DEFAULT_REPLAY_VIEWING_PREFERENCES.compressIdle
  );
  const [simulationStyle, setSimulationStyle] = useState<SimulationStyle>(
    DEFAULT_REPLAY_VIEWING_PREFERENCES.simulationStyle
  );
  const [simulationCps, setSimulationCps] = useState<number>(
    DEFAULT_REPLAY_VIEWING_PREFERENCES.cps
  );
  const [maxOpDurationSec, setMaxOpDurationSec] = useState<number>(
    DEFAULT_REPLAY_VIEWING_PREFERENCES.maxOpDurationSec
  );
  const [cameraMode, setCameraMode] = useState<ReplayCameraMode>(
    DEFAULT_REPLAY_VIEWING_PREFERENCES.cameraMode
  );
  const [autoSwitchTab, setAutoSwitchTab] = useState<boolean>(
    DEFAULT_REPLAY_VIEWING_PREFERENCES.autoSwitchTab
  );
  const [autoPreview, setAutoPreview] = useState<boolean>(true);
  const [mobileView, setMobileView] = useState<'code' | 'preview'>('code');
  const [showStatsPanel, setShowStatsPanel] = useState<boolean>(true);
  const [showPlaybackSettings, setShowPlaybackSettings] = useState<boolean>(false);

  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [opCount, setOpCount] = useState<number>(0);
  const [virtualTime, setVirtualTime] = useState<number>(0);
  const [displayTab, setDisplayTab] = useState<EditorTab>('html');
  const [tabAnnouncement, setTabAnnouncement] = useState<string>('');
  const [previewSrcDoc, setPreviewSrcDoc] = useState<string>('');
  const [previewEpoch, setPreviewEpoch] = useState<number>(0);
  const [isCopiedTab, setIsCopiedTab] = useState<boolean>(false);
  const [timingVersion, setTimingVersion] = useState<number>(0);
  const [presentationState, setPresentationState] = useState<PresentationPreferenceState>('unset');
  const [presentationAppliedDefault, setPresentationAppliedDefault] = useState<boolean>(false);
  const [showPresentationPopover, setShowPresentationPopover] = useState<boolean>(false);
  const [noticeDismissedInOpen, setNoticeDismissedInOpen] = useState<boolean>(false);
  const badgePopoverContainerRef = useRef<HTMLDivElement | null>(null);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  const prefsHydratedForRef = useRef<string | null>(null);

  // Khôi phục cấu hình xem lại theo từng người dùng khi mở modal
  useEffect(() => {
    if (!isOpen) {
      prefsHydratedForRef.current = null;
      return;
    }
    const loaded = loadReplayViewingPreferences(viewerPrefsKeyId);
    setSimulationStyle(loaded.simulationStyle);
    setSimulationCps(loaded.cps);
    setMaxOpDurationSec(loaded.maxOpDurationSec);
    setCameraMode(loaded.cameraMode);
    setAutoSwitchTab(loaded.autoSwitchTab);
    setCompressIdle(loaded.compressIdle);
    prefsHydratedForRef.current = viewerPrefsKeyId;
  }, [isOpen, viewerPrefsKeyId]);

  // Lưu tự động cấu hình xem lại theo từng người dùng
  useEffect(() => {
    if (!isOpen || prefsHydratedForRef.current !== viewerPrefsKeyId) return;
    saveReplayViewingPreferences(viewerPrefsKeyId, {
      simulationStyle,
      cps: simulationCps,
      maxOpDurationSec,
      cameraMode,
      autoSwitchTab,
      compressIdle,
    });
  }, [
    isOpen,
    viewerPrefsKeyId,
    simulationStyle,
    simulationCps,
    maxOpDurationSec,
    cameraMode,
    autoSwitchTab,
    compressIdle,
  ]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setPrefersReducedMotion(mq.matches);
    onChange();
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  // Kiểm tra quyền Chế độ trình diễn hoàn toàn từ dữ liệu gốc dự án và lịch sử cục bộ
  const effectiveEligibilityInput: PresentationEligibilityInput = useMemo(() => {
    if (!presentationContext || isTeamProject) {
      return {
        projectType: isTeamProject ? 'collab' : 'shared',
        role: 'none',
        projectOwnerId: null,
        viewerUserId: null,
        recorderUserId: null,
        isSharedOrInvitePath: true,
        hasForeignAuthors: true,
      };
    }

    const timelineRecorderUid = timeline?.recorderUid ?? presentationContext.recorderUserId;
    const hasForeignAuthors =
      presentationContext.hasForeignAuthors === true ||
      hasForeignAuthorsInTimeline(timeline, [
        presentationContext.viewerDisplayName,
        presentationContext.viewerUserId,
      ]);

    return {
      ...presentationContext,
      recorderUserId: timelineRecorderUid,
      hasForeignAuthors,
    };
  }, [presentationContext, isTeamProject, timeline]);

  const presentationEligibility = useMemo(
    () => evaluatePresentationEligibility(effectiveEligibilityInput),
    [effectiveEligibilityInput]
  );

  // Khôi phục hoặc reset trạng thái Chế độ trình diễn theo user + dữ liệu thực dự án
  useEffect(() => {
    if (!isOpen) {
      setPresentationState('off');
      setPresentationAppliedDefault(false);
      setShowPresentationPopover(false);
      setNoticeDismissedInOpen(false);
      return;
    }
    const loaded = loadPresentationPreferenceState(
      presentationContext?.projectId,
      effectiveEligibilityInput
    );
    setPresentationState(loaded.state);
    setPresentationAppliedDefault(loaded.appliedDefault);
    setShowPresentationPopover(false);
  }, [isOpen, presentationContext?.projectId, effectiveEligibilityInput]);

  // Cưỡng chế tắt nếu không đủ điều kiện (bảo vệ trước mọi chỉnh sửa thủ công)
  const isPresentationActive = resolveEffectivePresentationMode(
    presentationEligibility,
    presentationState
  );

  const isPlayingStateRef = useRef<boolean>(isPlaying);
  isPlayingStateRef.current = isPlaying;

  // Đóng popover của badge khi bấm ra ngoài
  useEffect(() => {
    if (!showPresentationPopover) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (
        badgePopoverContainerRef.current &&
        target &&
        !badgePopoverContainerRef.current.contains(target)
      ) {
        setShowPresentationPopover(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
    };
  }, [showPresentationPopover]);

  const handleSetPresentationMode = useCallback(
    (nextEnabled: boolean) => {
      if (!presentationEligibility.eligible || !presentationContext?.projectId) return;
      markPresentationDefaultNoticeSeen(effectiveEligibilityInput.viewerUserId);
      setNoticeDismissedInOpen(true);
      const saved = savePresentationPreferenceState(
        presentationContext.projectId,
        effectiveEligibilityInput,
        nextEnabled ? 'on' : 'off'
      );
      setPresentationState(saved);
      setPresentationAppliedDefault(false);
      setShowPresentationPopover(false);
    },
    [
      presentationEligibility.eligible,
      presentationContext?.projectId,
      effectiveEligibilityInput,
    ]
  );

  const handleTogglePresentationMode = useCallback(() => {
    handleSetPresentationMode(!isPresentationActive);
  }, [handleSetPresentationMode, isPresentationActive]);

  const handleDismissDefaultNotice = useCallback(() => {
    markPresentationDefaultNoticeSeen(effectiveEligibilityInput.viewerUserId);
    setNoticeDismissedInOpen(true);
  }, [effectiveEligibilityInput.viewerUserId]);

  const handleDisableFromDefaultNotice = useCallback(() => {
    handleSetPresentationMode(false);
  }, [handleSetPresentationMode]);

  const replayer = useMemo(() => {
    if (!timeline) return null;
    return new Replayer(
      timeline,
      REPLAY_DEFAULT_KEYFRAME_EVERY,
      compressIdle ? REPLAY_DEFAULT_IDLE_CAP_MS : UNCOMPRESSED_IDLE_CAP_MS,
      {
        style: simulationStyle,
        cps: simulationCps,
        minAnimatedChars: REPLAY_DEFAULT_MIN_ANIMATED_CHARS,
        maxOpDurationSec,
        playbackSpeed: speed,
        reducedMotion: prefersReducedMotion,
      }
    );
    // compressIdle / simulationStyle / simulationCps / maxOpDurationSec / speed / reducedMotion được cập nhật động để giữ nguyên cache keyframe
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeline]);

  const maxLineCountsByTab = useMemo(() => {
    const counts: Record<EditorTab, number> = { html: 1, css: 1, js: 1 };
    if (!timeline) return counts;
    const countLines = (s: string) => {
      let c = 1;
      for (let i = 0; i < s.length; i++) {
        if (s.charCodeAt(i) === 10) c++;
      }
      return c;
    };
    counts.html = countLines(timeline.base.html);
    counts.css = countLines(timeline.base.css);
    counts.js = countLines(timeline.base.js);
    for (let i = 0; i < timeline.ops.length; i++) {
      const op = timeline.ops[i];
      if (op.ins.indexOf('\n') !== -1) {
        for (let k = 0; k < op.ins.length; k++) {
          if (op.ins.charCodeAt(k) === 10) counts[op.tab] += 1;
        }
      }
    }
    return counts;
  }, [timeline]);

  const viewerRef = useRef<ReplayCodeViewerHandle | null>(null);
  const renderTimestampsRef = useRef<number[]>([]);
  const virtualTimeRef = useRef<number>(0);
  const opCountRef = useRef<number>(0);
  const displayTabRef = useRef<EditorTab>('html');
  const tabHysteresisRef = useRef<TabHysteresisState>(createInitialTabHysteresis('html'));
  const autoSwitchTabRef = useRef<boolean>(autoSwitchTab);
  autoSwitchTabRef.current = autoSwitchTab;
  const speedRef = useRef<ReplaySpeed>(speed);
  speedRef.current = speed;
  const isPresentationActiveRef = useRef<boolean>(isPresentationActive);
  isPresentationActiveRef.current = isPresentationActive;
  const reducedMotionRef = useRef<boolean>(prefersReducedMotion);
  reducedMotionRef.current = prefersReducedMotion;

  const lastPreviewRenderAtRef = useRef<number>(0);
  const lastCompiledPreviewKeyRef = useRef<string>('');
  const previewThrottleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Khởi tạo trạng thái khi mở modal hoặc đổi timeline
  useEffect(() => {
    if (!isOpen || !replayer) {
      setIsPlaying(false);
      return;
    }

    const total = replayer.opCount;
    opCountRef.current = 0;
    virtualTimeRef.current = 0;
    setOpCount(0);
    setVirtualTime(0);

    const firstTab = replayer.getOp(0)?.tab || 'html';
    displayTabRef.current = firstTab;
    tabHysteresisRef.current = createInitialTabHysteresis(firstTab);
    setDisplayTab(firstTab);
    lastCompiledPreviewKeyRef.current = '';

    const initialFrame = replayer.frameAtTime(0);
    viewerRef.current?.applyReplayFrame(initialFrame, {
      displayTab: firstTab,
      isScrubbing: true,
      isPlaying: total > 0,
      hidePasteMarkers: isPresentationActiveRef.current,
      reducedMotion: reducedMotionRef.current,
    });
    setIsPlaying(total > 0);
  }, [isOpen, replayer]);

  // Thông báo screen reader (aria-live) chỉ khi chuyển tab, không đọc từng ký tự
  useEffect(() => {
    if (!isOpen || !replayer || replayer.opCount === 0) return;
    setTabAnnouncement(`Đang hiển thị tab ${TAB_LABELS[displayTab]}`);
  }, [isOpen, replayer, displayTab]);

  // Cập nhật ngưỡng nén khoảng lặng mà vẫn giữ nguyên cache keyframe
  useEffect(() => {
    if (!replayer) return;
    replayer.setIdleCap(
      compressIdle ? REPLAY_DEFAULT_IDLE_CAP_MS : UNCOMPRESSED_IDLE_CAP_MS
    );
    const syncedTime = replayer.timeOfOp(opCountRef.current);
    virtualTimeRef.current = syncedTime;
    setVirtualTime(syncedTime);
    setTimingVersion((v) => v + 1);
    viewerRef.current?.applyReplayFrame(replayer.frameAtTime(syncedTime), {
      displayTab: displayTabRef.current,
      isScrubbing: true,
      isPlaying: false,
      hidePasteMarkers: isPresentationActiveRef.current,
      reducedMotion: reducedMotionRef.current,
    });
  }, [replayer, compressIdle]);

  // Cập nhật cấu hình mô phỏng gõ, thời lượng tối đa & tốc độ phát mà vẫn giữ nguyên cache keyframe
  useEffect(() => {
    if (!replayer) return;
    const prevOpCount = opCountRef.current;
    replayer.setSimulationConfig({
      style: simulationStyle,
      cps: simulationCps,
      minAnimatedChars: REPLAY_DEFAULT_MIN_ANIMATED_CHARS,
      maxOpDurationSec,
      playbackSpeed: speed,
      reducedMotion: prefersReducedMotion,
    });
    const syncedTime = replayer.timeOfOp(prevOpCount);
    virtualTimeRef.current = syncedTime;
    setVirtualTime(syncedTime);
    setTimingVersion((v) => v + 1);
    viewerRef.current?.applyReplayFrame(replayer.frameAtTime(syncedTime), {
      displayTab: displayTabRef.current,
      isScrubbing: true,
      isPlaying: false,
      hidePasteMarkers: isPresentationActiveRef.current,
      reducedMotion: prefersReducedMotion,
    });
  }, [replayer, simulationStyle, simulationCps, maxOpDurationSec, prefersReducedMotion]);

  useEffect(() => {
    if (!replayer) return;
    replayer.setPlaybackSpeed(speed);
  }, [replayer, speed]);

  // Đồng bộ ngay trạng thái ẩn/hiện nhãn và highlight trong viewer khi bật/tắt chế độ trình diễn
  useEffect(() => {
    if (!isOpen || !replayer) return;
    if (!isPresentationActive) {
      setShowPresentationPopover(false);
    }
    viewerRef.current?.applyReplayFrame(replayer.frameAtTime(virtualTimeRef.current), {
      displayTab: displayTabRef.current,
      isPlaying: isPlayingStateRef.current,
      hidePasteMarkers: isPresentationActive,
      reducedMotion: reducedMotionRef.current,
    });
  }, [isOpen, replayer, isPresentationActive]);

  const currentFrame: ReplayFrame | null = useMemo(() => {
    if (!replayer) return null;
    return replayer.frameAtTime(virtualTime);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replayer, virtualTime, timingVersion]);

  const timelineAuthors = useMemo(
    () => extractUniqueTimelineAuthors(timeline),
    [timeline]
  );

  const bulkMarkers = useMemo(() => {
    if (!replayer) return [];
    return replayer.getBulkMarkers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replayer, timingVersion]);

  const processStats = useMemo(() => {
    if (!replayer) return null;
    return replayer.getProcessStats();
  }, [replayer]);

  // Thống kê phân bố thao tác dọc theo thanh tua (tối đa 96 cột)
  const activityBuckets = useMemo(() => {
    if (!replayer || replayer.opCount === 0 || replayer.totalVirtualDuration <= 0) {
      return [];
    }
    const bucketCount = 96;
    const totalDur = replayer.totalVirtualDuration;
    const counts = Array.from({ length: bucketCount }, () => ({
      html: 0,
      css: 0,
      js: 0,
      total: 0,
    }));

    for (let i = 0; i < replayer.opCount; i++) {
      const op = replayer.getOp(i);
      if (!op) continue;
      const vt = replayer.timeOfOp(i + 1);
      const idx = Math.min(bucketCount - 1, Math.max(0, Math.floor((vt / totalDur) * bucketCount)));
      counts[idx][op.tab] += 1;
      counts[idx].total += 1;
    }

    const maxTotal = Math.max(1, ...counts.map((c) => c.total));
    return counts.map((c) => {
      let dominant: EditorTab = 'html';
      if (c.css > c.html && c.css >= c.js) dominant = 'css';
      else if (c.js > c.html && c.js > c.css) dominant = 'js';
      return {
        ratio: c.total > 0 ? Math.max(0.18, c.total / maxTotal) : 0,
        dominant,
        total: c.total,
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replayer, timingVersion]);

  // Tính danh sách dòng có dán / chèn nhanh / công cụ trên tab đang xem để gắn dấu gutter
  const animatingOpIndex = currentFrame?.animating?.opIndex ?? null;
  const activeOpCompletedCount = currentFrame?.opCount ?? opCount;
  const currentTabText = currentFrame ? currentFrame.texts[displayTab] : '';

  const gutterMarkerLines: ReplayGutterMarkerLine[] = useMemo(() => {
    if (isPresentationActive || !replayer || !currentFrame) return [];
    const maxOpInclusive =
      animatingOpIndex !== null ? animatingOpIndex : activeOpCompletedCount - 1;
    if (maxOpInclusive < 0) return [];

    // Theo dõi offset thực tế của các thao tác non-type còn hiện diện trên displayTab
    const tracked: Array<{ pos: number; kind: Exclude<EditOpKind, 'type'> }> = [];
    for (let i = 0; i <= maxOpInclusive; i++) {
      const op = replayer.getOp(i);
      if (!op || op.tab !== displayTab) continue;
      const effInsLen =
        i === animatingOpIndex && currentFrame.animating
          ? currentFrame.animating.typed
          : op.ins.length;
      const delta = effInsLen - op.del;

      for (let j = 0; j < tracked.length; j++) {
        if (op.pos <= tracked[j].pos) {
          tracked[j].pos = Math.max(op.pos, tracked[j].pos + delta);
        }
      }

      const kind = resolveOpKind(op, REPLAY_DEFAULT_MIN_ANIMATED_CHARS);
      if (kind !== 'type' && effInsLen > 0) {
        tracked.push({ pos: op.pos, kind });
      }
    }

    const linesMap = new Map<number, ReplayGutterMarkerLine>();
    for (const item of tracked) {
      const { line } = computeLineColAtOffset(currentTabText, item.pos);
      linesMap.set(line, {
        line,
        kind: item.kind,
        label: KIND_LABELS[item.kind],
      });
    }
    return Array.from(linesMap.values());
  }, [
    isPresentationActive,
    replayer,
    currentFrame,
    animatingOpIndex,
    activeOpCompletedCount,
    displayTab,
    currentTabText,
  ]);

  const applyOpPosition = useCallback(
    (
      nextOpCount: number,
      explicitVirtualTime?: number,
      options?: { isScrubbing?: boolean }
    ) => {
      if (!replayer) return;
      const clampedOp = Math.max(0, Math.min(replayer.opCount, Math.floor(nextOpCount)));
      const nextTime =
        explicitVirtualTime !== undefined
          ? Math.max(0, Math.min(replayer.totalVirtualDuration, explicitVirtualTime))
          : replayer.timeOfOp(clampedOp);

      opCountRef.current = clampedOp;
      virtualTimeRef.current = nextTime;
      setOpCount(clampedOp);
      setVirtualTime(nextTime);

      const frame = replayer.frameAtTime(nextTime);
      const targetOp = frame.animating?.op ?? frame.lastOp ?? replayer.getOp(0);
      let didSwitchTab = false;
      if (targetOp) {
        const res = evaluateTabSwitchHysteresis(
          tabHysteresisRef.current,
          targetOp.tab,
          nextTime,
          { autoSwitch: autoSwitchTabRef.current, immediate: autoSwitchTabRef.current }
        );
        tabHysteresisRef.current = res.nextState;
        if (res.switchedTo && res.switchedTo !== displayTabRef.current) {
          viewerRef.current?.saveTabCamera(displayTabRef.current);
          displayTabRef.current = res.switchedTo;
          setDisplayTab(res.switchedTo);
          viewerRef.current?.restoreTabCamera(res.switchedTo, !options?.isScrubbing);
          viewerRef.current?.triggerTabCrossfade();
          didSwitchTab = true;
        }
      }

      viewerRef.current?.applyReplayFrame(frame, {
        displayTab: displayTabRef.current,
        isScrubbing: Boolean(options?.isScrubbing),
        isJump: !options?.isScrubbing,
        isTabSwitch: didSwitchTab,
        isPlaying: false,
        hidePasteMarkers: isPresentationActiveRef.current,
        reducedMotion: reducedMotionRef.current,
      });
    },
    [replayer]
  );

  // Vòng lặp đồng hồ rAF đơn 60Hz: điều khiển khung mã & camera trực tiếp, React UI chrome chỉ cập nhật <= 10Hz
  useEffect(() => {
    if (!isOpen || !isPlaying || !replayer || replayer.opCount === 0) return;

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        setIsPlaying(false);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    let rafId = 0;
    let lastTs = performance.now();
    let lastUiCommitAt = lastTs;

    const tick = (now: number) => {
      const rawDt = now - lastTs;
      lastTs = now;
      viewerRef.current?.recordFrameTiming(rawDt);

      const dt = Math.min(50, Math.max(0, rawDt));
      const nextTime = Math.min(
        replayer.totalVirtualDuration,
        virtualTimeRef.current + dt * speedRef.current
      );
      virtualTimeRef.current = nextTime;

      const nextCompleted = replayer.completedAt(nextTime);
      opCountRef.current = nextCompleted;

      const frame = replayer.frameAtTime(nextTime);
      const focusOp = frame.animating?.op ?? frame.lastOp;
      const focusTab = focusOp?.tab ?? null;

      let didSwitchTab = false;
      const hyst = evaluateTabSwitchHysteresis(
        tabHysteresisRef.current,
        focusTab,
        nextTime,
        { autoSwitch: autoSwitchTabRef.current }
      );
      tabHysteresisRef.current = hyst.nextState;

      if (hyst.switchedTo && hyst.switchedTo !== displayTabRef.current) {
        const oldTab = displayTabRef.current;
        viewerRef.current?.saveTabCamera(oldTab);
        displayTabRef.current = hyst.switchedTo;
        viewerRef.current?.restoreTabCamera(hyst.switchedTo, true);
        viewerRef.current?.triggerTabCrossfade();
        didSwitchTab = true;
      }

      const ended = nextTime >= replayer.totalVirtualDuration;
      viewerRef.current?.applyReplayFrame(frame, {
        displayTab: displayTabRef.current,
        isScrubbing: false,
        isTabSwitch: didSwitchTab,
        isPlaying: !ended,
        hidePasteMarkers: isPresentationActiveRef.current,
        reducedMotion: reducedMotionRef.current,
      });
      viewerRef.current?.stepCamera(dt, !ended);

      if (ended || didSwitchTab || now - lastUiCommitAt >= UI_CHROME_COMMIT_MIN_MS) {
        lastUiCommitAt = now;
        const committedCount = ended ? replayer.opCount : nextCompleted;
        opCountRef.current = committedCount;
        setVirtualTime(nextTime);
        setOpCount(committedCount);
        setDisplayTab(displayTabRef.current);
      }

      if (ended) {
        setIsPlaying(false);
        return;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isOpen, isPlaying, replayer]);

  // Biên dịch khung xem trước sandbox: CHỈ chạy code các thao tác đã hoàn thành (không chạy mã gõ dở giữa đoạn dán)
  const compileCurrentPreviewNow = useCallback(
    (frame: ReplayFrame | null, epoch: number, force = false) => {
      if (!frame || !replayer) {
        setPreviewSrcDoc('');
        return;
      }
      const completedKey = `${epoch}_${frame.opCount}`;
      if (!force && lastCompiledPreviewKeyRef.current === completedKey) {
        return;
      }
      lastCompiledPreviewKeyRef.current = completedKey;
      const completedFrame = frame.animating ? replayer.frameAt(frame.opCount) : frame;
      const token = `replay_${completedKey}`;
      const compiled = compilePreviewDocument(
        completedFrame.texts.html,
        completedFrame.texts.css,
        completedFrame.texts.js,
        token
      );
      setPreviewSrcDoc(compiled.srcDoc);
      lastPreviewRenderAtRef.current = Date.now();
    },
    [replayer]
  );

  useEffect(() => {
    if (!isOpen || !autoPreview || !currentFrame) return;

    if (previewThrottleTimerRef.current) {
      clearTimeout(previewThrottleTimerRef.current);
      previewThrottleTimerRef.current = null;
    }

    if (!isPlaying) {
      compileCurrentPreviewNow(currentFrame, previewEpoch);
      return;
    }

    const elapsed = Date.now() - lastPreviewRenderAtRef.current;
    if (elapsed >= PREVIEW_THROTTLE_MS) {
      compileCurrentPreviewNow(currentFrame, previewEpoch);
    } else {
      previewThrottleTimerRef.current = setTimeout(() => {
        previewThrottleTimerRef.current = null;
        compileCurrentPreviewNow(currentFrame, previewEpoch);
      }, PREVIEW_THROTTLE_MS - elapsed);
    }

    return () => {
      if (previewThrottleTimerRef.current) {
        clearTimeout(previewThrottleTimerRef.current);
        previewThrottleTimerRef.current = null;
      }
    };
  }, [
    isOpen,
    autoPreview,
    isPlaying,
    currentFrame,
    previewEpoch,
    compileCurrentPreviewNow,
  ]);

  useEffect(() => {
    return () => {
      if (previewThrottleTimerRef.current) clearTimeout(previewThrottleTimerRef.current);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  const handleSelectDisplayTab = useCallback(
    (tab: EditorTab) => {
      if (tab === displayTabRef.current) return;
      viewerRef.current?.saveTabCamera(displayTabRef.current);
      displayTabRef.current = tab;
      tabHysteresisRef.current = createInitialTabHysteresis(tab);
      setDisplayTab(tab);
      viewerRef.current?.restoreTabCamera(tab, false);
      viewerRef.current?.triggerTabCrossfade();
      if (replayer) {
        const frame = replayer.frameAtTime(virtualTimeRef.current);
        viewerRef.current?.applyReplayFrame(frame, {
          displayTab: tab,
          isScrubbing: false,
          isTabSwitch: true,
          isPlaying,
          hidePasteMarkers: isPresentationActiveRef.current,
          reducedMotion: reducedMotionRef.current,
        });
      }
    },
    [isPlaying, replayer]
  );

  const handleTogglePlay = useCallback(() => {
    if (!replayer || replayer.opCount === 0) return;
    if (isPlaying) {
      setIsPlaying(false);
      // Đồng bộ UI chrome & viewer ngay lập tức khi tạm dừng
      const frame = replayer.frameAtTime(virtualTimeRef.current);
      setVirtualTime(virtualTimeRef.current);
      setOpCount(replayer.completedAt(virtualTimeRef.current));
      viewerRef.current?.applyReplayFrame(frame, {
        displayTab: displayTabRef.current,
        isPlaying: false,
        hidePasteMarkers: isPresentationActiveRef.current,
        reducedMotion: reducedMotionRef.current,
      });
      return;
    }
    if (
      opCountRef.current >= replayer.opCount ||
      virtualTimeRef.current >= replayer.totalVirtualDuration
    ) {
      applyOpPosition(0, 0);
    }
    viewerRef.current?.resumeAutoFollow();
    setIsPlaying(true);
  }, [replayer, isPlaying, applyOpPosition]);

  const handleStep = useCallback(
    (delta: number) => {
      if (!replayer) return;
      setIsPlaying(false);
      applyOpPosition(opCountRef.current + delta);
    },
    [replayer, applyOpPosition]
  );

  const handleJumpStart = useCallback(() => {
    if (!replayer) return;
    setIsPlaying(false);
    applyOpPosition(0, 0);
  }, [replayer, applyOpPosition]);

  const handleJumpEnd = useCallback(() => {
    if (!replayer) return;
    setIsPlaying(false);
    applyOpPosition(replayer.opCount, replayer.totalVirtualDuration);
  }, [replayer, applyOpPosition]);

  const handleScrub = useCallback(
    (nextTime: number) => {
      if (!replayer) return;
      const nextOp = replayer.completedAt(nextTime);
      applyOpPosition(nextOp, nextTime, { isScrubbing: true });
    },
    [replayer, applyOpPosition]
  );

  const handleManualRefreshPreview = useCallback(() => {
    const nextEpoch = previewEpoch + 1;
    setPreviewEpoch(nextEpoch);
    compileCurrentPreviewNow(currentFrame, nextEpoch, true);
  }, [previewEpoch, compileCurrentPreviewNow, currentFrame]);

  const handleCopyCurrentTab = useCallback(async () => {
    if (!currentFrame) return;
    try {
      await navigator.clipboard.writeText(currentFrame.texts[displayTab]);
      setIsCopiedTab(true);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setIsCopiedTab(false), 1800);
    } catch {
      // Bỏ qua nếu trình duyệt từ chối clipboard
    }
  }, [currentFrame, displayTab]);

  const showDefaultAppliedNotice = Boolean(
    isOpen &&
      !isLoading &&
      !error &&
      pendingConfirmChunks == null &&
      replayer &&
      replayer.opCount > 0 &&
      presentationEligibility.eligible &&
      isPresentationActive &&
      presentationAppliedDefault &&
      !noticeDismissedInOpen &&
      !hasSeenPresentationDefaultNotice(effectiveEligibilityInput.viewerUserId)
  );

  const handleCloseModal = useCallback(() => {
    if (showDefaultAppliedNotice) {
      markPresentationDefaultNoticeSeen(effectiveEligibilityInput.viewerUserId);
    }
    setShowPresentationPopover(false);
    onClose();
  }, [showDefaultAppliedNotice, effectiveEligibilityInput.viewerUserId, onClose]);

  const handleResetPlaybackDefaults = useCallback(() => {
    const defaults = resetReplayViewingPreferences(viewerPrefsKeyId);
    setSimulationStyle(defaults.simulationStyle);
    setSimulationCps(defaults.cps);
    setMaxOpDurationSec(defaults.maxOpDurationSec);
    setCameraMode(defaults.cameraMode);
    setAutoSwitchTab(defaults.autoSwitchTab);
    setCompressIdle(defaults.compressIdle);
    setSpeed(1);
    setAutoPreview(true);
    viewerRef.current?.resumeAutoFollow();
    if (presentationEligibility.eligible) {
      const resetState = resetPresentationPreference(
        effectiveEligibilityInput.viewerUserId,
        presentationContext?.projectId
      );
      setPresentationState(resetState);
      setPresentationAppliedDefault(false);
      setShowPresentationPopover(false);
    }
  }, [
    viewerPrefsKeyId,
    presentationEligibility.eligible,
    effectiveEligibilityInput.viewerUserId,
    presentationContext?.projectId,
  ]);

  // Phím tắt điều khiển trình phát khi modal đang mở
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (showPresentationPopover) {
          setShowPresentationPopover(false);
          return;
        }
        if (viewerRef.current?.isAutoFollowPaused()) {
          viewerRef.current.resumeAutoFollow();
          return;
        }
        handleCloseModal();
        return;
      }
      if (!replayer || replayer.opCount === 0) return;

      const target = e.target as HTMLElement | null;
      const isRangeInput =
        target instanceof HTMLInputElement && target.type === 'range';

      if (e.code === 'Space' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (target?.tagName === 'BUTTON' || target?.tagName === 'SELECT') return;
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === 'ArrowLeft' && !isRangeInput) {
        e.preventDefault();
        handleStep(-1);
      } else if (e.key === 'ArrowRight' && !isRangeInput) {
        e.preventDefault();
        handleStep(1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        handleJumpStart();
      } else if (e.key === 'End') {
        e.preventDefault();
        handleJumpEnd();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isOpen,
    showPresentationPopover,
    handleCloseModal,
    replayer,
    handleTogglePlay,
    handleStep,
    handleJumpStart,
    handleJumpEnd,
  ]);

  const totalOps = replayer?.opCount ?? 0;
  const totalVirtualMs = replayer?.totalVirtualDuration ?? 0;
  const animatingState = currentFrame?.animating ?? null;
  const lastOp = animatingState?.op ?? currentFrame?.lastOp ?? null;
  const lastOpKind: EditOpKind = lastOp
    ? resolveOpKind(lastOp, REPLAY_DEFAULT_MIN_ANIMATED_CHARS)
    : 'type';

  const activeCursorOffset = useMemo(() => {
    if (!lastOp || lastOp.tab !== displayTab) return 0;
    const typedLen = animatingState ? animatingState.typed : lastOp.ins.length;
    return lastOp.pos + typedLen;
  }, [lastOp, displayTab, animatingState]);

  const lineCol = useMemo(
    () => computeLineColAtOffset(currentTabText, activeCursorOffset),
    [currentTabText, activeCursorOffset]
  );

  const handleProfilerRender = useCallback(() => {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const arr = renderTimestampsRef.current;
    arr.push(now);
    const cutoff = now - 2000;
    while (arr.length > 0 && arr[0] < cutoff) {
      arr.shift();
    }
  }, []);

  if (!isOpen) return null;

  const hasOps = Boolean(replayer && replayer.opCount > 0);
  const progressPct =
    totalVirtualMs > 0 ? Math.min(100, (virtualTime / totalVirtualMs) * 100) : 0;

  const typedPct =
    processStats && processStats.totalInsertedChars > 0
      ? Math.round((processStats.typedChars / processStats.totalInsertedChars) * 100)
      : 100;
  const nonTypePct =
    processStats && processStats.totalInsertedChars > 0
      ? Math.max(0, 100 - typedPct)
      : 0;

  let playbackStatusNotice: string | null = null;
  if (prefersReducedMotion) {
    playbackStatusNotice = 'Chế độ giảm chuyển động đang bật';
  } else if (animatingState?.isRateLimitedBySize) {
    playbackStatusNotice = 'Đoạn lớn: tự phát theo dòng để dễ theo dõi';
  } else if (animatingState?.isSpeedGrouped) {
    if (speed >= 10 && animatingState.granularity === 'group') {
      playbackStatusNotice = 'Tốc độ 10x: đang gom bước để giữ hình ổn định';
    } else if (speed >= 6) {
      playbackStatusNotice = 'Tốc độ cao: đang phát theo từng dòng';
    } else {
      playbackStatusNotice = 'Tốc độ cao: đang gom theo từ';
    }
  }

  return (
    <Profiler id="replay-player" onRender={handleProfilerRender}>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center sm:p-3 md:p-5 bg-overlay backdrop-blur-sm animate-in fade-in duration-150"
        onClick={handleCloseModal}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="replay-modal-title"
          className="w-full h-full sm:max-w-7xl sm:h-[92dvh] bg-app border border-default sm:rounded-[var(--radius-lg)] shadow-[var(--shadow-overlay)] flex flex-col overflow-hidden text-primary animate-in zoom-in-95 duration-150"
          onClick={(e) => e.stopPropagation()}
        >
        <div className="sr-only" role="status" aria-live="polite">
          {tabAnnouncement}
        </div>
        {/* Top Header */}
        <header className="relative z-20 px-3.5 sm:px-5 py-2.5 bg-elevated border-b border-subtle flex items-center justify-between gap-3 flex-shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-[var(--radius-sm)] bg-accent-soft border border-[var(--accent-base)]/30 flex items-center justify-center flex-shrink-0">
              <History className="w-4 h-4 text-accent" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2
                  id="replay-modal-title"
                  className="text-sm font-bold text-primary truncate"
                >
                  Xem lại quá trình
                </h2>
                <span className="px-2 py-0.5 rounded-[var(--radius-xs)] bg-panel border border-default text-[11px] font-medium text-secondary truncate max-w-[200px] sm:max-w-[300px]">
                  {projectTitle || 'Dự án chưa đặt tên'}
                </span>
                {isTeamProject && (
                  <span className="px-2 py-0.5 rounded-[var(--radius-xs)] bg-accent-soft text-accent text-[10px] font-semibold">
                    Dự án nhóm
                  </span>
                )}
                {isPresentationActive && (
                  <div ref={badgePopoverContainerRef} className="relative inline-flex">
                    <button
                      type="button"
                      onClick={() => setShowPresentationPopover((prev) => !prev)}
                      aria-expanded={showPresentationPopover}
                      aria-controls="presentation-badge-popover"
                      title="Bấm để xem tùy chọn Chế độ trình diễn"
                      className="touch-target-h inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[var(--radius-xs)] bg-accent-soft border border-[var(--accent-base)]/40 text-accent text-[11px] font-semibold whitespace-nowrap hover:opacity-90 transition-opacity cursor-pointer"
                    >
                      <EyeOff className="w-3 h-3 flex-shrink-0" />
                      <span>Chế độ trình diễn đang bật</span>
                    </button>

                    {showPresentationPopover && (
                      <div
                        id="presentation-badge-popover"
                        role="dialog"
                        aria-label="Tùy chọn Chế độ trình diễn"
                        className="absolute left-0 top-full mt-1.5 z-50 w-72 max-w-[calc(100vw-2rem)] p-3 rounded-[var(--radius-sm)] bg-elevated border border-default shadow-[var(--shadow-overlay)] text-left space-y-2.5"
                      >
                        <p className="text-[11px] text-secondary leading-relaxed">
                          Ẩn nhãn và thống kê dán. Chỉ áp dụng khi bạn tự xem lại dự án cá nhân của
                          mình.
                        </p>
                        <button
                          type="button"
                          onClick={() => handleSetPresentationMode(false)}
                          className="touch-target-h w-full px-3 py-1.5 rounded-[var(--radius-xs)] bg-panel hover:bg-app border border-default text-xs font-semibold text-primary flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5 text-accent flex-shrink-0" />
                          <span>Tắt chế độ trình diễn</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
              {hasOps && replayer && (
                <p className="text-[11px] text-muted truncate mt-0.5">
                  {totalOps.toLocaleString('vi-VN')} thao tác · Thời gian thực{' '}
                  {formatDurationMs(replayer.realDurationMs)}
                  {compressIdle && replayer.savedIdleMs >= 1000
                    ? ` · Đã rút gọn ${formatSavedIdleShort(replayer.savedIdleMs)} lúc nghỉ`
                    : ''}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            {isSessionOnly && !isTeamProject && (
              <span className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[var(--radius-xs)] bg-panel border border-default text-[11px] text-secondary">
                <AlertCircle className="w-3.5 h-3.5 text-accent flex-shrink-0" />
                <span>Lịch sử chỉ được lưu trong phiên này</span>
              </span>
            )}
            {isTeamProject && onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                disabled={isLoading}
                title="Kiểm tra và tải các thay đổi mới của nhóm"
                className="touch-target-h px-2.5 py-1 rounded-[var(--radius-sm)] bg-panel hover:bg-app border border-default text-xs font-medium text-secondary hover:text-primary flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Tải lại</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleCloseModal}
              aria-label="Đóng trình xem lại"
              className="touch-target p-2 rounded-[var(--radius-sm)] text-muted hover:text-primary hover:bg-[var(--border-subtle)] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Team project info & permissions bar */}
        {isTeamProject && !isLoading && !error && pendingConfirmChunks == null && (
          <div className="px-3.5 sm:px-5 py-1.5 bg-panel border-b border-subtle flex flex-wrap items-center justify-between gap-2 text-[11px] text-secondary flex-shrink-0">
            <div className="flex items-center gap-2 flex-wrap min-w-0">
              {timelineAuthors.length > 0 && (
                <span className="inline-flex items-center gap-1.5 text-primary font-medium">
                  <Users className="w-3.5 h-3.5 text-accent flex-shrink-0" />
                  <span className="truncate max-w-[340px] sm:max-w-lg">
                    Tác giả: {timelineAuthors.join(', ')}
                  </span>
                </span>
              )}
              {replayNote && (
                <span className="text-muted">
                  {timelineAuthors.length > 0 ? '· ' : ''}
                  {replayNote}
                </span>
              )}
            </div>
            <span className="text-[11px] text-muted">
              Mọi thành viên (kể cả Người xem) đều xem được; giáo viên cần được mời làm Người xem dự án nhóm.
            </span>
          </div>
        )}

        {/* Body */}
        {isLoading ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-3">
            <Loader2 className="w-8 h-8 text-accent animate-spin" />
            <p className="text-sm font-medium text-primary">{loadingMessage}</p>
            <p className="text-xs text-muted max-w-sm">
              {isTeamProject
                ? 'Đang tải các gói thay đổi của nhóm và dựng lại dòng thời gian...'
                : 'Đang dựng lại các bước chỉnh sửa theo thứ tự thời gian...'}
            </p>
          </div>
        ) : error ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-3">
            <div className="w-11 h-11 rounded-[var(--radius-md)] bg-danger-soft border border-danger/30 flex items-center justify-center text-danger">
              <AlertCircle className="w-5 h-5" />
            </div>
            <p className="text-sm font-semibold text-primary">
              Không thể tải lịch sử quá trình
            </p>
            <p className="text-xs text-secondary max-w-md">{error}</p>
            {isTeamProject && onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                className="touch-target-h px-3.5 py-1.5 rounded-[var(--radius-sm)] bg-accent hover:bg-[var(--accent-hover)] text-accent-on text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Thử lại</span>
              </button>
            )}
          </div>
        ) : pendingConfirmChunks != null ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-3">
            <div className="w-12 h-12 rounded-[var(--radius-md)] bg-accent-soft border border-[var(--accent-base)]/30 flex items-center justify-center text-accent">
              <AlertCircle className="w-6 h-6" />
            </div>
            <p className="text-sm font-semibold text-primary">
              Dự án nhóm có nhiều dữ liệu lịch sử
            </p>
            <p className="text-xs text-secondary max-w-md leading-relaxed">
              Hiện có{' '}
              <strong className="text-primary tabular-nums">
                {pendingConfirmChunks.toLocaleString('vi-VN')}
              </strong>{' '}
              gói thay đổi cần tải (vượt ngưỡng 3.000 gói). Quá trình tải có thể mất thêm vài giây và
              dùng thêm lượt đọc dữ liệu. Bạn có muốn tiếp tục không?
            </p>
            <div className="flex items-center gap-2 pt-1">
              {onConfirmLargeLoad && (
                <button
                  type="button"
                  onClick={onConfirmLargeLoad}
                  className="touch-target-h px-4 py-2 rounded-[var(--radius-sm)] bg-accent hover:bg-[var(--accent-hover)] text-accent-on text-xs font-semibold cursor-pointer transition-colors"
                >
                  Tiếp tục tải lịch sử
                </button>
              )}
              <button
                type="button"
                onClick={handleCloseModal}
                className="touch-target-h px-4 py-2 rounded-[var(--radius-sm)] bg-panel hover:bg-app border border-default text-xs font-medium text-secondary hover:text-primary cursor-pointer transition-colors"
              >
                Đóng
              </button>
            </div>
          </div>
        ) : !hasOps || !currentFrame ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-3">
            <div className="w-12 h-12 rounded-[var(--radius-md)] bg-panel border border-default flex items-center justify-center text-muted">
              <History className="w-6 h-6" />
            </div>
            <p className="text-sm font-semibold text-primary">
              {isTeamProject
                ? 'Chưa có thao tác rời sau bản chụp gần nhất'
                : 'Chưa có lịch sử gõ code cho dự án này'}
            </p>
            <p className="text-xs text-secondary max-w-md leading-relaxed">
              {isTeamProject ? (
                <>
                  Lịch sử cũ hơn của dự án nhóm đã được nén gọn vào bản chụp hiện tại (hoặc chưa có
                  thay đổi mới nào được đồng bộ). Mọi thành viên bao gồm{' '}
                  <strong className="text-primary">Người xem</strong> đều có thể xem lại khi có thao
                  tác mới.
                </>
              ) : (
                <>
                  Hãy mở dự án và gõ hoặc dán mã khi tính năng{' '}
                  <strong className="text-primary">Ghi lại quá trình gõ code</strong> đang bật để
                  tạo dòng thời gian xem lại trên thiết bị này.
                </>
              )}
            </p>
          </div>
        ) : (
          <>
            {/* Calm simulation truth line (always visible) + one-time default notice + optional Process Statistics + Presentation Mode switch */}
            <div className="px-3.5 sm:px-5 py-2 bg-panel border-b border-subtle flex flex-col gap-2 flex-shrink-0">
              {showDefaultAppliedNotice && (
                <div
                  role="status"
                  className="px-3 py-2 rounded-[var(--radius-sm)] bg-accent-soft border border-[var(--accent-base)]/35 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                >
                  <span className="inline-flex items-center gap-1.5 text-primary font-medium">
                    <Info className="w-3.5 h-3.5 text-accent flex-shrink-0" />
                    <span>
                      Chế độ trình diễn đang bật theo mặc định. Bạn có thể tắt trong phần đầu của
                      trình phát.
                    </span>
                  </span>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <button
                      type="button"
                      onClick={handleDisableFromDefaultNotice}
                      className="touch-target-h px-2.5 py-1 rounded-[var(--radius-xs)] bg-elevated hover:bg-app border border-default text-secondary hover:text-primary font-medium whitespace-nowrap cursor-pointer transition-colors"
                    >
                      Tắt ngay
                    </button>
                    <button
                      type="button"
                      onClick={handleDismissDefaultNotice}
                      className="touch-target-h px-2.5 py-1 rounded-[var(--radius-xs)] bg-accent hover:bg-[var(--accent-hover)] text-accent-on font-semibold whitespace-nowrap cursor-pointer transition-colors"
                    >
                      Đã hiểu
                    </button>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="text-secondary">
                  Phần mô phỏng chỉ để dễ xem; tốc độ thật và các thao tác dán/chèn khối vẫn được
                  lưu nguyên trạng trong lịch sử.
                </span>

                <div className="flex flex-wrap items-center gap-2">
                  {/* Presentation Mode Switch: rendered ONLY when strictly eligible */}
                  {presentationEligibility.eligible && (
                    <label
                      className="inline-flex items-center gap-2 px-2.5 py-1 rounded-[var(--radius-xs)] bg-elevated border border-default cursor-pointer select-none"
                      title="Ẩn nhãn và thống kê dán. Chỉ áp dụng khi bạn tự xem lại dự án cá nhân của mình."
                    >
                      <input
                        type="checkbox"
                        checked={isPresentationActive}
                        onChange={handleTogglePresentationMode}
                        className="accent-[var(--accent-base)] cursor-pointer"
                      />
                      <span className="font-medium text-primary">Chế độ trình diễn</span>
                      <span className="hidden xl:inline text-[10px] text-muted">
                        — Ẩn nhãn và thống kê dán. Chỉ áp dụng khi bạn tự xem lại dự án cá nhân của mình.
                      </span>
                    </label>
                  )}

                  {!isPresentationActive && processStats && (
                    <button
                      type="button"
                      onClick={() => setShowStatsPanel((prev) => !prev)}
                      className="touch-target-h px-2.5 py-1 rounded-[var(--radius-xs)] bg-elevated hover:bg-app border border-default text-secondary hover:text-primary inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <BarChart3 className="w-3.5 h-3.5 text-accent" />
                      <span>Thống kê quá trình</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Thống kê quá trình panel: ALWAYS shown when not in active presentation mode */}
              {!isPresentationActive && showStatsPanel && processStats && (
                <section
                  aria-label="Thống kê quá trình"
                  className="px-3 py-2 rounded-[var(--radius-sm)] bg-elevated border border-default flex flex-wrap items-center justify-between gap-3 text-[11px]"
                >
                  <div className="flex items-center gap-2 font-semibold text-primary">
                    <BarChart3 className="w-3.5 h-3.5 text-accent flex-shrink-0" />
                    <span>Thống kê quá trình</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-secondary">
                    <span className="inline-flex items-center gap-1.5">
                      <Keyboard className="w-3.5 h-3.5 text-accent" />
                      <span>
                        Tự gõ:{' '}
                        <strong className="text-primary tabular-nums">
                          {processStats.typedChars.toLocaleString('vi-VN')}
                        </strong>{' '}
                        ký tự ({typedPct}%) · {processStats.typedOps.toLocaleString('vi-VN')} thao tác
                      </span>
                    </span>

                    <span className="inline-flex items-center gap-1.5">
                      <ClipboardPaste className="w-3.5 h-3.5 text-warning" />
                      <span>
                        Chèn khối / dán:{' '}
                        <strong className="text-primary tabular-nums">
                          {processStats.nonTypeChars.toLocaleString('vi-VN')}
                        </strong>{' '}
                        ký tự ({nonTypePct}%) · {processStats.nonTypeOps.toLocaleString('vi-VN')} thao tác
                      </span>
                    </span>

                    {processStats.pasteOps > 0 && (
                      <span className="text-warning tabular-nums">
                        Đã dán: {processStats.pasteChars.toLocaleString('vi-VN')} ký tự ({processStats.pasteOps})
                      </span>
                    )}
                    {processStats.bulkOps > 0 && (
                      <span className="text-warning tabular-nums">
                        Chèn nhanh: {processStats.bulkChars.toLocaleString('vi-VN')} ký tự ({processStats.bulkOps})
                      </span>
                    )}
                    {processStats.toolOps > 0 && (
                      <span className="text-accent tabular-nums">
                        Công cụ: {processStats.toolChars.toLocaleString('vi-VN')} ký tự ({processStats.toolOps})
                      </span>
                    )}
                    {processStats.dropOps > 0 && (
                      <span className="text-warning tabular-nums">
                        Kéo thả: {processStats.dropChars.toLocaleString('vi-VN')} ký tự ({processStats.dropOps})
                      </span>
                    )}
                  </div>
                </section>
              )}

              {/* Help line for presentation mode on smaller screens */}
              {presentationEligibility.eligible && (
                <p className="xl:hidden text-[10px] text-muted">
                  Chế độ trình diễn: Ẩn nhãn và thống kê dán. Chỉ áp dụng khi bạn tự xem lại dự án cá nhân của mình.
                </p>
              )}
            </div>

            {/* Mobile view switcher */}
            <div className="lg:hidden px-3 py-1.5 bg-panel border-b border-subtle flex items-center justify-between gap-2 flex-shrink-0">
              <div className="inline-flex rounded-[var(--radius-sm)] bg-elevated border border-default p-0.5">
                <button
                  type="button"
                  onClick={() => setMobileView('code')}
                  className={`touch-target-h px-3 py-1 rounded-[var(--radius-xs)] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                    mobileView === 'code'
                      ? 'bg-accent text-accent-on'
                      : 'text-secondary hover:text-primary'
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span>Mã nguồn</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMobileView('preview')}
                  className={`touch-target-h px-3 py-1 rounded-[var(--radius-xs)] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                    mobileView === 'preview'
                      ? 'bg-accent text-accent-on'
                      : 'text-secondary hover:text-primary'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Xem trước</span>
                </button>
              </div>
              <span className="text-[11px] font-mono text-muted tabular-nums">
                {opCount}/{totalOps}
              </span>
            </div>

            {/* Split Content Area */}
            <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
              {/* Left Pane: Read-Only Code Viewer */}
              <section
                aria-label="Mã nguồn tại thời điểm xem lại"
                className={`${
                  mobileView === 'code' ? 'flex' : 'hidden'
                } lg:flex flex-col flex-1 lg:w-[54%] min-h-0 border-b lg:border-b-0 lg:border-r border-subtle bg-panel`}
              >
                {/* Code Sub-header */}
                <div className="px-3 py-1.5 bg-elevated border-b border-subtle flex flex-wrap items-center justify-between gap-2 flex-shrink-0">
                  <div className="flex items-center gap-1">
                    {(['html', 'css', 'js'] as const).map((tab) => {
                      const isActive = displayTab === tab;
                      const isEditingThisTab = lastOp?.tab === tab;
                      return (
                        <button
                          key={tab}
                          type="button"
                          onClick={() => handleSelectDisplayTab(tab)}
                          className={`touch-target-h px-2.5 py-1 rounded-[var(--radius-xs)] text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-accent-soft text-accent border border-[var(--accent-base)]/40'
                              : 'text-secondary hover:text-primary hover:bg-[var(--border-subtle)] border border-transparent'
                          }`}
                        >
                          <span>{TAB_LABELS[tab]}</span>
                          {isEditingThisTab && (
                            <span
                              aria-hidden="true"
                              className="w-1.5 h-1.5 rounded-full bg-accent"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-2 text-[11px]">
                    <label className="touch-target-h inline-flex items-center gap-1.5 text-secondary cursor-pointer select-none whitespace-nowrap">
                      <input
                        type="checkbox"
                        checked={autoSwitchTab}
                        onChange={(e) => setAutoSwitchTab(e.target.checked)}
                        className="accent-[var(--accent-base)] cursor-pointer"
                      />
                      <span>Tự chuyển tab</span>
                    </label>

                    <button
                      type="button"
                      onClick={handleCopyCurrentTab}
                      title={`Sao chép mã ${TAB_LABELS[displayTab]} tại bước này`}
                      className="touch-target-h px-2 py-1 rounded-[var(--radius-xs)] bg-panel hover:bg-app border border-default text-secondary hover:text-primary flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
                    >
                      {isCopiedTab ? (
                        <>
                          <Check className="w-3 h-3 text-success" />
                          <span>Đã chép</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span className="hidden sm:inline">Sao chép</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Current Op Metadata Strip + Calm Rate-Limit / Speed-Group Notice */}
                <div className="px-3 py-1 bg-app border-b border-subtle flex flex-wrap items-center justify-between gap-2 text-[11px] text-secondary flex-shrink-0">
                  {lastOp ? (
                    <div className="flex items-center gap-2 min-w-0 flex-wrap">
                      <span className="font-mono font-semibold text-accent">
                        {TAB_LABELS[lastOp.tab]}
                      </span>
                      <span className="text-muted">·</span>
                      <span className="font-mono tabular-nums">
                        {animatingState
                          ? `Đang mô phỏng: ${animatingState.typed.toLocaleString('vi-VN')}/${animatingState.total.toLocaleString('vi-VN')} ký tự`
                          : lastOp.ins.length > 0 && lastOp.del > 0
                          ? `Thay ${lastOp.del} → +${lastOp.ins.length} ký tự`
                          : lastOp.ins.length > 0
                          ? `Chèn +${lastOp.ins.length} ký tự`
                          : `Xóa -${lastOp.del} ký tự`}
                      </span>
                      {!isPresentationActive && lastOpKind !== 'type' && (
                        <>
                          <span className="text-muted">·</span>
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[var(--radius-xs)] border text-[10px] font-semibold ${
                              lastOpKind === 'tool'
                                ? 'bg-accent-soft text-accent border-[var(--accent-base)]/40'
                                : 'bg-warning-soft text-warning border-warning/40'
                            }`}
                          >
                            {renderKindIcon(lastOpKind)}
                            <span>{KIND_LABELS[lastOpKind]}</span>
                          </span>
                        </>
                      )}
                      {lastOp.tab === displayTab && (
                        <>
                          <span className="text-muted">·</span>
                          <span className="font-mono text-muted tabular-nums">
                            Dòng {lineCol.line}, Cột {lineCol.col}
                          </span>
                        </>
                      )}
                      {lastOp.by && (
                        <>
                          <span className="text-muted">·</span>
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-[var(--radius-xs)] bg-elevated border border-default text-primary font-medium">
                            <UserIcon className="w-3 h-3 text-accent" />
                            <span>{lastOp.by}</span>
                          </span>
                        </>
                      )}
                    </div>
                  ) : (
                    <span className="text-muted">Trạng thái ban đầu trước thao tác đầu tiên</span>
                  )}

                  <div className="flex items-center gap-2.5 ml-auto flex-wrap">
                    {playbackStatusNotice && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-secondary">
                        <Info className="w-3 h-3 text-accent flex-shrink-0" />
                        <span>{playbackStatusNotice}</span>
                      </span>
                    )}
                    <span className="font-mono text-muted tabular-nums">
                      {lastOp ? `+${formatDurationMs(lastOp.t)}` : '+00:00'}
                    </span>
                  </div>
                </div>

                {/* Virtualized Code Viewer */}
                <div className="flex-1 min-h-0">
                  <ReplayCodeViewer
                    ref={viewerRef}
                    tab={displayTab}
                    maxLineCountHint={maxLineCountsByTab[displayTab]}
                    gutterMarkerLines={gutterMarkerLines}
                    hidePasteMarkers={isPresentationActive}
                    cameraMode={cameraMode}
                    reducedMotion={prefersReducedMotion}
                    renderTimestampsRef={renderTimestampsRef}
                  />
                </div>
              </section>

              {/* Right Pane: Live Sandboxed Preview */}
              <section
                aria-label="Khung xem trước tại thời điểm xem lại"
                className={`${
                  mobileView === 'preview' ? 'flex' : 'hidden'
                } lg:flex flex-col flex-1 lg:w-[46%] min-h-0 bg-panel`}
              >
                <div className="px-3 py-1.5 bg-elevated border-b border-subtle flex items-center justify-between gap-2 flex-shrink-0">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-primary">
                    <Eye className="w-3.5 h-3.5 text-accent" />
                    <span>Xem trước trực tiếp</span>
                  </div>

                  <div className="flex items-center gap-2 text-[11px]">
                    <label className="inline-flex items-center gap-1.5 text-secondary cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={autoPreview}
                        onChange={(e) => setAutoPreview(e.target.checked)}
                        className="accent-[var(--accent-base)] cursor-pointer"
                      />
                      <span>Tự chạy</span>
                    </label>
                    <button
                      type="button"
                      onClick={handleManualRefreshPreview}
                      title="Làm mới khung xem trước"
                      className="touch-target-h px-2 py-1 rounded-[var(--radius-xs)] bg-panel hover:bg-app border border-default text-secondary hover:text-primary flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
                    >
                      <RotateCw className="w-3 h-3" />
                      <span>Chạy lại</span>
                    </button>
                  </div>
                </div>

                <div className="flex-1 min-h-0 p-2 sm:p-3 bg-app flex flex-col">
                  <div className="flex-1 min-h-0 rounded-[var(--radius-sm)] border border-default overflow-hidden bg-elevated shadow-xs">
                    <iframe
                      key={`replay-preview-${previewEpoch}`}
                      srcDoc={previewSrcDoc}
                      title="Khung xem trước quá trình code"
                      sandbox="allow-scripts allow-modals"
                      className="w-full h-full border-0 bg-elevated"
                    />
                  </div>
                </div>
              </section>
            </div>

            {/* Bottom Video-Like Controls Bar */}
            <footer className="px-3.5 sm:px-5 py-3 bg-elevated border-t border-subtle space-y-2.5 flex-shrink-0">
              {/* Scrubber + Activity Map + Paste/Bulk Ticks */}
              <div className="space-y-1">
                <div className="relative h-7 flex items-center">
                  {/* Activity density indicator bar */}
                  {activityBuckets.length > 0 && (
                    <div
                      aria-hidden="true"
                      className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-3 flex items-end gap-px pointer-events-none opacity-65 px-0.5"
                    >
                      {activityBuckets.map((bucket, idx) => (
                        <div
                          key={idx}
                          className="flex-1 rounded-t-[1px] transition-opacity"
                          style={{
                            height: `${Math.round(bucket.ratio * 100)}%`,
                            backgroundColor:
                              bucket.total === 0
                                ? 'transparent'
                                : bucket.dominant === 'css'
                                ? 'var(--accent-2)'
                                : bucket.dominant === 'js'
                                ? 'var(--color-warning)'
                                : 'var(--accent-base)',
                          }}
                        />
                      ))}
                    </div>
                  )}

                  {/* Paste/Bulk/Tool seek-bar ticks (hidden ONLY in active Presentation Mode) */}
                  {!isPresentationActive && totalVirtualMs > 0 && bulkMarkers.length > 0 && (
                    <div
                      aria-label="Các mốc dán và chèn khối trên thanh tua"
                      className="absolute inset-x-0 top-0 h-2.5 pointer-events-none z-20"
                    >
                      {bulkMarkers.slice(0, 120).map((marker) => {
                        const pct = Math.min(
                          99.5,
                          Math.max(0.5, (marker.startTime / totalVirtualMs) * 100)
                        );
                        return (
                          <span
                            key={`tick-${marker.opIndex}`}
                            title={`${KIND_LABELS[marker.kind]} · ${TAB_LABELS[marker.tab]} (+${marker.insLength} ký tự)`}
                            className="absolute top-0 w-1 h-2.5 -translate-x-1/2 rounded-[1px]"
                            style={{
                              left: `${pct}%`,
                              backgroundColor:
                                marker.kind === 'tool'
                                  ? 'var(--accent-base)'
                                  : 'var(--color-warning)',
                            }}
                          />
                        );
                      })}
                    </div>
                  )}

                  <input
                    type="range"
                    aria-label="Thanh tua thời gian xem lại"
                    min={0}
                    max={Math.max(1, totalVirtualMs)}
                    step={1}
                    value={Math.min(virtualTime, totalVirtualMs)}
                    onChange={(e) => handleScrub(Number(e.target.value))}
                    className="relative z-10 w-full h-2 bg-[var(--border-default)]/60 rounded-full appearance-none cursor-pointer accent-[var(--accent-base)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-base)]"
                    style={{
                      background: `linear-gradient(to right, var(--accent-base) 0%, var(--accent-base) ${progressPct}%, var(--border-default) ${progressPct}%, var(--border-default) 100%)`,
                    }}
                  />
                </div>

                <div className="flex items-center justify-between text-[11px] font-mono text-muted tabular-nums">
                  <span>
                    {formatDurationMs(virtualTime)} / {formatDurationMs(totalVirtualMs)}
                  </span>
                  <span>
                    Thao tác {opCount.toLocaleString('vi-VN')} / {totalOps.toLocaleString('vi-VN')}
                  </span>
                </div>
              </div>

              {/* Transport, Speed, Simulation Style & Idle Compression */}
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                {/* Transport buttons */}
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handleJumpStart}
                    title="Về đầu (Home)"
                    aria-label="Về đầu"
                    className="touch-target p-2 rounded-[var(--radius-sm)] bg-panel hover:bg-app border border-default text-secondary hover:text-primary transition-colors cursor-pointer"
                  >
                    <SkipBack className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStep(-1)}
                    disabled={opCount <= 0}
                    title="Lùi 1 thao tác (←)"
                    aria-label="Lùi 1 thao tác"
                    className="touch-target p-2 rounded-[var(--radius-sm)] bg-panel hover:bg-app border border-default text-secondary hover:text-primary transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <StepBack className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleTogglePlay}
                    title={isPlaying ? 'Tạm dừng (Space)' : 'Phát (Space)'}
                    aria-label={isPlaying ? 'Tạm dừng' : 'Phát'}
                    className="touch-target h-9 px-4 rounded-[var(--radius-sm)] bg-accent hover:bg-[var(--accent-hover)] text-accent-on font-semibold text-xs flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
                  >
                    {isPlaying ? (
                      <>
                        <Pause className="w-3.5 h-3.5 fill-current" />
                        <span>Tạm dừng</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5 fill-current" />
                        <span>{opCount >= totalOps ? 'Phát lại' : 'Phát'}</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStep(1)}
                    disabled={opCount >= totalOps}
                    title="Tiến 1 thao tác (→)"
                    aria-label="Tiến 1 thao tác"
                    className="touch-target p-2 rounded-[var(--radius-sm)] bg-panel hover:bg-app border border-default text-secondary hover:text-primary transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <StepForward className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleJumpEnd}
                    title="Đến cuối (End)"
                    aria-label="Đến cuối"
                    className="touch-target p-2 rounded-[var(--radius-sm)] bg-panel hover:bg-app border border-default text-secondary hover:text-primary transition-colors cursor-pointer"
                  >
                    <SkipForward className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Playback Speed, Pace Presets, Settings Drawer & Idle Compression */}
                <div className="flex flex-wrap items-center gap-2">
                  {/* Nhịp gõ presets */}
                  <div
                    role="group"
                    aria-label="Nhịp gõ mô phỏng"
                    className="inline-flex items-center p-0.5 rounded-[var(--radius-sm)] bg-panel border border-default"
                  >
                    <span className="px-1.5 text-[10px] text-muted hidden xl:inline">
                      Nhịp gõ:
                    </span>
                    {PACE_PRESET_ITEMS.map((preset) => {
                      const isActive =
                        simulationStyle === 'char' && simulationCps === preset.cps;
                      return (
                        <button
                          key={preset.key}
                          type="button"
                          onClick={() => {
                            setSimulationStyle('char');
                            setSimulationCps(preset.cps);
                          }}
                          className={`touch-target-h px-2 py-1 rounded-[var(--radius-xs)] text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-accent text-accent-on'
                              : 'text-secondary hover:text-primary hover:bg-[var(--border-subtle)]'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Playback Speed 1x - 10x */}
                  <div
                    role="group"
                    aria-label="Tốc độ phát"
                    className="inline-flex items-center p-0.5 rounded-[var(--radius-sm)] bg-panel border border-default"
                  >
                    <span className="px-1.5 text-[10px] text-muted hidden sm:inline-flex items-center gap-1">
                      <Zap className="w-3 h-3 text-accent" />
                    </span>
                    {PLAYBACK_SPEEDS.map((spd) => (
                      <button
                        key={spd}
                        type="button"
                        onClick={() => setSpeed(spd)}
                        className={`touch-target-h px-2 py-1 rounded-[var(--radius-xs)] text-[11px] font-mono font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                          speed === spd
                            ? 'bg-accent text-accent-on'
                            : 'text-secondary hover:text-primary hover:bg-[var(--border-subtle)]'
                        }`}
                      >
                        {spd}x
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => setCompressIdle((prev) => !prev)}
                    title="Giới hạn thời gian chờ giữa các lần gõ còn tối đa 1,5 giây"
                    className={`touch-target-h px-2.5 py-1.5 rounded-[var(--radius-sm)] border text-[11px] font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                      compressIdle
                        ? 'bg-accent-soft text-accent border-[var(--accent-base)]/40'
                        : 'bg-panel text-secondary border-default hover:text-primary'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>Nén lúc nghỉ (&gt;1.5s)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowPlaybackSettings((prev) => !prev)}
                    aria-expanded={showPlaybackSettings}
                    aria-controls="replay-settings-panel"
                    className={`touch-target-h px-2.5 py-1.5 rounded-[var(--radius-sm)] border text-[11px] font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                      showPlaybackSettings
                        ? 'bg-accent-soft text-accent border-[var(--accent-base)]/40'
                        : 'bg-panel text-secondary border-default hover:text-primary'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>Tùy chỉnh</span>
                    <span className="hidden md:inline font-mono text-[10px] text-muted tabular-nums">
                      · {simulationCps}/s · {maxOpDurationSec}s
                    </span>
                  </button>
                </div>
              </div>

              {/* Expandable Replay Settings Panel (persisted per user) */}
              {showPlaybackSettings && (
                <section
                  id="replay-settings-panel"
                  aria-label="Cài đặt nhịp gõ và camera"
                  className="pt-2.5 border-t border-subtle grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-[11px] max-h-[38dvh] overflow-y-auto"
                >
                  {/* 1. Nhịp gõ slider 5..60 + presets */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="replay-cps-slider"
                        className="font-medium text-primary"
                      >
                        Nhịp gõ
                      </label>
                      <span className="font-mono text-accent font-semibold tabular-nums">
                        {simulationCps} ký tự/giây
                      </span>
                    </div>
                    <input
                      id="replay-cps-slider"
                      type="range"
                      min={REPLAY_MIN_SIMULATION_CPS}
                      max={REPLAY_MAX_SIMULATION_CPS}
                      step={1}
                      value={simulationCps}
                      onChange={(e) => {
                        setSimulationStyle('char');
                        setSimulationCps(Number(e.target.value));
                      }}
                      className="w-full h-2 bg-panel rounded-full appearance-none cursor-pointer accent-[var(--accent-base)] focus-visible:ring-2 focus-visible:ring-[var(--border-focus)]"
                    />
                    <div className="flex items-center justify-between text-[10px] text-muted font-mono tabular-nums">
                      <span>{REPLAY_MIN_SIMULATION_CPS}/s</span>
                      <span>Tự nhiên: 14/s</span>
                      <span>{REPLAY_MAX_SIMULATION_CPS}/s</span>
                    </div>
                  </div>

                  {/* 2. Thời lượng tối đa mỗi đoạn dán 3..15s */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="replay-max-op-slider"
                        className="font-medium text-primary"
                      >
                        Thời lượng tối đa mỗi đoạn dán
                      </label>
                      <span className="font-mono text-accent font-semibold tabular-nums">
                        {maxOpDurationSec} giây
                      </span>
                    </div>
                    <input
                      id="replay-max-op-slider"
                      type="range"
                      min={REPLAY_MIN_MAX_OP_SEC}
                      max={REPLAY_MAX_MAX_OP_SEC}
                      step={1}
                      value={maxOpDurationSec}
                      onChange={(e) => setMaxOpDurationSec(Number(e.target.value))}
                      className="w-full h-2 bg-panel rounded-full appearance-none cursor-pointer accent-[var(--accent-base)] focus-visible:ring-2 focus-visible:ring-[var(--border-focus)]"
                    />
                    <div className="flex items-center justify-between text-[10px] text-muted font-mono tabular-nums">
                      <span>{REPLAY_MIN_MAX_OP_SEC}s</span>
                      <span>Mặc định: 8s</span>
                      <span>{REPLAY_MAX_MAX_OP_SEC}s</span>
                    </div>
                  </div>

                  {/* 3. Camera mode + Kiểu mô phỏng */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-primary">Camera</span>
                      <div
                        role="group"
                        aria-label="Chế độ camera theo dõi"
                        className="inline-flex items-center p-0.5 rounded-[var(--radius-sm)] bg-panel border border-default"
                      >
                        {CAMERA_MODE_ITEMS.map((item) => (
                          <button
                            key={item.mode}
                            type="button"
                            onClick={() => setCameraMode(item.mode)}
                            className={`touch-target-h px-2 py-1 rounded-[var(--radius-xs)] text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                              cameraMode === item.mode
                                ? 'bg-accent text-accent-on'
                                : 'text-secondary hover:text-primary hover:bg-[var(--border-subtle)]'
                            }`}
                          >
                            {item.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-primary">Kiểu mô phỏng</span>
                      <div
                        role="group"
                        aria-label="Kiểu mô phỏng dán và chèn khối"
                        className="inline-flex items-center p-0.5 rounded-[var(--radius-sm)] bg-panel border border-default"
                      >
                        {(['char', 'line', 'instant'] as const).map((style) => (
                          <button
                            key={style}
                            type="button"
                            onClick={() => setSimulationStyle(style)}
                            className={`touch-target-h px-2 py-1 rounded-[var(--radius-xs)] text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                              simulationStyle === style
                                ? 'bg-accent text-accent-on'
                                : 'text-secondary hover:text-primary hover:bg-[var(--border-subtle)]'
                            }`}
                          >
                            {SIMULATION_STYLE_LABELS[style]}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* 4. Tự chuyển tab + Đặt lại về mặc định */}
                  <div className="flex flex-col justify-between gap-2">
                    <label className="touch-target-h inline-flex items-center gap-2 text-secondary cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={autoSwitchTab}
                        onChange={(e) => setAutoSwitchTab(e.target.checked)}
                        className="accent-[var(--accent-base)] cursor-pointer"
                      />
                      <span className="font-medium text-primary">Tự chuyển tab</span>
                    </label>

                    <button
                      type="button"
                      onClick={handleResetPlaybackDefaults}
                      className="touch-target-h self-start md:self-end px-3 py-1.5 rounded-[var(--radius-sm)] bg-panel hover:bg-app border border-default text-secondary hover:text-primary font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Đặt lại về mặc định</span>
                    </button>
                  </div>
                </section>
              )}
            </footer>
          </>
        )}
        </div>
      </div>
    </Profiler>
  );
};
