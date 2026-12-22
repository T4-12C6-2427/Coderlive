import assert from 'node:assert/strict';
import { CODE_TEMPLATES } from '../src/constants/templates.ts';
import { createVfsFromTabCodes } from '../src/lib/vfsUtils.ts';
import { resolveProject } from '../src/lib/resolveProject.ts';
import { compileVirtualProjectPreview } from '../src/lib/vfsCompiler.ts';
import { stepPerfTierHysteresis, type HysteresisState } from '../src/lib/adaptivePerformance.ts';
import type { ProjectFile } from '../src/types.ts';

function runTemplateTests() {
  let failures = 0;

  for (const tmpl of CODE_TEMPLATES) {
    if (tmpl.files && tmpl.files.length > 0) {
      const files: ProjectFile[] = tmpl.files.map((f, idx) => ({
        id: `t_${tmpl.id}_${idx}`,
        path: f.path,
        kind: f.kind || 'text',
        mime: f.mime || 'text/plain',
        content: f.kind && f.kind !== 'text' ? undefined : f.content ?? '',
        data: f.kind && f.kind !== 'text' ? f.data : undefined,
        size: f.size ?? (f.content ? f.content.length : 0),
        updatedAt: 0,
      }));

      const out = resolveProject({
        files,
        entryPath: 'index.html',
        channelToken: `test_${tmpl.id}`,
      });

      const critical = out.problems.filter((p) => p.ruleId === 'missing-file' || p.ruleId === 'case-mismatch');
      if (critical.length > 0 || out.srcDoc.includes('Không tìm thấy JS: 1:')) {
        console.error(`FAIL [multi-file] ${tmpl.id}:`, critical);
        failures++;
        continue;
      }
      assert.ok(out.srcDoc.length > 100, `Multi-file template ${tmpl.id} generated empty srcDoc`);
      assert.equal(out.srcDoc.includes('data-cl-src='), true, `Source map annotations missing in ${tmpl.id}`);
      continue;
    }

    const vfs = createVfsFromTabCodes(
      tmpl.htmlCode || '',
      tmpl.cssCode || '',
      tmpl.jsCode || ''
    );

    const compiled = compileVirtualProjectPreview(
      vfs.nodes,
      vfs.activePreviewHtmlId,
      `test_${tmpl.id}`
    );

    const hasMissingMarker =
      compiled.srcDoc.includes('Không tìm thấy JS: 1:') ||
      compiled.srcDoc.includes('Không tìm thấy CSS: 1:') ||
      (compiled.problems || []).some((p) => p.ruleId === 'missing-file' || p.ruleId === 'case-mismatch');

    if (hasMissingMarker) {
      console.error(`FAIL [single-file] ${tmpl.id}: problems=`, compiled.problems);
      failures++;
      continue;
    }

    // Verify JS code is actually present inside compiled srcDoc when template defines JS
    const jsTrimmed = (tmpl.jsCode || '').trim();
    if (jsTrimmed.length > 0) {
      const sampleLine = jsTrimmed
        .split('\n')
        .map((l) => l.trim())
        .find((l) => l.length > 12 && !l.startsWith('//') && !l.startsWith('/*') && !l.startsWith('*'));
      if (sampleLine && !compiled.srcDoc.includes(sampleLine)) {
        console.error(`FAIL [js-missing] ${tmpl.id}: sample line not found: ${sampleLine}`);
        failures++;
      }
    }
  }

  assert.equal(failures, 0, `Template interactivity check failed for ${failures} / ${CODE_TEMPLATES.length} templates`);
  console.log(`PASS templates: ${CODE_TEMPLATES.length} / ${CODE_TEMPLATES.length} compiled cleanly with JS included`);
}

function runDataClSrcRegressionTest() {
  const files: ProjectFile[] = [
    {
      id: 'f1',
      path: 'index.html',
      kind: 'text',
      mime: 'text/html',
      content:
        '<!doctype html><html><head><link rel="stylesheet" href="css/app.css"></head><body>' +
        '<img src="images/logo.png" alt="Logo">' +
        '<video><source src="media/clip.mp4"></video>' +
        '<button id="btn">Click</button>' +
        '<script src="js/main.js"></script>' +
        '</body></html>',
      size: 200,
      updatedAt: 0,
    },
    {
      id: 'f2',
      path: 'css/app.css',
      kind: 'text',
      mime: 'text/css',
      content: 'body { color: #111; }',
      size: 21,
      updatedAt: 0,
    },
    {
      id: 'f3',
      path: 'js/main.js',
      kind: 'text',
      mime: 'text/javascript',
      content: 'window.__clicked = false; document.getElementById("btn").onclick = () => { window.__clicked = true; };',
      size: 99,
      updatedAt: 0,
    },
    {
      id: 'f4',
      path: 'images/logo.png',
      kind: 'image',
      mime: 'image/png',
      data: 'AAAA',
      size: 4,
      updatedAt: 0,
    },
    {
      id: 'f5',
      path: 'media/clip.mp4',
      kind: 'other',
      mime: 'video/mp4',
      data: 'BBBB',
      size: 4,
      updatedAt: 0,
    },
  ];

  const out = resolveProject({ files, entryPath: 'index.html', channelToken: 'reg_test' });
  assert.equal(out.problems.filter((p) => p.ruleId === 'missing-file').length, 0, 'Unexpected missing-file problem');
  assert.ok(out.srcDoc.includes('window.__clicked = false'), 'Script src was not resolved');
  assert.ok(out.srcDoc.includes('data:image/png;base64,AAAA'), 'Img src was not resolved');
  assert.ok(out.srcDoc.includes('data:video/mp4;base64,BBBB'), 'Source src was not resolved');
  assert.ok(!out.srcDoc.includes('Không tìm thấy JS:'), 'Regression: data-cl-src collided with src');
  console.log('PASS data-cl-src regression test');
}

function runHysteresisTest() {
  let s: HysteresisState = { tier: 'high', lowWindows: 0, highWindows: 0 };
  // 2 low windows should NOT downgrade yet
  s = stepPerfTierHysteresis(s, 35, 'high');
  assert.equal(s.tier, 'high');
  s = stepPerfTierHysteresis(s, 35, 'high');
  assert.equal(s.tier, 'high');
  // 3rd low window downgrades high -> balanced
  s = stepPerfTierHysteresis(s, 35, 'high');
  assert.equal(s.tier, 'balanced');
  // Single high spike does NOT upgrade back
  s = stepPerfTierHysteresis(s, 60, 'high');
  assert.equal(s.tier, 'balanced');
  // 2 very low windows downgrade balanced -> low
  s = stepPerfTierHysteresis(s, 20, 'high');
  assert.equal(s.tier, 'balanced');
  s = stepPerfTierHysteresis(s, 20, 'high');
  assert.equal(s.tier, 'low');
  // Needs 5 strong windows to recover low -> balanced
  for (let i = 0; i < 4; i++) {
    s = stepPerfTierHysteresis(s, 55, 'high');
    assert.equal(s.tier, 'low');
  }
  s = stepPerfTierHysteresis(s, 55, 'high');
  assert.equal(s.tier, 'balanced');
  console.log('PASS adaptive FPS hysteresis test');
}

runTemplateTests();
runDataClSrcRegressionTest();
runHysteresisTest();
console.log('ALL TEMPLATE & PERF TESTS PASSED');
