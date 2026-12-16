export type ReplayCameraMode = 'smooth' | 'center' | 'off';

export interface ReplayCameraState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  targetX: number;
  targetY: number;
  isJumping: boolean;
  jumpStartX: number;
  jumpStartY: number;
  jumpEndX: number;
  jumpEndY: number;
  jumpElapsedMs: number;
  jumpDurationMs: number;
  maxFollowDeltaPx: number;
}

export interface CameraViewportBounds {
  viewportWidth: number;
  viewportHeight: number;
  gutterWidth: number;
  contentWidth: number;
  contentHeight: number;
  rowHeight: number;
}

export interface ComfortTargetResult {
  targetX: number;
  targetY: number;
  maxX: number;
  maxY: number;
  leftBand: boolean;
}

export function createInitialCameraState(x = 0, y = 0): ReplayCameraState {
  return {
    x,
    y,
    vx: 0,
    vy: 0,
    targetX: x,
    targetY: y,
    isJumping: false,
    jumpStartX: x,
    jumpStartY: y,
    jumpEndX: x,
    jumpEndY: y,
    jumpElapsedMs: 0,
    jumpDurationMs: 0,
    maxFollowDeltaPx: 0,
  };
}

export function clampCameraToBounds(
  x: number,
  y: number,
  bounds: Pick<CameraViewportBounds, 'viewportWidth' | 'viewportHeight' | 'gutterWidth' | 'contentWidth' | 'contentHeight'>
): { x: number; y: number; maxX: number; maxY: number } {
  const codeViewportW = Math.max(40, bounds.viewportWidth - bounds.gutterWidth);
  const maxX = Math.max(0, bounds.contentWidth - codeViewportW);
  const maxY = Math.max(0, bounds.contentHeight - bounds.viewportHeight);
  return {
    x: Math.max(0, Math.min(maxX, x)),
    y: Math.max(0, Math.min(maxY, y)),
    maxX,
    maxY,
  };
}

/**
 * Tính vị trí mục tiêu của camera dựa trên dải êm ái (comfort band):
 * - Dọc ('smooth'): giữ con trỏ trong khoảng 30%..65% chiều cao khung nhìn; không cuộn khi con trỏ vẫn nằm trong dải này.
 * - Dọc ('center'): giữ con trỏ ở chính giữa theo chiều dọc.
 * - Ngang: không cuộn ngang khi con trỏ nằm trong 80% đầu tiên của chiều rộng vùng mã.
 */
export function computeComfortBandTargets(
  caretX: number,
  caretY: number,
  currentTargetX: number,
  currentTargetY: number,
  currentCamX: number,
  currentCamY: number,
  bounds: CameraViewportBounds,
  mode: ReplayCameraMode
): ComfortTargetResult {
  const codeViewportW = Math.max(40, bounds.viewportWidth - bounds.gutterWidth);
  const maxX = Math.max(0, bounds.contentWidth - codeViewportW);
  const maxY = Math.max(0, bounds.contentHeight - bounds.viewportHeight);

  if (mode === 'off') {
    return {
      targetX: Math.max(0, Math.min(maxX, currentCamX)),
      targetY: Math.max(0, Math.min(maxY, currentCamY)),
      maxX,
      maxY,
      leftBand: false,
    };
  }

  let targetY = Math.max(0, Math.min(maxY, currentTargetY));
  let leftBand = false;

  if (mode === 'center') {
    const desiredCenterY = caretY + bounds.rowHeight * 0.5 - bounds.viewportHeight * 0.5;
    targetY = Math.max(0, Math.min(maxY, desiredCenterY));
    if (Math.abs(targetY - currentCamY) > 1) {
      leftBand = true;
    }
  } else {
    const topBandRatio = 0.3;
    const bottomBandRatio = 0.65;
    const minVisibleTop = bounds.viewportHeight * topBandRatio;
    const maxVisibleBottom = Math.max(
      minVisibleTop + bounds.rowHeight,
      bounds.viewportHeight * bottomBandRatio
    );

    const screenYTop = caretY - currentCamY;
    const screenYBottom = screenYTop + bounds.rowHeight;

    if (screenYTop < minVisibleTop) {
      targetY = Math.max(0, Math.min(maxY, caretY - minVisibleTop));
      leftBand = true;
    } else if (screenYBottom > maxVisibleBottom) {
      targetY = Math.max(0, Math.min(maxY, caretY + bounds.rowHeight - maxVisibleBottom));
      leftBand = true;
    } else {
      // Con trỏ vẫn nằm trong dải êm ái 30%-65%: giữ nguyên target theo vị trí camera hiện tại
      targetY = Math.max(0, Math.min(maxY, currentCamY));
    }
  }

  let targetX = Math.max(0, Math.min(maxX, currentTargetX));
  const rightSafeLimit = codeViewportW * 0.8;
  const leftSafeLimit = currentCamX <= 1 ? 0 : codeViewportW * 0.12;
  const screenX = caretX - currentCamX;

  if (currentCamX <= 1 && caretX <= rightSafeLimit) {
    targetX = 0;
  } else if (screenX > rightSafeLimit) {
    targetX = Math.max(0, Math.min(maxX, caretX - rightSafeLimit));
    leftBand = true;
  } else if (screenX < leftSafeLimit) {
    targetX = Math.max(0, Math.min(maxX, caretX - leftSafeLimit));
    leftBand = true;
  } else {
    targetX = Math.max(0, Math.min(maxX, currentCamX));
  }

  return { targetX, targetY, maxX, maxY, leftBand };
}

function easeInOutCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return clamped < 0.5
    ? 4 * clamped * clamped * clamped
    : 1 - Math.pow(-2 * clamped + 2, 3) / 2;
}

function stepCriticallyDampedAxis(
  current: number,
  target: number,
  velocity: number,
  dtSec: number,
  smoothTimeSec: number,
  maxStepPx: number
): { value: number; velocity: number } {
  const diff = current - target;
  if (Math.abs(diff) < 0.15 && Math.abs(velocity) < 1) {
    return { value: target, velocity: 0 };
  }

  const omega = 2 / Math.max(0.02, smoothTimeSec);
  const x = omega * dtSec;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const temp = (velocity + omega * diff) * dtSec;
  let nextVel = (velocity - omega * temp) * exp;
  let nextVal = target + (diff + temp) * exp;

  // Không bao giờ vượt lố (zero overshoot)
  if ((target - current > 0 && nextVal > target) || (target - current < 0 && nextVal < target)) {
    nextVal = target;
    nextVel = 0;
  }

  const delta = nextVal - current;
  if (Math.abs(delta) > maxStepPx) {
    nextVal = current + Math.sign(delta) * maxStepPx;
    const maxVel = maxStepPx / Math.max(0.008, dtSec);
    nextVel = Math.sign(nextVel) * Math.min(Math.abs(nextVel), maxVel);
  }

  return { value: nextVal, velocity: nextVel };
}

export interface StepCameraOptions {
  isExplicitJump?: boolean;
  snapInstant?: boolean;
  maxFollowStepPx?: number;
  smoothTimeSec?: number;
}

/**
 * Cập nhật camera qua 1 khung hình:
 * - snapInstant (đang kéo thanh tua hoặc prefers-reduced-motion): nhảy tức thì.
 * - isExplicitJump (chuyển tab, seek, nhảy xa): chuyển động ease-in-out trong 250–400ms.
 * - Bình thường: lò xo giảm chấn tới hạn (smoothTime ~120ms, không vượt lố, tối đa <= 40px/khung).
 */
export function stepReplayCamera(
  state: ReplayCameraState,
  targetX: number,
  targetY: number,
  dtMs: number,
  options: StepCameraOptions = {}
): ReplayCameraState {
  const {
    isExplicitJump = false,
    snapInstant = false,
    maxFollowStepPx = 40,
    smoothTimeSec = 0.12,
  } = options;

  if (snapInstant) {
    return {
      ...state,
      x: targetX,
      y: targetY,
      vx: 0,
      vy: 0,
      targetX,
      targetY,
      isJumping: false,
      jumpElapsedMs: 0,
      jumpDurationMs: 0,
    };
  }

  if (isExplicitJump) {
    const dist = Math.hypot(targetX - state.x, targetY - state.y);
    if (dist < 1) {
      return {
        ...state,
        x: targetX,
        y: targetY,
        vx: 0,
        vy: 0,
        targetX,
        targetY,
        isJumping: false,
      };
    }
    const durationMs = Math.round(
      Math.max(250, Math.min(400, 250 + Math.min(1, dist / 2400) * 150))
    );
    return {
      ...state,
      targetX,
      targetY,
      vx: 0,
      vy: 0,
      isJumping: true,
      jumpStartX: state.x,
      jumpStartY: state.y,
      jumpEndX: targetX,
      jumpEndY: targetY,
      jumpElapsedMs: 0,
      jumpDurationMs: durationMs,
    };
  }

  const clampedDtMs = Math.max(1, Math.min(50, dtMs));

  if (state.isJumping && state.jumpDurationMs > 0) {
    // Nếu mục tiêu dịch chuyển nhẹ trong lúc nhảy, cập nhật đích mượt mà
    const nextElapsed = state.jumpElapsedMs + clampedDtMs;
    const t = Math.min(1, nextElapsed / state.jumpDurationMs);
    const eased = easeInOutCubic(t);
    const nextX = state.jumpStartX + (targetX - state.jumpStartX) * eased;
    const nextY = state.jumpStartY + (targetY - state.jumpStartY) * eased;

    if (t >= 1) {
      return {
        ...state,
        x: targetX,
        y: targetY,
        vx: 0,
        vy: 0,
        targetX,
        targetY,
        isJumping: false,
        jumpElapsedMs: 0,
        jumpDurationMs: 0,
      };
    }

    return {
      ...state,
      x: nextX,
      y: nextY,
      targetX,
      targetY,
      jumpEndX: targetX,
      jumpEndY: targetY,
      jumpElapsedMs: nextElapsed,
    };
  }

  const dtSec = clampedDtMs / 1000;
  const resX = stepCriticallyDampedAxis(
    state.x,
    targetX,
    state.vx,
    dtSec,
    smoothTimeSec,
    maxFollowStepPx
  );
  const resY = stepCriticallyDampedAxis(
    state.y,
    targetY,
    state.vy,
    dtSec,
    smoothTimeSec,
    maxFollowStepPx
  );

  const deltaX = Math.abs(resX.value - state.x);
  const deltaY = Math.abs(resY.value - state.y);
  const frameDelta = Math.max(deltaX, deltaY);

  return {
    ...state,
    x: resX.value,
    y: resY.value,
    vx: resX.velocity,
    vy: resY.velocity,
    targetX,
    targetY,
    maxFollowDeltaPx: Math.max(state.maxFollowDeltaPx, frameDelta),
  };
}

export type ReplayTabId = 'html' | 'css' | 'js';

export const TAB_SWITCH_HYSTERESIS_MS = 600;

export interface TabHysteresisState {
  activeTab: ReplayTabId;
  candidateTab: ReplayTabId | null;
  candidateFirstSeenVt: number;
}

export function createInitialTabHysteresis(initialTab: ReplayTabId = 'html'): TabHysteresisState {
  return {
    activeTab: initialTab,
    candidateTab: null,
    candidateFirstSeenVt: 0,
  };
}

/**
 * Chỉ tự chuyển tab khi hoạt động ở tab mới duy trì ít nhất 600ms thời gian ảo
 * mà không quay lại tab hiện tại (tránh nhấp nháy khi sửa xen kẽ HTML và CSS).
 */
export function evaluateTabSwitchHysteresis(
  state: TabHysteresisState,
  observedTab: ReplayTabId | null,
  virtualTimeMs: number,
  options: { autoSwitch: boolean; immediate?: boolean; hysteresisMs?: number }
): { nextState: TabHysteresisState; switchedTo: ReplayTabId | null } {
  if (!observedTab) {
    return { nextState: state, switchedTo: null };
  }

  if (options.immediate) {
    if (observedTab === state.activeTab && state.candidateTab === null) {
      return { nextState: state, switchedTo: null };
    }
    const switchedTo = observedTab !== state.activeTab ? observedTab : null;
    return {
      nextState: {
        activeTab: observedTab,
        candidateTab: null,
        candidateFirstSeenVt: 0,
      },
      switchedTo,
    };
  }

  if (!options.autoSwitch) {
    return { nextState: state, switchedTo: null };
  }

  if (observedTab === state.activeTab) {
    if (state.candidateTab === null) {
      return { nextState: state, switchedTo: null };
    }
    return {
      nextState: {
        ...state,
        candidateTab: null,
        candidateFirstSeenVt: 0,
      },
      switchedTo: null,
    };
  }

  const threshold = options.hysteresisMs ?? TAB_SWITCH_HYSTERESIS_MS;
  if (state.candidateTab !== observedTab) {
    return {
      nextState: {
        ...state,
        candidateTab: observedTab,
        candidateFirstSeenVt: virtualTimeMs,
      },
      switchedTo: null,
    };
  }

  if (virtualTimeMs - state.candidateFirstSeenVt >= threshold) {
    return {
      nextState: {
        activeTab: observedTab,
        candidateTab: null,
        candidateFirstSeenVt: 0,
      },
      switchedTo: observedTab,
    };
  }

  return { nextState: state, switchedTo: null };
}

