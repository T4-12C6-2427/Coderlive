import {
  REPLAY_DEFAULT_MAX_OP_SEC,
  REPLAY_DEFAULT_SIMULATION_CPS,
  REPLAY_DEFAULT_SIMULATION_STYLE,
  REPLAY_MAX_MAX_OP_SEC,
  REPLAY_MAX_SIMULATION_CPS,
  REPLAY_MIN_MAX_OP_SEC,
  REPLAY_MIN_SIMULATION_CPS,
  SimulationStyle,
} from './timelineEngine';
import { ReplayCameraMode } from './replayCamera';

export interface ReplayViewingPreferences {
  simulationStyle: SimulationStyle;
  cps: number;
  maxOpDurationSec: number;
  cameraMode: ReplayCameraMode;
  autoSwitchTab: boolean;
  compressIdle: boolean;
}

export const DEFAULT_REPLAY_VIEWING_PREFERENCES: Readonly<ReplayViewingPreferences> = Object.freeze({
  simulationStyle: REPLAY_DEFAULT_SIMULATION_STYLE,
  cps: REPLAY_DEFAULT_SIMULATION_CPS,
  maxOpDurationSec: REPLAY_DEFAULT_MAX_OP_SEC,
  cameraMode: 'smooth',
  autoSwitchTab: true,
  compressIdle: true,
});

const REPLAY_PREF_STORAGE_PREFIX = 'coderlive_replay_view_prefs_v1:';

function getStorageKey(viewerUserId: string | null | undefined): string {
  const uid = typeof viewerUserId === 'string' && viewerUserId.trim() ? viewerUserId.trim() : 'guest';
  return `${REPLAY_PREF_STORAGE_PREFIX}${uid}`;
}

export function normalizeReplayViewingPreferences(
  input: Partial<ReplayViewingPreferences> | null | undefined
): ReplayViewingPreferences {
  if (!input || typeof input !== 'object') {
    return { ...DEFAULT_REPLAY_VIEWING_PREFERENCES };
  }

  const simulationStyle: SimulationStyle =
    input.simulationStyle === 'char' ||
    input.simulationStyle === 'line' ||
    input.simulationStyle === 'instant'
      ? input.simulationStyle
      : DEFAULT_REPLAY_VIEWING_PREFERENCES.simulationStyle;

  const rawCps = Number(input.cps);
  const cps = Number.isFinite(rawCps)
    ? Math.max(REPLAY_MIN_SIMULATION_CPS, Math.min(REPLAY_MAX_SIMULATION_CPS, Math.round(rawCps)))
    : DEFAULT_REPLAY_VIEWING_PREFERENCES.cps;

  const rawMaxSec = Number(input.maxOpDurationSec);
  const maxOpDurationSec = Number.isFinite(rawMaxSec)
    ? Math.max(REPLAY_MIN_MAX_OP_SEC, Math.min(REPLAY_MAX_MAX_OP_SEC, Math.round(rawMaxSec)))
    : DEFAULT_REPLAY_VIEWING_PREFERENCES.maxOpDurationSec;

  const cameraMode: ReplayCameraMode =
    input.cameraMode === 'smooth' || input.cameraMode === 'center' || input.cameraMode === 'off'
      ? input.cameraMode
      : DEFAULT_REPLAY_VIEWING_PREFERENCES.cameraMode;

  const autoSwitchTab =
    typeof input.autoSwitchTab === 'boolean'
      ? input.autoSwitchTab
      : DEFAULT_REPLAY_VIEWING_PREFERENCES.autoSwitchTab;

  const compressIdle =
    typeof input.compressIdle === 'boolean'
      ? input.compressIdle
      : DEFAULT_REPLAY_VIEWING_PREFERENCES.compressIdle;

  return {
    simulationStyle,
    cps,
    maxOpDurationSec,
    cameraMode,
    autoSwitchTab,
    compressIdle,
  };
}

export function loadReplayViewingPreferences(
  viewerUserId: string | null | undefined
): ReplayViewingPreferences {
  if (typeof localStorage === 'undefined') {
    return { ...DEFAULT_REPLAY_VIEWING_PREFERENCES };
  }
  try {
    const raw = localStorage.getItem(getStorageKey(viewerUserId));
    if (!raw) return { ...DEFAULT_REPLAY_VIEWING_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<ReplayViewingPreferences>;
    return normalizeReplayViewingPreferences(parsed);
  } catch {
    return { ...DEFAULT_REPLAY_VIEWING_PREFERENCES };
  }
}

export function saveReplayViewingPreferences(
  viewerUserId: string | null | undefined,
  prefs: Partial<ReplayViewingPreferences>
): ReplayViewingPreferences {
  const normalized = normalizeReplayViewingPreferences(prefs);
  if (typeof localStorage === 'undefined') {
    return normalized;
  }
  try {
    localStorage.setItem(getStorageKey(viewerUserId), JSON.stringify(normalized));
  } catch {
    // Bỏ qua nếu localStorage bị chặn hoặc đầy
  }
  return normalized;
}

export function resetReplayViewingPreferences(
  viewerUserId: string | null | undefined
): ReplayViewingPreferences {
  const defaults = { ...DEFAULT_REPLAY_VIEWING_PREFERENCES };
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(getStorageKey(viewerUserId));
    } catch {
      // Bỏ qua
    }
  }
  return defaults;
}
