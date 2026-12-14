// 演示版的 ＋ · The demo's composer ＋ (press-every-control 2026-12-13). The public demo refuses /api/upload
// (lib/demo.mjs: 403 {code: DEMO_REFUSED_CODE, error: DEMO_REFUSED}). The ＋ only picks photos (accept="image/*"),
// so a guest's tap always ended in "登录已过期 · Signed out — 请重新登录 · Sign in again", told to someone who never
// signed in. Now: no ＋ on the demo (as the 📷, web/shell-cam.js), and the ONE failure mapper (web/index.html
// RELAY-CORE) shows the server's own reason for any refused route, so an app's photo (broker 'upload') says it too.
// Real web.mjs in demo mode; PA_E2E_ENGINE=webkit runs the same file in iPhone Safari's engine. PA_SHOTS=<dir> saves pictures.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, waitFor } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { RELAY_CORE, loadRelayCore } from './helpers-shell-broker.mjs';
import { DEMO_REFUSED, DEMO_REFUSED_CODE } from '../lib/demo.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = process.env.PA_SHOTS || '';
const DEMO = { enabled: true, auth: { required: false }, ai_calls_per_user_per_day: 80, ai_calls_per_ip_per_day: 800, new_users_per_ip_per_day: 50,
  app_builds_per_user_per_day: 20, user_disk_mb: 20, total_disk_gb: 5 };
const SIZES = [[390, 844], [1180, 820]];
const R = loadRelayCore(() => { throw new Error('no api here'); });
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let port, root, web, oport, oroot, oweb, browser;

before(async () => {
  if (skip) return;
  port = await freePort(); root = mkWebRoot({ port, extraConfig: { users: [], demo: DEMO } });
  fs.cpSync(path.join(REPO, 'workspace.example'), path.join(root, 'workspace.example'), { recursive: true });
  web = startWeb(root); await waitReady(port);
  oport = await freePort(); oroot = mkWebRoot({ port: oport }); oweb = startWeb(oroot); await waitReady(oport);   // CONTROL: an owner node keeps its ＋
  browser = await chromium.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); if (root) rmTemp(root); if (oweb) await stopWeb(oweb); if (oroot) rmTemp(oroot); });

test('R3: the shell names the demo\'s refusal code as lib/demo.mjs does', () => {
  assert.ok(RELAY_CORE.includes(`DEMO_REFUSED_CODE='${DEMO_REFUSED_CODE}'`), 'web/index.html DEMO_REFUSED_CODE = lib/demo.mjs DEMO_REFUSED_CODE');
});

test('a demo refusal reads as the server\'s reason, never "Signed out"', async () => {
  const f = R.relayFail(await R.relayHttpFail(reply(403, { ok: false, code: DEMO_REFUSED_CODE, error: DEMO_REFUSED })), 1000, 'photo.png');
  assert.notEqual(f.code, 'unauthorized', 'a refused route is not an expired session');
  assert.ok(f.text.includes(DEMO_REFUSED), f.text);
  assert.doesNotMatch(f.text, /登录已过期|Signed out|Sign in again/);
  const c = R.relayFail(await R.relayHttpFail(reply(403, { error: 'forbidden' })), 0, 'message');   // CONTROL: an owner node's 403 is unchanged
  assert.match(c.text, /登录已过期 · Signed out/);
});

for (const [w, h] of SIZES) {
  test(`demo ${w}x${h}: no ＋, the input starts the row; an app's upload says the demo refuses it`, { skip, timeout: 60000 }, async () => {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    try {
      await page.goto(`http://127.0.0.1:${port}/`);
      // The boot reloads the page once when it first gets a node session (as test/demo-guest-ask-e2e.test.mjs).
      await waitFor(() => page.evaluate(() => document.readyState === 'complete' && performance.getEntriesByType('navigation')[0].type === 'reload')
        .catch(() => false /* mid-navigation: ask again */), 'the boot reload');
      await page.waitForFunction(() => !!window.PADemoAuth && !!document.getElementById('box') && !document.getElementById('cam'));
      assert.equal(await page.locator('#plus').count(), 0, 'no ＋ on the demo: its only use, a photo upload, is refused there');
      // The broker's upload (an app's photo) goes through the same mapper, against the real demo server.
      const text = await page.evaluate(async (png) => relayText(await relayCall('/api/upload', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'p.png', data: png }) }, 'raw'), 0, 'p.png'), 'iVBORw0KGgo=');
      assert.ok(text.includes(DEMO_REFUSED), text);
      assert.doesNotMatch(text, /Signed out/);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll');
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `demo-plus-${w}.png`) });
    } finally { await page.close(); }
  });
}

test('CONTROL: an owner node keeps its ＋', { skip, timeout: 60000 }, async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await page.goto(`http://127.0.0.1:${oport}/`);
    await page.locator('#plus').waitFor({ state: 'attached' });
    assert.equal(await page.locator('#plus').count(), 1);
  } finally { await page.close(); }
});
