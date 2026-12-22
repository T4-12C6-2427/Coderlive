export type PerfTier = 'high' | 'balanced' | 'low';

export interface PerfTierProfile {
  tier: PerfTier;
  maxBgBlurPx: number;
  panelBlurCss: string;
  particleFactor: number;
  maxDpr: number;
  targetCanvasFps: number;
}

export const PERF_TIER_PROFILES: Record<PerfTier, PerfTierProfile> = {
  high: {
    tier: 'high',
    maxBgBlurPx: 24,
    panelBlurCss: 'blur(16px)',
    particleFactor: 1,
    maxDpr: 2,
    targetCanvasFps: 60,
  },
  balanced: {
    tier: 'balanced',
    maxBgBlurPx: 8,
    panelBlurCss: 'blur(8px)',
    particleFactor: 0.65,
    maxDpr: 1.25,
    targetCanvasFps: 30,
  },
  low: {
    tier: 'low',
    maxBgBlurPx: 0,
    panelBlurCss: 'none',
    particleFactor: 0.35,
    maxDpr: 1,
    targetCanvasFps: 20,
  },
};

export interface AdaptivePerfConfig {
  enabled: boolean;
  batterySaver: boolean;
  enableBlur: boolean;
}

export interface HysteresisState {
  tier: PerfTier;
  lowWindows: number;
  highWindows: number;
}

export function stepPerfTierHysteresis(
  state: HysteresisState,
  fps: number,
  initialCap: PerfTier = 'high'
): HysteresisState {
  let { tier, lowWindows, highWindows } = state;

  if (tier === 'high') {
    if (fps < 42) {
      lowWindows += 1;
      highWindows = 0;
      if (lowWindows >= 3) {
        return { tier: 'balanced', lowWindows: 0, highWindows: 0 };
      }
      return { tier, lowWindows, highWindows };
    }
    return { tier, lowWindows: 0, highWindows: 0 };
  }

  if (tier === 'balanced') {
    if (fps < 28) {
      lowWindows += 1;
      highWindows = 0;
      if (lowWindows >= 2) {
        return { tier: 'low', lowWindows: 0, highWindows: 0 };
      }
      return { tier, lowWindows, highWindows };
    }
    if (fps >= 54 && initialCap === 'high') {
      highWindows += 1;
      lowWindows = 0;
      if (highWindows >= 5) {
        return { tier: 'high', lowWindows: 0, highWindows: 0 };
      }
      return { tier, lowWindows, highWindows };
    }
    return { tier, lowWindows: 0, highWindows: 0 };
  }

  // tier === 'low'
  if (fps >= 46 && initialCap !== 'low') {
    highWindows += 1;
    lowWindows = 0;
    if (highWindows >= 5) {
      return { tier: 'balanced', lowWindows: 0, highWindows: 0 };
    }
    return { tier, lowWindows, highWindows };
  }
  return { tier, lowWindows: 0, highWindows: 0 };
}

export function detectInitialPerfTier(): PerfTier {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return 'high';
  }
  try {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return 'low';
    }
    const nav = navigator as Navigator & {
      deviceMemory?: number;
      connection?: { saveData?: boolean };
    };
    if (nav.connection?.saveData) {
      return 'low';
    }
    const cores = typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : 0;
    const mem = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : 0;
    if ((cores > 0 && cores <= 2) || (mem > 0 && mem <= 2)) {
      return 'low';
    }
    const isCoarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    const isSmall = window.innerWidth < 768;
    if ((cores > 0 && cores <= 4) || (mem > 0 && mem <= 4) || (isCoarse && isSmall)) {
      return 'balanced';
    }
  } catch {
    return 'balanced';
  }
  return 'high';
}

type PerfTierListener = (tier: PerfTier) => void;
type OverlayPauseListener = (paused: boolean) => void;

const tierListeners = new Set<PerfTierListener>();
const overlayListeners = new Set<OverlayPauseListener>();
const activeFullOverlays = new Set<string>();

let initialized = false;
let initialCapTier: PerfTier = 'high';
let currentConfig: AdaptivePerfConfig = {
  enabled: true,
  batterySaver: false,
  enableBlur: true,
};
let hysteresisState: HysteresisState = {
  tier: 'high',
  lowWindows: 0,
  highWindows: 0,
};
let effectiveTier: PerfTier = 'high';
let rafId: number | null = null;
let sampleFrames = 0;
let sampleStart = 0;
let visibilityBound = false;

function computeEffectiveTier(): PerfTier {
  if (currentConfig.batterySaver) return 'low';
  if (!currentConfig.enabled) return 'high';
  return hysteresisState.tier;
}

function applyPerfTierDom(tier: PerfTier): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const profile = PERF_TIER_PROFILES[tier];
  root.setAttribute('data-perf-tier', tier);
  root.style.setProperty(
    '--panel-backdrop-filter',
    currentConfig.enableBlur ? profile.panelBlurCss : 'none'
  );
  root.style.setProperty(
    '--modal-backdrop-filter',
    currentConfig.enableBlur && tier === 'high' ? 'blur(4px)' : 'none'
  );
  root.style.setProperty('--perf-bg-blur-cap', `${profile.maxBgBlurPx}px`);
}

function notifyTierIfChanged(next: PerfTier): void {
  if (next === effectiveTier && initialized) {
    applyPerfTierDom(next);
    return;
  }
  effectiveTier = next;
  applyPerfTierDom(next);
  for (const listener of tierListeners) {
    listener(next);
  }
}

function stopSampling(): void {
  if (rafId !== null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
}

function tickSample(now: number): void {
  rafId = null;
  if (
    !currentConfig.enabled ||
    currentConfig.batterySaver ||
    typeof document === 'undefined' ||
    document.hidden
  ) {
    return;
  }
  sampleFrames += 1;
  const elapsed = now - sampleStart;
  if (elapsed >= 800) {
    const fps = (sampleFrames * 1000) / Math.max(1, elapsed);
    sampleFrames = 0;
    sampleStart = now;
    // Bỏ qua cửa sổ bất thường khi tab vừa chuyển nền
    if (elapsed < 2200) {
      hysteresisState = stepPerfTierHysteresis(hysteresisState, fps, initialCapTier);
      const next = computeEffectiveTier();
      if (next !== effectiveTier) {
        notifyTierIfChanged(next);
      }
    }
  }
  rafId = requestAnimationFrame(tickSample);
}

function startSampling(): void {
  if (typeof window === 'undefined' || typeof requestAnimationFrame !== 'function') return;
  if (!currentConfig.enabled || currentConfig.batterySaver || document.hidden) return;
  if (rafId !== null) return;
  sampleFrames = 0;
  sampleStart = performance.now();
  rafId = requestAnimationFrame(tickSample);
}

function handleVisibilityChange(): void {
  if (document.hidden) {
    stopSampling();
  } else {
    startSampling();
  }
}

function ensureInitialized(): void {
  if (initialized) return;
  initialCapTier = detectInitialPerfTier();
  hysteresisState = { tier: initialCapTier, lowWindows: 0, highWindows: 0 };
  effectiveTier = computeEffectiveTier();
  initialized = true;
  applyPerfTierDom(effectiveTier);
  if (typeof document !== 'undefined' && !visibilityBound) {
    visibilityBound = true;
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }
}

export function setPerfGovernorConfig(next: AdaptivePerfConfig): void {
  ensureInitialized();
  const changed =
    next.enabled !== currentConfig.enabled ||
    next.batterySaver !== currentConfig.batterySaver ||
    next.enableBlur !== currentConfig.enableBlur;
  currentConfig = { ...next };

  if (!currentConfig.enabled || currentConfig.batterySaver) {
    stopSampling();
  } else {
    startSampling();
  }

  if (changed) {
    if (!currentConfig.enabled) {
      hysteresisState = { tier: 'high', lowWindows: 0, highWindows: 0 };
    } else if (!currentConfig.batterySaver && hysteresisState.tier === 'low' && initialCapTier !== 'low') {
      hysteresisState = { tier: initialCapTier, lowWindows: 0, highWindows: 0 };
    }
    notifyTierIfChanged(computeEffectiveTier());
  } else {
    applyPerfTierDom(computeEffectiveTier());
  }
}

export function getCurrentPerfTier(): PerfTier {
  ensureInitialized();
  return effectiveTier;
}

export function getCurrentPerfProfile(): PerfTierProfile {
  return PERF_TIER_PROFILES[getCurrentPerfTier()];
}

export function subscribePerfTier(listener: PerfTierListener): () => void {
  ensureInitialized();
  tierListeners.add(listener);
  return () => {
    tierListeners.delete(listener);
  };
}

export function setFullOverlayPaused(overlayKey: string, active: boolean): void {
  const prevPaused = activeFullOverlays.size > 0;
  if (active) {
    activeFullOverlays.add(overlayKey);
  } else {
    activeFullOverlays.delete(overlayKey);
  }
  const nextPaused = activeFullOverlays.size > 0;
  if (prevPaused !== nextPaused) {
    for (const listener of overlayListeners) {
      listener(nextPaused);
    }
  }
}

export function isFullOverlayPaused(): boolean {
  return activeFullOverlays.size > 0;
}

export function subscribeFullOverlayPause(listener: OverlayPauseListener): () => void {
  overlayListeners.add(listener);
  return () => {
    overlayListeners.delete(listener);
  };
}
