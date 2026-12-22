import assert from 'node:assert/strict';
import * as Y from 'yjs';
import {
  electCompactionLeader,
  shiftIsoCursorBack,
  shouldSkipUpdateChunk,
  STAGE1_SYNC_TIMINGS,
} from '../src/lib/CollabProvider';
import {
  applyStringDiffToYText,
  base64ToUint8Array,
  computeMinimalTextPatches,
  decodeCollabStateToCode,
  encodeInitialCollabState,
  getYTextNameForVfsFile,
  parseVfsNodeMeta,
  serializeVfsNodeMeta,
  uint8ToBase64,
  YJS_VFS_INIT_KEY,
  YJS_VFS_MAP_NAME,
} from '../src/lib/collabYjsHelpers';
import { aggregatePresenceSessions } from '../src/lib/PresenceManager';
import { evaluateAccountEditLockState } from '../src/lib/CollabEditLockManager';
import { PresenceSession, VfsNode } from '../src/types';

function makeSession(overrides: Partial<PresenceSession>): PresenceSession {
  return {
    sessionId: overrides.sessionId ?? 'sess_1',
    uid: overrides.uid ?? 'u1',
    name: overrides.name ?? 'Người dùng',
    photoURL: overrides.photoURL ?? null,
    color: overrides.color ?? '#4F46E5',
    tab: overrides.tab ?? 'html',
    cursor: overrides.cursor ?? null,
    selection: overrides.selection ?? null,
    typingUntil: overrides.typingUntil ?? 0,
    lastActive: overrides.lastActive ?? Date.now(),
    role: overrides.role ?? 'editor',
    isLockHolder: overrides.isLockHolder ?? false,
    lockClaimedAt: overrides.lockClaimedAt ?? 0,
  };
}

let passed = 0;
function test(name: string, fn: () => void): void {
  fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

// 1. Multi-client concurrent Yjs convergence (out-of-order + duplicate delivery + Vietnamese + emoji)
test('5-client concurrent edits (HTML/CSS/JS + nested VFS, Vietnamese & emoji) converge identically', () => {
  const initialState = encodeInitialCollabState({
    htmlCode: '<h1>Xin chào</h1>\n<p>Bắt đầu dự án</p>\n',
    cssCode: 'body { color: black; }\n',
    jsCode: 'console.log("init");\n',
  });
  const seed = base64ToUint8Array(initialState);

  const clients = Array.from({ length: 5 }, () => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, seed);
    return doc;
  });

  const updates: Uint8Array[] = [];
  clients.forEach((doc) => {
    doc.on('update', (u: Uint8Array) => {
      updates.push(u);
    });
  });

  // Concurrent edits across tabs and a new nested VFS file
  clients[0].getText('html').insert(clients[0].getText('html').length, '<section>Cập nhật tiếng Việt 🚀</section>\n');
  clients[1].getText('html').insert(0, '<!-- Đồng đội 2 -->\n');
  clients[2].getText('css').insert(clients[2].getText('css').length, '.card { padding: 16px; }\n');
  clients[3].getText('js').insert(clients[3].getText('js').length, 'const greeting = "Chào bạn 🌟";\n');

  const vfsMap4 = clients[4].getMap<string>(YJS_VFS_MAP_NAME);
  vfsMap4.set(YJS_VFS_INIT_KEY, '1');
  const aboutMeta: VfsNode = {
    id: 'file_pages_about',
    name: 'about.html',
    type: 'file',
    parentId: null,
    kind: 'text',
    mime: 'text/html',
    createdAt: 1000,
    updatedAt: 1000,
  };
  vfsMap4.set(aboutMeta.id, serializeVfsNodeMeta(aboutMeta));
  clients[4].getText(getYTextNameForVfsFile(aboutMeta.id)).insert(0, '<h2>Giới thiệu</h2>');

  // Deliver updates in reverse order + duplicate each packet to simulate network jitter/retries
  const reversedAndDup = [...updates].reverse().flatMap((u) => [u, u]);
  for (const client of clients) {
    for (const u of reversedAndDup) {
      Y.applyUpdate(client, u);
    }
  }

  const refHtml = clients[0].getText('html').toString();
  const refCss = clients[0].getText('css').toString();
  const refJs = clients[0].getText('js').toString();
  const refAbout = clients[0].getText(getYTextNameForVfsFile('file_pages_about')).toString();

  for (let i = 1; i < clients.length; i++) {
    assert.equal(clients[i].getText('html').toString(), refHtml);
    assert.equal(clients[i].getText('css').toString(), refCss);
    assert.equal(clients[i].getText('js').toString(), refJs);
    assert.equal(clients[i].getText(getYTextNameForVfsFile('file_pages_about')).toString(), refAbout);
    assert.equal(clients[i].getMap<string>(YJS_VFS_MAP_NAME).get(YJS_VFS_INIT_KEY), '1');
  }

  assert.ok(refHtml.includes('<!-- Đồng đội 2 -->'));
  assert.ok(refHtml.includes('Cập nhật tiếng Việt 🚀'));
  assert.ok(refCss.includes('.card { padding: 16px; }'));
  assert.ok(refJs.includes('Chào bạn 🌟'));
  assert.equal(refAbout, '<h2>Giới thiệu</h2>');

  clients.forEach((d) => d.destroy());
});

// 2. Compaction leader election determinism & failover
test('electCompactionLeader is deterministic, excludes viewers, and fails over cleanly', () => {
  const users = [
    { sessions: [makeSession({ sessionId: 'sess_viewer', role: 'viewer' })] },
    { sessions: [makeSession({ sessionId: 'sess_b', role: 'editor' })] },
    { sessions: [makeSession({ sessionId: 'sess_a', role: 'owner' })] },
  ];

  const rOwner = electCompactionLeader(users, 'sess_a');
  const rEditor = electCompactionLeader(users, 'sess_b');
  assert.equal(rOwner.leaderSessionId, 'sess_a');
  assert.equal(rOwner.isLeader, true);
  assert.equal(rOwner.activeEditorCount, 2);

  assert.equal(rEditor.leaderSessionId, 'sess_a');
  assert.equal(rEditor.isLeader, false);
  assert.equal(rEditor.activeEditorCount, 2);

  // When sess_a leaves, sess_b becomes leader immediately
  const afterLeave = users.filter((u) => u.sessions[0].sessionId !== 'sess_a');
  const rFailover = electCompactionLeader(afterLeave, 'sess_b');
  assert.equal(rFailover.leaderSessionId, 'sess_b');
  assert.equal(rFailover.isLeader, true);
  assert.equal(rFailover.activeEditorCount, 1);
});

// 3. Echo prevention & chunk deduplication
test('shouldSkipUpdateChunk skips pending writes, duplicates, and own clientId', () => {
  const seen = new Set<string>(['u_existing']);
  assert.equal(
    shouldSkipUpdateChunk({
      docId: 'u_new',
      hasPendingWrites: true,
      chunkClientId: 2,
      localClientId: 1,
      seenDocIds: seen,
    }),
    true
  );
  assert.equal(
    shouldSkipUpdateChunk({
      docId: 'u_existing',
      hasPendingWrites: false,
      chunkClientId: 2,
      localClientId: 1,
      seenDocIds: seen,
    }),
    true
  );
  assert.equal(
    shouldSkipUpdateChunk({
      docId: 'u_self',
      hasPendingWrites: false,
      chunkClientId: 1,
      localClientId: 1,
      seenDocIds: seen,
    }),
    true
  );
  assert.equal(
    shouldSkipUpdateChunk({
      docId: 'u_remote_fresh',
      hasPendingWrites: false,
      chunkClientId: 2,
      localClientId: 1,
      seenDocIds: seen,
    }),
    false
  );
});

// 4. Clock-skew cursor overlap helper
test('shiftIsoCursorBack shifts valid ISO timestamps back safely and ignores invalid input', () => {
  const base = '2026-12-22T08:00:30.000Z';
  const shifted = shiftIsoCursorBack(base);
  assert.equal(shifted, '2026-12-22T08:00:20.000Z');
  assert.equal(
    Date.parse(base) - Date.parse(shifted!),
    STAGE1_SYNC_TIMINGS.COMPACTION_CURSOR_OVERLAP_MS
  );
  assert.equal(shiftIsoCursorBack(null), null);
  assert.equal(shiftIsoCursorBack('not-a-date'), 'not-a-date');
  assert.equal(shiftIsoCursorBack(base, 0), base);
  assert.equal(shiftIsoCursorBack('1970-01-01T00:00:02.000Z', 10_000), '1970-01-01T00:00:00.000Z');
});

// 5. Minimal text patches & relative cursor stability
test('applyStringDiffToYText preserves remote relative cursor on untouched lines', () => {
  const doc = new Y.Doc();
  const yText = doc.getText('html');
  const initial = ['line 1', 'line 2', 'line 3', 'line 4: target cursor', 'line 5'].join('\n');
  yText.insert(0, initial);

  const markerIdx = initial.indexOf('target cursor');
  const relPos = Y.createRelativePositionFromTypeIndex(yText, markerIdx);

  const next = ['line 1 - sửa dòng đầu dài hơn rất nhiều', 'line 2', 'line 3', 'line 4: target cursor', 'line 5'].join('\n');
  const patches = computeMinimalTextPatches(initial, next);
  assert.equal(patches.length, 1);

  applyStringDiffToYText(yText, next, 'test-origin');
  assert.equal(yText.toString(), next);

  const absPos = Y.createAbsolutePositionFromRelativePosition(relPos, doc);
  assert.ok(absPos);
  assert.equal(yText.toString().slice(absPos.index, absPos.index + 'target cursor'.length), 'target cursor');
  doc.destroy();
});

// 6. VFS metadata serialization preserves multi-file properties
test('serializeVfsNodeMeta / parseVfsNodeMeta preserves kind, mime, size, and assetId', () => {
  const node: Omit<VfsNode, 'content' | 'data'> = {
    id: 'img_logo',
    name: 'logo.png',
    type: 'file',
    parentId: 'dir_images',
    kind: 'image',
    mime: 'image/png',
    size: 4096,
    assetId: 'asset_123',
    createdAt: 100,
    updatedAt: 200,
  };
  const parsed = parseVfsNodeMeta(serializeVfsNodeMeta(node));
  assert.deepEqual(parsed, node);
  assert.equal(parseVfsNodeMeta('{bad-json'), null);
});

// 7. Presence aggregation (multi-tab grouping, typing, idle, sorting)
test('aggregatePresenceSessions groups multi-tab sessions and sorts active/local users first', () => {
  const now = 1_000_000;
  const sessions: PresenceSession[] = [
    makeSession({ sessionId: 's_idle', uid: 'u_idle', name: 'Idle', lastActive: now - 10 * 60_000 }),
    makeSession({ sessionId: 's_other_1', uid: 'u_other', name: 'Khác', lastActive: now - 5_000, typingUntil: now + 1_500 }),
    makeSession({ sessionId: 's_local_1', uid: 'u_local', name: 'Tôi', lastActive: now - 10_000 }),
    makeSession({ sessionId: 's_local_2', uid: 'u_local', name: 'Tôi', lastActive: now - 1_000, tab: 'css' }),
  ];

  const { onlineUsers, remoteSessions } = aggregatePresenceSessions(sessions, 's_local_2', 'u_local', now);
  assert.equal(remoteSessions.length, 3);
  assert.equal(onlineUsers.length, 3);
  assert.equal(onlineUsers[0].uid, 'u_local');
  assert.equal(onlineUsers[0].sessionCount, 2);
  assert.equal(onlineUsers[0].tab, 'css');
  assert.equal(onlineUsers[1].uid, 'u_other');
  assert.equal(onlineUsers[1].isTyping, true);
  assert.equal(onlineUsers[2].uid, 'u_idle');
  assert.equal(onlineUsers[2].isIdle, true);
  assert.ok(onlineUsers[2].idleMinutes >= 10);
});

// 8. Account edit lock state machine
test('evaluateAccountEditLockState handles viewer, disabled lock, single session, and conflict', () => {
  const baseParams = {
    singleEditorPerAccount: true,
    role: 'editor' as const,
    uid: 'u1',
    localSessionId: 'sess_local',
    preferredMode: 'auto' as const,
    localClaimedAt: 1000,
    wasHoldingLock: false,
    wasInConflict: false,
    wasPreviousHolderAlive: false,
    promptDismissed: false,
  };

  const viewerRes = evaluateAccountEditLockState({
    ...baseParams,
    role: 'viewer',
    sessionsForUid: [makeSession({ sessionId: 'sess_local', role: 'viewer' })],
  });
  assert.equal(viewerRes.canEdit, false);

  const disabledRes = evaluateAccountEditLockState({
    ...baseParams,
    singleEditorPerAccount: false,
    sessionsForUid: [
      makeSession({ sessionId: 'sess_other', isLockHolder: true, lockClaimedAt: 500 }),
      makeSession({ sessionId: 'sess_local' }),
    ],
  });
  assert.equal(disabledRes.canEdit, true);
  assert.equal(disabledRes.snapshot.status, 'inactive');

  const conflictRes = evaluateAccountEditLockState({
    ...baseParams,
    sessionsForUid: [
      makeSession({ sessionId: 'sess_other', isLockHolder: true, lockClaimedAt: 2000 }),
      makeSession({ sessionId: 'sess_local', isLockHolder: false, lockClaimedAt: 0 }),
    ],
  });
  assert.equal(conflictRes.canEdit, false);
  assert.equal(conflictRes.hasLiveRemoteHolder, true);
  assert.equal(conflictRes.snapshot.status, 'readonly_conflict');

  const singleRes = evaluateAccountEditLockState({
    ...baseParams,
    sessionsForUid: [makeSession({ sessionId: 'sess_local', isLockHolder: false })],
  });
  assert.equal(singleRes.canEdit, true);
  assert.equal(singleRes.shouldHoldLock, true);
  assert.equal(singleRes.snapshot.status, 'holding');
});

// 9. State-vector diff catch-up & decodeCollabStateToCode round-trip
test('Y.diffUpdate reconnect catch-up and decodeCollabStateToCode round-trip accurately', () => {
  const docA = new Y.Doc();
  docA.getText('html').insert(0, '<div>Hello</div>');
  const snapB64 = uint8ToBase64(Y.encodeStateAsUpdate(docA));

  const docB = new Y.Doc();
  Y.applyUpdate(docB, base64ToUint8Array(snapB64));
  const vecBefore = Y.encodeStateVector(docB);

  const updatesB64: string[] = [];
  docA.on('update', (u: Uint8Array) => updatesB64.push(uint8ToBase64(u)));
  docA.getText('css').insert(0, 'div { color: teal; }');
  docA.getText('js').insert(0, 'const ok = true;');

  const diff = Y.diffUpdate(Y.encodeStateAsUpdate(docA), vecBefore);
  Y.applyUpdate(docB, diff);
  assert.equal(docB.getText('html').toString(), docA.getText('html').toString());
  assert.equal(docB.getText('css').toString(), docA.getText('css').toString());
  assert.equal(docB.getText('js').toString(), docA.getText('js').toString());

  const decoded = decodeCollabStateToCode(snapB64, updatesB64);
  assert.equal(decoded.htmlCode, '<div>Hello</div>');
  assert.equal(decoded.cssCode, 'div { color: teal; }');
  assert.equal(decoded.jsCode, 'const ok = true;');

  docA.destroy();
  docB.destroy();
});

// 10. Stress benchmark: 200 rapid updates across 5 clients merged via Y.mergeUpdates
test('Stress benchmark: 200 rapid updates merged & converged across 5 clients smoothly', () => {
  const t0 = performance.now();
  const docs = Array.from({ length: 5 }, () => new Y.Doc());
  const rawUpdates: Uint8Array[] = [];
  let rawBytes = 0;

  docs.forEach((d) =>
    d.on('update', (u: Uint8Array) => {
      rawUpdates.push(u);
      rawBytes += u.byteLength;
    })
  );

  for (let i = 0; i < 200; i++) {
    const client = docs[i % docs.length];
    const t = client.getText('html');
    t.insert(t.length, `<p>Dòng ${i}: kiểm thử đồng bộ nhóm</p>\n`);
  }

  const merged = Y.mergeUpdates(rawUpdates);
  const mergedB64 = uint8ToBase64(merged);
  const replica = new Y.Doc();
  Y.applyUpdate(replica, base64ToUint8Array(mergedB64));

  for (const d of docs) {
    Y.applyUpdate(d, merged);
  }

  const expected = replica.getText('html').toString();
  for (const d of docs) {
    assert.equal(d.getText('html').toString(), expected);
  }

  const elapsedMs = (performance.now() - t0).toFixed(2);
  const ratio = ((1 - merged.byteLength / rawBytes) * 100).toFixed(1);
  console.log(
    `  [Benchmark] 200 updates | raw=${rawBytes}B -> merged=${merged.byteLength}B (-${ratio}%) | base64=${mergedB64.length} chars | ${elapsedMs}ms`
  );

  docs.forEach((d) => d.destroy());
  replica.destroy();
});

console.log(`\nALL ${passed}/${passed} COLLAB SYNC TESTS PASSED.`);
