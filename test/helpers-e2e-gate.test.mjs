// The e2e gate fails closed (R14): missing Playwright or browser throws unless PA_E2E_SKIP=1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { missingReason, resolveSkip, offBrowserList } from './helpers-e2e-gate.mjs';
import { rmTemp } from './helpers-tmp.mjs';

test('no Playwright, no opt-out → throws with setup help', async () => {
  const reason = await missingReason(null);
  assert.throws(() => resolveSkip(reason, {}), /e2e cannot run: no Playwright.*PA_PLAYWRIGHT.*PA_E2E_SKIP=1/);
});
test('browser binary missing → throws naming the path', async () => {
  const pw = { launch: async () => { throw new Error("Executable doesn't exist at /x/chromium_headless_shell-1208/y\nmore"); } };
  const reason = await missingReason(pw);
  assert.throws(() => resolveSkip(reason, {}), /will not launch \(Executable doesn't exist at \/x\/chromium_headless_shell-1208\/y\)/);
});
test('PA_E2E_SKIP=1 turns the reason into a visible skip; other values do not', async () => {
  const reason = await missingReason(null);
  assert.match(resolveSkip(reason, { PA_E2E_SKIP: '1' }), /^\[no-browser\] no Playwright/);
  assert.throws(() => resolveSkip(reason, { PA_E2E_SKIP: 'true' }));
});
test('browser present → no skip', async () => {
  let closed = false;
  const pw = { launch: async () => ({ close: async () => { closed = true; } }) };
  assert.equal(await missingReason(pw), '');
  assert.ok(closed, 'trial browser closed');
  assert.equal(resolveSkip('', {}), false);
});
test('PA_E2E_ONLY skips another engine without launching it; same engine and unset run', async () => {
  let launched = 0;
  const wk = { name: () => 'webkit', launch: async () => { launched++; return { close: async () => {} }; } };
  const reason = await missingReason(wk, { PA_E2E_ONLY: 'chromium' });
  assert.equal(launched, 0, 'a filtered engine is never launched (its browser may not be installed)');
  assert.match(resolveSkip(reason, {}), /^\[other-engine\] webkit suite; this run is PA_E2E_ONLY=chromium$/);
  assert.equal(await missingReason(wk, { PA_E2E_ONLY: 'webkit' }), '');
  assert.equal(await missingReason(wk, {}), '');
  assert.equal(launched, 2);
  const none = await missingReason(null, { PA_E2E_ONLY: 'webkit' });
  assert.throws(() => resolveSkip(none, {}), /no Playwright/, 'no Playwright still fails closed');
});
// CI timing 2026-12-15: the Chromium shards run only the browser-file list (.github/ci-shard.mjs). In the unit job the
// gate fails a file that needs a browser but is missing from that list, so the list cannot drop one unseen (R14).
test('PA_BROWSER_FILES: a browser file missing from the list fails in the unit job; a listed one skips as before', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-gate-list-'));
  try {
    const list = path.join(dir, 'list.txt');
    fs.writeFileSync(list, 'test/a-e2e.test.mjs\ntest/b-e2e.test.mjs\n');
    const env = { PA_E2E_SKIP: '1', PA_BROWSER_FILES: list };
    const reason = await missingReason(null);
    assert.match(resolveSkip(reason, env, '/w/test/a-e2e.test.mjs'), /^\[no-browser\]/, 'on the list: the usual skip');
    assert.throws(() => resolveSkip(reason, env, '/w/test/c-e2e.test.mjs'), /test\/c-e2e\.test\.mjs needs a browser but is not in the Chromium shards' list/);
    assert.equal(offBrowserList({ PA_BROWSER_FILES: list }, '/w/test/b-e2e.test.mjs'), '');
    assert.equal(offBrowserList({}, '/w/test/c-e2e.test.mjs'), '', 'no list (a dev Mac, the browser jobs): no check');
    const wk = { name: () => 'webkit', launch: async () => ({ close: async () => {} }) };
    assert.match(resolveSkip(await missingReason(wk, { PA_E2E_ONLY: 'chromium' }), env, '/w/test/c-e2e.test.mjs'), /^\[other-engine\]/, 'an engine filter is not a missing browser');
    assert.equal(resolveSkip('', env, '/w/test/c-e2e.test.mjs'), false, 'a browser that runs needs no list');
  } finally { rmTemp(dir); }
});
