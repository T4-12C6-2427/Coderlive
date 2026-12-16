import assert from 'node:assert/strict';
import * as Y from 'yjs';
import {
  advanceToSafeTextBoundary,
  applyOp,
  computeFinalTexts,
  computeMinimalDiff,
  REPLAY_DEFAULT_MAX_OP_SEC,
  REPLAY_DEFAULT_MIN_ANIMATED_CHARS,
  REPLAY_DEFAULT_SIMULATION_CPS,
  REPLAY_MIN_OP_ANIMATION_MS,
  Replayer,
  resolveOpKind,
  TabTexts,
  TIMELINE_MAX_OPS,
  Timeline,
  TimelineRecorder,
} from '../src/lib/replay/timelineEngine';
import {
  buildTimelineFromYjsUpdates,
  createCollabAuthorResolver,
  extractUniqueTimelineAuthors,
  mergeCollabReplayChunks,
  YjsReplayChunkInput,
} from '../src/lib/replay/collabTimeline';
import {
  clearPresentationPreference,
  evaluatePresentationEligibility,
  hasForeignAuthorsInTimeline,
  hasSeenPresentationDefaultNotice,
  loadPresentationPreference,
  loadPresentationPreferenceState,
  markPresentationDefaultNoticeSeen,
  PresentationEligibilityInput,
  PresentationPreferenceState,
  ReplayMemberRole,
  ReplayProjectType,
  resetPresentationPreference,
  resolveEffectivePresentationMode,
  savePresentationPreference,
  savePresentationPreferenceState,
} from '../src/lib/replay/presentationMode';
import { IncrementalLineStore } from '../src/lib/replay/incrementalLineStore';
import {
  CameraViewportBounds,
  computeComfortBandTargets,
  createInitialCameraState,
  createInitialTabHysteresis,
  evaluateTabSwitchHysteresis,
  stepReplayCamera,
  TAB_SWITCH_HYSTERESIS_MS,
} from '../src/lib/replay/replayCamera';
import {
  DEFAULT_REPLAY_VIEWING_PREFERENCES,
  loadReplayViewingPreferences,
  normalizeReplayViewingPreferences,
  resetReplayViewingPreferences,
  saveReplayViewingPreferences,
} from '../src/lib/replay/replayPreferences';
import { EditorTab } from '../src/types';

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

const SAMPLE_TOKENS = [
  'a',
  'b',
  ' ',
  '\n',
  '<div>',
  '</div>',
  'á',
  'à',
  'ả',
  'ã',
  'ạ',
  'Trường ',
  'Đại học ',
  'Bách khoa ',
  'Tiếng Việt ',
  '🚀',
  '👨‍👩‍👧‍👦',
  '🇻🇳',
  '✨',
  '/* css */',
  'console.log("ok");',
];

function randomEditString(rng: () => number, current: string): string {
  const mode = Math.floor(rng() * 4);
  if (current.length === 0 || mode === 0) {
    // Insert random token at random UTF-16 offset
    const pos = Math.floor(rng() * (current.length + 1));
    const token = SAMPLE_TOKENS[Math.floor(rng() * SAMPLE_TOKENS.length)];
    return current.slice(0, pos) + token + current.slice(pos);
  }
  if (mode === 1) {
    // Delete random slice
    const start = Math.floor(rng() * current.length);
    const delLen = 1 + Math.floor(rng() * Math.min(12, current.length - start));
    return current.slice(0, start) + current.slice(start + delLen);
  }
  if (mode === 2) {
    // Replace middle range (paste/selection overwrite)
    const a = Math.floor(rng() * (current.length + 1));
    const b = Math.floor(rng() * (current.length + 1));
    const start = Math.min(a, b);
    const end = Math.max(a, b);
    const token = SAMPLE_TOKENS[Math.floor(rng() * SAMPLE_TOKENS.length)];
    return current.slice(0, start) + token + current.slice(end);
  }
  // Multi-token burst append
  const burst =
    SAMPLE_TOKENS[Math.floor(rng() * SAMPLE_TOKENS.length)] +
    SAMPLE_TOKENS[Math.floor(rng() * SAMPLE_TOKENS.length)];
  const pos = Math.floor(rng() * (current.length + 1));
  return current.slice(0, pos) + burst + current.slice(pos);
}

function testRandomDiffAndApplyFuzz(): void {
  const rng = createRng(20261212);
  let prev = '<!DOCTYPE html>\n<h1>Xin chào 🚀</h1>';

  for (let i = 0; i < 600; i++) {
    const next = randomEditString(rng, prev);
    const diff = computeMinimalDiff(prev, next);
    if (prev === next) {
      assert.equal(diff, null, 'Diff must be null when strings are identical');
    } else {
      assert.ok(diff, 'Diff must exist when strings differ');
      const applied = applyOp(prev, diff);
      assert.equal(
        applied,
        next,
        `Fuzz iteration ${i} mismatch: prev=${JSON.stringify(prev)} next=${JSON.stringify(next)}`
      );
    }
    prev = next;
  }

  // Test 60ms pure-insertion merge & Vietnamese/Emoji burst in TimelineRecorder
  const recorder = new TimelineRecorder({
    startedAt: 1000,
    base: { html: 'Xin ', css: '', js: '' },
  });
  recorder.record('html', 'Xin c', undefined, 1100);
  recorder.record('html', 'Xin ch', undefined, 1120);
  recorder.record('html', 'Xin chào 🚀', undefined, 1145);
  assert.equal(recorder.getOpCount(), 1, 'Touching pure insertions within 60ms should merge');
  // After > 60ms gap should NOT merge
  recorder.record('html', 'Xin chào 🚀!', undefined, 1250);
  assert.equal(recorder.getOpCount(), 2, 'Insertions >60ms apart should create a new op');

  const snap = recorder.snapshot();
  assert.deepEqual(computeFinalTexts(snap), {
    html: 'Xin chào 🚀!',
    css: '',
    js: '',
  });
}

function testReplayerSeekAndIdleCap(): void {
  const rng = createRng(424242);
  const base: TabTexts = {
    html: '<main>Start</main>',
    css: 'body { margin: 0; }',
    js: 'let count = 0;',
  };
  const recorder = new TimelineRecorder({ startedAt: 10_000, base });
  const tabs: EditorTab[] = ['html', 'css', 'js'];
  let texts: TabTexts = { ...base };
  let now = 10_100;

  for (let i = 0; i < 650; i++) {
    const tab = tabs[i % 3];
    texts = {
      ...texts,
      [tab]: randomEditString(rng, texts[tab]),
    };
    // Mix quick bursts and long idle gaps (up to 6s)
    now += i % 17 === 0 ? 6000 : 120;
    recorder.record(tab, texts[tab], undefined, now);
  }

  const timeline = recorder.snapshot();
  assert.ok(timeline.ops.length > 400, 'Expected >400 ops for keyframe/seek stress test');

  // Compute ground truth texts for every op index 0..ops.length
  const groundTruth: TabTexts[] = [{ ...timeline.base }];
  for (let i = 0; i < timeline.ops.length; i++) {
    const prev = groundTruth[i];
    const op = timeline.ops[i];
    groundTruth.push({
      ...prev,
      [op.tab]: applyOp(prev[op.tab], op),
    });
  }

  const replayer = new Replayer(timeline, 50, 1500);
  assert.equal(replayer.opCount, timeline.ops.length);
  assert.equal(replayer.opCountAt(0), 0);
  assert.equal(replayer.opCountAt(replayer.totalVirtualDuration), replayer.opCount);

  // Verify inverse property opCountAt(timeOfOp(n)) === n and strict virtual time monotonicity
  let prevTime = -1;
  for (let n = 0; n <= replayer.opCount; n++) {
    const t = replayer.timeOfOp(n);
    assert.ok(t > prevTime, `timeOfOp(${n})=${t} must be strictly > ${prevTime}`);
    assert.equal(replayer.opCountAt(t), n, `opCountAt(timeOfOp(${n})) must equal ${n}`);
    prevTime = t;
  }

  // Random forward and backward seeks
  const seekIndices: number[] = [0, replayer.opCount, 1, replayer.opCount - 1];
  for (let i = 0; i < 120; i++) {
    seekIndices.push(Math.floor(rng() * (replayer.opCount + 1)));
  }
  for (const n of seekIndices) {
    const frame = replayer.frameAt(n);
    assert.equal(frame.opCount, n);
    assert.deepEqual(frame.texts, groundTruth[n], `frameAt(${n}) diverged from ground truth`);
    assert.ok(Object.isFrozen(frame.texts), 'Returned frame texts must be immutable');
  }

  const keyframesBeforeIdleChange = replayer.cachedKeyframeCount;
  const durationBefore = replayer.totalVirtualDuration;
  replayer.setIdleCap(400);
  assert.equal(
    replayer.cachedKeyframeCount,
    keyframesBeforeIdleChange,
    'setIdleCap must NOT invalidate cached keyframes'
  );
  assert.ok(
    replayer.totalVirtualDuration < durationBefore,
    'Lowering idleCap must reduce virtual duration'
  );
  // Frame checks still hold after setIdleCap
  for (const n of [0, 77, 250, replayer.opCount]) {
    assert.deepEqual(replayer.frameAt(n).texts, groundTruth[n]);
  }
}

function testCompactionOverMaxOps(): void {
  const recorder = new TimelineRecorder({
    startedAt: 1000,
    base: { html: '', css: '', js: '' },
  });

  let html = '';
  let now = 1000;
  const totalInserts = TIMELINE_MAX_OPS + 120;

  for (let i = 0; i < totalInserts; i++) {
    // Space > 60ms so ops do NOT merge and actually trigger >20,000 ops compaction
    now += 100;
    const ch = String.fromCharCode(97 + (i % 26));
    html += ch;
    recorder.record('html', html, undefined, now);
  }

  const snap = recorder.snapshot();
  assert.ok(
    snap.ops.length <= TIMELINE_MAX_OPS,
    `Ops count ${snap.ops.length} must be <= ${TIMELINE_MAX_OPS}`
  );
  assert.ok(
    snap.base.html.length >= 5000,
    `Expected oldest 25% (~5000 ops) folded into base, got base.html.length=${snap.base.html.length}`
  );
  assert.deepEqual(computeFinalTexts(snap), {
    html,
    css: '',
    js: '',
  });

  // Resume from compacted timeline with offline modification
  const modifiedTexts: TabTexts = {
    html: html + ' — Đã chỉnh sửa 👨‍👩‍👧‍👦',
    css: 'h1 { color: red; }',
    js: '',
  };
  const { recorder: resumed, changed } = TimelineRecorder.resume(snap, modifiedTexts, undefined, now + 500);
  assert.equal(changed, true);
  assert.deepEqual(computeFinalTexts(resumed.snapshot()), modifiedTexts);
}

function testConcurrentYjsTimelineReconstruction(): void {
  // Initial project state before snapshot
  const seedDoc = new Y.Doc();
  seedDoc.transact(() => {
    seedDoc.getText('html').insert(0, '<h1>Dự án nhóm</h1>\n<p>Xin chào</p>');
    seedDoc.getText('css').insert(0, 'body { font-family: sans-serif; }');
    seedDoc.getText('js').insert(0, 'const ok = true;');
  });
  const initialSnapshot = Y.encodeStateAsUpdate(seedDoc);
  seedDoc.destroy();

  // Two concurrent clients start from initialSnapshot
  const clientA = new Y.Doc();
  const clientB = new Y.Doc();
  Y.applyUpdate(clientA, initialSnapshot);
  Y.applyUpdate(clientB, initialSnapshot);

  const chunks: YjsReplayChunkInput[] = [];
  let clock = 1_700_000_000_000;

  const captureClientUpdate = (
    doc: Y.Doc,
    authorId: string,
    authorName: string,
    fn: () => void
  ) => {
    const handler = (update: Uint8Array) => {
      clock += 180;
      chunks.push({
        id: `chunk_${chunks.length + 1}`,
        update,
        createdAt: clock,
        authorId,
        authorName,
        seq: chunks.length + 1,
      });
    };
    doc.on('update', handler);
    try {
      doc.transact(fn);
    } finally {
      doc.off('update', handler);
    }
  };

  // Client A edits HTML & JS concurrently with Vietnamese diacritics & emoji
  captureClientUpdate(clientA, 'u1', 'Minh Anh', () => {
    const yHtml = clientA.getText('html');
    yHtml.insert(yHtml.length, '\n<div>Trường Đại học Bách khoa 🚀</div>');
    const yJs = clientA.getText('js');
    yJs.insert(yJs.length, '\nconsole.log("Minh Anh 👋");');
  });

  // Client B concurrently edits CSS & HTML before receiving Client A's update!
  captureClientUpdate(clientB, 'u2', 'Hoàng Nam', () => {
    const yHtml = clientB.getText('html');
    yHtml.insert(0, '<!-- Header -->\n');
    const yCss = clientB.getText('css');
    yCss.delete(0, 4);
    yCss.insert(0, 'main');
    yCss.insert(yCss.length, '\n/* 👨‍👩‍👧‍👦 */');
  });

  // Both sync each other's updates, then do follow-up concurrent edits
  const syncAtoB = Y.encodeStateAsUpdate(clientA);
  const syncBtoA = Y.encodeStateAsUpdate(clientB);
  Y.applyUpdate(clientB, syncAtoB);
  Y.applyUpdate(clientA, syncBtoA);

  captureClientUpdate(clientA, 'u1', 'Minh Anh', () => {
    const yHtml = clientA.getText('html');
    const idx = yHtml.toString().indexOf('Xin chào');
    assert.ok(idx >= 0);
    yHtml.delete(idx, 'Xin chào'.length);
    yHtml.insert(idx, 'Chào mừng các bạn 🇻🇳');
  });

  captureClientUpdate(clientB, 'u2', 'Hoàng Nam', () => {
    const yCss = clientB.getText('css');
    yCss.insert(yCss.length, '\nh1 { letter-spacing: 0.02em; }');
  });

  // Final converged state across both live Y.Docs
  Y.applyUpdate(clientB, Y.encodeStateAsUpdate(clientA));
  Y.applyUpdate(clientA, Y.encodeStateAsUpdate(clientB));

  const convergedA: TabTexts = {
    html: clientA.getText('html').toString(),
    css: clientA.getText('css').toString(),
    js: clientA.getText('js').toString(),
  };
  const convergedB: TabTexts = {
    html: clientB.getText('html').toString(),
    css: clientB.getText('css').toString(),
    js: clientB.getText('js').toString(),
  };
  assert.deepEqual(convergedA, convergedB, 'Both live Y.Docs must converge identically');

  // Reconstruct timeline from initialSnapshot + chunks (intentionally shuffled order to verify sorting!)
  const shuffled = [...chunks].reverse();
  const timeline = buildTimelineFromYjsUpdates({
    snapshot: initialSnapshot,
    chunks: shuffled,
  });

  assert.equal(timeline.base.html, '<h1>Dự án nhóm</h1>\n<p>Xin chào</p>');
  assert.ok(timeline.ops.length >= 6, 'Expected ops recorded from Yjs deltas');
  assert.ok(
    timeline.ops.some((op) => op.by === 'Minh Anh') &&
      timeline.ops.some((op) => op.by === 'Hoàng Nam'),
    'Ops must preserve author names'
  );

  const replayer = new Replayer(timeline);
  const finalFrame = replayer.frameAt(replayer.opCount);
  assert.deepEqual(
    finalFrame.texts,
    convergedA,
    'Reconstructed Yjs timeline final frame must exactly match live converged Y.Doc'
  );

  // Seek backward & forward through Yjs replay
  const mid = Math.floor(replayer.opCount / 2);
  const midFrame = replayer.frameAt(mid);
  assert.equal(midFrame.opCount, mid);
  assert.deepEqual(replayer.frameAt(replayer.opCount).texts, convergedA);

  clientA.destroy();
  clientB.destroy();
}

function testTeamChunkMergeAndAuthorResolver(): void {
  const baseDoc = new Y.Doc();
  baseDoc.transact(() => {
    baseDoc.getText('html').insert(0, '<div>Gốc</div>');
    baseDoc.getText('css').insert(0, 'div { color: red; }');
  });
  const baseSnapshot = Y.encodeStateAsUpdate(baseDoc);

  // Case 1: Snapshot-only (compacted with 0 remaining chunks)
  const emptyChunksTimeline = buildTimelineFromYjsUpdates({
    snapshot: baseSnapshot,
    chunks: [],
    startedAtFallback: 5000,
  });
  assert.equal(emptyChunksTimeline.ops.length, 0);
  assert.equal(emptyChunksTimeline.base.html, '<div>Gốc</div>');
  assert.equal(emptyChunksTimeline.base.css, 'div { color: red; }');

  // Case 2: Incremental chunk merge with deduplication and authorId resolution
  const liveDoc = new Y.Doc();
  Y.applyUpdate(liveDoc, baseSnapshot);
  const recorded: YjsReplayChunkInput[] = [];
  const capture = (authorId: string, createdAt: string, seq: number, fn: () => void) => {
    const handler = (update: Uint8Array) => {
      recorded.push({
        id: `c_${seq}`,
        update,
        createdAt,
        authorId,
        seq,
      });
    };
    liveDoc.on('update', handler);
    try {
      liveDoc.transact(fn);
    } finally {
      liveDoc.off('update', handler);
    }
  };

  capture('uid_teacher_01', '2026-12-13T08:00:01.000Z', 1, () => {
    liveDoc.getText('html').insert(liveDoc.getText('html').length, '\n<p>Bài 1</p>');
  });
  capture('uid_student_02', '2026-12-13T08:00:03.000Z', 2, () => {
    liveDoc.getText('js').insert(0, 'console.log("xong");');
  });
  capture('uid_left_9999', '2026-12-13T08:00:05.000Z', 3, () => {
    liveDoc.getText('css').insert(liveDoc.getText('css').length, '\np { margin: 0; }');
  });

  // Simulate session cache having chunk 1, then incrementally fetching chunk 1 (overlapping) + chunks 2,3
  const { merged, latestCreatedAt } = mergeCollabReplayChunks(
    [recorded[0]],
    [recorded[0], recorded[2], recorded[1]]
  );
  assert.equal(merged.length, 3, 'Duplicate chunk id must be deduplicated');
  assert.equal(latestCreatedAt, '2026-12-13T08:00:05.000Z');

  const resolveAuthor = createCollabAuthorResolver(
    {
      uid_teacher_01: { name: 'Cô Lan' },
    },
    'uid_student_02',
    'Minh Quân'
  );

  const timeline = buildTimelineFromYjsUpdates({
    snapshot: baseSnapshot,
    chunks: merged,
    resolveAuthorName: resolveAuthor,
  });

  const authors = extractUniqueTimelineAuthors(timeline);
  assert.deepEqual(authors, ['Cô Lan', 'Minh Quân', 'Thành viên (uid_)']);
  assert.deepEqual(computeFinalTexts(timeline), {
    html: '<div>Gốc</div>\n<p>Bài 1</p>',
    css: 'div { color: red; }\np { margin: 0; }',
    js: 'console.log("xong");',
  });

  baseDoc.destroy();
  liveDoc.destroy();
}

function testTypingSimulationAndSafeBoundaries(): void {
  // 1. Unicode safe boundaries: surrogate pairs, ZWJ family emoji, flag pairs, decomposed Vietnamese
  const vietDecomposed = 'Hoa\u0300ng Ho\u0302\u0309n \u01B0\u031B\u0323';
  for (let i = 1; i < vietDecomposed.length; i++) {
    const safe = advanceToSafeTextBoundary(vietDecomposed, i);
    const slice = vietDecomposed.slice(0, safe);
    const tail = vietDecomposed.slice(safe);
    assert.ok(
      !/^[\u0300-\u036f]/.test(tail),
      `Decomposed Vietnamese mark must not remain orphaned at start of tail (offset=${i}, safe=${safe}, tail=${JSON.stringify(tail)})`
    );
    assert.equal(slice + tail, vietDecomposed);
  }

  const emojiText = 'Hi 👨‍👩‍👧‍👦 🇻🇳 🚀!';
  for (let i = 1; i < emojiText.length; i++) {
    const safe = advanceToSafeTextBoundary(emojiText, i);
    const slice = emojiText.slice(0, safe);
    // Must never leave an unpaired high surrogate at the end of slice
    const lastCode = slice.charCodeAt(slice.length - 1);
    assert.ok(
      !(lastCode >= 0xd800 && lastCode <= 0xdbff),
      `Surrogate pair must not be split at offset ${i} (safe=${safe})`
    );
    // Must never stop immediately before ZWJ (0x200D) or mid-ZWJ
    if (safe < emojiText.length) {
      assert.notEqual(emojiText.charCodeAt(safe), 0x200d, 'Must not cut right before ZWJ');
    }
  }

  // 2. Non-merging across different op kinds (and non-'type' ops) in TimelineRecorder
  const recorder = new TimelineRecorder({
    startedAt: 5000,
    base: { html: 'A', css: '', js: '' },
    recorderUid: 'uid_owner_1',
  });
  recorder.record('html', 'AB', undefined, 5020, 'type');
  recorder.record('html', 'ABC', undefined, 5030, 'type'); // same 'type' within 60ms -> merges
  recorder.record('html', 'ABCD', undefined, 5040, 'paste'); // within 60ms, different kind -> MUST NOT merge
  recorder.record('html', 'ABCDE', undefined, 5050, 'paste'); // paste never merges -> separate op
  assert.equal(recorder.getOpCount(), 3, 'Only touching type ops may merge; different kinds must never merge');
  const recordedSnap = recorder.snapshot();
  assert.equal(recordedSnap.recorderUid, 'uid_owner_1');
  assert.equal(recordedSnap.ops[0].kind, 'type');
  assert.equal(recordedSnap.ops[0].ins, 'BC');
  assert.equal(recordedSnap.ops[1].kind, 'paste');
  assert.equal(recordedSnap.ops[2].kind, 'paste');

  // 3. Old timeline heuristic without `kind` (no migration needed)
  const longPaste =
    '<section class="card"><h2>Tiêu đề tiếng Việt có dấu 🚀</h2>\n<p>Dòng thứ hai trong khối dán mẫu để vượt 30 ký tự.</p>\n</section>';
  const veryLongBulk = Array.from({ length: 400 }, (_, i) => `x${i}`).join(' ');
  const legacyTimeline: Timeline = {
    v: 1,
    startedAt: 1000,
    base: { html: '<div>Cũ</div>', css: '', js: '' },
    ops: [
      { t: 100, tab: 'html', pos: 14, del: 0, ins: '!' }, // small legacy without kind -> 'type'
      { t: 500, tab: 'html', pos: 5, del: 2, ins: longPaste }, // >= 30 chars legacy without kind -> 'bulk' (replace)
      { t: 900, tab: 'css', pos: 0, del: 0, ins: veryLongBulk, kind: 'paste' }, // > 6s cap at 30cps -> chunks > 1
    ],
  };

  assert.equal(resolveOpKind(legacyTimeline.ops[0]), 'type');
  assert.equal(resolveOpKind(legacyTimeline.ops[1]), 'bulk');
  assert.equal(resolveOpKind(legacyTimeline.ops[2]), 'paste');

  const replayer = new Replayer(legacyTimeline, 50, 1500, {
    style: 'char',
    cps: 30,
    minAnimatedChars: REPLAY_DEFAULT_MIN_ANIMATED_CHARS,
    maxOpDurationSec: REPLAY_DEFAULT_MAX_OP_SEC,
  });

  // 1-char 'type' op has dur = 0; legacy bulk & paste have dur in [600ms, 8000ms]
  assert.equal(replayer.durationOfOp(0), 0);
  assert.ok(
    replayer.durationOfOp(1) >= REPLAY_MIN_OP_ANIMATION_MS &&
      replayer.durationOfOp(1) <= REPLAY_DEFAULT_MAX_OP_SEC * 1000
  );
  assert.equal(
    replayer.durationOfOp(2),
    REPLAY_DEFAULT_MAX_OP_SEC * 1000,
    'Long paste must cap at default 8000ms'
  );

  // Replacement op (opIndex=1, del=2 over "Cũ"): deletion applies immediately at startTimeOfOp(1)
  const start1 = replayer.startTimeOfOp(1);
  const mid1 = start1 + replayer.durationOfOp(1) * 0.45;
  const midFrame1 = replayer.frameAtTime(mid1);
  assert.equal(midFrame1.opCount, 1);
  assert.ok(midFrame1.animating, 'Mid-op must expose animating state');
  assert.equal(midFrame1.animating?.opIndex, 1);
  assert.equal(midFrame1.animating?.kind, 'bulk');
  assert.ok(!midFrame1.texts.html.includes('Cũ'), 'Deleted range must be removed immediately before typing replacement');
  assert.ok(
    midFrame1.texts.html.length < '<div>'.length + longPaste.length + '</div>!'.length,
    'Replacement must appear progressively'
  );

  // Deterministic playback: calling frameAtTime twice yields identical frame
  const midFrame1Again = replayer.frameAtTime(mid1);
  assert.equal(midFrame1Again.texts.html, midFrame1.texts.html);
  assert.equal(midFrame1Again.animating?.typed, midFrame1.animating?.typed);

  // Keyframe cache preservation + style/speed changes
  replayer.frameAt(replayer.opCount); // populate keyframe cache
  const kfCountBefore = replayer.cachedKeyframeCount;
  replayer.setSimulationConfig({ style: 'line', cps: 60 });
  assert.equal(replayer.cachedKeyframeCount, kfCountBefore, 'setSimulationConfig must not drop cached keyframes');
  const startLine1 = replayer.startTimeOfOp(1);
  const midLine1 = replayer.frameAtTime(startLine1 + replayer.durationOfOp(1) * 0.5);
  assert.ok(midLine1.animating && midLine1.animating.typed > 0 && midLine1.animating.typed <= longPaste.length);

  replayer.setSimulationConfig({ style: 'instant' });
  assert.equal(replayer.durationOfOp(1), 0);
  assert.equal(replayer.durationOfOp(2), 0);
  // Markers and stats remain truthful even in 'instant' mode!
  assert.equal(replayer.getBulkMarkers().length, 2);
  const stats = replayer.getProcessStats();
  assert.equal(stats.typedOps, 1);
  assert.equal(stats.bulkOps, 1);
  assert.equal(stats.pasteOps, 1);
  assert.equal(stats.nonTypeOps, 2);

  // 4. Yjs rebuilt timeline labels large inserts (>=30 chars) as 'bulk', never 'paste'
  const yDoc = new Y.Doc();
  const capturedChunks: YjsReplayChunkInput[] = [];
  yDoc.on('update', (update: Uint8Array) => {
    capturedChunks.push({
      id: `c_${capturedChunks.length + 1}`,
      update,
      createdAt: 1_700_000_000_000 + capturedChunks.length * 100,
      authorId: 'u_student',
      authorName: 'Học sinh A',
    });
  });
  yDoc.transact(() => {
    yDoc.getText('html').insert(0, '<div>Ngắn</div>');
  });
  yDoc.transact(() => {
    yDoc.getText('html').insert(0, '<!-- Khối mã lớn được chèn trong một transaction dài trên 30 ký tự -->\n');
  });
  const yTimeline = buildTimelineFromYjsUpdates({ chunks: capturedChunks });
  assert.equal(yTimeline.ops[0].kind, 'type');
  assert.equal(yTimeline.ops[1].kind, 'bulk');
  assert.ok(!yTimeline.ops.some((op) => op.kind === 'paste'), 'Yjs rebuilt timelines must never guess paste');
  yDoc.destroy();
}

function testPresentationModeEligibilityMatrix(): void {
  const projectTypes: ReplayProjectType[] = ['personal', 'collab', 'shared', 'template'];
  const roles: ReplayMemberRole[] = ['owner', 'editor', 'viewer', 'none'];
  const recorderCases = ['same', 'other', 'missing'] as const;

  const prefStates: PresentationPreferenceState[] = ['unset', 'on', 'off'];
  let eligibleCount = 0;
  let resolutionChecks = 0;
  for (const projectType of projectTypes) {
    for (const role of roles) {
      for (const recorderCase of recorderCases) {
        for (const isSharedOrInvitePath of [false, true]) {
          for (const hasForeignAuthors of [false, true]) {
            const viewerUserId = 'uid_alice';
            const projectOwnerId = 'uid_alice';
            const recorderUserId =
              recorderCase === 'same'
                ? 'uid_alice'
                : recorderCase === 'other'
                ? 'uid_bob'
                : null;
            const input: PresentationEligibilityInput = {
              projectType,
              role,
              projectOwnerId,
              viewerUserId,
              recorderUserId,
              isSharedOrInvitePath,
              hasForeignAuthors,
            };
            const res = evaluatePresentationEligibility(input);
            const expectedEligible =
              projectType === 'personal' &&
              role === 'owner' &&
              recorderCase === 'same' &&
              !isSharedOrInvitePath &&
              !hasForeignAuthors;

            assert.equal(
              res.eligible,
              expectedEligible,
              `Eligibility mismatch for ${JSON.stringify(input)}: got ${JSON.stringify(res)}`
            );

            for (const pref of prefStates) {
              const expectedEffective =
                expectedEligible && (pref === 'unset' || pref === 'on');
              assert.equal(
                resolveEffectivePresentationMode(res, pref),
                expectedEffective,
                `Tri-state resolution mismatch for eligible=${expectedEligible}, pref=${pref}`
              );
              resolutionChecks++;
            }

            assert.equal(
              resolveEffectivePresentationMode(res, true),
              expectedEligible,
              'Tampered requestedEnabled=true must never activate when ineligible'
            );
            if (res.eligible) eligibleCount++;
          }
        }
      }
    }
  }
  assert.equal(eligibleCount, 1, 'Exactly one combination in the matrix should be eligible');
  assert.equal(resolutionChecks, 4 * 4 * 3 * 2 * 2 * 3);

  // Explicit owner mismatch check (personal project owned by Bob opened by Alice)
  const ownerMismatch = evaluatePresentationEligibility({
    projectType: 'personal',
    role: 'owner',
    projectOwnerId: 'uid_bob',
    viewerUserId: 'uid_alice',
    recorderUserId: 'uid_alice',
    isSharedOrInvitePath: false,
    hasForeignAuthors: false,
  });
  assert.equal(ownerMismatch.eligible, false);
  assert.equal(ownerMismatch.reason, 'owner_mismatch');
  assert.equal(resolveEffectivePresentationMode(ownerMismatch, 'unset'), false);
  assert.equal(resolveEffectivePresentationMode(ownerMismatch, 'on'), false);

  // Foreign author check in timeline
  const foreignTimeline: Timeline = {
    v: 1,
    startedAt: 1000,
    base: { html: '', css: '', js: '' },
    ops: [{ t: 10, tab: 'html', pos: 0, del: 0, ins: 'hi', by: 'Bạn khác' }],
    recorderUid: 'uid_alice',
  };
  assert.equal(hasForeignAuthorsInTimeline(foreignTimeline, ['Alice', 'uid_alice']), true);
  assert.equal(hasForeignAuthorsInTimeline(foreignTimeline, ['Bạn khác']), false);

  // LocalStorage tri-state persistence, default ON, legacy choice preservation, reset -> ON & team conversion
  const memoryStore = new Map<string, string>();
  const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (k: string) => memoryStore.get(k) ?? null,
    setItem: (k: string, v: string) => {
      memoryStore.set(k, v);
    },
    removeItem: (k: string) => {
      memoryStore.delete(k);
    },
  };

  try {
    const alicePersonal: PresentationEligibilityInput = {
      projectType: 'personal',
      role: 'owner',
      projectOwnerId: 'uid_alice',
      viewerUserId: 'uid_alice',
      recorderUserId: 'uid_alice',
      isSharedOrInvitePath: false,
      hasForeignAuthors: false,
    };

    // 1. New eligible user starts 'unset' -> resolves ON with appliedDefault=true
    const initialLoad = loadPresentationPreferenceState('proj_1', alicePersonal);
    assert.equal(initialLoad.state, 'unset');
    assert.equal(initialLoad.effectiveEnabled, true, 'Default for eligible unset user must be ON');
    assert.equal(initialLoad.appliedDefault, true);
    assert.equal(loadPresentationPreference('proj_1', alicePersonal), true);
    assert.equal(hasSeenPresentationDefaultNotice('uid_alice'), false);

    markPresentationDefaultNoticeSeen('uid_alice');
    assert.equal(hasSeenPresentationDefaultNotice('uid_alice'), true);
    assert.equal(hasSeenPresentationDefaultNotice('uid_bob'), false);

    // 2. Explicit OFF is persisted per user across reload & suppresses appliedDefault
    assert.equal(savePresentationPreferenceState('proj_1', alicePersonal, 'off'), 'off');
    const afterOff = loadPresentationPreferenceState('proj_1', alicePersonal);
    assert.equal(afterOff.state, 'off');
    assert.equal(afterOff.effectiveEnabled, false);
    assert.equal(afterOff.appliedDefault, false);

    // 3. Explicit ON via boolean helper is persisted
    assert.equal(savePresentationPreference('proj_1', alicePersonal, true), true);
    const afterOn = loadPresentationPreferenceState('proj_1', alicePersonal);
    assert.equal(afterOn.state, 'on');
    assert.equal(afterOn.effectiveEnabled, true);
    assert.equal(afterOn.appliedDefault, false);

    // 4. Resetting returns to 'unset' -> resolves back to ON
    assert.equal(resetPresentationPreference('uid_alice', 'proj_1'), 'unset');
    const afterReset = loadPresentationPreferenceState('proj_1', alicePersonal);
    assert.equal(afterReset.state, 'unset');
    assert.equal(afterReset.effectiveEnabled, true);
    assert.equal(afterReset.appliedDefault, true);

    // 5. Legacy v1 choices (on or off) are preserved when v2 is unset
    memoryStore.set(
      'coderlive_replay_presentation_v1:uid_bob:proj_legacy_off',
      JSON.stringify({ enabled: false, ownerId: 'uid_bob', projectType: 'personal' })
    );
    const bobLegacyOffInput: PresentationEligibilityInput = {
      projectType: 'personal',
      role: 'owner',
      projectOwnerId: 'uid_bob',
      viewerUserId: 'uid_bob',
      recorderUserId: 'uid_bob',
      isSharedOrInvitePath: false,
      hasForeignAuthors: false,
    };
    const bobOffLoaded = loadPresentationPreferenceState('proj_legacy_off', bobLegacyOffInput);
    assert.equal(bobOffLoaded.state, 'off');
    assert.equal(bobOffLoaded.effectiveEnabled, false);
    assert.equal(bobOffLoaded.appliedDefault, false);

    memoryStore.set(
      'coderlive_replay_presentation_v1:uid_carol:proj_legacy_on',
      JSON.stringify({ enabled: true, ownerId: 'uid_carol', projectType: 'personal' })
    );
    const carolLegacyOnInput: PresentationEligibilityInput = {
      projectType: 'personal',
      role: 'owner',
      projectOwnerId: 'uid_carol',
      viewerUserId: 'uid_carol',
      recorderUserId: 'uid_carol',
      isSharedOrInvitePath: false,
      hasForeignAuthors: false,
    };
    const carolOnLoaded = loadPresentationPreferenceState('proj_legacy_on', carolLegacyOnInput);
    assert.equal(carolOnLoaded.state, 'on');
    assert.equal(carolOnLoaded.effectiveEnabled, true);
    assert.equal(carolOnLoaded.appliedDefault, false);

    // 6. Team project (owner/editor/viewer), other user, or shared path ALWAYS resolves OFF regardless of stored 'on'
    savePresentationPreferenceState('proj_1', alicePersonal, 'on');
    for (const memberRole of ['owner', 'editor', 'viewer'] as const) {
      const teamLoaded = loadPresentationPreferenceState('proj_1', {
        ...alicePersonal,
        projectType: 'collab',
        role: memberRole,
      });
      assert.equal(teamLoaded.effectiveEnabled, false);
      assert.equal(teamLoaded.appliedDefault, false);
    }
    assert.equal(
      loadPresentationPreference('proj_1', {
        ...alicePersonal,
        isSharedOrInvitePath: true,
      }),
      false
    );
    // Tampering storage under collab cannot enable it
    assert.equal(
      savePresentationPreferenceState('proj_1', { ...alicePersonal, projectType: 'collab' }, 'on'),
      'unset'
    );

    // 7. Converting personal project to team project clears legacy key and stays OFF
    memoryStore.set(
      'coderlive_replay_presentation_v1:uid_alice:proj_convert',
      JSON.stringify({ enabled: true, ownerId: 'uid_alice', projectType: 'personal' })
    );
    clearPresentationPreference('uid_alice', 'proj_convert');
    assert.equal(
      memoryStore.has('coderlive_replay_presentation_v1:uid_alice:proj_convert'),
      false
    );
    assert.equal(
      loadPresentationPreference('proj_convert', { ...alicePersonal, projectType: 'collab' }),
      false
    );
  } finally {
    if (prevLocalStorage === undefined) {
      delete (globalThis as Record<string, unknown>).localStorage;
    } else {
      (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
    }
  }
}

function measureMaxStepRatePerWallSec(
  replayer: Replayer,
  opIndex: number,
  speed: number
): number {
  const start = replayer.startTimeOfOp(opIndex);
  const dur = replayer.durationOfOp(opIndex);
  if (dur <= 0) return 0;

  // Sample every 2ms wall-clock (2 * speed virtual ms)
  const stepVirtual = 2 * speed;
  const transitionTimesWallMs: number[] = [];
  let prevTyped = -1;

  for (let vt = start; vt < start + dur; vt += stepVirtual) {
    const f = replayer.frameAtTime(vt);
    const typed = f.animating ? f.animating.typed : f.texts.html.length;
    if (typed !== prevTyped) {
      if (prevTyped !== -1) {
        transitionTimesWallMs.push((vt - start) / speed);
      }
      prevTyped = typed;
    }
  }
  transitionTimesWallMs.push(dur / speed);

  let maxInWindow = 0;
  let left = 0;
  for (let right = 0; right < transitionTimesWallMs.length; right++) {
    while (transitionTimesWallMs[right] - transitionTimesWallMs[left] > 1000) {
      left++;
    }
    maxInWindow = Math.max(maxInWindow, right - left + 1);
  }
  return maxInWindow;
}

function testStage1NaturalPaceAndInvariants(): void {
  // A. Monotonic, bounded, prefix-exact, Unicode/Vietnamese-safe across character, word, line & speed modes
  const sampleDecomposed =
    'Hoa\u0300ng Trươ\u0300ng Đa\u0323i ho\u0323c Ba\u0301ch khoa 🚀 👨‍👩‍👧‍👦 🇻🇳. Dòng hai!\n' +
    'console.log("Xin cha\u0300o");\n';
  const wordSizedIns = Array.from({ length: 18 }, (_, i) => `const item_${i} = "Trươ\u0300ng ${i} 🚀";`).join('\n'); // ~600 chars -> 'word'
  const lineSizedIns = Array.from({ length: 400 }, (_, i) => `<li data-id="${i}">Mục số ${i} — Tiếng Việt ✨</li>`).join('\n'); // 400 lines -> 'line'
  const hugeIns = Array.from({ length: 5000 }, (_, i) => `// line ${i}: 0123456789abcdef0123456789abcdef`).join('\n'); // >200,000 chars

  const lengthsTimeline: Timeline = {
    v: 1,
    startedAt: 1000,
    base: { html: '', css: '', js: '' },
    ops: [
      { t: 100, tab: 'html', pos: 0, del: 0, ins: 'Hi', kind: 'type' }, // 2 chars (small op)
      { t: 500, tab: 'html', pos: 2, del: 0, ins: 'Trươ\u0300ng Đa\u0323i ho\u0323c', kind: 'type' }, // 19 chars (small op)
      { t: 1200, tab: 'html', pos: 21, del: 0, ins: sampleDecomposed, kind: 'paste' }, // ~100 chars -> char mode
      { t: 3000, tab: 'js', pos: 0, del: 0, ins: wordSizedIns, kind: 'paste' }, // ~600 chars -> word mode
      { t: 5000, tab: 'html', pos: 21 + sampleDecomposed.length, del: 0, ins: lineSizedIns, kind: 'paste' }, // 400 lines -> line mode
      { t: 7000, tab: 'css', pos: 0, del: 0, ins: hugeIns, kind: 'bulk' }, // >200k chars -> line/group mode
    ],
  };

  for (const maxSec of [3, REPLAY_DEFAULT_MAX_OP_SEC, 15]) {
    const r = new Replayer(lengthsTimeline, 50, 1500, {
      style: 'char',
      cps: REPLAY_DEFAULT_SIMULATION_CPS,
      maxOpDurationSec: maxSec,
      playbackSpeed: 1,
    });

    // 1. Small ops (2..29 chars): never overlap next op, duration <= 400ms
    for (const idx of [0, 1]) {
      const dur = r.durationOfOp(idx);
      const end = r.timeOfOp(idx + 1);
      const nextStart = r.startTimeOfOp(idx + 1);
      assert.ok(dur >= 0 && dur <= 400, `Small op ${idx} dur=${dur} must be <= 400ms`);
      assert.ok(end < nextStart, `Small op ${idx} end=${end} must not overlap next start=${nextStart}`);
    }

    // 2. Animated ops (>=30 chars): respect [600ms, maxSec*1000] across 100 .. 200,000+ chars
    for (const idx of [2, 3, 4, 5]) {
      const dur = r.durationOfOp(idx);
      assert.ok(
        dur >= REPLAY_MIN_OP_ANIMATION_MS && dur <= maxSec * 1000,
        `Animated op ${idx} (len=${lengthsTimeline.ops[idx].ins.length}) dur=${dur} out of [600, ${maxSec * 1000}]`
      );
    }
    assert.equal(r.durationOfOp(4), maxSec * 1000, `400-line op must respect max=${maxSec}s`);
    assert.equal(r.durationOfOp(5), maxSec * 1000, `5000-line (>200k chars) op must respect max=${maxSec}s`);
  }

  // B. Verify progress monotonicity, exact prefix property, zero split emoji/Vietnamese, and step rate <= 60/s across speeds 1x, 3x, 6x, 10x
  const speedMetrics: string[] = [];
  const rMain = new Replayer(lengthsTimeline, 50, 1500, {
    style: 'char',
    cps: 60, // worst-case highest CPS
    maxOpDurationSec: 8,
    playbackSpeed: 1,
  });

  // Check granularity progression at 1x, 3x, 6x, 10x
  assert.equal(rMain.frameAtTime(rMain.startTimeOfOp(2) + 50).animating?.granularity, 'char');
  rMain.setPlaybackSpeed(3);
  assert.equal(rMain.frameAtTime(rMain.startTimeOfOp(2) + 50).animating?.granularity, 'word');
  rMain.setPlaybackSpeed(6);
  assert.equal(rMain.frameAtTime(rMain.startTimeOfOp(2) + 50).animating?.granularity, 'line');
  rMain.setPlaybackSpeed(10);
  const big10xFrame = rMain.frameAtTime(rMain.startTimeOfOp(4) + 100);
  assert.equal(big10xFrame.animating?.granularity, 'group');

  for (const spd of [1, 3, 6, 10]) {
    rMain.setPlaybackSpeed(spd);
    let maxRateObserved = 0;

    for (let opIdx = 0; opIdx < lengthsTimeline.ops.length; opIdx++) {
      const op = lengthsTimeline.ops[opIdx];
      const start = rMain.startTimeOfOp(opIdx);
      const dur = rMain.durationOfOp(opIdx);
      let lastTyped = -1;
      const samples = 80;

      for (let s = 0; s <= samples; s++) {
        const vt = start + (dur * s) / samples;
        const frame = rMain.frameAtTime(vt);
        if (s < samples && dur > 0) {
          const typed = frame.animating ? frame.animating.typed : op.ins.length;
          assert.ok(typed >= lastTyped, `Progress must be monotonic (op=${opIdx}, spd=${spd})`);
          assert.ok(typed >= 0 && typed <= op.ins.length, `Progress bounded (op=${opIdx})`);
          lastTyped = typed;

          // Verify exact prefix without splitting emoji/combining marks
          const shownSlice = op.ins.slice(0, typed);
          const safeBoundary = advanceToSafeTextBoundary(op.ins, typed);
          assert.equal(typed, safeBoundary, `Frame split grapheme/emoji/VN mark at op=${opIdx}, spd=${spd}, typed=${typed}`);
          assert.equal(shownSlice, op.ins.slice(0, safeBoundary));
        }
      }

      const rate = measureMaxStepRatePerWallSec(rMain, opIdx, spd);
      maxRateObserved = Math.max(maxRateObserved, rate);
      assert.ok(
        rate <= 60,
        `Step rate ${rate}/s exceeded 60/s at op=${opIdx}, speed=${spd}x`
      );
      if (spd === 10 && opIdx >= 4) {
        // Big op at 10x: 8s / 10 = 0.8s wall-clock -> ~3-4 grouped steps (<=5 steps/s)
        const wallSec = dur / 1000 / spd;
        const approxRate = rate / Math.max(0.5, wallSec);
        assert.ok(rate >= 2 && approxRate <= 8, `10x big op expected 3-5 steps/s, got ${rate} steps in ${wallSec}s`);
      }
    }
    speedMetrics.push(`${spd}x: max ${maxRateObserved} bước/s`);
  }

  // C. Seek order invariance (random seek order produces bit-identical frameAtTime)
  rMain.setPlaybackSpeed(1);
  const probeTimes: number[] = [];
  for (let i = 0; i < 60; i++) {
    probeTimes.push((rMain.totalVirtualDuration * i) / 59);
  }
  const sequentialSnapshots = probeTimes.map((vt) => rMain.frameAtTime(vt));
  const rng = createRng(998877);
  const shuffledIdx = probeTimes.map((_, i) => i).sort(() => rng() - 0.5);
  for (const idx of shuffledIdx) {
    const f = rMain.frameAtTime(probeTimes[idx]);
    assert.deepEqual(f.texts, sequentialSnapshots[idx].texts, `Seek-order mismatch at probe ${idx}`);
    assert.equal(f.opCount, sequentialSnapshots[idx].opCount);
    assert.equal(f.animating?.typed ?? null, sequentialSnapshots[idx].animating?.typed ?? null);
  }

  // D. Small-op non-overlap when consecutive ops are 1ms apart vs 300ms apart
  const tightTimeline: Timeline = {
    v: 1,
    startedAt: 1000,
    base: { html: '', css: '', js: '' },
    ops: [
      { t: 100, tab: 'html', pos: 0, del: 0, ins: 'hello', kind: 'type' }, // gap 1ms -> cannot animate past 0ms
      { t: 101, tab: 'html', pos: 5, del: 0, ins: ' world!', kind: 'type' }, // gap 300ms -> animates within gap without overlapping
      { t: 401, tab: 'html', pos: 12, del: 0, ins: ' ok', kind: 'type' },
    ],
  };
  const rTight = new Replayer(tightTimeline, 50, 1500, { cps: 14, playbackSpeed: 1 });
  assert.equal(rTight.durationOfOp(0), 0);
  assert.ok(rTight.durationOfOp(1) > 0 && rTight.durationOfOp(1) < 300);
  assert.ok(rTight.timeOfOp(2) < rTight.startTimeOfOp(2));
  // Never moves text earlier than its recorded time
  const beforeOp1 = rTight.frameAtTime(rTight.startTimeOfOp(1) - 1);
  assert.equal(beforeOp1.texts.html, 'hello');

  // E. Reduced motion gives instant frames and zero durations
  const rReduced = new Replayer(lengthsTimeline, 50, 1500, { reducedMotion: true });
  for (let i = 0; i < rReduced.opCount; i++) {
    assert.equal(rReduced.durationOfOp(i), 0);
  }

  // F. Measure 5,000-line (>200k char) paste frameAtTime latency (cold + warm)
  const coldStart = performance.now();
  const coldFrame = rMain.frameAtTime(rMain.startTimeOfOp(5) + 4000);
  const coldMs = performance.now() - coldStart;
  assert.ok(coldFrame.animating && coldFrame.animating.typed > 0);
  const warmStart = performance.now();
  for (let i = 0; i < 100; i++) {
    rMain.frameAtTime(rMain.startTimeOfOp(5) + 40 * i);
  }
  const warmAvgMs = (performance.now() - warmStart) / 100;

  console.log(
    `  [Metrics] Step rates: ${speedMetrics.join(', ')} | 5,000-line (>200k chars) cold=${coldMs.toFixed(2)}ms, warmAvg=${warmAvgMs.toFixed(4)}ms`
  );
}

function testStage2IncrementalStoreCameraAndHysteresis(): void {
  // 1. IncrementalLineStore fuzz across 1,000-line & 5,000-line files
  const rng = createRng(20261213);
  const base1k = Array.from({ length: 1000 }, (_, i) => `const line_${i} = "Tiếng Việt 🚀 ${i}";`).join('\n');
  const store1k = new IncrementalLineStore(base1k);
  let refText = base1k;

  for (let iter = 0; iter < 500; iter++) {
    const pos = Math.floor(rng() * (refText.length + 1));
    const maxDel = Math.min(80, refText.length - pos);
    const del = rng() < 0.35 ? Math.floor(rng() * (maxDel + 1)) : 0;
    const sampleChoices = [
      'a',
      ' ',
      '\n',
      '\t<div>Tiếng Việt</div>',
      'Hoa\u0300ng 🚀\n// dòng mới\n',
      '',
    ];
    const ins = del > 0 && rng() < 0.4 ? '' : sampleChoices[Math.floor(rng() * sampleChoices.length)];
    store1k.applyDelta(pos, del, ins);
    refText = applyOp(refText, { pos, del, ins });

    if (iter % 25 === 0 || iter === 499) {
      const expectedLines = refText.split('\n');
      assert.equal(store1k.getLineCount(), expectedLines.length, `Line count mismatch at fuzz iter ${iter}`);
      assert.equal(store1k.getTextLength(), refText.length, `Length mismatch at fuzz iter ${iter}`);
      assert.equal(store1k.getText(), refText, `Content mismatch at fuzz iter ${iter}`);

      // Verify lineStarts & binary search consistency
      const probePos = Math.min(refText.length, pos + ins.length);
      const lc = store1k.getLineAndCol(probePos);
      assert.equal(
        store1k.getLineStart(lc.lineIndex) + lc.col,
        probePos,
        `Offset roundtrip mismatch at fuzz iter ${iter}`
      );
    }
  }

  // Visual column handling for tabs, emoji & decomposed Vietnamese
  const colStore = new IncrementalLineStore('\tHoa\u0300ng 🚀X');
  assert.equal(colStore.getVisualColumn(0, 1, 2), 2, 'Tab at col 0 advances to visual col 2');
  assert.equal(colStore.getVisualColumn(0, 2, 2), 3);
  // Combining grave accent \u0300 at index 4 takes 0 visual columns
  assert.equal(colStore.getVisualColumn(0, 5, 2), 5, 'Combining diacritic must consume 0 visual columns');
  // Surrogate pair 🚀 (length 2) advances 2 visual columns
  const rocketEnd = colStore.getLine(0).indexOf('X');
  assert.equal(colStore.getVisualColumn(0, rocketEnd, 2), 10);

  // Measure 5,000-line incremental applyDelta latency
  const base5k = Array.from({ length: 5000 }, (_, i) => `// row ${i}: const x = ${i * 2};`).join('\n');
  const store5k = new IncrementalLineStore(base5k);
  const midPos = Math.floor(base5k.length * 0.5);
  const tStart = performance.now();
  for (let i = 0; i < 300; i++) {
    store5k.applyDelta(midPos + i, 0, i % 40 === 0 ? '\n' : 'x');
  }
  const avgDeltaMs = (performance.now() - tStart) / 300;
  assert.ok(avgDeltaMs < 0.25, `5,000-line incremental applyDelta took ${avgDeltaMs.toFixed(4)}ms (too slow)`);

  // 2. ReplayCamera: comfort bands (30%-65% V, 0-80% H), <=40px/frame, zero overshoot, 250-400ms jump, instant snap
  const bounds: CameraViewportBounds = {
    viewportWidth: 800,
    viewportHeight: 500,
    gutterWidth: 50,
    contentWidth: 2400,
    contentHeight: 4000,
    rowHeight: 22,
  };
  // Caret inside 30%-65% vertical (150..325px) and 0-80% horizontal (0..600px) -> zero scroll change
  const inBand = computeComfortBandTargets(200, 220, 0, 0, 0, 0, bounds, 'smooth');
  assert.equal(inBand.leftBand, false);
  assert.equal(inBand.targetX, 0);
  assert.equal(inBand.targetY, 0);

  // Caret leaves bottom band -> camera target scrolls down
  const outBand = computeComfortBandTargets(680, 1200, 0, 0, 0, 0, bounds, 'smooth');
  assert.equal(outBand.leftBand, true);
  assert.ok(outBand.targetY > 0 && outBand.targetX > 0);

  // 120ms critically damped spring: <= 40px/frame cap & zero overshoot
  let cam = createInitialCameraState(0, 0);
  const springTargetY = 600;
  let prevY = 0;
  for (let frame = 0; frame < 60; frame++) {
    cam = stepReplayCamera(cam, 0, springTargetY, 16.67, {
      maxFollowStepPx: 40,
      smoothTimeSec: 0.12,
    });
    const stepDelta = cam.y - prevY;
    assert.ok(stepDelta <= 40.001, `Camera step delta ${stepDelta}px exceeded 40px/frame cap`);
    assert.ok(cam.y >= prevY - 1e-6 && cam.y <= springTargetY + 1e-6, `Camera overshot target (${cam.y} vs ${springTargetY})`);
    prevY = cam.y;
  }
  assert.ok(cam.maxFollowDeltaPx <= 40.001);
  assert.ok(Math.abs(cam.y - springTargetY) < 1.5, `Spring did not converge to target (${cam.y})`);

  // Explicit jump ease-in-out in [250ms, 400ms]
  let jumpCam = createInitialCameraState(0, 0);
  jumpCam = stepReplayCamera(jumpCam, 0, 2000, 16.67, { isExplicitJump: true });
  assert.equal(jumpCam.isJumping, true);
  assert.ok(jumpCam.jumpDurationMs >= 250 && jumpCam.jumpDurationMs <= 400);
  let elapsed = 0;
  while (jumpCam.isJumping && elapsed < 500) {
    jumpCam = stepReplayCamera(jumpCam, 0, 2000, 16.67);
    elapsed += 16.67;
  }
  assert.equal(jumpCam.isJumping, false);
  assert.equal(jumpCam.y, 2000);

  // Instant snap (scrubbing / reduced motion)
  const snapCam = stepReplayCamera(createInitialCameraState(0, 0), 320, 1800, 16.67, {
    snapInstant: true,
  });
  assert.equal(snapCam.x, 320);
  assert.equal(snapCam.y, 1800);

  // 3. Tab-switch hysteresis (600ms): alternating HTML & CSS every 300ms must NOT flicker
  let hyst = createInitialTabHysteresis('html');
  const alternatingEvents: Array<{ vt: number; tab: EditorTab }> = [
    { vt: 100, tab: 'html' },
    { vt: 400, tab: 'css' },
    { vt: 700, tab: 'html' },
    { vt: 1000, tab: 'css' },
    { vt: 1300, tab: 'html' },
    { vt: 1600, tab: 'css' },
  ];
  for (const ev of alternatingEvents) {
    const res = evaluateTabSwitchHysteresis(hyst, ev.tab, ev.vt, { autoSwitch: true });
    hyst = res.nextState;
    assert.equal(res.switchedTo, null, `Unexpected flicker switch at vt=${ev.vt}`);
  }
  // Now stay on 'css' for 600ms -> switches at vt = 1600 + 600 = 2200
  const beforeThreshold = evaluateTabSwitchHysteresis(hyst, 'css', 1600 + TAB_SWITCH_HYSTERESIS_MS - 1, {
    autoSwitch: true,
  });
  assert.equal(beforeThreshold.switchedTo, null);
  hyst = beforeThreshold.nextState;

  const atThreshold = evaluateTabSwitchHysteresis(hyst, 'css', 1600 + TAB_SWITCH_HYSTERESIS_MS, {
    autoSwitch: true,
  });
  assert.equal(atThreshold.switchedTo, 'css');
  assert.equal(atThreshold.nextState.activeTab, 'css');

  console.log(
    `  [Metrics] 5,000-line incremental applyDelta avg=${avgDeltaMs.toFixed(4)}ms | Camera max step=${cam.maxFollowDeltaPx.toFixed(2)}px/frame (<=40px)`
  );
}

function testStage3PerUserPreferencesAndClamping(): void {
  // 1. Normalization & boundary clamping (cps 5..60, maxOpDurationSec 3..15, invalid enum fallbacks)
  const clampedLow = normalizeReplayViewingPreferences({
    cps: 1,
    maxOpDurationSec: 0,
    cameraMode: 'invalid' as any,
    simulationStyle: 'weird' as any,
  });
  assert.equal(clampedLow.cps, 5);
  assert.equal(clampedLow.maxOpDurationSec, 3);
  assert.equal(clampedLow.cameraMode, 'smooth');
  assert.equal(clampedLow.simulationStyle, 'char');

  const clampedHigh = normalizeReplayViewingPreferences({
    cps: 999,
    maxOpDurationSec: 120,
    cameraMode: 'center',
    simulationStyle: 'line',
    autoSwitchTab: false,
    compressIdle: false,
  });
  assert.equal(clampedHigh.cps, 60);
  assert.equal(clampedHigh.maxOpDurationSec, 15);
  assert.equal(clampedHigh.cameraMode, 'center');
  assert.equal(clampedHigh.simulationStyle, 'line');
  assert.equal(clampedHigh.autoSwitchTab, false);
  assert.equal(clampedHigh.compressIdle, false);

  // 2. Per-user localStorage isolation & reset to defaults
  const memoryStore = new Map<string, string>();
  const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (k: string) => memoryStore.get(k) ?? null,
    setItem: (k: string, v: string) => {
      memoryStore.set(k, v);
    },
    removeItem: (k: string) => {
      memoryStore.delete(k);
    },
  };

  try {
    assert.deepEqual(
      loadReplayViewingPreferences('uid_alice'),
      DEFAULT_REPLAY_VIEWING_PREFERENCES
    );

    saveReplayViewingPreferences('uid_alice', {
      cps: 30,
      maxOpDurationSec: 12,
      cameraMode: 'center',
      autoSwitchTab: false,
      compressIdle: false,
      simulationStyle: 'char',
    });

    // Bob remains at defaults
    assert.deepEqual(
      loadReplayViewingPreferences('uid_bob'),
      DEFAULT_REPLAY_VIEWING_PREFERENCES
    );

    const aliceLoaded = loadReplayViewingPreferences('uid_alice');
    assert.equal(aliceLoaded.cps, 30);
    assert.equal(aliceLoaded.maxOpDurationSec, 12);
    assert.equal(aliceLoaded.cameraMode, 'center');
    assert.equal(aliceLoaded.autoSwitchTab, false);
    assert.equal(aliceLoaded.compressIdle, false);

    // Reset Alice back to defaults
    const afterReset = resetReplayViewingPreferences('uid_alice');
    assert.deepEqual(afterReset, DEFAULT_REPLAY_VIEWING_PREFERENCES);
    assert.deepEqual(
      loadReplayViewingPreferences('uid_alice'),
      DEFAULT_REPLAY_VIEWING_PREFERENCES
    );
  } finally {
    if (prevLocalStorage === undefined) {
      delete (globalThis as Record<string, unknown>).localStorage;
    } else {
      (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
    }
  }
}

function main(): void {
  testRandomDiffAndApplyFuzz();
  console.log('✓ Suite 1: Random diff/apply fuzz & 60ms IME/paste merge passed (600 iterations)');

  testReplayerSeekAndIdleCap();
  console.log('✓ Suite 2: Replayer keyframes, binary search, forward/backward seeks & setIdleCap passed');

  testCompactionOverMaxOps();
  console.log('✓ Suite 3: >20,000 ops compaction (25% fold into base) & resume passed');

  testConcurrentYjsTimelineReconstruction();
  console.log('✓ Suite 4: Concurrent 2-client Yjs updates + emoji/Vietnamese reconstruction passed');

  testTeamChunkMergeAndAuthorResolver();
  console.log('✓ Suite 5: Incremental team chunk merge, authorId resolution & snapshot-only passed');

  testTypingSimulationAndSafeBoundaries();
  console.log('✓ Suite 6: Typing simulation, Unicode/Vietnamese boundaries, legacy heuristic & Yjs bulk kind passed');

  testPresentationModeEligibilityMatrix();
  console.log('✓ Suite 7: Presentation Mode strict eligibility matrix & auto-reset passed');

  testStage1NaturalPaceAndInvariants();
  console.log('✓ Suite 8: Natural typing rhythm, adaptive granularity, small-op smoothing, <=60/s & 200k-char bench passed');

  testStage2IncrementalStoreCameraAndHysteresis();
  console.log('✓ Suite 9: IncrementalLineStore (5,000-line), ReplayCamera comfort-band/spring & 600ms tab hysteresis passed');

  testStage3PerUserPreferencesAndClamping();
  console.log('✓ Suite 10: Per-user replay preferences persistence, boundary clamping & reset passed');

  console.log('ALL TIMELINE ENGINE TESTS PASSED.');
}

main();
