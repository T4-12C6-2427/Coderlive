import assert from 'node:assert/strict';
import vm from 'node:vm';
import JSZip from 'jszip';
import {
  checkProjectFileLimits,
  migrateLegacyProjectToFiles,
  resolveLinkParts,
  validateStrictProjectPath,
} from '../src/lib/projectFileRules';
import { buildRuntimeCaptureScript } from '../src/lib/codeCompiler';
import { resolveProject, rewriteEsModuleImports } from '../src/lib/resolveProject';
import { resolveRelativeVfsPath } from '../src/lib/vfsUtils';
import {
  extractLinkOccurrences,
  planLinkRewritesForRenameOrMove,
  runProjectLinkDiagnostics,
} from '../src/lib/vfsDiagnostics';
import { parseAndValidateZipBuffer } from '../src/lib/vfsZipImport';
import { annotateHtmlSource } from '../src/lib/domInspectorRuntime';
import { ProjectFile } from '../src/types';

function makeTextFile(id: string, path: string, content: string, mime = 'text/plain'): ProjectFile {
  return {
    id,
    path,
    kind: 'text',
    mime,
    content,
    size: Buffer.byteLength(content, 'utf8'),
    updatedAt: 1,
  };
}

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  await fn();
  passed++;
  console.log(`  PASS: ${name}`);
}

async function run(): Promise<void> {
  console.log('Running multi-file project unit tests...\n');

  await test('validateStrictProjectPath rejects invalid paths and accepts valid nested paths', () => {
    assert.equal(validateStrictProjectPath('css/style.css', []).valid, true);
    assert.equal(validateStrictProjectPath('a/b/c/d/e.html', []).valid, true);
    assert.equal(validateStrictProjectPath('/abs.css', []).valid, false);
    assert.equal(validateStrictProjectPath('../escape.css', []).valid, false);
    assert.equal(validateStrictProjectPath('css\\style.css', []).valid, false);
    assert.equal(validateStrictProjectPath('css//style.css', []).valid, false);
    assert.equal(validateStrictProjectPath('a/b/c/d/e/f/too-deep.css', []).valid, false);
    assert.equal(validateStrictProjectPath('bad space.css', []).valid, false);
    assert.equal(validateStrictProjectPath('a'.repeat(201) + '.css', []).valid, false);
    assert.equal(validateStrictProjectPath('CSS/Style.css', ['css/style.css']).valid, false);
  });

  await test('checkProjectFileLimits enforces file count, text size, binary size, and total cap', () => {
    const ok = checkProjectFileLimits({
      existingFileCount: 5,
      existingTotalBytes: 1000,
      kind: 'text',
      fileSizeBytes: 1024,
    });
    assert.equal(ok.ok, true);

    assert.equal(
      checkProjectFileLimits({
        existingFileCount: 100,
        existingTotalBytes: 1000,
        kind: 'text',
        fileSizeBytes: 10,
      }).ok,
      false
    );
    assert.equal(
      checkProjectFileLimits({
        existingFileCount: 1,
        existingTotalBytes: 0,
        kind: 'text',
        fileSizeBytes: 500 * 1024 + 1,
      }).ok,
      false
    );
    assert.equal(
      checkProjectFileLimits({
        existingFileCount: 1,
        existingTotalBytes: 0,
        kind: 'image',
        fileSizeBytes: 700 * 1024 + 1,
      }).ok,
      false
    );
    assert.equal(
      checkProjectFileLimits({
        existingFileCount: 1,
        existingTotalBytes: 8 * 1024 * 1024 - 10,
        kind: 'text',
        fileSizeBytes: 100,
      }).ok,
      false
    );
  });

  await test('resolveLinkParts handles ./, ../, /, query, hash, and external URLs', () => {
    const r1 = resolveLinkParts('css/style.css', '../images/logo.png?v=1#top');
    assert.equal(r1.isExternal, false);
    assert.equal(r1.path, 'images/logo.png');
    assert.equal(r1.query, '?v=1');
    assert.equal(r1.hash, '#top');

    const r2 = resolveLinkParts('about.html', './css/STYLE.CSS');
    assert.equal(r2.path, 'css/STYLE.CSS');

    const r3 = resolveLinkParts('index.html', '/about.html');
    assert.equal(r3.path, 'about.html');

    const r4 = resolveLinkParts('index.html', 'https://example.com/a.png');
    assert.equal(r4.isExternal, true);

    const r5 = resolveLinkParts('index.html', '../../outside.js');
    assert.equal(r5.path, null);
  });

  await test('extractLinkOccurrences finds HTML, CSS, and JS references', () => {
    const htmlFile = makeTextFile(
      'f1',
      'index.html',
      `<link rel="stylesheet" href="css/style.css">\n<img src="images/logo.png">\n<script type="module" src="js/app.js"></script>\n<a href="about.html">About</a>`,
      'text/html'
    );
    const cssFile = makeTextFile(
      'f2',
      'css/style.css',
      `@import "theme.css";\nbody { background: url("../images/bg.png"); }`,
      'text/css'
    );
    const jsFile = makeTextFile(
      'f3',
      'js/app.js',
      `import { x } from './util.js';\nfetch('../data/items.json');`,
      'text/javascript'
    );

    const hOcc = extractLinkOccurrences(htmlFile);
    assert.equal(hOcc.length, 4);
    const cOcc = extractLinkOccurrences(cssFile);
    assert.equal(cOcc.length, 2);
    const jOcc = extractLinkOccurrences(jsFile);
    assert.equal(jOcc.length, 2);
  });

  await test('rewriteEsModuleImports rewrites relative imports while preserving line count', () => {
    const src = `import { a } from './util.js';\nconst b = 1;\nexport { x } from '../shared/x.js';\nconsole.log(a, b);`;
    const rewritten = rewriteEsModuleImports(src, 'js/app.js', (resolvedPath) =>
      resolvedPath ? `@cl/${resolvedPath}` : null
    );
    assert.equal(rewritten.code.split('\n').length, src.split('\n').length);
    assert.equal(rewritten.code.includes('@cl/js/util.js'), true);
    assert.equal(rewritten.code.includes('@cl/shared/x.js'), true);
    assert.equal(rewritten.rewrittenCount, 2);
  });

  await test('planLinkRewritesForRenameOrMove plans relative path updates across files', () => {
    const files: ProjectFile[] = [
      makeTextFile('h', 'index.html', `<link rel="stylesheet" href="css/style.css">`, 'text/html'),
      makeTextFile('p', 'pages/about.html', `<link rel="stylesheet" href="../css/style.css">`, 'text/html'),
      makeTextFile('c', 'css/style.css', `body { color: red; }`, 'text/css'),
    ];
    const plan = planLinkRewritesForRenameOrMove(files, [
      { oldPath: 'css/style.css', newPath: 'styles/main.css' },
    ]);
    assert.equal(plan.totalFiles, 2);
    assert.equal(plan.totalLinks, 2);
    const indexUpd = plan.updatedFiles.find((p) => p.filePath === 'index.html');
    const aboutUpd = plan.updatedFiles.find((p) => p.filePath === 'pages/about.html');
    assert.ok(indexUpd?.nextContent.includes('styles/main.css'));
    assert.ok(aboutUpd?.nextContent.includes('../styles/main.css'));
  });

  await test('parseAndValidateZipBuffer blocks zip-slip & executables, strips root folder & BOM', async () => {
    const zip = new JSZip();
    zip.file('my-site/index.html', '\uFEFF<h1>Hi</h1>');
    zip.file('my-site/css/style.css', 'body { margin: 0; }');
    zip.file('my-site/__MACOSX/._index.html', 'junk');
    zip.file('my-site/node_modules/pkg/index.js', 'skip');
    zip.file('my-site/malware.exe', 'blocked');
    zip.file('../evil.txt', 'zipslip');
    const buf = await zip.generateAsync({ type: 'arraybuffer' });

    const res = await parseAndValidateZipBuffer(buf);
    assert.equal(res.ok, true);
    const paths = res.files.map((f) => f.path).sort();
    assert.deepEqual(paths, ['css/style.css', 'index.html']);
    const idx = res.files.find((f) => f.path === 'index.html');
    assert.equal(idx?.content?.startsWith('\uFEFF'), false);
    assert.ok(res.skipped.length >= 3);
  });

  await test('migrateLegacyProjectToFiles preserves legacy code and resolves preview identically', () => {
    const migrated = migrateLegacyProjectToFiles({
      htmlCode: '<h1>Xin chào</h1>',
      cssCode: 'h1 { color: teal; }',
      jsCode: 'console.log("ok");',
    });
    assert.deepEqual(migrated.files.map((f) => f.path), ['index.html', 'style.css', 'script.js']);
    const resolved = resolveProject({
      files: migrated.files,
      entryPath: migrated.entry,
      autoLink: migrated.autoLink,
    });
    assert.ok(resolved.srcDoc.includes('Xin chào'));
    assert.ok(resolved.srcDoc.includes('color: teal'));
    assert.ok(resolved.srcDoc.includes('console.log("ok")'));
  });

  await test('annotateHtmlSource supports fileIndex:line:col and legacy line:col formats', () => {
    const withIdx = annotateHtmlSource('<div><span>hi</span></div>', 1, 1, 3);
    assert.ok(withIdx.includes('data-cl-src="3:1:1"'));
    const withoutIdx = annotateHtmlSource('<div>hi</div>', 1, 1);
    assert.ok(withoutIdx.includes('data-cl-src="1:1"'));
  });

  await test('resolveProject links HTML, recursive @import, PNG assets, and detects circular/missing/case issues', () => {
    const tinyPng =
      'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAGElEQVQoU2NkYGBg+M/AwMDAwEjEhgEAAE4CAQHxq5pEAAAAAElFTkSuQmCC';
    const files: ProjectFile[] = [
      makeTextFile(
        'h1',
        'index.html',
        `<link rel="stylesheet" href="css/style.css"><img src="images/logo.png"><img src="images/LOGO.PNG"><a href="missing.html">x</a>`,
        'text/html'
      ),
      makeTextFile('c1', 'css/style.css', `@import "a.css";\nbody{margin:0}`, 'text/css'),
      makeTextFile('c2', 'css/a.css', `@import "b.css";\n.a{color:blue}`, 'text/css'),
      makeTextFile('c3', 'css/b.css', `@import "a.css";\n.b{color:green}`, 'text/css'),
      {
        id: 'img1',
        path: 'images/logo.png',
        kind: 'image',
        mime: 'image/png',
        data: tinyPng,
        size: 80,
        updatedAt: 1,
      },
    ];

    const resolved = resolveProject({
      files,
      entryPath: 'index.html',
      autoLink: false,
      standaloneSingleHtml: true,
    });
    assert.ok(resolved.srcDoc.includes('.a{color:blue}'));
    assert.ok(resolved.srcDoc.includes('.b{color:green}'));
    assert.ok(resolved.srcDoc.includes('data:image/png;base64,'));
    assert.ok(resolved.problems.some((p) => p.ruleId === 'circular-import'));
    assert.ok(resolved.problems.some((p) => p.ruleId === 'case-mismatch'));

    const diags = runProjectLinkDiagnostics(files, 'index.html', false);
    assert.ok(diags.some((d) => d.ruleId === 'missing-file'));
    assert.ok(diags.some((d) => d.ruleId === 'case-mismatch' && d.quickFix?.kind === 'replace-path'));
    assert.ok(diags.some((d) => d.ruleId === 'circular-import'));
  });

  await test('runtime capture script parses cleanly and intercepts relative link clicks', () => {
    const scriptTag = buildRuntimeCaptureScript('tok_nav_test', {
      currentHtmlPath: 'pages/home.html',
      enableNavigation: true,
    });
    const body = scriptTag.replace(/^<script[^>]*>/, '').replace(/<\/script>$/, '');
    const posted: Array<Record<string, unknown>> = [];
    const clickHandlers: Array<(e: unknown) => void> = [];
    const mockWindow = {
      parent: { postMessage: (msg: Record<string, unknown>) => posted.push(msg) },
      addEventListener: () => {},
      open: () => null,
    };
    const mockDoc = {
      addEventListener: (ev: string, fn: (e: unknown) => void) => {
        if (ev === 'click') clickHandlers.push(fn);
      },
      getElementById: () => null,
      getElementsByName: () => [],
    };
    const ctx = vm.createContext({
      window: mockWindow,
      document: mockDoc,
      console: { log() {}, warn() {}, error() {}, info() {} },
      Error,
      Element: class {},
    });
    vm.runInContext(body, ctx);
    assert.equal(clickHandlers.length, 1);

    let prevented = false;
    const anchor = { getAttribute: (k: string) => (k === 'href' ? '../about.html#team' : null) };
    const textTarget = {
      nodeType: 3,
      parentElement: { nodeType: 1, closest: (sel: string) => (sel === 'a[href]' ? anchor : null) },
    };
    clickHandlers[0]({
      target: textTarget,
      button: 0,
      defaultPrevented: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      preventDefault: () => {
        prevented = true;
      },
    });
    assert.equal(prevented, true);
    assert.equal(posted.length, 1);
    assert.equal(posted[0].sourceType, 'navigate');
    assert.equal(posted[0].resourceUrl, '../about.html#team');
    assert.equal(posted[0].url, 'pages/home.html');
    assert.equal(posted[0].token, 'tok_nav_test');
    assert.equal(resolveRelativeVfsPath('pages/home.html', '../about.html#team'), 'about.html');
    assert.equal(resolveRelativeVfsPath('index.html', 'trang%20phu.html'), 'trang phu.html');
  });

  console.log(`\nAll ${passed} multi-file tests passed!`);
}

run().catch((err) => {
  console.error('\nTEST FAILED:', err);
  process.exit(1);
});
