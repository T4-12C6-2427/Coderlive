import { EditorTab } from '../../types';

export interface TabTexts {
  html: string;
  css: string;
  js: string;
}

export type EditOpKind = 'type' | 'paste' | 'drop' | 'tool' | 'bulk';

export type SimulationStyle = 'char' | 'line' | 'instant';

export type ReplayAnimationGranularity = 'char' | 'word' | 'line' | 'group' | 'instant';

export interface EditOp {
  t: number; // ms since startedAt (real time)
  tab: EditorTab;
  pos: number; // UTF-16 offset in the text BEFORE the op
  del: number; // UTF-16 code units removed
  ins: string; // text inserted
  by?: string; // author name (primarily for team projects)
  kind?: EditOpKind; // truthful origin (never rewritten in storage)
}

export interface Timeline {
  v: 1;
  startedAt: number;
  base: TabTexts;
  ops: EditOp[];
  recorderUid?: string; // local recorder identity on personal projects
}

export interface MinimalDiff {
  pos: number;
  del: number;
  ins: string;
}

export interface AnimatingOpState {
  op: EditOp;
  opIndex: number;
  typed: number;
  total: number;
  kind: EditOpKind;
  granularity?: ReplayAnimationGranularity;
  isRateLimitedBySize?: boolean;
  isSpeedGrouped?: boolean;
}

export interface ReplayFrame {
  texts: Readonly<TabTexts>;
  opCount: number;
  lastOp: EditOp | null;
  animating: AnimatingOpState | null;
}

export interface ReplaySimulationConfig {
  style: SimulationStyle;
  cps: number; // 5..60 characters per second (default 14)
  minAnimatedChars: number; // default 30
  maxOpDurationSec: number; // 3..15 seconds max per animated op (default 8)
  playbackSpeed: number; // 1..10x playback speed (default 1)
  reducedMotion: boolean; // prefers-reduced-motion -> instant frames
}

export interface ReplayBulkMarker {
  opIndex: number;
  tab: EditorTab;
  kind: Exclude<EditOpKind, 'type'>;
  startTime: number;
  endTime: number;
  pos: number;
  insLength: number;
  del: number;
}

export interface ReplayProcessStats {
  totalOps: number;
  totalInsertedChars: number;
  totalDeletedChars: number;
  typedOps: number;
  typedChars: number;
  pasteOps: number;
  pasteChars: number;
  dropOps: number;
  dropChars: number;
  toolOps: number;
  toolChars: number;
  bulkOps: number;
  bulkChars: number;
  nonTypeOps: number;
  nonTypeChars: number;
}

export const TIMELINE_MAX_OPS = 20_000;
export const TIMELINE_COMPACT_BATCH_RATIO = 0.25;
export const TIMELINE_MERGE_WINDOW_MS = 60;
export const REPLAY_FIRST_OP_VIRTUAL_MS = 400;
export const REPLAY_END_TAIL_VIRTUAL_MS = 800;
export const REPLAY_DEFAULT_IDLE_CAP_MS = 1500;
export const REPLAY_DEFAULT_KEYFRAME_EVERY = 200;

export const REPLAY_DEFAULT_MIN_ANIMATED_CHARS = 30;
export const REPLAY_DEFAULT_SIMULATION_STYLE: SimulationStyle = 'char';
export const REPLAY_DEFAULT_SIMULATION_CPS = 14;
export const REPLAY_MIN_SIMULATION_CPS = 5;
export const REPLAY_MAX_SIMULATION_CPS = 60;
export const REPLAY_PACE_PRESETS = {
  slow: 8,
  natural: 14,
  fast: 30,
} as const;

export const REPLAY_MIN_OP_ANIMATION_MS = 600;
export const REPLAY_DEFAULT_MAX_OP_SEC = 8;
export const REPLAY_MIN_MAX_OP_SEC = 3;
export const REPLAY_MAX_MAX_OP_SEC = 15;
export const REPLAY_SMALL_OP_MAX_MS = 400;
export const REPLAY_CHAR_GRANULARITY_LIMIT = 200;
export const REPLAY_WORD_GRANULARITY_LIMIT = 2000;
export const REPLAY_BASE_LINES_PER_SEC = 10;
export const REPLAY_MAX_LINES_PER_SEC = 40;
export const REPLAY_MAX_STEPS_PER_SEC = 59; // Strict safety ceiling < 60 visual updates/sec
export const REPLAY_10X_BIG_OP_STEPS_PER_SEC = 4; // 3-5 steps/s at 10x for big ops

const TABS: readonly EditorTab[] = ['html', 'css', 'js'];

export function cloneTabTexts(texts: TabTexts): TabTexts {
  return {
    html: String(texts.html ?? ''),
    css: String(texts.css ?? ''),
    js: String(texts.js ?? ''),
  };
}

function freezeTabTexts(texts: TabTexts): Readonly<TabTexts> {
  return Object.freeze({
    html: texts.html,
    css: texts.css,
    js: texts.js,
  });
}

function cloneEditOp(op: EditOp): EditOp {
  return {
    t: op.t,
    tab: op.tab,
    pos: op.pos,
    del: op.del,
    ins: op.ins,
    ...(op.by !== undefined ? { by: op.by } : {}),
    ...(op.kind !== undefined ? { kind: op.kind } : {}),
  };
}

export function cloneTimeline(timeline: Timeline): Timeline {
  return {
    v: 1,
    startedAt: timeline.startedAt,
    base: cloneTabTexts(timeline.base),
    ops: timeline.ops.map(cloneEditOp),
    ...(timeline.recorderUid !== undefined ? { recorderUid: timeline.recorderUid } : {}),
  };
}

/**
 * Xác định loại nguồn thật của một thao tác tại thời điểm phát lại mà không cần migrate dữ liệu cũ:
 * các bản ghi cũ chưa có `kind` dùng heuristic: chèn đơn >= 30 ký tự là 'bulk'.
 */
export function resolveOpKind(
  op: Pick<EditOp, 'kind' | 'ins'>,
  bulkThreshold: number = REPLAY_DEFAULT_MIN_ANIMATED_CHARS
): EditOpKind {
  if (op.kind) return op.kind;
  return op.ins.length >= bulkThreshold ? 'bulk' : 'type';
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

function isTrailingContinuationCodePoint(cp: number): boolean {
  // Combining Diacritical Marks & Extended Unicode combining marks
  if (
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe20 && cp <= 0xfe2f)
  ) {
    return true;
  }
  // Variation selectors
  if ((cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0xe0100 && cp <= 0xe01ef)) {
    return true;
  }
  // Emoji skin-tone modifiers
  if (cp >= 0x1f3fb && cp <= 0x1f3ff) {
    return true;
  }
  return false;
}

/**
 * Đảm bảo chỉ số cắt chuỗi UTF-16 không bao giờ tách đôi surrogate pair,
 * dấu thanh tiếng Việt tổ hợp (combining sequence), hay cụm emoji ZWJ.
 * Nếu rơi vào giữa một cụm, đẩy tiến tới ranh giới code point / grapheme hoàn chỉnh tiếp theo.
 */
export function advanceToSafeTextBoundary(text: string, rawOffset: number): number {
  const len = text.length;
  let pos = Math.max(0, Math.min(len, Math.floor(rawOffset)));
  if (pos === 0 || pos >= len) return pos;

  // 1. Không cắt đôi UTF-16 surrogate pair
  if (isLowSurrogate(text.charCodeAt(pos)) && isHighSurrogate(text.charCodeAt(pos - 1))) {
    pos += 1;
  }

  // 2. Nếu vừa kết thúc ngay sau ZWJ (0x200D), kéo nốt phần nối tiếp theo
  const consumeCodePointAt = (idx: number): { cp: number; units: number } => {
    const c1 = text.charCodeAt(idx);
    if (isHighSurrogate(c1) && idx + 1 < len && isLowSurrogate(text.charCodeAt(idx + 1))) {
      const cp = text.codePointAt(idx)!;
      return { cp, units: 2 };
    }
    return { cp: c1, units: 1 };
  };

  if (pos > 0 && text.charCodeAt(pos - 1) === 0x200d && pos < len) {
    const next = consumeCodePointAt(pos);
    pos += next.units;
  }

  // 3. Kéo qua toàn bộ dấu tổ hợp, variation selector, skin-tone hoặc chuỗi ZWJ tiếp theo
  while (pos < len) {
    const { cp, units } = consumeCodePointAt(pos);
    if (cp === 0x200d) {
      pos += units;
      if (pos < len) {
        const joined = consumeCodePointAt(pos);
        pos += joined.units;
      }
      continue;
    }
    if (isTrailingContinuationCodePoint(cp)) {
      pos += units;
      continue;
    }
    break;
  }

  // 4. Không tách đôi cặp Regional Indicator (cờ quốc gia 🇻🇳)
  let riCountBefore = 0;
  let scan = pos;
  while (scan >= 2) {
    const lo = text.charCodeAt(scan - 1);
    const hi = text.charCodeAt(scan - 2);
    if (isHighSurrogate(hi) && isLowSurrogate(lo)) {
      const cp = ((hi - 0xd800) << 10) + (lo - 0xdc00) + 0x10000;
      if (cp >= 0x1f1e6 && cp <= 0x1f1ff) {
        riCountBefore++;
        scan -= 2;
        continue;
      }
    }
    break;
  }
  if (riCountBefore % 2 === 1 && pos + 1 < len) {
    const next = consumeCodePointAt(pos);
    if (next.cp >= 0x1f1e6 && next.cp <= 0x1f1ff) {
      pos += next.units;
    }
  }

  return Math.min(len, pos);
}

/**
 * Bộ sinh số giả ngẫu nhiên xác định (deterministic) dựa trên opIndex và stepIndex,
 * giúp nhịp gõ tự nhiên nhưng luôn giống hệt nhau khi phát lại hoặc tua tới lui.
 */
function deterministicUnitNoise(seed: number): number {
  let x = (Math.imul(seed + 1, 2654435761) ^ 0x9e3779b9) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 2246822519) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 3266489917) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0;
  return x / 0x100000000; // [0, 1)
}

function countLineBreaks(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) count++;
  }
  return count;
}

function countLogicalLines(text: string): number {
  if (!text) return 0;
  let count = 1;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10 && i + 1 < text.length) {
      count++;
    }
  }
  return count;
}

function splitSafeCharEnds(text: string): number[] {
  const ends: number[] = [];
  let offset = 0;
  while (offset < text.length) {
    const next = advanceToSafeTextBoundary(text, offset + 1);
    const safeNext = next > offset ? next : offset + 1;
    ends.push(safeNext);
    offset = safeNext;
  }
  return ends;
}

function splitSafeWordEnds(text: string): number[] {
  const ends: number[] = [];
  let cursor = 0;
  const wordRegex = /[^\S\n]*\S+[^\S\n]*\n?|[^\S\n]*\n|[^\S\n]+/g;
  for (const match of text.matchAll(wordRegex)) {
    const startIdx = match.index ?? cursor;
    const rawEnd = startIdx + match[0].length;
    const safeEnd = advanceToSafeTextBoundary(text, rawEnd);
    if (safeEnd > cursor) {
      ends.push(safeEnd);
      cursor = safeEnd;
    }
  }
  if (cursor < text.length) {
    ends.push(text.length);
  }
  return ends;
}

function splitSafeLineEnds(text: string): number[] {
  const ends: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      ends.push(i + 1);
    }
  }
  if (ends.length === 0 || ends[ends.length - 1] < text.length) {
    ends.push(text.length);
  }
  return ends;
}

function isPunctuationChar(ch: string): boolean {
  return (
    ch === '.' ||
    ch === ',' ||
    ch === ';' ||
    ch === ':' ||
    ch === '!' ||
    ch === '?' ||
    ch === ')' ||
    ch === '}' ||
    ch === ']' ||
    ch === '>' ||
    ch === '"' ||
    ch === '\''
  );
}

function groupStepEnds(rawEnds: number[], targetCount: number): number[] {
  if (rawEnds.length <= targetCount) return rawEnds;
  const safeCount = Math.max(1, targetCount);
  const grouped: number[] = [];
  let prevPicked = 0;
  for (let i = 1; i <= safeCount; i++) {
    const idx =
      i === safeCount
        ? rawEnds.length - 1
        : Math.min(rawEnds.length - 1, Math.floor((i * rawEnds.length) / safeCount) - 1);
    const endOffset = rawEnds[Math.max(0, idx)];
    if (endOffset > prevPicked) {
      grouped.push(endOffset);
      prevPicked = endOffset;
    }
  }
  if (grouped.length === 0 || grouped[grouped.length - 1] !== rawEnds[rawEnds.length - 1]) {
    grouped[grouped.length - 1] = rawEnds[rawEnds.length - 1];
  }
  return grouped;
}

interface OpStepPlan {
  stepOffsets: Uint32Array;
  stepEndTimes: Float64Array;
  granularity: ReplayAnimationGranularity;
  isRateLimitedBySize: boolean;
  isSpeedGrouped: boolean;
}

function resolveGranularityForOp(
  insLen: number,
  lineCount: number,
  config: ReplaySimulationConfig
): {
  granularity: ReplayAnimationGranularity;
  isRateLimitedBySize: boolean;
  isSpeedGrouped: boolean;
} {
  if (config.style === 'instant' || config.reducedMotion || insLen <= 1) {
    return {
      granularity: 'instant',
      isRateLimitedBySize: false,
      isSpeedGrouped: false,
    };
  }

  let base: 'char' | 'word' | 'line';
  let isRateLimitedBySize = false;

  if (config.style === 'line' || insLen > REPLAY_WORD_GRANULARITY_LIMIT) {
    base = 'line';
    isRateLimitedBySize = insLen > REPLAY_WORD_GRANULARITY_LIMIT;
  } else if (insLen > REPLAY_CHAR_GRANULARITY_LIMIT) {
    base = 'word';
  } else {
    base = 'char';
  }

  let effective: ReplayAnimationGranularity = base;
  let isSpeedGrouped = false;

  if (config.playbackSpeed >= 6) {
    if (effective !== 'line') {
      effective = 'line';
      isSpeedGrouped = true;
    }
    if (config.playbackSpeed >= 10 && (insLen > REPLAY_WORD_GRANULARITY_LIMIT || lineCount > 10)) {
      effective = 'group';
      isSpeedGrouped = true;
    }
  } else if (config.playbackSpeed >= 3 && effective === 'char') {
    effective = 'word';
    isSpeedGrouped = true;
  }

  return { granularity: effective, isRateLimitedBySize, isSpeedGrouped };
}

function buildOpStepPlan(
  op: EditOp,
  opIndex: number,
  durMs: number,
  config: ReplaySimulationConfig
): OpStepPlan {
  const ins = op.ins;
  const lineCount = countLogicalLines(ins);
  const { granularity, isRateLimitedBySize, isSpeedGrouped } = resolveGranularityForOp(
    ins.length,
    lineCount,
    config
  );

  if (durMs <= 0 || granularity === 'instant' || ins.length === 0) {
    return {
      stepOffsets: new Uint32Array([ins.length]),
      stepEndTimes: new Float64Array([durMs]),
      granularity: 'instant',
      isRateLimitedBySize: false,
      isSpeedGrouped: false,
    };
  }

  let rawEnds: number[];
  if (granularity === 'char') {
    rawEnds = splitSafeCharEnds(ins);
  } else if (granularity === 'word') {
    rawEnds = splitSafeWordEnds(ins);
  } else {
    rawEnds = splitSafeLineEnds(ins);
  }

  const wallDurSec = durMs / (1000 * config.playbackSpeed);
  // Giới hạn cứng <= 59 bước/giây (luôn dưới 60 cập nhật hình ảnh/giây)
  const maxStepsByFps = Math.max(1, Math.floor(wallDurSec * REPLAY_MAX_STEPS_PER_SEC));

  let maxAllowedSteps = maxStepsByFps;
  let groupedBySpeedOrSize = isSpeedGrouped;

  if (granularity === 'group') {
    // Ở 10x cho đoạn lớn: hiển thị 3–5 bước/giây có ease-in/out
    const targetBigSteps = Math.max(
      1,
      Math.round(wallDurSec * REPLAY_10X_BIG_OP_STEPS_PER_SEC)
    );
    maxAllowedSteps = Math.min(maxStepsByFps, targetBigSteps);
    groupedBySpeedOrSize = true;
  } else if (granularity === 'line' && ins.length > REPLAY_WORD_GRANULARITY_LIMIT) {
    // Đoạn dán rất dài: tối đa ~40 dòng/giây ở tốc độ thực
    const maxLineStepsAt40Lps = Math.max(
      1,
      Math.floor((durMs / 1000) * REPLAY_MAX_LINES_PER_SEC)
    );
    if (rawEnds.length > maxLineStepsAt40Lps) {
      maxAllowedSteps = Math.min(maxStepsByFps, maxLineStepsAt40Lps);
    }
  }

  let finalEnds = rawEnds;
  if (rawEnds.length > maxAllowedSteps) {
    finalEnds = groupStepEnds(rawEnds, maxAllowedSteps);
    if (config.playbackSpeed >= 6) {
      groupedBySpeedOrSize = true;
    }
  }

  const stepCount = finalEnds.length;
  const stepOffsets = new Uint32Array(stepCount);
  const stepEndTimes = new Float64Array(stepCount);

  for (let i = 0; i < stepCount; i++) {
    stepOffsets[i] = finalEnds[i];
  }

  if (stepCount === 1) {
    stepEndTimes[0] = durMs;
    return {
      stepOffsets,
      stepEndTimes,
      granularity: groupedBySpeedOrSize && granularity === 'line' ? 'group' : granularity,
      isRateLimitedBySize,
      isSpeedGrouped: groupedBySpeedOrSize,
    };
  }

  // Khoảng thời gian tối thiểu mỗi bước để tổng số bước trong 1 giây wall-clock luôn <= 59 (< 60)
  const minStepMs = (1000 / REPLAY_MAX_STEPS_PER_SEC) * config.playbackSpeed;
  const minTotalMs = Math.min(durMs, stepCount * minStepMs);

  // Tính nhịp gõ tự nhiên: ±35% dao động ngẫu nhiên có seed, nghỉ ngắn sau dấu cách (+30%),
  // dấu câu (+45%), nghỉ ngắt dòng (+120ms tối đa 15% tổng thời lượng), ease-in 10% đầu & ease-out 10% cuối
  const weights = new Float64Array(stepCount);
  const newlineFlags = new Uint8Array(stepCount);
  let newlineSteps = 0;
  let totalWeight = 0;
  let prevEnd = 0;

  for (let j = 0; j < stepCount; j++) {
    const end = finalEnds[j];
    const tokenLen = Math.max(1, end - prevEnd);
    const lastChar = ins.charAt(end - 1);
    const prevLastChar = end - 2 >= prevEnd ? ins.charAt(end - 2) : '';

    let w =
      granularity === 'char'
        ? 1.0
        : granularity === 'word'
        ? Math.max(1.0, Math.min(4.0, 0.7 + tokenLen / 4))
        : Math.max(1.0, Math.min(2.2, 0.85 + tokenLen / 80));

    // Seeded jitter ±35% (giảm nhẹ khi đang gom nhóm ở 10x)
    const jitterAmplitude = granularity === 'group' ? 0.12 : 0.35;
    const noise = deterministicUnitNoise(opIndex * 131071 + j * 8191 + 17);
    w *= 1 - jitterAmplitude + noise * (jitterAmplitude * 2);

    // Nghỉ ngắn sau dấu cách (+30%) và dấu câu (+45%)
    const endsWithNewline = lastChar === '\n';
    const endsWithSpace = lastChar === ' ' || lastChar === '\t';
    if (endsWithNewline) {
      newlineFlags[j] = 1;
      newlineSteps++;
      if (isPunctuationChar(prevLastChar)) {
        w *= 1.45;
      }
    } else if (endsWithSpace) {
      w *= 1.3;
      if (isPunctuationChar(prevLastChar)) {
        w *= 1.2;
      }
    } else if (isPunctuationChar(lastChar)) {
      w *= 1.45;
    }

    // Ease-in 10% đầu & ease-out 10% cuối
    const u = (j + 0.5) / stepCount;
    let easeScale = 1.0;
    if (u < 0.1) {
      easeScale = 1.35 - 0.35 * (u / 0.1);
    } else if (u > 0.9) {
      easeScale = 1.0 + 0.35 * ((u - 0.9) / 0.1);
    }
    w *= easeScale;

    weights[j] = Math.max(0.05, w);
    totalWeight += weights[j];
    prevEnd = end;
  }

  const maxNewlineBudget = Math.min(
    newlineSteps * 120,
    durMs * 0.15,
    Math.max(0, durMs - minTotalMs)
  );
  const perNewlinePauseMs = newlineSteps > 0 ? maxNewlineBudget / newlineSteps : 0;
  const remainingFlexibleMs = Math.max(0, durMs - minTotalMs - maxNewlineBudget);

  let elapsed = 0;
  for (let j = 0; j < stepCount; j++) {
    const flex = totalWeight > 0 ? (weights[j] / totalWeight) * remainingFlexibleMs : 0;
    const pause = newlineFlags[j] ? perNewlinePauseMs : 0;
    elapsed += minStepMs + flex + pause;
    stepEndTimes[j] = j === stepCount - 1 ? durMs : Math.min(durMs, elapsed);
  }

  const wasBatched = finalEnds.length < rawEnds.length;
  return {
    stepOffsets,
    stepEndTimes,
    granularity:
      granularity === 'group' || (wasBatched && granularity === 'line')
        ? 'group'
        : granularity,
    isRateLimitedBySize,
    isSpeedGrouped: groupedBySpeedOrSize,
  };
}

/**
 * Áp dụng một EditOp lên chuỗi UTF-16 theo công thức:
 * text.slice(0, pos) + ins + text.slice(pos + del)
 */
export function applyOp(text: string, op: Pick<EditOp, 'pos' | 'del' | 'ins'>): string {
  const safePos = Math.max(0, Math.min(text.length, op.pos));
  const safeDel = Math.max(0, Math.min(text.length - safePos, op.del));
  return text.slice(0, safePos) + op.ins + text.slice(safePos + safeDel);
}

/**
 * Tính diff tối thiểu giữa hai chuỗi UTF-16 dựa trên common prefix và common suffix
 * không giao nhau. Trả về null nếu hai chuỗi giống hệt nhau.
 */
export function computeMinimalDiff(prev: string, next: string): MinimalDiff | null {
  if (prev === next) return null;

  const prevLen = prev.length;
  const nextLen = next.length;
  const minLen = Math.min(prevLen, nextLen);

  let prefixLen = 0;
  while (prefixLen < minLen && prev.charCodeAt(prefixLen) === next.charCodeAt(prefixLen)) {
    prefixLen++;
  }

  let suffixLen = 0;
  const maxSuffix = minLen - prefixLen;
  while (
    suffixLen < maxSuffix &&
    prev.charCodeAt(prevLen - 1 - suffixLen) === next.charCodeAt(nextLen - 1 - suffixLen)
  ) {
    suffixLen++;
  }

  const del = prevLen - prefixLen - suffixLen;
  const ins = next.slice(prefixLen, nextLen - suffixLen);

  return {
    pos: prefixLen,
    del,
    ins,
  };
}

export function computeFinalTexts(timeline: Timeline): TabTexts {
  const texts = cloneTabTexts(timeline.base);
  for (let i = 0; i < timeline.ops.length; i++) {
    const op = timeline.ops[i];
    texts[op.tab] = applyOp(texts[op.tab], op);
  }
  return texts;
}

export interface TimelineRecorderOptions {
  startedAt?: number;
  base: TabTexts;
  ops?: EditOp[];
  maxOps?: number;
  compactBatchRatio?: number;
  mergeWindowMs?: number;
  recorderUid?: string;
}

export class TimelineRecorder {
  private startedAt: number;
  private base: TabTexts;
  private ops: EditOp[];
  private currentTexts: TabTexts;
  private recorderUid?: string;
  private readonly maxOps: number;
  private readonly compactBatchRatio: number;
  private readonly mergeWindowMs: number;

  constructor(options: TimelineRecorderOptions) {
    this.startedAt =
      typeof options.startedAt === 'number' && Number.isFinite(options.startedAt)
        ? options.startedAt
        : Date.now();
    this.base = cloneTabTexts(options.base);
    this.ops = Array.isArray(options.ops) ? options.ops.map(cloneEditOp) : [];
    this.recorderUid = options.recorderUid;
    this.maxOps = options.maxOps ?? TIMELINE_MAX_OPS;
    this.compactBatchRatio = options.compactBatchRatio ?? TIMELINE_COMPACT_BATCH_RATIO;
    this.mergeWindowMs = options.mergeWindowMs ?? TIMELINE_MERGE_WINDOW_MS;
    this.currentTexts = computeFinalTexts({
      v: 1,
      startedAt: this.startedAt,
      base: this.base,
      ops: this.ops,
    });
  }

  static resume(
    stored: Timeline,
    currentTexts: TabTexts,
    by?: string,
    nowMs: number = Date.now(),
    recorderUid?: string
  ): { recorder: TimelineRecorder; changed: boolean } {
    const recorder = new TimelineRecorder({
      startedAt: stored.startedAt,
      base: stored.base,
      ops: stored.ops,
      recorderUid: stored.recorderUid ?? recorderUid,
    });
    const changed = recorder.syncAll(currentTexts, by, nowMs);
    return { recorder, changed };
  }

  getOpCount(): number {
    return this.ops.length;
  }

  getCurrentTexts(): TabTexts {
    return cloneTabTexts(this.currentTexts);
  }

  record(
    tab: EditorTab,
    nextText: string,
    by?: string,
    nowMs: number = Date.now(),
    explicitKind?: EditOpKind
  ): boolean {
    const prevText = this.currentTexts[tab];
    const diff = computeMinimalDiff(prevText, nextText);
    if (!diff) return false;

    const lastOp = this.ops.length > 0 ? this.ops[this.ops.length - 1] : null;
    const rawT = Math.max(0, Math.round(nowMs - this.startedAt));
    const t = lastOp ? Math.max(lastOp.t, rawT) : rawT;

    const resolvedKind: EditOpKind =
      explicitKind ??
      (diff.ins.length >= REPLAY_DEFAULT_MIN_ANIMATED_CHARS ? 'bulk' : 'type');
    const lastKind: EditOpKind = lastOp ? lastOp.kind ?? 'type' : 'type';

    // Không bao giờ gộp các op khác loại nguồn (hoặc gộp chèn khối/dán/công cụ)
    const canMergeWithLast =
      Boolean(lastOp) &&
      lastOp!.tab === tab &&
      lastOp!.by === by &&
      lastKind === 'type' &&
      resolvedKind === 'type' &&
      lastOp!.del === 0 &&
      diff.del === 0 &&
      diff.ins.length > 0 &&
      diff.pos === lastOp!.pos + lastOp!.ins.length &&
      t - lastOp!.t <= this.mergeWindowMs;

    if (canMergeWithLast && lastOp) {
      lastOp.ins += diff.ins;
      lastOp.t = t;
      if (!lastOp.kind) lastOp.kind = 'type';
    } else {
      const op: EditOp = {
        t,
        tab,
        pos: diff.pos,
        del: diff.del,
        ins: diff.ins,
        kind: resolvedKind,
        ...(by !== undefined ? { by } : {}),
      };
      this.ops.push(op);
      this.compactIfNeeded();
    }

    this.currentTexts[tab] = nextText;
    return true;
  }

  syncAll(
    texts: TabTexts,
    by?: string,
    nowMs: number = Date.now(),
    tabKinds?: Partial<Record<EditorTab, EditOpKind>>
  ): boolean {
    let anyChanged = false;
    for (const tab of TABS) {
      if (this.record(tab, texts[tab], by, nowMs, tabKinds?.[tab])) {
        anyChanged = true;
      }
    }
    return anyChanged;
  }

  private compactIfNeeded(): void {
    if (this.ops.length <= this.maxOps) return;
    const foldCount = Math.max(1, Math.floor(this.maxOps * this.compactBatchRatio));
    const safeFoldCount = Math.min(foldCount, this.ops.length);
    for (let i = 0; i < safeFoldCount; i++) {
      const op = this.ops[i];
      this.base[op.tab] = applyOp(this.base[op.tab], op);
    }
    this.ops = this.ops.slice(safeFoldCount);
  }

  snapshot(): Timeline {
    return cloneTimeline({
      v: 1,
      startedAt: this.startedAt,
      base: this.base,
      ops: this.ops,
      ...(this.recorderUid !== undefined ? { recorderUid: this.recorderUid } : {}),
    });
  }
}

export class Replayer {
  private readonly timeline: Timeline;
  private readonly keyframeEvery: number;
  private idleCapMs: number;
  private simulationConfig: ReplaySimulationConfig;
  private opStarts: number[] = [];
  private opEnds: number[] = [];
  private opDurations: number[] = [];
  private opIsSmallSmooth: boolean[] = [];
  private totalDurationMs = 0;
  private realDuration = 0;
  private savedIdleDurationMs = 0;
  private readonly keyframes = new Map<number, Readonly<TabTexts>>();
  private readonly stepPlanCache = new Map<number, OpStepPlan>();
  private lastFrame: { opCount: number; texts: Readonly<TabTexts> } | null = null;

  constructor(
    timeline: Timeline,
    keyframeEvery: number = REPLAY_DEFAULT_KEYFRAME_EVERY,
    idleCapMs: number = REPLAY_DEFAULT_IDLE_CAP_MS,
    simulationConfig: Partial<ReplaySimulationConfig> = {}
  ) {
    this.timeline = cloneTimeline(timeline);
    this.keyframeEvery = Math.max(1, Math.floor(keyframeEvery));
    this.idleCapMs = Math.max(1, Math.floor(idleCapMs));
    this.simulationConfig = Replayer.normalizeConfig(simulationConfig);
    this.keyframes.set(0, freezeTabTexts(cloneTabTexts(this.timeline.base)));
    this.rebuildVirtualTimes();
  }

  private static normalizeConfig(
    input: Partial<ReplaySimulationConfig>,
    base?: ReplaySimulationConfig
  ): ReplaySimulationConfig {
    const style = input.style ?? base?.style ?? REPLAY_DEFAULT_SIMULATION_STYLE;
    const cpsRaw = input.cps ?? base?.cps ?? REPLAY_DEFAULT_SIMULATION_CPS;
    const minCharsRaw =
      input.minAnimatedChars ?? base?.minAnimatedChars ?? REPLAY_DEFAULT_MIN_ANIMATED_CHARS;
    const maxSecRaw =
      input.maxOpDurationSec ?? base?.maxOpDurationSec ?? REPLAY_DEFAULT_MAX_OP_SEC;
    const speedRaw = input.playbackSpeed ?? base?.playbackSpeed ?? 1;
    const reducedMotion = input.reducedMotion ?? base?.reducedMotion ?? false;

    return {
      style,
      cps: Math.max(REPLAY_MIN_SIMULATION_CPS, Math.min(REPLAY_MAX_SIMULATION_CPS, Math.round(cpsRaw))),
      minAnimatedChars: Math.max(1, Math.round(minCharsRaw)),
      maxOpDurationSec: Math.max(
        REPLAY_MIN_MAX_OP_SEC,
        Math.min(REPLAY_MAX_MAX_OP_SEC, Math.round(maxSecRaw))
      ),
      playbackSpeed: Math.max(1, Math.min(10, Number(speedRaw) || 1)),
      reducedMotion: Boolean(reducedMotion),
    };
  }

  get opCount(): number {
    return this.timeline.ops.length;
  }

  get totalVirtualDuration(): number {
    return this.totalDurationMs;
  }

  get realDurationMs(): number {
    return this.realDuration;
  }

  get savedIdleMs(): number {
    return this.savedIdleDurationMs;
  }

  get currentIdleCapMs(): number {
    return this.idleCapMs;
  }

  get currentSimulationConfig(): ReplaySimulationConfig {
    return { ...this.simulationConfig };
  }

  get cachedKeyframeCount(): number {
    return this.keyframes.size;
  }

  get base(): Readonly<TabTexts> {
    return this.keyframes.get(0)!;
  }

  get recorderUid(): string | undefined {
    return this.timeline.recorderUid;
  }

  getOp(index: number): EditOp | null {
    if (index < 0 || index >= this.timeline.ops.length) return null;
    return cloneEditOp(this.timeline.ops[index]);
  }

  getResolvedOpKind(index: number): EditOpKind {
    const op = this.timeline.ops[index];
    if (!op) return 'type';
    return resolveOpKind(op, this.simulationConfig.minAnimatedChars);
  }

  private computeOpDuration(
    op: EditOp,
    availableGapToNextMs: number
  ): { dur: number; isSmallSmooth: boolean } {
    if (
      this.simulationConfig.style === 'instant' ||
      this.simulationConfig.reducedMotion ||
      op.ins.length <= 1
    ) {
      return { dur: 0, isSmallSmooth: false };
    }

    const kind = resolveOpKind(op, this.simulationConfig.minAnimatedChars);
    const isLargeNonType =
      kind !== 'type' && op.ins.length >= this.simulationConfig.minAnimatedChars;

    // 1. Làm mượt thao tác nhỏ (2..29 ký tự, hoặc burst gõ tay) trong khoảng trống tới thao tác kế tiếp
    if (!isLargeNonType) {
      const desiredMs = (op.ins.length / this.simulationConfig.cps) * 1000;
      const smallDur = Math.floor(
        Math.min(availableGapToNextMs, desiredMs, REPLAY_SMALL_OP_MAX_MS)
      );
      if (smallDur < 16) {
        return { dur: 0, isSmallSmooth: false };
      }
      return { dur: smallDur, isSmallSmooth: true };
    }

    // 2. Thao tác dán / kéo thả / công cụ / chèn khối lớn (>= 30 ký tự):
    // Tối thiểu 0.6s, tối đa theo cấu hình (3–15s, mặc định 8s)
    const maxMs = this.simulationConfig.maxOpDurationSec * 1000;
    let rawMs: number;

    if (
      this.simulationConfig.style === 'line' ||
      op.ins.length > REPLAY_WORD_GRANULARITY_LIMIT
    ) {
      const lines = countLogicalLines(op.ins);
      rawMs = (Math.max(1, lines) / REPLAY_BASE_LINES_PER_SEC) * 1000;
    } else {
      // Cộng thêm chút thời gian nghỉ ngắt dòng ước lượng (tối đa 15% tổng thời lượng)
      const baseMs = (op.ins.length / this.simulationConfig.cps) * 1000;
      const breaks = countLineBreaks(op.ins);
      const breakEstimate = Math.min(breaks * 120, baseMs * 0.15);
      rawMs = baseMs + breakEstimate;
    }

    const dur = Math.max(
      REPLAY_MIN_OP_ANIMATION_MS,
      Math.min(maxMs, Math.round(rawMs))
    );
    return { dur, isSmallSmooth: false };
  }

  private rebuildVirtualTimes(): void {
    this.stepPlanCache.clear();
    const ops = this.timeline.ops;
    const count = ops.length;
    if (count === 0) {
      this.opStarts = [];
      this.opEnds = [];
      this.opDurations = [];
      this.opIsSmallSmooth = [];
      this.totalDurationMs = 0;
      this.realDuration = 0;
      this.savedIdleDurationMs = 0;
      return;
    }

    const starts = new Array<number>(count);
    const ends = new Array<number>(count);
    const durs = new Array<number>(count);
    const smallFlags = new Array<boolean>(count);

    let savedIdle = 0;
    let currentStart = REPLAY_FIRST_OP_VIRTUAL_MS;

    for (let i = 0; i < count; i++) {
      const hasNext = i + 1 < count;
      const rawGapToNext = hasNext
        ? Math.max(0, ops[i + 1].t - ops[i].t)
        : REPLAY_END_TAIL_VIRTUAL_MS;
      const clampedGapToNext = hasNext
        ? Math.max(1, Math.min(rawGapToNext, this.idleCapMs))
        : REPLAY_END_TAIL_VIRTUAL_MS;

      if (hasNext && rawGapToNext > this.idleCapMs) {
        savedIdle += rawGapToNext - this.idleCapMs;
      }

      // Chừa tối thiểu 1ms trước op tiếp theo để không bao giờ chồng lấn và giữ tính đơn điệu nghiêm ngặt
      const availableGapForSmallOp = hasNext
        ? Math.max(0, clampedGapToNext - 1)
        : REPLAY_END_TAIL_VIRTUAL_MS;

      const { dur, isSmallSmooth } = this.computeOpDuration(
        ops[i],
        availableGapForSmallOp
      );

      starts[i] = currentStart;
      durs[i] = dur;
      smallFlags[i] = isSmallSmooth;
      ends[i] = starts[i] + dur;

      if (hasNext) {
        if (isSmallSmooth) {
          // Thao tác nhỏ diễn ra ngay trong khoảng trống tự nhiên tới thao tác sau, không làm phình thời lượng
          currentStart = starts[i] + clampedGapToNext;
        } else {
          currentStart = ends[i] + clampedGapToNext;
        }
      }
    }

    this.opStarts = starts;
    this.opEnds = ends;
    this.opDurations = durs;
    this.opIsSmallSmooth = smallFlags;
    this.totalDurationMs = ends[count - 1] + REPLAY_END_TAIL_VIRTUAL_MS;
    this.realDuration = Math.max(0, ops[count - 1].t - ops[0].t);
    this.savedIdleDurationMs = savedIdle;
  }

  /**
   * Cập nhật ngưỡng nén khoảng lặng mà KHÔNG hủy bộ nhớ đệm keyframe.
   */
  setIdleCap(idleCapMs: number): void {
    const nextCap = Math.max(1, Math.floor(idleCapMs));
    if (nextCap === this.idleCapMs) return;
    this.idleCapMs = nextCap;
    this.rebuildVirtualTimes();
  }

  /**
   * Cập nhật tốc độ phát (1x..10x) cho bước chia độ mịn mà KHÔNG hủy keyframe hay dịch mốc thời gian ảo.
   */
  setPlaybackSpeed(playbackSpeed: number): void {
    const nextSpeed = Math.max(1, Math.min(10, Number(playbackSpeed) || 1));
    if (nextSpeed === this.simulationConfig.playbackSpeed) return;
    this.simulationConfig = {
      ...this.simulationConfig,
      playbackSpeed: nextSpeed,
    };
    this.stepPlanCache.clear();
  }

  /**
   * Cập nhật cấu hình mô phỏng gõ mà KHÔNG hủy bộ nhớ đệm keyframe.
   */
  setSimulationConfig(config: Partial<ReplaySimulationConfig>): void {
    const next = Replayer.normalizeConfig(config, this.simulationConfig);
    const onlySpeedChanged =
      next.style === this.simulationConfig.style &&
      next.cps === this.simulationConfig.cps &&
      next.minAnimatedChars === this.simulationConfig.minAnimatedChars &&
      next.maxOpDurationSec === this.simulationConfig.maxOpDurationSec &&
      next.reducedMotion === this.simulationConfig.reducedMotion;

    if (onlySpeedChanged && next.playbackSpeed === this.simulationConfig.playbackSpeed) {
      return;
    }

    this.simulationConfig = next;
    if (onlySpeedChanged) {
      this.stepPlanCache.clear();
    } else {
      this.rebuildVirtualTimes();
    }
  }

  /**
   * Số lượng op đã hoàn thành tại thời điểm ảo vt (ends[i] <= vt).
   */
  completedAt(vt: number): number {
    const len = this.opEnds.length;
    if (len === 0 || vt < this.opEnds[0]) return 0;
    if (vt >= this.opEnds[len - 1]) return len;

    let lo = 0;
    let hi = len - 1;
    let ans = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (this.opEnds[mid] <= vt) {
        ans = mid + 1;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return ans;
  }

  /**
   * Bí danh tương thích ngược: số op đã hoàn thành tại thời điểm ảo virtualTime.
   */
  opCountAt(virtualTime: number): number {
    return this.completedAt(virtualTime);
  }

  /**
   * Thời điểm ảo kết thúc ứng với số lượng op đã hoàn thành n (0..ops.length).
   */
  timeOfOp(n: number): number {
    const len = this.opEnds.length;
    if (len === 0 || n <= 0) return 0;
    const clamped = Math.min(len, Math.floor(n));
    return this.opEnds[clamped - 1];
  }

  /**
   * Thời điểm ảo bắt đầu của op thứ index (0..ops.length - 1).
   */
  startTimeOfOp(index: number): number {
    if (index < 0 || index >= this.opStarts.length) return 0;
    return this.opStarts[index];
  }

  /**
   * Thời lượng mô phỏng của op thứ index (ms).
   */
  durationOfOp(index: number): number {
    if (index < 0 || index >= this.opDurations.length) return 0;
    return this.opDurations[index];
  }

  isSmallSmoothedOp(index: number): boolean {
    return Boolean(this.opIsSmallSmooth[index]);
  }

  private getOrBuildStepPlan(opIndex: number): OpStepPlan | null {
    const op = this.timeline.ops[opIndex];
    if (!op) return null;
    const cached = this.stepPlanCache.get(opIndex);
    if (cached) return cached;

    const dur = this.opDurations[opIndex] ?? 0;
    const plan = buildOpStepPlan(op, opIndex, dur, this.simulationConfig);
    this.stepPlanCache.set(opIndex, plan);
    return plan;
  }

  /**
   * Danh sách các mốc dán / chèn khối / kéo thả / công cụ trên dòng thời gian.
   */
  getBulkMarkers(): ReplayBulkMarker[] {
    const markers: ReplayBulkMarker[] = [];
    for (let i = 0; i < this.timeline.ops.length; i++) {
      const op = this.timeline.ops[i];
      const kind = resolveOpKind(op, this.simulationConfig.minAnimatedChars);
      if (kind !== 'type') {
        markers.push({
          opIndex: i,
          tab: op.tab,
          kind,
          startTime: this.opStarts[i] ?? 0,
          endTime: this.opEnds[i] ?? 0,
          pos: op.pos,
          insLength: op.ins.length,
          del: op.del,
        });
      }
    }
    return markers;
  }

  /**
   * Thống kê tỷ lệ mã tự gõ so với các thao tác dán / chèn khối / công cụ.
   */
  getProcessStats(): ReplayProcessStats {
    const stats: ReplayProcessStats = {
      totalOps: this.timeline.ops.length,
      totalInsertedChars: 0,
      totalDeletedChars: 0,
      typedOps: 0,
      typedChars: 0,
      pasteOps: 0,
      pasteChars: 0,
      dropOps: 0,
      dropChars: 0,
      toolOps: 0,
      toolChars: 0,
      bulkOps: 0,
      bulkChars: 0,
      nonTypeOps: 0,
      nonTypeChars: 0,
    };

    for (let i = 0; i < this.timeline.ops.length; i++) {
      const op = this.timeline.ops[i];
      const insLen = op.ins.length;
      stats.totalInsertedChars += insLen;
      stats.totalDeletedChars += op.del;
      const kind = resolveOpKind(op, this.simulationConfig.minAnimatedChars);
      if (kind === 'type') {
        stats.typedOps += 1;
        stats.typedChars += insLen;
      } else {
        stats.nonTypeOps += 1;
        stats.nonTypeChars += insLen;
        if (kind === 'paste') {
          stats.pasteOps += 1;
          stats.pasteChars += insLen;
        } else if (kind === 'drop') {
          stats.dropOps += 1;
          stats.dropChars += insLen;
        } else if (kind === 'tool') {
          stats.toolOps += 1;
          stats.toolChars += insLen;
        } else {
          stats.bulkOps += 1;
          stats.bulkChars += insLen;
        }
      }
    }
    return stats;
  }

  /**
   * Dựng khung hình tại vị trí n op đã hoàn thành (không bao gồm op đang gõ dở).
   */
  frameAt(n: number): ReplayFrame {
    const totalOps = this.timeline.ops.length;
    const targetCount = Math.max(0, Math.min(totalOps, Math.floor(n)));
    const lastOp = targetCount > 0 ? this.getOp(targetCount - 1) : null;

    if (this.lastFrame && this.lastFrame.opCount === targetCount) {
      return {
        texts: this.lastFrame.texts,
        opCount: targetCount,
        lastOp,
        animating: null,
      };
    }

    const exactKeyframe = this.keyframes.get(targetCount);
    if (exactKeyframe) {
      this.lastFrame = { opCount: targetCount, texts: exactKeyframe };
      return {
        texts: exactKeyframe,
        opCount: targetCount,
        lastOp,
        animating: null,
      };
    }

    const nearestKeyframeIndex =
      Math.floor(targetCount / this.keyframeEvery) * this.keyframeEvery;

    let startIndex = 0;
    let startTexts: Readonly<TabTexts> = this.keyframes.get(0)!;

    for (let k = nearestKeyframeIndex; k >= 0; k -= this.keyframeEvery) {
      const kf = this.keyframes.get(k);
      if (kf) {
        startIndex = k;
        startTexts = kf;
        break;
      }
    }

    if (
      this.lastFrame &&
      this.lastFrame.opCount > startIndex &&
      this.lastFrame.opCount < targetCount
    ) {
      startIndex = this.lastFrame.opCount;
      startTexts = this.lastFrame.texts;
    }

    const working: TabTexts = cloneTabTexts(startTexts);
    for (let i = startIndex; i < targetCount; i++) {
      const op = this.timeline.ops[i];
      working[op.tab] = applyOp(working[op.tab], op);

      const nextCount = i + 1;
      if (nextCount % this.keyframeEvery === 0 && !this.keyframes.has(nextCount)) {
        this.keyframes.set(nextCount, freezeTabTexts(cloneTabTexts(working)));
      }
    }

    const frozen = freezeTabTexts(working);
    if (targetCount % this.keyframeEvery === 0 && !this.keyframes.has(targetCount)) {
      this.keyframes.set(targetCount, frozen);
    }

    this.lastFrame = { opCount: targetCount, texts: frozen };
    return {
      texts: frozen,
      opCount: targetCount,
      lastOp,
      animating: null,
    };
  }

  /**
   * Dựng khung hình tại thời điểm ảo vt, bao gồm phần đang gõ dở (nếu đang trong khoảng [start, end)
   * của một op được mô phỏng theo nhịp tự nhiên).
   */
  frameAtTime(vt: number): ReplayFrame {
    const completed = this.completedAt(vt);
    const baseFrame = this.frameAt(completed);

    if (completed >= this.timeline.ops.length) {
      return baseFrame;
    }

    const dur = this.opDurations[completed] ?? 0;
    const start = this.opStarts[completed] ?? 0;
    const end = this.opEnds[completed] ?? start;

    if (dur <= 0 || vt < start || vt >= end) {
      return baseFrame;
    }

    const op = this.timeline.ops[completed];
    const plan = this.getOrBuildStepPlan(completed);
    if (!plan) return baseFrame;

    const localElapsed = Math.max(0, vt - start);
    const times = plan.stepEndTimes;
    const offsets = plan.stepOffsets;

    // Tìm số bước đã hoàn thành theo thời gian địa phương bằng tìm kiếm nhị phân
    let lo = 0;
    let hi = times.length - 1;
    let stepsDone = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (times[mid] <= localElapsed) {
        stepsDone = mid + 1;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    const k = stepsDone > 0 ? offsets[stepsDone - 1] : 0;
    const safeK = Math.max(0, Math.min(op.ins.length, k));
    const partialIns = op.ins.slice(0, safeK);

    // Nếu là thao tác thay thế (del > 0), phần xóa xuất hiện ngay từ đầu rồi gõ dần phần ins
    const nextTexts: TabTexts = cloneTabTexts(baseFrame.texts);
    nextTexts[op.tab] = applyOp(nextTexts[op.tab], {
      pos: op.pos,
      del: op.del,
      ins: partialIns,
    });

    const opCopy = cloneEditOp(op);
    return {
      texts: freezeTabTexts(nextTexts),
      opCount: completed,
      lastOp: opCopy,
      animating: {
        op: opCopy,
        opIndex: completed,
        typed: safeK,
        total: op.ins.length,
        kind: resolveOpKind(opCopy, this.simulationConfig.minAnimatedChars),
        granularity: plan.granularity,
        isRateLimitedBySize: plan.isRateLimitedBySize,
        isSpeedGrouped: plan.isSpeedGrouped,
      },
    };
  }
}
