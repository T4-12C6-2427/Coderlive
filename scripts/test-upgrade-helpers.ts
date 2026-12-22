import assert from 'node:assert/strict';
import {
  buildRelativeVfsPath,
  computeRelativePathSuggestions,
  detectPathContext,
} from '../src/lib/cmPathAutocomplete';
import {
  formatPresenceUsersTooltip,
  getCollabSyncStateMeta,
  getPresenceUsersByFileId,
} from '../src/lib/collabPresenceDisplay';
import { formatPresenceActivity } from '../src/lib/presenceIdentity';
import { searchLearnContent } from '../src/lib/learnSearch';
import { PresenceUser } from '../src/types';

function test(name: string, fn: () => void): void {
  fn();
  console.log(`PASS: ${name}`);
}

test('buildRelativeVfsPath resolves sibling, nested, and parent paths', () => {
  assert.equal(buildRelativeVfsPath('index.html', 'css/style.css'), 'css/style.css');
  assert.equal(buildRelativeVfsPath('pages/about.html', 'css/style.css'), '../css/style.css');
  assert.equal(buildRelativeVfsPath('pages/blog/post.html', 'pages/about.html'), '../about.html');
  assert.equal(buildRelativeVfsPath('pages/about.html', 'pages/contact.html'), 'contact.html');
});

test('detectPathContext recognizes HTML/CSS/JS contexts and ignores external URLs', () => {
  const linkCtx = detectPathContext('  <link rel="stylesheet" href="css/', 33);
  assert.ok(linkCtx);
  assert.equal(linkCtx.kind, 'style');
  assert.equal(linkCtx.typedPrefix, 'css/');

  const imgCtx = detectPathContext('<img src="images/', 17);
  assert.ok(imgCtx);
  assert.equal(imgCtx.kind, 'image');

  const fetchCtx = detectPathContext('fetch("data/', 12);
  assert.ok(fetchCtx);
  assert.equal(fetchCtx.kind, 'data');

  assert.equal(detectPathContext('<a href="https://example.com', 28), null);
  assert.equal(detectPathContext('<img src="data:image/png;base64,abc', 35), null);
});

test('computeRelativePathSuggestions boosts matching file types and excludes self', () => {
  const files = ['index.html', 'about.html', 'css/style.css', 'js/app.js', 'images/logo.png'];
  const styleSuggestions = computeRelativePathSuggestions({
    fromFilePath: 'index.html',
    allFilePaths: files,
    kind: 'style',
    typedPrefix: '',
  });
  assert.equal(styleSuggestions[0].label, 'css/style.css');
  assert.ok(!styleSuggestions.some((s) => s.label === 'index.html'));

  const scriptSuggestions = computeRelativePathSuggestions({
    fromFilePath: 'index.html',
    allFilePaths: files,
    kind: 'script',
    typedPrefix: '',
  });
  assert.equal(scriptSuggestions[0].label, 'js/app.js');
});

test('getPresenceUsersByFileId groups collaborators per file and excludes current user', () => {
  const users: PresenceUser[] = [
    {
      uid: 'me',
      name: 'Tôi',
      photoURL: null,
      color: '#4F46E5',
      role: 'owner',
      tab: 'html',
      activeFileId: 'f_index',
      activeFilePath: 'index.html',
      isTyping: false,
      isIdle: false,
      idleMinutes: 0,
      lastActive: 1000,
      sessionCount: 1,
      primarySessionId: 's_me',
      sessions: [],
    },
    {
      uid: 'teammate',
      name: 'Lan',
      photoURL: null,
      color: '#0F766E',
      role: 'editor',
      tab: 'css',
      activeFileId: 'f_style',
      activeFilePath: 'css/style.css',
      isTyping: true,
      isIdle: false,
      idleMinutes: 0,
      lastActive: 1000,
      sessionCount: 1,
      primarySessionId: 's_lan',
      sessions: [],
    },
  ];
  const byFile = getPresenceUsersByFileId(users, 'me');
  assert.equal(byFile['f_index'], undefined);
  assert.equal(byFile['f_style'].length, 1);
  assert.equal(byFile['f_style'][0].name, 'Lan');
  assert.ok(formatPresenceUsersTooltip(byFile['f_style']).includes('đang gõ'));
  assert.equal(
    formatPresenceActivity({
      isIdle: false,
      idleMinutes: 0,
      role: 'editor',
      tab: 'css',
      isTyping: true,
      activeFilePath: 'css/style.css',
    }),
    'Đang gõ ở css/style.css...'
  );
});

test('getCollabSyncStateMeta returns Vietnamese labels and semantic tones', () => {
  assert.equal(getCollabSyncStateMeta('synced', true).label, 'Đã đồng bộ');
  assert.equal(getCollabSyncStateMeta('synced', false).label, 'Ngoại tuyến');
  assert.equal(getCollabSyncStateMeta('error', true).tone, 'danger');
});

test('searchLearnContent searches accent-insensitively across HTML/CSS/JS lessons and cheat sheets', () => {
  const flexResults = searchLearnContent('flexbox', 10);
  assert.ok(flexResults.length > 0);
  assert.ok(flexResults.some((r) => r.courseId === 'css'));

  const htmlResults = searchLearnContent('cau truc html', 10);
  assert.ok(htmlResults.length > 0);
  assert.ok(htmlResults.some((r) => r.courseId === 'html' && r.kind === 'lesson'));

  const emptyResults = searchLearnContent('   ', 10);
  assert.equal(emptyResults.length, 0);
});

console.log('ALL UPGRADE HELPER TESTS PASSED');
