import assert from 'node:assert/strict';
import {
  generateLocalAssetId,
  isLocalAssetId,
} from '../src/lib/localMediaStorage';
import {
  buildCloudMediaStoragePath,
  extractDriveFileId,
  generateCloudAssetId,
  generatePendingGDriveAssetId,
  getMediaStorageKind,
  isCloudAssetId,
  isFirebaseStorageDownloadUrl,
  isGDriveAssetId,
  isGDrivePendingAssetId,
  isGDriveRealAssetId,
  makeGDriveAssetId,
} from '../src/lib/cloudMediaStorage';
import { mapDriveErrorVi } from '../src/lib/googleDriveMedia';
import {
  buildMediaHtmlSnippet,
  buildQuickMediaSnippet,
  escapeHtmlAttrValue,
  getDefaultAltFromFileName,
  getMediaCategory,
  isInsertableMediaFile,
} from '../src/lib/mediaSnippetBuilder';
import {
  classifyFileByName,
  getCloudBinaryThresholdBytes,
} from '../src/lib/projectFileRules';
import { resolveProject } from '../src/lib/resolveProject';
import { ProjectFile } from '../src/types';

// 1. Local asset ID helpers
const id1 = generateLocalAssetId();
const id2 = generateLocalAssetId();
assert.ok(isLocalAssetId(id1), 'generated ID should match local_ prefix');
assert.ok(id1 !== id2, 'generated IDs must be unique');
assert.match(id1, /^[a-zA-Z0-9_-]{1,128}$/, 'local ID must satisfy Firestore isValidId regex');
assert.equal(isLocalAssetId('asset_cloud_123'), false);
assert.equal(isLocalAssetId(undefined), false);

// 2. Cloud threshold helper
assert.equal(getCloudBinaryThresholdBytes(false), 700 * 1024);
assert.equal(getCloudBinaryThresholdBytes(true), 300 * 1024);

// 3. Extended media classification
for (const name of ['clip.mov', 'movie.m4v', 'sample.mkv', 'track.aac', 'song.flac', 'voice.opus']) {
  const cls = classifyFileByName(name);
  assert.equal(cls.kind, 'other', `${name} should classify as binary media`);
}
assert.equal(getMediaCategory('image/gif', 'cat.gif'), 'gif');
assert.equal(getMediaCategory('video/mp4', 'demo.mp4'), 'video');
assert.equal(getMediaCategory('audio/mpeg', 'bgm.mp3'), 'audio');
assert.equal(getMediaCategory('image/png', 'logo.png'), 'image');
assert.equal(getMediaCategory('font/woff2', 'font.woff2'), 'other');
assert.equal(isInsertableMediaFile({ type: 'file', name: 'hero.gif', kind: 'image', mime: 'image/gif' }), true);
assert.equal(isInsertableMediaFile({ type: 'file', name: 'bgm.opus', kind: 'other', mime: 'audio/ogg' }), true);
assert.equal(isInsertableMediaFile({ type: 'file', name: 'main.js', kind: 'text', mime: 'text/javascript' }), false);
assert.equal(isInsertableMediaFile({ type: 'folder', name: 'media', kind: 'other', mime: '' }), false);

// 4. Snippet builder & escaping
assert.equal(getDefaultAltFromFileName('media/my-cool_photo.png'), 'my cool photo');
assert.equal(escapeHtmlAttrValue('a"b<c>&d'), 'a&quot;b&lt;c&gt;&amp;d');

const imgSnippet = buildMediaHtmlSnippet({
  src: 'media/banner.png',
  category: 'image',
  alt: 'Ảnh "test"',
  width: '640',
  className: 'hero',
  lazyLoad: true,
  objectFit: 'cover',
});
assert.equal(
  imgSnippet,
  '<img src="media/banner.png" alt="Ảnh &quot;test&quot;" width="640" class="hero" loading="lazy" style="object-fit: cover;" />'
);

const videoSnippet = buildMediaHtmlSnippet({
  src: 'media/intro.mp4',
  category: 'video',
  controls: true,
  loop: true,
  muted: true,
  playsInline: true,
  preload: 'metadata',
  poster: 'media/cover.jpg',
});
assert.ok(videoSnippet.startsWith('<video src="media/intro.mp4" controls loop muted playsinline preload="metadata" poster="media/cover.jpg"></video>'));

const audioSnippet = buildMediaHtmlSnippet({
  src: 'audio/bgm.mp3',
  category: 'audio',
  controls: true,
  preload: 'metadata',
});
assert.equal(audioSnippet, '<audio src="audio/bgm.mp3" controls preload="metadata"></audio>');

// Context-aware quick snippet
assert.equal(
  buildQuickMediaSnippet({
    targetFilePath: 'media/bg.jpg',
    targetMime: 'image/jpeg',
    activeEditorFilePath: 'css/style.css',
  }),
  'url("../media/bg.jpg")'
);
assert.equal(
  buildQuickMediaSnippet({
    targetFilePath: 'media/intro.mp4',
    targetMime: 'video/mp4',
    activeEditorFilePath: 'js/main.js',
  }),
  '"../media/intro.mp4"'
);
assert.ok(
  buildQuickMediaSnippet({
    targetFilePath: 'media/cat.gif',
    targetMime: 'image/gif',
    activeEditorFilePath: 'index.html',
  }).includes('<img src="media/cat.gif"')
);

// 5. resolveProject with local_* assetUrlMap (bypasses 3 MB budget & emits missing-local-asset)
const bigVideoFile: ProjectFile = {
  id: 'file_big_video',
  path: 'media/big-demo.mp4',
  kind: 'other',
  mime: 'video/mp4',
  data: '',
  assetId: 'local_abc123',
  size: 25 * 1024 * 1024, // 25 MB
  updatedAt: Date.now(),
};
const htmlFile: ProjectFile = {
  id: 'file_index',
  path: 'index.html',
  kind: 'text',
  mime: 'text/html',
  content: '<!doctype html><html><body><video src="media/big-demo.mp4" controls></video></body></html>',
  size: 90,
  updatedAt: Date.now(),
};

const resolvedPresent = resolveProject({
  files: [htmlFile, bigVideoFile],
  entryPath: 'index.html',
  channelToken: 'tok_1',
  assetUrlMap: {
    'media/big-demo.mp4': 'blob:https://example.test/1234-5678',
  },
});
assert.ok(
  resolvedPresent.srcDoc.includes('blob:https://example.test/1234-5678'),
  'preview HTML should rewrite local video src to blob URL'
);
assert.equal(
  resolvedPresent.problems.some((p) => p.ruleId === 'missing-local-asset'),
  false,
  'no missing-local-asset problem when URL is provided'
);
assert.equal(
  resolvedPresent.problems.some((p) => p.ruleId === 'asset-budget'),
  false,
  '25 MB local blob URL must bypass 3 MB preview budget'
);

const resolvedMissing = resolveProject({
  files: [htmlFile, bigVideoFile],
  entryPath: 'index.html',
  channelToken: 'tok_2',
  assetUrlMap: {},
});
assert.equal(
  resolvedMissing.problems.some((p) => p.ruleId === 'missing-local-asset'),
  true,
  'should emit missing-local-asset info when local blob URL is absent'
);

const resolvedStandalone = resolveProject({
  files: [htmlFile, bigVideoFile],
  entryPath: 'index.html',
  standaloneSingleHtml: true,
  channelToken: 'tok_3',
  assetUrlMap: {
    'media/big-demo.mp4': 'blob:https://example.test/1234-5678',
  },
});
assert.equal(
  resolvedStandalone.srcDoc.includes('blob:https://example.test/1234-5678'),
  false,
  'single-file HTML export must not embed ephemeral blob URLs'
);

// 6. Cloud media storage helpers (Firebase Storage)
const cid1 = generateCloudAssetId();
const cid2 = generateCloudAssetId();
assert.ok(isCloudAssetId(cid1), 'generated cloud ID should match cloud_ prefix');
assert.ok(cid1 !== cid2, 'generated cloud IDs must be unique');
assert.match(cid1, /^[a-zA-Z0-9_-]{1,128}$/, 'cloud ID must satisfy Firestore isValidId regex');
assert.equal(isCloudAssetId('local_abc123'), false);
assert.equal(isCloudAssetId(undefined), false);

assert.equal(
  buildCloudMediaStoragePath({ isCollab: false, userId: 'u1', projectId: 'p1', assetId: 'cloud_abc' }),
  'users/u1/projects/p1/media/cloud_abc'
);
assert.equal(
  buildCloudMediaStoragePath({ isCollab: true, projectId: 'team99', assetId: 'cloud_xyz' }),
  'collabProjects/team99/media/cloud_xyz'
);

const sampleDownloadUrl =
  'https://firebasestorage.googleapis.com/v0/b/demo.appspot.com/o/users%2Fu1%2Fprojects%2Fp1%2Fmedia%2Fcloud_abc?alt=media&token=tok123';
assert.equal(isFirebaseStorageDownloadUrl(sampleDownloadUrl), true);
assert.equal(isFirebaseStorageDownloadUrl('https://storage.googleapis.com/bucket/file.mp4'), true);
assert.equal(isFirebaseStorageDownloadUrl('http://firebasestorage.googleapis.com/insecure'), false);
assert.equal(isFirebaseStorageDownloadUrl('javascript:alert(1)'), false);
assert.equal(isFirebaseStorageDownloadUrl('data:image/png;base64,AAAA'), false);

assert.equal(getMediaStorageKind({ assetId: 'cloud_abc', data: sampleDownloadUrl }), 'cloud');
assert.equal(getMediaStorageKind({ assetId: 'local_abc', data: '' }), 'local');
assert.equal(getMediaStorageKind({ data: 'AAAA' }), 'inline');
assert.equal(getMediaStorageKind({}), 'none');

// 7. resolveProject with cloud_* HTTPS URLs (preview + standaloneSingleHtml, never base64-wrapped)
const cloudVideoFile: ProjectFile = {
  id: 'file_cloud_video',
  path: 'media/big-demo.mp4',
  kind: 'other',
  mime: 'video/mp4',
  data: sampleDownloadUrl,
  assetId: 'cloud_abc',
  size: 500 * 1024 * 1024, // 500 MB
  updatedAt: Date.now(),
};

const resolvedCloudPreview = resolveProject({
  files: [htmlFile, cloudVideoFile],
  entryPath: 'index.html',
  channelToken: 'tok_cloud_1',
  assetUrlMap: {},
});
assert.ok(
  resolvedCloudPreview.srcDoc.includes(sampleDownloadUrl),
  'preview HTML must use direct Firebase Storage HTTPS download URL without base64 wrapping'
);
assert.equal(
  resolvedCloudPreview.srcDoc.includes('data:video/mp4;base64,'),
  false,
  'cloud HTTPS URL must NEVER be base64-wrapped'
);
assert.equal(
  resolvedCloudPreview.problems.some((p) => p.ruleId === 'asset-budget'),
  false,
  '500 MB cloud video must bypass 3 MB preview budget'
);

const resolvedCloudStandalone = resolveProject({
  files: [htmlFile, cloudVideoFile],
  entryPath: 'index.html',
  standaloneSingleHtml: true,
  channelToken: 'tok_cloud_2',
  assetUrlMap: {},
});
assert.ok(
  resolvedCloudStandalone.srcDoc.includes(sampleDownloadUrl),
  'single-file HTML export should keep permanent HTTPS Firebase Storage URLs'
);

// 8. Google Drive media helpers & resolveProject
const gPending1 = generatePendingGDriveAssetId();
const gPending2 = generatePendingGDriveAssetId();
assert.ok(isGDrivePendingAssetId(gPending1), 'pending ID should match gdrive_pending_');
assert.ok(isGDriveAssetId(gPending1), 'pending ID is still a gdrive_ asset ID');
assert.equal(isGDriveRealAssetId(gPending1), false, 'pending ID is not yet a real Drive file ID');
assert.equal(extractDriveFileId(gPending1), null);
assert.ok(isCloudAssetId(gPending1), 'isCloudAssetId should recognize gdrive_pending_');
assert.ok(gPending1 !== gPending2, 'pending Drive IDs must be unique');
assert.match(gPending1, /^[a-zA-Z0-9_-]{1,128}$/, 'pending Drive ID must satisfy Firestore isValidId');

const realDriveId = makeGDriveAssetId('1AbCdEfGhIjKlMnOpQrStUvWxYz_01234');
assert.equal(realDriveId, 'gdrive_1AbCdEfGhIjKlMnOpQrStUvWxYz_01234');
assert.equal(isGDriveAssetId(realDriveId), true);
assert.equal(isGDrivePendingAssetId(realDriveId), false);
assert.equal(isGDriveRealAssetId(realDriveId), true);
assert.equal(extractDriveFileId(realDriveId), '1AbCdEfGhIjKlMnOpQrStUvWxYz_01234');
assert.equal(isCloudAssetId(realDriveId), true);
assert.equal(getMediaStorageKind({ assetId: realDriveId, data: '' }), 'cloud');
assert.match(realDriveId, /^[a-zA-Z0-9_-]{1,128}$/, 'real Drive ID must satisfy Firestore isValidId');
assert.equal(
  buildCloudMediaStoragePath({ isCollab: false, projectId: 'p1', assetId: realDriveId }),
  'gdrive://1AbCdEfGhIjKlMnOpQrStUvWxYz_01234'
);

assert.equal(mapDriveErrorVi(401).code, 'drive/needs-auth');
assert.equal(mapDriveErrorVi(403, '{"error":"storageQuotaExceeded"}').code, 'drive/quota-exceeded');
assert.equal(mapDriveErrorVi(404).code, 'drive/not-found');
assert.equal(mapDriveErrorVi(429).code, 'drive/rate-limit');

const gDriveVideoFile: ProjectFile = {
  id: 'file_gdrive_video',
  path: 'media/big-demo.mp4',
  kind: 'other',
  mime: 'video/mp4',
  data: '',
  assetId: realDriveId,
  size: 2 * 1024 * 1024 * 1024, // 2 GB
  updatedAt: Date.now(),
};

const resolvedGDriveCached = resolveProject({
  files: [htmlFile, gDriveVideoFile],
  entryPath: 'index.html',
  channelToken: 'tok_gd_1',
  assetUrlMap: {
    'media/big-demo.mp4': 'blob:https://example.test/gdrive-blob-1',
  },
});
assert.ok(
  resolvedGDriveCached.srcDoc.includes('blob:https://example.test/gdrive-blob-1'),
  'preview HTML must rewrite Google Drive video to cached blob URL'
);
assert.equal(
  resolvedGDriveCached.problems.some((p) => p.ruleId === 'asset-budget'),
  false,
  '2 GB Google Drive video must bypass 3 MB preview budget'
);
assert.equal(
  resolvedGDriveCached.problems.some((p) => p.ruleId === 'missing-local-asset'),
  false,
  'no missing-local-asset problem when Drive blob URL is available'
);

const resolvedGDriveDisconnected = resolveProject({
  files: [htmlFile, gDriveVideoFile],
  entryPath: 'index.html',
  channelToken: 'tok_gd_2',
  assetUrlMap: {},
});
assert.equal(
  resolvedGDriveDisconnected.problems.some(
    (p) => p.ruleId === 'missing-local-asset' && p.message.includes('Google Drive')
  ),
  true,
  'should emit helpful Google Drive connect info when Drive blob is not yet cached'
);

console.log('ALL_MEDIA_HELPER_TESTS_PASSED');
