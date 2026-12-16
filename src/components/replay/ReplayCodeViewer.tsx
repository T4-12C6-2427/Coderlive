import React, {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Activity, LocateFixed } from 'lucide-react';
import { EditorTab } from '../../types';
import { useTheme } from '../../contexts/ThemeContext';
import { EditOp, EditOpKind, ReplayFrame, resolveOpKind } from '../../lib/replay/timelineEngine';
import {
  CodeTokenSpan,
  IncrementalLineStore,
  measureMonospaceCharWidth,
  tokenizeCodeLine,
} from '../../lib/replay/incrementalLineStore';
import {
  CameraViewportBounds,
  clampCameraToBounds,
  computeComfortBandTargets,
  createInitialCameraState,
  ReplayCameraMode,
  ReplayCameraState,
  stepReplayCamera,
} from '../../lib/replay/replayCamera';

export interface ReplayGutterMarkerLine {
  line: number;
  kind: Exclude<EditOpKind, 'type'>;
  label: string;
}

export interface ReplayFrameApplyOptions {
  displayTab?: EditorTab;
  isScrubbing?: boolean;
  isJump?: boolean;
  isTabSwitch?: boolean;
  isPlaying?: boolean;
  hidePasteMarkers?: boolean;
  gutterMarkerLines?: ReplayGutterMarkerLine[];
  reducedMotion?: boolean;
}

export interface ReplayCodeViewerHandle {
  applyReplayFrame: (frame: ReplayFrame, options?: ReplayFrameApplyOptions) => void;
  stepCamera: (dtMs: number, isPlaying?: boolean) => boolean;
  saveTabCamera: (tab: EditorTab) => void;
  restoreTabCamera: (tab: EditorTab, jumpToActive?: boolean) => void;
  triggerTabCrossfade: () => void;
  resumeAutoFollow: () => void;
  isAutoFollowPaused: () => boolean;
  getMaxFollowDeltaPx: () => number;
  resetMaxFollowDeltaPx: () => void;
  recordFrameTiming: (frameIntervalMs: number) => void;
  setViewportDisplayTab: (tab: EditorTab) => void;
  getLineAndColForTab: (tab: EditorTab, offset: number) => { line: number; col: number };
}

export interface ReplayCodeViewerProps {
  tab: EditorTab;
  maxLineCountHint?: number;
  gutterMarkerLines?: ReplayGutterMarkerLine[];
  hidePasteMarkers?: boolean;
  cameraMode?: ReplayCameraMode;
  reducedMotion?: boolean;
  renderTimestampsRef?: React.MutableRefObject<number[]>;
  onAutoFollowChange?: (paused: boolean) => void;
}

const CODE_PAD_LEFT = 12;
const CODE_PAD_RIGHT = 64;
const OVERSCAN_LINES = 20;
const OVERSCAN_SHIFT_MARGIN = 6;
const VIEWER_ROW_COMMIT_MIN_MS = 140;
const CARET_IDLE_DELAY_MS = 450;

interface HighlightWindowSpec {
  activeLineIndex: number;
  isBulk: boolean;
  isDelete: boolean;
  markLineStart: number;
  markLineEnd: number;
  markStartCol: number;
  markEndCol: number;
}

interface CommittedRowSnapshot {
  tab: EditorTab;
  startLine: number;
  totalLines: number;
  lines: string[];
  activeLineIndex: number;
  isBulk: boolean;
  isDelete: boolean;
  markStartLine: number;
  markEndLine: number;
  markStartCol: number;
  markEndCol: number;
}

interface ReplayLineRowProps {
  lineIndex: number;
  text: string;
  tab: EditorTab;
  rowHeightPx: number;
  charWidthPx: number;
  isActiveLine: boolean;
  isBulk: boolean;
  markCols: [number, number] | null;
}

const ReplayLineRow = memo<ReplayLineRowProps>(
  ({ lineIndex, text, tab, rowHeightPx, charWidthPx, isActiveLine, isBulk, markCols }) => {
    const tokens: CodeTokenSpan[] = useMemo(() => tokenizeCodeLine(tab, text), [tab, text]);
    const lineClass = isActiveLine
      ? isBulk
        ? 'cl-replay-bulk-line'
        : 'cl-replay-edit-line'
      : '';

    return (
      <div
        data-line-index={lineIndex}
        className={`relative whitespace-pre ${lineClass}`}
        style={{
          height: `${rowHeightPx}px`,
          lineHeight: `${rowHeightPx}px`,
          paddingLeft: `${CODE_PAD_LEFT}px`,
          paddingRight: `${CODE_PAD_RIGHT}px`,
        }}
      >
        {markCols && markCols[1] > markCols[0] && (
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute top-0.5 bottom-0.5 ${
              isBulk ? 'cl-replay-bulk-mark' : 'cl-replay-edit-mark'
            }`}
            style={{
              left: `${CODE_PAD_LEFT + markCols[0] * charWidthPx}px`,
              width: `${Math.max(charWidthPx * 0.5, (markCols[1] - markCols[0]) * charWidthPx)}px`,
            }}
          />
        )}
        <span className="relative z-[1]">
          {tokens.length === 0 ? (
            '\u200b'
          ) : (
            tokens.map((tok, i) =>
              tok.className ? (
                <span key={i} className={tok.className}>
                  {tok.text}
                </span>
              ) : (
                <React.Fragment key={i}>{tok.text}</React.Fragment>
              )
            )
          )}
        </span>
      </div>
    );
  },
  (prev, next) =>
    prev.lineIndex === next.lineIndex &&
    prev.text === next.text &&
    prev.tab === next.tab &&
    prev.rowHeightPx === next.rowHeightPx &&
    prev.charWidthPx === next.charWidthPx &&
    prev.isActiveLine === next.isActiveLine &&
    prev.isBulk === next.isBulk &&
    (prev.markCols?.[0] ?? -1) === (next.markCols?.[0] ?? -1) &&
    (prev.markCols?.[1] ?? -1) === (next.markCols?.[1] ?? -1)
);

function getBadgeChar(kind: Exclude<EditOpKind, 'type'>): string {
  switch (kind) {
    case 'paste':
      return 'D';
    case 'drop':
      return 'K';
    case 'tool':
      return 'C';
    case 'bulk':
    default:
      return 'N';
  }
}

function renderTokensToDom(container: HTMLElement, tab: EditorTab, lineText: string): void {
  const tokens = tokenizeCodeLine(tab, lineText);
  container.textContent = '';
  if (tokens.length === 0) {
    container.textContent = '\u200b';
    return;
  }
  const frag = document.createDocumentFragment();
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.className) {
      const span = document.createElement('span');
      span.className = tok.className;
      span.textContent = tok.text;
      frag.appendChild(span);
    } else {
      frag.appendChild(document.createTextNode(tok.text));
    }
  }
  container.appendChild(frag);
}

function readCodeLineHeightRatio(): number {
  if (typeof window === 'undefined') return 1.6;
  try {
    const raw = getComputedStyle(document.documentElement)
      .getPropertyValue('--code-line-height')
      .trim();
    const parsed = Number.parseFloat(raw);
    return Number.isFinite(parsed) && parsed >= 1.1 && parsed <= 2.6 ? parsed : 1.6;
  } catch {
    return 1.6;
  }
}

interface AppliedTracker {
  opCount: number;
  animOpIndex: number | null;
  animTyped: number;
  texts: Record<EditorTab, string | null>;
}

export const ReplayCodeViewer = forwardRef<ReplayCodeViewerHandle, ReplayCodeViewerProps>(
  function ReplayCodeViewer(
    {
      tab,
      maxLineCountHint = 100,
      gutterMarkerLines = [],
      hidePasteMarkers = false,
      cameraMode = 'smooth',
      reducedMotion = false,
      renderTimestampsRef,
      onAutoFollowChange,
    },
    ref
  ) {
    const { settings } = useTheme();
    const fontFamily = settings.editorFontFamily || 'var(--font-mono)';
    const fontSizePx = settings.editorFontSize || 13.5;

    const lineHeightRatio = useMemo(() => readCodeLineHeightRatio(), []);
    const rowHeightPx = Math.max(16, Math.round(fontSizePx * lineHeightRatio));
    const charWidthPx = useMemo(
      () => measureMonospaceCharWidth(fontFamily, fontSizePx),
      [fontFamily, fontSizePx]
    );

    const gutterDigits = Math.max(3, String(Math.max(1, maxLineCountHint)).length);
    const showLineNumbers = settings.editorLineNumbers;
    const gutterWidthPx = useMemo(() => {
      const numWidth = showLineNumbers ? Math.ceil(gutterDigits * charWidthPx) + 18 : 8;
      const badgeWidth = hidePasteMarkers ? 4 : 20;
      return numWidth + badgeWidth;
    }, [showLineNumbers, gutterDigits, charWidthPx, hidePasteMarkers]);

    const viewportRef = useRef<HTMLDivElement | null>(null);
    const crossfadeRef = useRef<HTMLDivElement | null>(null);
    const gutterLayerRef = useRef<HTMLDivElement | null>(null);
    const codeLayerRef = useRef<HTMLDivElement | null>(null);
    const liveLineOverlayRef = useRef<HTMLDivElement | null>(null);
    const caretRef = useRef<HTMLDivElement | null>(null);
    const vThumbRef = useRef<HTMLDivElement | null>(null);
    const hThumbRef = useRef<HTMLDivElement | null>(null);

    const storesRef = useRef<Record<EditorTab, IncrementalLineStore>>({
      html: new IncrementalLineStore(''),
      css: new IncrementalLineStore(''),
      js: new IncrementalLineStore(''),
    });

    const appliedRef = useRef<AppliedTracker>({
      opCount: -1,
      animOpIndex: null,
      animTyped: 0,
      texts: { html: null, css: null, js: null },
    });

    const activeTabRef = useRef<EditorTab>(tab);
    const cameraModeRef = useRef<ReplayCameraMode>(cameraMode);
    cameraModeRef.current = cameraMode;
    const reducedMotionRef = useRef<boolean>(reducedMotion);
    reducedMotionRef.current = reducedMotion;
    const hidePasteMarkersRef = useRef<boolean>(hidePasteMarkers);
    hidePasteMarkersRef.current = hidePasteMarkers;
    const rowHeightRef = useRef<number>(rowHeightPx);
    rowHeightRef.current = rowHeightPx;
    const charWidthRef = useRef<number>(charWidthPx);
    charWidthRef.current = charWidthPx;
    const gutterWidthRef = useRef<number>(gutterWidthPx);
    gutterWidthRef.current = gutterWidthPx;

    const viewportSizeRef = useRef<{ width: number; height: number }>({
      width: 640,
      height: 420,
    });

    const camerasByTabRef = useRef<Record<EditorTab, ReplayCameraState>>({
      html: createInitialCameraState(0, 0),
      css: createInitialCameraState(0, 0),
      js: createInitialCameraState(0, 0),
    });

    const caretPosRef = useRef<{
      tab: EditorTab;
      lineIndex: number;
      charCol: number;
      visualCol: number;
      lastMoveAt: number;
    }>({
      tab: tab,
      lineIndex: 0,
      charCol: 0,
      visualCol: 0,
      lastMoveAt: typeof performance !== 'undefined' ? performance.now() : 0,
    });

    const highlightRef = useRef<HighlightWindowSpec>({
      activeLineIndex: -1,
      isBulk: false,
      isDelete: false,
      markLineStart: -1,
      markLineEnd: -1,
      markStartCol: 0,
      markEndCol: 0,
    });

    const [autoFollowPaused, setAutoFollowPaused] = useState<boolean>(false);
    const autoFollowPausedRef = useRef<boolean>(false);
    const pendingFollowResumeJumpRef = useRef<boolean>(false);
    const pendingScrollTargetJumpRef = useRef<boolean>(false);

    const [showPerfOverlay, setShowPerfOverlay] = useState<boolean>(false);
    const [perfMetrics, setPerfMetrics] = useState<{
      p95Ms: number;
      longFrames: number;
      maxFollowPx: number;
      rendersPerSec: number;
      visibleRows: number;
      totalLines: number;
    }>({
      p95Ms: 16.7,
      longFrames: 0,
      maxFollowPx: 0,
      rendersPerSec: 0,
      visibleRows: 0,
      totalLines: 1,
    });

    const frameIntervalsRef = useRef<number[]>([]);
    const longFrameCountRef = useRef<number>(0);

    const [snapshot, setSnapshot] = useState<CommittedRowSnapshot>(() => ({
      tab,
      startLine: 0,
      totalLines: 1,
      lines: [''],
      activeLineIndex: -1,
      isBulk: false,
      isDelete: false,
      markStartLine: -1,
      markEndLine: -1,
      markStartCol: 0,
      markEndCol: 0,
    }));

    const committedWindowRef = useRef<{
      tab: EditorTab;
      startLine: number;
      endLine: number;
      totalLines: number;
      opCount: number;
      animOpIndex: number | null;
      animTyped: number;
      committedAt: number;
      liveOverlayActiveLine: number;
    }>({
      tab,
      startLine: -1,
      endLine: -1,
      totalLines: 1,
      opCount: -1,
      animOpIndex: null,
      animTyped: 0,
      committedAt: 0,
      liveOverlayActiveLine: -1,
    });

    const isPlayingRef = useRef<boolean>(false);
    const settleRafRef = useRef<number>(0);
    const crossfadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const touchLastRef = useRef<{ x: number; y: number } | null>(null);

    const getBoundsForTab = useCallback((targetTab: EditorTab): CameraViewportBounds => {
      const store = storesRef.current[targetTab];
      const vp = viewportSizeRef.current;
      const cw = charWidthRef.current;
      const rh = rowHeightRef.current;
      const maxCols = Math.max(store.getMaxLineLength(), caretPosRef.current.visualCol);
      return {
        viewportWidth: Math.max(120, vp.width),
        viewportHeight: Math.max(80, vp.height),
        gutterWidth: gutterWidthRef.current,
        contentWidth: CODE_PAD_LEFT + maxCols * cw + CODE_PAD_RIGHT,
        contentHeight: Math.max(vp.height, store.getLineCount() * rh + Math.round(rh * 2)),
        rowHeight: rh,
      };
    }, []);

    const setPauseAutoFollow = useCallback(
      (paused: boolean) => {
        if (autoFollowPausedRef.current === paused) return;
        autoFollowPausedRef.current = paused;
        setAutoFollowPaused(paused);
        onAutoFollowChange?.(paused);
      },
      [onAutoFollowChange]
    );

    const applyCameraTransformsToDom = useCallback((targetTab: EditorTab) => {
      const cam = camerasByTabRef.current[targetTab];
      const rh = rowHeightRef.current;
      const cw = charWidthRef.current;
      const gw = gutterWidthRef.current;
      const startLine = Math.max(0, committedWindowRef.current.startLine);
      const baseTopOffset = startLine * rh - cam.y;

      const camXRounded = Math.round(cam.x);
      const baseTopRounded = Math.round(baseTopOffset);

      if (gutterLayerRef.current) {
        gutterLayerRef.current.style.transform = `translate3d(0px, ${baseTopRounded}px, 0px)`;
      }
      if (codeLayerRef.current) {
        codeLayerRef.current.style.transform = `translate3d(${-camXRounded}px, ${baseTopRounded}px, 0px)`;
      }

      const liveOverlay = liveLineOverlayRef.current;
      if (liveOverlay && committedWindowRef.current.liveOverlayActiveLine >= 0) {
        const lineY = Math.round(committedWindowRef.current.liveOverlayActiveLine * rh - cam.y);
        liveOverlay.style.transform = `translate3d(${gw + CODE_PAD_LEFT - camXRounded}px, ${lineY}px, 0px)`;
      }

      const caretEl = caretRef.current;
      if (caretEl) {
        const cPos = caretPosRef.current;
        if (cPos.tab === targetTab) {
          const cx = Math.round(gw + CODE_PAD_LEFT + cPos.visualCol * cw - cam.x);
          const cy = Math.round(cPos.lineIndex * rh - cam.y + 2);
          caretEl.style.opacity = cx >= gw - 2 ? '1' : '0';
          caretEl.style.height = `${Math.max(14, rh - 4)}px`;
          caretEl.style.transform = `translate3d(${cx}px, ${cy}px, 0px)`;
        } else {
          caretEl.style.opacity = '0';
        }
      }

      // Cập nhật thanh cuộn tùy chỉnh (GPU transform)
      const bounds = getBoundsForTab(targetTab);
      const maxY = Math.max(0, bounds.contentHeight - bounds.viewportHeight);
      const maxX = Math.max(0, bounds.contentWidth - Math.max(40, bounds.viewportWidth - gw));

      if (vThumbRef.current) {
        if (maxY <= 1 || bounds.viewportHeight <= 0) {
          vThumbRef.current.style.opacity = '0';
        } else {
          const trackH = Math.max(24, bounds.viewportHeight - 12);
          const thumbH = Math.max(
            24,
            Math.round((bounds.viewportHeight / bounds.contentHeight) * trackH)
          );
          const maxTravel = Math.max(1, trackH - thumbH);
          const thumbY = Math.round((cam.y / maxY) * maxTravel);
          vThumbRef.current.style.opacity = '1';
          vThumbRef.current.style.height = `${thumbH}px`;
          vThumbRef.current.style.transform = `translate3d(0px, ${thumbY}px, 0px)`;
        }
      }

      if (hThumbRef.current) {
        const codeVpW = Math.max(40, bounds.viewportWidth - gw);
        if (maxX <= 1) {
          hThumbRef.current.style.opacity = '0';
        } else {
          const trackW = Math.max(24, codeVpW - 12);
          const thumbW = Math.max(28, Math.round((codeVpW / bounds.contentWidth) * trackW));
          const maxTravel = Math.max(1, trackW - thumbW);
          const thumbX = Math.round((cam.x / maxX) * maxTravel);
          hThumbRef.current.style.opacity = '1';
          hThumbRef.current.style.width = `${thumbW}px`;
          hThumbRef.current.style.transform = `translate3d(${thumbX}px, 0px, 0px)`;
        }
      }
    }, [getBoundsForTab]);

    const commitWindowSnapshot = useCallback(
      (targetTab: EditorTab, force = false) => {
        const store = storesRef.current[targetTab];
        const totalLines = store.getLineCount();
        const cam = camerasByTabRef.current[targetTab];
        const rh = rowHeightRef.current;
        const vpH = Math.max(80, viewportSizeRef.current.height);

        const firstVisible = Math.max(0, Math.floor(cam.y / rh));
        const lastVisible = Math.min(totalLines - 1, Math.ceil((cam.y + vpH) / rh));

        const prevWin = committedWindowRef.current;
        const needsTabReset = prevWin.tab !== targetTab || prevWin.startLine < 0;
        const overscanOutOfRange =
          needsTabReset ||
          (firstVisible < prevWin.startLine + OVERSCAN_SHIFT_MARGIN && prevWin.startLine > 0) ||
          (lastVisible > prevWin.endLine - OVERSCAN_SHIFT_MARGIN &&
            prevWin.endLine < totalLines - 1) ||
          prevWin.endLine >= totalLines;

        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const dataDirty =
          prevWin.opCount !== appliedRef.current.opCount ||
          prevWin.animOpIndex !== appliedRef.current.animOpIndex ||
          prevWin.animTyped !== appliedRef.current.animTyped ||
          prevWin.totalLines !== totalLines;

        if (!force && !overscanOutOfRange && !dataDirty) {
          return;
        }
        if (!force && !overscanOutOfRange && now - prevWin.committedAt < VIEWER_ROW_COMMIT_MIN_MS) {
          return;
        }

        const startLine = Math.max(0, firstVisible - OVERSCAN_LINES);
        const endLine = Math.min(totalLines - 1, Math.max(startLine, lastVisible + OVERSCAN_LINES));
        const linesSlice: string[] = [];
        for (let i = startLine; i <= endLine; i++) {
          linesSlice.push(store.getLine(i));
        }

        const hl = highlightRef.current;
        committedWindowRef.current = {
          tab: targetTab,
          startLine,
          endLine,
          totalLines,
          opCount: appliedRef.current.opCount,
          animOpIndex: appliedRef.current.animOpIndex,
          animTyped: appliedRef.current.animTyped,
          committedAt: now,
          liveOverlayActiveLine: -1,
        };

        if (liveLineOverlayRef.current) {
          liveLineOverlayRef.current.style.display = 'none';
        }

        setSnapshot({
          tab: targetTab,
          startLine,
          totalLines,
          lines: linesSlice,
          activeLineIndex: hl.activeLineIndex,
          isBulk: hl.isBulk,
          isDelete: hl.isDelete,
          markStartLine: hl.markLineStart,
          markEndLine: hl.markLineEnd,
          markStartCol: hl.markStartCol,
          markEndCol: hl.markEndCol,
        });

        applyCameraTransformsToDom(targetTab);
      },
      [applyCameraTransformsToDom]
    );

    const updateLiveOverlayLine = useCallback(
      (targetTab: EditorTab, lineIndex: number) => {
        const el = liveLineOverlayRef.current;
        if (!el) return;
        const win = committedWindowRef.current;
        if (lineIndex < win.startLine || lineIndex > win.endLine) {
          el.style.display = 'none';
          win.liveOverlayActiveLine = -1;
          return;
        }
        const store = storesRef.current[targetTab];
        const text = store.getLine(lineIndex);
        renderTokensToDom(el, targetTab, text);
        win.liveOverlayActiveLine = lineIndex;
        el.style.display = 'block';
        el.style.height = `${rowHeightRef.current}px`;
        el.style.lineHeight = `${rowHeightRef.current}px`;
        el.style.boxShadow = highlightRef.current.isBulk
          ? 'inset 0 0 0 9999px var(--color-warning-soft)'
          : 'inset 0 0 0 9999px var(--code-line-highlight)';
        applyCameraTransformsToDom(targetTab);
      },
      [applyCameraTransformsToDom]
    );

    const stepCameraInternal = useCallback(
      (dtMs: number, playingFlag?: boolean): boolean => {
        if (typeof playingFlag === 'boolean') {
          isPlayingRef.current = playingFlag;
        }
        const currentTab = activeTabRef.current;
        const store = storesRef.current[currentTab];
        const bounds = getBoundsForTab(currentTab);
        const cam = camerasByTabRef.current[currentTab];

        // Kiểm tra chớp nháy con trỏ khi đứng yên >= 450ms
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (caretRef.current) {
          const idle = now - caretPosRef.current.lastMoveAt >= CARET_IDLE_DELAY_MS;
          if (idle && !reducedMotionRef.current) {
            caretRef.current.classList.add('cl-replay-caret-idle');
          } else {
            caretRef.current.classList.remove('cl-replay-caret-idle');
          }
        }

        if (autoFollowPausedRef.current || cameraModeRef.current === 'off') {
          const clamped = clampCameraToBounds(cam.x, cam.y, bounds);
          if (clamped.x !== cam.x || clamped.y !== cam.y) {
            camerasByTabRef.current[currentTab] = {
              ...cam,
              x: clamped.x,
              y: clamped.y,
              targetX: clamped.x,
              targetY: clamped.y,
              vx: 0,
              vy: 0,
              isJumping: false,
            };
            applyCameraTransformsToDom(currentTab);
            commitWindowSnapshot(currentTab, false);
          }
          return false;
        }

        const cPos = caretPosRef.current;
        const caretX = CODE_PAD_LEFT + cPos.visualCol * charWidthRef.current;
        const caretY = cPos.lineIndex * rowHeightRef.current;

        const targets = computeComfortBandTargets(
          caretX,
          caretY,
          cam.targetX,
          cam.targetY,
          cam.x,
          cam.y,
          bounds,
          cameraModeRef.current
        );

        const wantsJump =
          pendingFollowResumeJumpRef.current || pendingScrollTargetJumpRef.current;
        pendingFollowResumeJumpRef.current = false;
        pendingScrollTargetJumpRef.current = false;

        const nextCam = stepReplayCamera(cam, targets.targetX, targets.targetY, dtMs, {
          isExplicitJump: wantsJump,
          snapInstant: reducedMotionRef.current,
          maxFollowStepPx: 40,
          smoothTimeSec: 0.12,
        });

        camerasByTabRef.current[currentTab] = nextCam;
        applyCameraTransformsToDom(currentTab);

        // Kiểm tra dịch chuyển khung ảo hoá khi đang cuộn
        const rh = rowHeightRef.current;
        const vpH = Math.max(80, bounds.viewportHeight);
        const totalLines = store.getLineCount();
        const firstVisible = Math.max(0, Math.floor(nextCam.y / rh));
        const lastVisible = Math.min(totalLines - 1, Math.ceil((nextCam.y + vpH) / rh));
        const win = committedWindowRef.current;

        if (
          (firstVisible < win.startLine + OVERSCAN_SHIFT_MARGIN && win.startLine > 0) ||
          (lastVisible > win.endLine - OVERSCAN_SHIFT_MARGIN && win.endLine < totalLines - 1)
        ) {
          commitWindowSnapshot(currentTab, false);
        }

        return (
          nextCam.isJumping ||
          Math.abs(nextCam.targetX - nextCam.x) > 0.25 ||
          Math.abs(nextCam.targetY - nextCam.y) > 0.25 ||
          Math.abs(nextCam.vx) > 0.5 ||
          Math.abs(nextCam.vy) > 0.5
        );
      },
      [applyCameraTransformsToDom, commitWindowSnapshot, getBoundsForTab]
    );

    const scheduleIdleSettleLoop = useCallback(() => {
      if (isPlayingRef.current || settleRafRef.current) return;
      let lastTs = performance.now();
      const tick = (now: number) => {
        settleRafRef.current = 0;
        if (isPlayingRef.current) return;
        const dt = Math.min(50, Math.max(1, now - lastTs));
        lastTs = now;
        const stillMoving = stepCameraInternal(dt, false);
        if (stillMoving) {
          settleRafRef.current = requestAnimationFrame(tick);
        } else {
          commitWindowSnapshot(activeTabRef.current, true);
        }
      };
      settleRafRef.current = requestAnimationFrame(tick);
    }, [commitWindowSnapshot, stepCameraInternal]);

    const applyReplayFrame = useCallback(
      (frame: ReplayFrame, options: ReplayFrameApplyOptions = {}) => {
        const targetTab = options.displayTab ?? activeTabRef.current;
        const tabChanged = targetTab !== activeTabRef.current;
        if (tabChanged) {
          activeTabRef.current = targetTab;
        }
        if (typeof options.isPlaying === 'boolean') {
          isPlayingRef.current = options.isPlaying;
        }
        if (typeof options.hidePasteMarkers === 'boolean') {
          hidePasteMarkersRef.current = options.hidePasteMarkers;
        }
        if (typeof options.reducedMotion === 'boolean') {
          reducedMotionRef.current = options.reducedMotion;
        }

        const prev = appliedRef.current;
        const curAnim = frame.animating;
        const curAnimIdx = curAnim ? curAnim.opIndex : null;
        const curAnimTyped = curAnim ? curAnim.typed : 0;

        // 1. Cập nhật IncrementalLineStore cho từng tab (O(dòng thay đổi) khi gõ/mô phỏng; reset khi seek)
        const tabs: EditorTab[] = ['html', 'css', 'js'];
        let singleLineUpdateOnly = false;
        let updatedCaretLineHint = -1;

        for (let ti = 0; ti < tabs.length; ti++) {
          const t = tabs[ti];
          const nextText = frame.texts[t];
          if (prev.texts[t] === nextText) continue;

          const store = storesRef.current[t];
          let updatedViaDelta = false;

          if (
            curAnim &&
            curAnim.op.tab === t &&
            prev.animOpIndex === curAnim.opIndex &&
            prev.opCount === frame.opCount &&
            curAnim.typed >= prev.animTyped
          ) {
            const deltaIns = curAnim.op.ins.slice(prev.animTyped, curAnim.typed);
            const summary = store.applyDelta(curAnim.op.pos + prev.animTyped, 0, deltaIns);
            if (store.getTextLength() === nextText.length) {
              updatedViaDelta = true;
              if (t === targetTab && summary.lineDelta === 0 && summary.startLine === summary.endLine) {
                singleLineUpdateOnly = true;
                updatedCaretLineHint = summary.startLine;
              }
            }
          } else if (
            !curAnim &&
            prev.animOpIndex !== null &&
            prev.animOpIndex === frame.opCount - 1 &&
            frame.lastOp &&
            frame.lastOp.tab === t
          ) {
            const op = frame.lastOp;
            const remIns = op.ins.slice(prev.animTyped);
            const summary = store.applyDelta(op.pos + prev.animTyped, 0, remIns);
            if (store.getTextLength() === nextText.length) {
              updatedViaDelta = true;
              if (t === targetTab && summary.lineDelta === 0 && summary.startLine === summary.endLine) {
                singleLineUpdateOnly = true;
                updatedCaretLineHint = summary.startLine;
              }
            }
          } else if (
            curAnim &&
            curAnim.op.tab === t &&
            prev.animOpIndex === null &&
            prev.opCount === frame.opCount
          ) {
            const op = curAnim.op;
            const summary = store.applyDelta(op.pos, op.del, op.ins.slice(0, curAnim.typed));
            if (store.getTextLength() === nextText.length) {
              updatedViaDelta = true;
              if (t === targetTab && summary.lineDelta === 0 && summary.startLine === summary.endLine) {
                singleLineUpdateOnly = true;
                updatedCaretLineHint = summary.startLine;
              }
            }
          } else if (
            !curAnim &&
            prev.animOpIndex === null &&
            frame.opCount === prev.opCount + 1 &&
            frame.lastOp &&
            frame.lastOp.tab === t
          ) {
            const op = frame.lastOp;
            const summary = store.applyDelta(op.pos, op.del, op.ins);
            if (store.getTextLength() === nextText.length) {
              updatedViaDelta = true;
              if (t === targetTab && summary.lineDelta === 0 && summary.startLine === summary.endLine) {
                singleLineUpdateOnly = true;
                updatedCaretLineHint = summary.startLine;
              }
            }
          }

          if (!updatedViaDelta) {
            store.resetFromText(nextText);
            singleLineUpdateOnly = false;
          }
          prev.texts[t] = nextText;
        }

        prev.opCount = frame.opCount;
        prev.animOpIndex = curAnimIdx;
        prev.animTyped = curAnimTyped;

        // 2. Tính vị trí con trỏ & vùng highlight trên tab đang hiển thị
        const activeStore = storesRef.current[targetTab];
        const focusOp: EditOp | null = curAnim?.op ?? frame.lastOp ?? null;
        let caretOffset = 0;

        if (focusOp && focusOp.tab === targetTab) {
          const typedLen = curAnim ? curAnim.typed : focusOp.ins.length;
          const isDel = typedLen === 0 && focusOp.del > 0;
          caretOffset = Math.min(
            activeStore.getTextLength(),
            isDel ? focusOp.pos : focusOp.pos + typedLen
          );

          const markFrom = Math.min(activeStore.getTextLength(), focusOp.pos);
          const markTo = Math.min(
            activeStore.getTextLength(),
            focusOp.pos + Math.min(typedLen, 600)
          );
          const { lineIndex: activeLineIndex } = activeStore.getLineAndCol(caretOffset);
          const fromLC = activeStore.getLineAndCol(markFrom);
          const toLC = activeStore.getLineAndCol(markTo);
          const kind = curAnim?.kind ?? resolveOpKind(focusOp);
          const isBulk = !hidePasteMarkersRef.current && kind !== 'type';

          highlightRef.current = {
            activeLineIndex,
            isBulk,
            isDelete: isDel,
            markLineStart: isDel ? -1 : fromLC.lineIndex,
            markLineEnd: isDel ? -1 : toLC.lineIndex,
            markStartCol: isDel ? 0 : activeStore.getVisualColumn(fromLC.lineIndex, fromLC.col, 2),
            markEndCol: isDel ? 0 : activeStore.getVisualColumn(toLC.lineIndex, toLC.col, 2),
          };
        } else {
          caretOffset = 0;
          highlightRef.current = {
            activeLineIndex: -1,
            isBulk: false,
            isDelete: false,
            markLineStart: -1,
            markLineEnd: -1,
            markStartCol: 0,
            markEndCol: 0,
          };
        }

        const lc = activeStore.getLineAndCol(caretOffset);
        const visualCol = activeStore.getVisualColumn(lc.lineIndex, lc.col, 2);
        const caretMoved =
          caretPosRef.current.tab !== targetTab ||
          caretPosRef.current.lineIndex !== lc.lineIndex ||
          caretPosRef.current.charCol !== lc.col;

        if (caretMoved) {
          caretPosRef.current = {
            tab: targetTab,
            lineIndex: lc.lineIndex,
            charCol: lc.col,
            visualCol,
            lastMoveAt: typeof performance !== 'undefined' ? performance.now() : Date.now(),
          };
          if (caretRef.current) {
            caretRef.current.classList.remove('cl-replay-caret-idle');
          }
        }

        // 3. Nếu đang tua (scrub), đổi tab hoặc reduced-motion -> xử lý nhảy camera tức thì / ease-in-out
        const bounds = getBoundsForTab(targetTab);
        const cam = camerasByTabRef.current[targetTab];
        const caretX = CODE_PAD_LEFT + visualCol * charWidthRef.current;
        const caretY = lc.lineIndex * rowHeightRef.current;

        if (!autoFollowPausedRef.current && cameraModeRef.current !== 'off') {
          const targets = computeComfortBandTargets(
            caretX,
            caretY,
            cam.targetX,
            cam.targetY,
            cam.x,
            cam.y,
            bounds,
            cameraModeRef.current
          );

          if (options.isScrubbing || reducedMotionRef.current) {
            camerasByTabRef.current[targetTab] = stepReplayCamera(
              cam,
              targets.targetX,
              targets.targetY,
              16,
              { snapInstant: true }
            );
          } else {
            const dist = Math.hypot(targets.targetX - cam.x, targets.targetY - cam.y);
            const bigThreshold = Math.max(bounds.viewportHeight * 0.85, bounds.rowHeight * 18);
            if (options.isJump || options.isTabSwitch || dist > bigThreshold) {
              pendingScrollTargetJumpRef.current = true;
            }
          }
        }

        // 4. Đẩy chữ trực tiếp bằng lớp Live Line Overlay nếu chỉ gõ trên cùng 1 dòng (0 React render!)
        if (
          singleLineUpdateOnly &&
          updatedCaretLineHint >= 0 &&
          updatedCaretLineHint === lc.lineIndex &&
          !options.isScrubbing &&
          !options.isJump &&
          !options.isTabSwitch &&
          committedWindowRef.current.tab === targetTab &&
          committedWindowRef.current.startLine >= 0
        ) {
          updateLiveOverlayLine(targetTab, updatedCaretLineHint);
          if (!isPlayingRef.current) {
            scheduleIdleSettleLoop();
          }
          return;
        }

        const forceCommit =
          tabChanged ||
          Boolean(options.isScrubbing) ||
          Boolean(options.isJump) ||
          !isPlayingRef.current;

        commitWindowSnapshot(targetTab, forceCommit);
        if (!isPlayingRef.current && !options.isScrubbing) {
          scheduleIdleSettleLoop();
        }
      },
      [
        commitWindowSnapshot,
        getBoundsForTab,
        scheduleIdleSettleLoop,
        updateLiveOverlayLine,
      ]
    );

    const triggerTabCrossfade = useCallback(() => {
      const el = crossfadeRef.current;
      if (!el || reducedMotionRef.current) return;
      if (crossfadeTimerRef.current) clearTimeout(crossfadeTimerRef.current);
      el.style.opacity = '0.35';
      crossfadeTimerRef.current = setTimeout(() => {
        crossfadeTimerRef.current = null;
        if (crossfadeRef.current) {
          crossfadeRef.current.style.opacity = '1';
        }
      }, 24);
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        applyReplayFrame,
        stepCamera: stepCameraInternal,
        saveTabCamera: (t: EditorTab) => {
          camerasByTabRef.current[t] = { ...camerasByTabRef.current[t] };
        },
        restoreTabCamera: (t: EditorTab, jumpToActive = false) => {
          activeTabRef.current = t;
          const bounds = getBoundsForTab(t);
          const clamped = clampCameraToBounds(
            camerasByTabRef.current[t].x,
            camerasByTabRef.current[t].y,
            bounds
          );
          camerasByTabRef.current[t] = {
            ...camerasByTabRef.current[t],
            x: clamped.x,
            y: clamped.y,
            targetX: clamped.x,
            targetY: clamped.y,
            vx: 0,
            vy: 0,
            isJumping: false,
          };
          if (jumpToActive) {
            pendingScrollTargetJumpRef.current = true;
          }
          commitWindowSnapshot(t, true);
          if (!isPlayingRef.current) {
            scheduleIdleSettleLoop();
          }
        },
        triggerTabCrossfade,
        resumeAutoFollow: () => {
          setPauseAutoFollow(false);
          pendingFollowResumeJumpRef.current = true;
          if (!isPlayingRef.current) {
            scheduleIdleSettleLoop();
          }
        },
        isAutoFollowPaused: () => autoFollowPausedRef.current,
        getMaxFollowDeltaPx: () => {
          return Math.max(
            camerasByTabRef.current.html.maxFollowDeltaPx,
            camerasByTabRef.current.css.maxFollowDeltaPx,
            camerasByTabRef.current.js.maxFollowDeltaPx
          );
        },
        resetMaxFollowDeltaPx: () => {
          camerasByTabRef.current.html.maxFollowDeltaPx = 0;
          camerasByTabRef.current.css.maxFollowDeltaPx = 0;
          camerasByTabRef.current.js.maxFollowDeltaPx = 0;
        },
        recordFrameTiming: (frameIntervalMs: number) => {
          if (!Number.isFinite(frameIntervalMs) || frameIntervalMs <= 0 || frameIntervalMs > 150) {
            return;
          }
          const arr = frameIntervalsRef.current;
          arr.push(frameIntervalMs);
          if (arr.length > 120) arr.shift();
          if (frameIntervalMs > 20) {
            longFrameCountRef.current += 1;
          }
        },
        setViewportDisplayTab: (t: EditorTab) => {
          if (activeTabRef.current !== t) {
            activeTabRef.current = t;
            commitWindowSnapshot(t, true);
          }
        },
        getLineAndColForTab: (t: EditorTab, offset: number) => {
          const lc = storesRef.current[t].getLineAndCol(offset);
          return { line: lc.lineIndex + 1, col: lc.col + 1 };
        },
      }),
      [
        applyReplayFrame,
        commitWindowSnapshot,
        getBoundsForTab,
        scheduleIdleSettleLoop,
        setPauseAutoFollow,
        stepCameraInternal,
        triggerTabCrossfade,
      ]
    );

    // Theo dõi kích thước khung nhìn qua ResizeObserver (không đọc layout trong rAF)
    useEffect(() => {
      const el = viewportRef.current;
      if (!el) return;

      const updateSize = (w: number, h: number) => {
        if (w <= 0 || h <= 0) return;
        viewportSizeRef.current = { width: w, height: h };
        commitWindowSnapshot(activeTabRef.current, true);
      };

      updateSize(el.clientWidth, el.clientHeight);
      if (typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const rect = entry.contentRect;
          updateSize(rect.width, rect.height);
        }
      });
      ro.observe(el);
      return () => ro.disconnect();
    }, [commitWindowSnapshot]);

    // Cập nhật hiển thị ngay khi đổi tab từ React
    useEffect(() => {
      if (activeTabRef.current !== tab) {
        activeTabRef.current = tab;
        commitWindowSnapshot(tab, true);
      }
    }, [tab, commitWindowSnapshot]);

    // Tự căn camera êm ái khi đổi chế độ Camera sang Mượt hoặc Bám sát
    useEffect(() => {
      if (cameraMode !== 'off' && !autoFollowPausedRef.current) {
        pendingScrollTargetJumpRef.current = true;
        if (!isPlayingRef.current) {
          scheduleIdleSettleLoop();
        }
      }
    }, [cameraMode, scheduleIdleSettleLoop]);

    // Xử lý cuộn chuột thủ công (non-passive wheel) & chạm kéo (touch pan) -> tạm dừng theo dõi tự động
    useEffect(() => {
      const el = viewportRef.current;
      if (!el) return;

      const panCameraBy = (dx: number, dy: number) => {
        const curTab = activeTabRef.current;
        const bounds = getBoundsForTab(curTab);
        const cam = camerasByTabRef.current[curTab];
        const clamped = clampCameraToBounds(cam.x + dx, cam.y + dy, bounds);
        camerasByTabRef.current[curTab] = {
          ...cam,
          x: clamped.x,
          y: clamped.y,
          targetX: clamped.x,
          targetY: clamped.y,
          vx: 0,
          vy: 0,
          isJumping: false,
        };
        setPauseAutoFollow(true);
        applyCameraTransformsToDom(curTab);
        commitWindowSnapshot(curTab, false);
      };

      const onWheel = (e: WheelEvent) => {
        e.preventDefault();
        const factor = e.deltaMode === 1 ? rowHeightRef.current : e.deltaMode === 2 ? 240 : 1;
        panCameraBy(e.deltaX * factor, e.deltaY * factor);
      };

      const onTouchStart = (e: TouchEvent) => {
        if (e.touches.length === 1) {
          touchLastRef.current = {
            x: e.touches[0].clientX,
            y: e.touches[0].clientY,
          };
        }
      };

      const onTouchMove = (e: TouchEvent) => {
        if (e.touches.length !== 1 || !touchLastRef.current) return;
        e.preventDefault();
        const curX = e.touches[0].clientX;
        const curY = e.touches[0].clientY;
        const dx = touchLastRef.current.x - curX;
        const dy = touchLastRef.current.y - curY;
        touchLastRef.current = { x: curX, y: curY };
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
          panCameraBy(dx, dy);
        }
      };

      const onTouchEnd = () => {
        touchLastRef.current = null;
      };

      const onKeyDown = (e: KeyboardEvent) => {
        const stepY = rowHeightRef.current * 3;
        const pageY = Math.max(120, viewportSizeRef.current.height * 0.8);
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          panCameraBy(0, stepY);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          panCameraBy(0, -stepY);
        } else if (e.key === 'PageDown') {
          e.preventDefault();
          panCameraBy(0, pageY);
        } else if (e.key === 'PageUp') {
          e.preventDefault();
          panCameraBy(0, -pageY);
        }
      };

      el.addEventListener('wheel', onWheel, { passive: false });
      el.addEventListener('touchstart', onTouchStart, { passive: true });
      el.addEventListener('touchmove', onTouchMove, { passive: false });
      el.addEventListener('touchend', onTouchEnd, { passive: true });
      el.addEventListener('keydown', onKeyDown);

      return () => {
        el.removeEventListener('wheel', onWheel);
        el.removeEventListener('touchstart', onTouchStart);
        el.removeEventListener('touchmove', onTouchMove);
        el.removeEventListener('touchend', onTouchEnd);
        el.removeEventListener('keydown', onKeyDown);
      };
    }, [applyCameraTransformsToDom, commitWindowSnapshot, getBoundsForTab, setPauseAutoFollow]);

    // Cập nhật số liệu overlay "Hiệu năng phát lại" mỗi 400ms chỉ khi đang mở
    useEffect(() => {
      if (!showPerfOverlay) return;
      const updateStats = () => {
        const arr = frameIntervalsRef.current;
        let p95 = 16.7;
        if (arr.length > 0) {
          const sorted = [...arr].sort((a, b) => a - b);
          p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
        }
        const now = performance.now();
        let rendersPerSec = 0;
        if (renderTimestampsRef?.current) {
          const cutoff = now - 1000;
          rendersPerSec = renderTimestampsRef.current.filter((t) => t >= cutoff).length;
        }
        const maxFollowPx = Math.max(
          camerasByTabRef.current.html.maxFollowDeltaPx,
          camerasByTabRef.current.css.maxFollowDeltaPx,
          camerasByTabRef.current.js.maxFollowDeltaPx
        );
        setPerfMetrics({
          p95Ms: Number(p95.toFixed(1)),
          longFrames: longFrameCountRef.current,
          maxFollowPx: Number(maxFollowPx.toFixed(1)),
          rendersPerSec,
          visibleRows: snapshot.lines.length,
          totalLines: snapshot.totalLines,
        });
      };
      updateStats();
      const timer = setInterval(updateStats, 400);
      return () => clearInterval(timer);
    }, [showPerfOverlay, renderTimestampsRef, snapshot.lines.length, snapshot.totalLines]);

    useEffect(() => {
      return () => {
        if (settleRafRef.current) cancelAnimationFrame(settleRafRef.current);
        if (crossfadeTimerRef.current) clearTimeout(crossfadeTimerRef.current);
      };
    }, []);

    // Ánh xạ nhanh các dấu gutter theo số dòng (1-indexed -> 0-indexed)
    const gutterMarkerMap = useMemo(() => {
      const map = new Map<number, ReplayGutterMarkerLine>();
      if (hidePasteMarkers || !gutterMarkerLines.length) return map;
      for (const m of gutterMarkerLines) {
        map.set(m.line - 1, m);
      }
      return map;
    }, [hidePasteMarkers, gutterMarkerLines]);

    const handleResumeAutoFollowClick = useCallback(() => {
      setPauseAutoFollow(false);
      pendingFollowResumeJumpRef.current = true;
      if (!isPlayingRef.current) {
        scheduleIdleSettleLoop();
      }
    }, [scheduleIdleSettleLoop, setPauseAutoFollow]);

    return (
      <div
        ref={viewportRef}
        tabIndex={0}
        aria-label="Trình xem mã nguồn quá trình"
        className="cl-replay-viewport outline-none"
        style={{
          fontFamily,
          fontSize: `${fontSizePx}px`,
        }}
      >
        <div
          ref={crossfadeRef}
          className="cl-replay-tab-crossfade relative w-full h-full"
          style={{ opacity: 1 }}
        >
          {/* Cột mã nguồn (nằm dưới cột số dòng, di chuyển bằng GPU translate3d) */}
          <div
            className="absolute inset-y-0 right-0 overflow-hidden"
            style={{ left: `${gutterWidthPx}px` }}
          >
            <div
              ref={codeLayerRef}
              className="will-change-transform"
              style={{ transform: 'translate3d(0px, 0px, 0px)' }}
            >
              {snapshot.lines.map((lineText, idx) => {
                const lineIndex = snapshot.startLine + idx;
                const isActive = lineIndex === snapshot.activeLineIndex;
                let markCols: [number, number] | null = null;
                if (
                  !snapshot.isDelete &&
                  snapshot.markStartLine >= 0 &&
                  lineIndex >= snapshot.markStartLine &&
                  lineIndex <= snapshot.markEndLine
                ) {
                  const startCol =
                    lineIndex === snapshot.markStartLine ? snapshot.markStartCol : 0;
                  const endCol =
                    lineIndex === snapshot.markEndLine
                      ? snapshot.markEndCol
                      : Math.max(startCol, lineText.length);
                  if (endCol > startCol) {
                    markCols = [startCol, endCol];
                  }
                }
                return (
                  <ReplayLineRow
                    key={lineIndex}
                    lineIndex={lineIndex}
                    text={lineText}
                    tab={snapshot.tab}
                    rowHeightPx={rowHeightPx}
                    charWidthPx={charWidthPx}
                    isActiveLine={isActive}
                    isBulk={snapshot.isBulk}
                    markCols={markCols}
                  />
                );
              })}
            </div>
          </div>

          {/* Lớp phủ dòng đang gõ (cập nhật trực tiếp 60Hz giữa các nhịp commit React) */}
          <div
            ref={liveLineOverlayRef}
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 whitespace-pre will-change-transform z-[5]"
            style={{
              display: 'none',
              minWidth: '100%',
              backgroundColor: 'var(--bg-editor-surface, var(--code-bg))',
              boxShadow: 'inset 0 0 0 9999px var(--code-line-highlight)',
              paddingRight: `${CODE_PAD_RIGHT}px`,
            }}
          />

          {/* Cột số dòng & nhãn nguồn cố định chiều ngang, trượt dọc bằng GPU translate3d */}
          <div
            aria-hidden="true"
            className="absolute inset-y-0 left-0 overflow-hidden select-none z-10"
            style={{
              width: `${gutterWidthPx}px`,
              backgroundColor: 'var(--bg-editor-surface, var(--code-gutter))',
              borderRight: '1px solid var(--border-subtle)',
              color: 'var(--text-muted)',
            }}
          >
            <div
              ref={gutterLayerRef}
              className="will-change-transform"
              style={{ transform: 'translate3d(0px, 0px, 0px)' }}
            >
              {snapshot.lines.map((_, idx) => {
                const lineIndex = snapshot.startLine + idx;
                const marker = gutterMarkerMap.get(lineIndex);
                const isActive = lineIndex === snapshot.activeLineIndex;
                return (
                  <div
                    key={lineIndex}
                    className={`flex items-center justify-end gap-1 px-1.5 font-mono text-[0.84em] tabular-nums ${
                      isActive ? 'text-primary font-semibold' : ''
                    }`}
                    style={{
                      height: `${rowHeightPx}px`,
                      lineHeight: `${rowHeightPx}px`,
                    }}
                  >
                    {!hidePasteMarkers && (
                      <span className="w-3.5 h-3.5 inline-flex items-center justify-center flex-shrink-0">
                        {marker && (
                          <span
                            title={marker.label}
                            aria-label={marker.label}
                            className={`cl-replay-kind-badge ${
                              marker.kind === 'tool' ? 'cl-replay-kind-tool' : ''
                            }`}
                          >
                            {getBadgeChar(marker.kind)}
                          </span>
                        )}
                      </span>
                    )}
                    {showLineNumbers && (
                      <span className="min-w-[2ch] text-right">{lineIndex + 1}</span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Một con trỏ đơn (GPU translate3d, đứng yên 450ms mới nhấp nháy) */}
          <div
            ref={caretRef}
            aria-hidden="true"
            className="cl-replay-caret"
            style={{
              height: `${Math.max(14, rowHeightPx - 4)}px`,
              opacity: 0,
              transform: 'translate3d(0px, 0px, 0px)',
            }}
          />

          {/* Thanh cuộn dọc & ngang gọn nhẹ dùng GPU transform */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-1.5 bottom-1.5 right-1 w-1.5 z-20"
          >
            <div
              ref={vThumbRef}
              className="w-full rounded-full will-change-transform transition-opacity duration-150"
              style={{
                backgroundColor: 'var(--border-strong)',
                opacity: 0,
                transform: 'translate3d(0px, 0px, 0px)',
              }}
            />
          </div>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-1 right-2 h-1.5 z-20"
            style={{ left: `${gutterWidthPx + 6}px` }}
          >
            <div
              ref={hThumbRef}
              className="h-full rounded-full will-change-transform transition-opacity duration-150"
              style={{
                backgroundColor: 'var(--border-strong)',
                opacity: 0,
                transform: 'translate3d(0px, 0px, 0px)',
              }}
            />
          </div>
        </div>

        {/* Nút bật/tắt thông số Hiệu năng phát lại */}
        <div className="absolute top-2 right-2.5 z-30 flex flex-col items-end gap-1.5">
          <button
            type="button"
            onClick={() => setShowPerfOverlay((prev) => !prev)}
            title="Hiển thị chỉ số hiệu năng phát lại"
            aria-pressed={showPerfOverlay}
            className={`touch-target-h px-2 py-1 rounded-[var(--radius-xs)] border text-[10px] font-medium flex items-center gap-1 whitespace-nowrap shadow-[var(--shadow-subtle)] transition-colors cursor-pointer ${
              showPerfOverlay
                ? 'bg-accent-soft text-accent border-[var(--accent-base)]/40'
                : 'bg-elevated/90 text-muted hover:text-primary border-default'
            }`}
          >
            <Activity className="w-3 h-3" />
            <span>Hiệu năng phát lại</span>
          </button>

          {showPerfOverlay && (
            <div
              role="status"
              aria-label="Hiệu năng phát lại"
              className="w-56 p-2.5 rounded-[var(--radius-sm)] bg-elevated/95 border border-default shadow-[var(--shadow-elevated)] text-[11px] text-secondary space-y-1 backdrop-blur-sm"
            >
              <div className="flex items-center justify-between">
                <span>Khung hình p95:</span>
                <strong className="font-mono text-primary tabular-nums">
                  {perfMetrics.p95Ms.toLocaleString('vi-VN')} ms
                </strong>
              </div>
              <div className="flex items-center justify-between">
                <span>Khung chậm (&gt;20ms):</span>
                <strong className="font-mono text-primary tabular-nums">
                  {perfMetrics.longFrames.toLocaleString('vi-VN')}
                </strong>
              </div>
              <div className="flex items-center justify-between">
                <span>Bước camera tối đa:</span>
                <strong className="font-mono text-primary tabular-nums">
                  {perfMetrics.maxFollowPx.toLocaleString('vi-VN')} px
                </strong>
              </div>
              <div className="flex items-center justify-between">
                <span>React render/giây:</span>
                <strong className="font-mono text-accent tabular-nums">
                  {perfMetrics.rendersPerSec.toLocaleString('vi-VN')}
                </strong>
              </div>
              <div className="flex items-center justify-between">
                <span>Dòng trong DOM:</span>
                <strong className="font-mono text-primary tabular-nums">
                  {perfMetrics.visibleRows}/{perfMetrics.totalLines.toLocaleString('vi-VN')}
                </strong>
              </div>
            </div>
          )}
        </div>

        {/* Nút nổi Theo dõi lại khi người xem tự cuộn xem mã nguồn */}
        {autoFollowPaused && (
          <button
            type="button"
            onClick={handleResumeAutoFollowClick}
            className="touch-target min-h-[44px] min-w-[44px] absolute bottom-3 right-3 z-30 px-3.5 py-2 rounded-[var(--radius-sm)] bg-accent hover:bg-[var(--accent-hover)] text-accent-on text-xs font-semibold flex items-center gap-1.5 shadow-[var(--shadow-elevated)] transition-colors cursor-pointer"
          >
            <LocateFixed className="w-4 h-4 flex-shrink-0" />
            <span>Theo dõi lại</span>
          </button>
        )}
      </div>
    );
  }
);
