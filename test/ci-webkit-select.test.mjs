// The WebKit CI job picks every suite with an iPhone config · WebKit 任务不漏掉 iPhone 测试
// Nightly review 2026-11-27: the share sign-in suite has its own iPhone config (the engine check)
// but the job's file selection missed it. This runs the job's own selection line and checks the result.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CI = fs.readFileSync(path.join(REPO, '.github/workflows/ci.yml'), 'utf8');

function pickedByJob() {
  const line = CI.split('\n').find((l) => l.trim().startsWith('files=$({ grep'));
  assert.ok(line, 'CONTROL: the selection line is in ci.yml');
  const cmd = line.trim().replace(/^files=\$\(/, '').replace(/\)$/, '');
  return execFileSync('bash', ['-c', cmd], { cwd: REPO, encoding: 'utf8' }).split('\n').filter(Boolean);
}

test('the WebKit job selects every file that has its own iPhone config', () => {
  const picked = pickedByJob();
  const own = fs.readdirSync(path.join(REPO, 'test')).filter((f) => f.endsWith('.test.mjs') && f !== 'ci-webkit-select.test.mjs')
    .filter((f) => new RegExp(['PA_E2E_ENGINE', '===', "'webkit'"].join(' ')).test(fs.readFileSync(path.join(REPO, 'test', f), 'utf8'))).map((f) => `test/${f}`);
  assert.ok(!picked.includes('test/ci-webkit-select.test.mjs'), 'this unit test is not counted as a WebKit suite');
  assert.ok(own.includes('test/app-share-signin-e2e.test.mjs'), 'CONTROL: the share sign-in suite has an iPhone config');
  for (const f of own) assert.ok(picked.includes(f), `${f} runs in the WebKit job`);
});

// Nightly review 2026-11-28: the home layout and language-switch suites (iPhone 390 runs on the shared
// harness, no "phone" in the name) were left out. They opt in with a comment marker. 试用 · Try it stays out:
// its render check launches Chromium (lib/selfpub/render.mjs), which the WebKit job does not install.
// Nightly review 2026-12-10: the Bible passage suite and four floating-toolbar suites (iPhone / iPad flows on the
// shared harness, which launches the engine PA_E2E_ENGINE names) ran in Chromium only. Every float e2e suite is in.
const FLOAT_E2E = fs.readdirSync(path.join(REPO, 'test')).filter((f) => /float.*-e2e\.test\.mjs$/.test(f)).map((f) => f.replace(/\.test\.mjs$/, ''));
const FLOAT_AND_PASSAGE = ['bible-passage-e2e', ...FLOAT_E2E];
test('the WebKit job runs the iPhone suites on the shared harness and every file that opts in', () => {
  const picked = pickedByJob();
  for (const f of ['bible-iphone-bar-e2e', 'home-fit-e2e', 'lang-e2e', ...FLOAT_AND_PASSAGE]) {
    assert.ok(picked.includes(`test/${f}.test.mjs`), `test/${f}.test.mjs runs in the WebKit job`);
  }
  assert.ok(FLOAT_E2E.includes('bible-note-float-e2e') && FLOAT_E2E.length >= 6, `CONTROL: the float suites are found (${FLOAT_E2E.length})`);
  const marker = ['[webkit', 'ci]'].join('-');
  const optIn = fs.readdirSync(path.join(REPO, 'test')).filter((f) => f.endsWith('.test.mjs'))
    .filter((f) => fs.readFileSync(path.join(REPO, 'test', f), 'utf8').includes(marker)).map((f) => `test/${f}`);
  assert.ok(optIn.length >= 2, 'CONTROL: the opt-in marker is in use');
  for (const f of optIn) assert.ok(picked.includes(f), `${f} (marked ${marker}) runs in the WebKit job`);
});

// Owner build 2026-12-09: four suites that launch WebKit through `(await import(...)).webkit` were in no job (the
// Chromium job skips them as [other-engine]). Every file that takes `.webkit` from Playwright is selected.
test('the WebKit job selects every file that launches WebKit itself', () => {
  const picked = pickedByJob();
  const own = fs.readdirSync(path.join(REPO, 'test')).filter((f) => f.endsWith('-e2e.test.mjs'))
    .filter((f) => /\)\)?\.webkit\b|\.webkit;/.test(fs.readFileSync(path.join(REPO, 'test', f), 'utf8'))).map((f) => `test/${f}`);
  assert.ok(own.includes('test/note-spread-e2e.test.mjs'), 'CONTROL: the spread suite launches WebKit itself');
  for (const f of own) assert.ok(picked.includes(f), `${f} runs in the WebKit job`);
});
