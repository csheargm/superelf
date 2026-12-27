// Cache-first P2 in a REAL browser (ADR 0060, web/boot-first.js): the last app opens before the boot's loaders, on the
// srcdoc route while the route probe is undecided or the device is offline. Through a shaping proxy, on throwaway nodes
// with generated data only. PA_E2E_ENGINE=webkit runs it in iPad Safari's engine.
// USER FLOWS (the switch on):
//  1. Node unreachable (plan case e), with the P1 shell race OFF so P2 alone is measured: the last app opens from this
//     device and stays open; it does not go Home after 15 s.
//  2. The loaders each take +3 s: the last app is on screen before the ping answers; its first data read reaches the
//     node only after the ping did (the sign-in gate).
//  3. Everything hangs (plan case f): the app is on screen within a few seconds of the shell, not after the loaders.
// MUST HOLD: first run and a signed-out boot open nothing; a refused session closes the early app before the sign-in
// dialog and the app's read never reaches the node; sign-in then opens the last app as before; sign-out opens nothing.
// CONTROLS on nodes with the switch off (offline.boot_last_app_first = false): today's order (the app after the
// loaders; case e never opens the app). These are the cases that FAIL on origin/main.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';
import { startShapeProxy } from './helpers-shape-proxy.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { hashPassword } from '../lib/auth.mjs';
import { HEAD_TTL_MS } from '../lib/buildid.mjs';

const ENG = process.env.PA_E2E_ENGINE || 'chromium';
const LOADER_MS = 3000;   // the plan's "API +3 s", on every boot loader
const LOADERS = /^\/api\/(ping|models|profile|apps|convos|family-apps)\b/;
const PROBE = '<!doctype html><html><head><meta charset="utf-8"></head><body><p id="b">probe page</p></body></html>';
const PASS = 'owner-pass-123';   // a generated test password for the throwaway node's owner (as test/activity-log-e2e.test.mjs)
const SHA = (c) => c.repeat(7).padEnd(40, '0');
const P1_OFF = { shell_timeout_ms: 0, read_timeout_ms: 0, persist_storage: false };
async function node(offline) {
  const port = await freePort(), root = mkWebRoot({ port, extraConfig: { offline: { apps: ['probe'], bible_prefetch: false, ...offline },
    users: [{ id: 'owner', username: 'owner', name: 'Owner', role: 'owner', token: OWNER_TOKEN, workspace: 'workspace', passHash: hashPassword(PASS) }] } });
  fs.writeFileSync(path.join(root, 'REVISION'), `${SHA('a')}\n2026-12-15\n`);
  const app = path.join(root, 'workspace', 'apps', 'probe'); fs.mkdirSync(app, { recursive: true });
  fs.writeFileSync(path.join(app, 'index.html'), PROBE); fs.writeFileSync(path.join(app, 'meta.json'), '{"title":"probe"}');
  const web = startWeb(root); await waitReady(port);
  const proxy = await startShapeProxy(port);
  // A deploy, as test/cache-first-e2e.test.mjs makes it: the new REVISION, read by the node within HEAD_TTL_MS.
  const deploy = async (c) => { fs.writeFileSync(path.join(root, 'REVISION'), `${SHA(c)}\n2026-12-15\n`); await new Promise((r) => setTimeout(r, HEAD_TTL_MS + 500)); };
  return { root, web, proxy, url: `http://127.0.0.1:${proxy.port}/`, deploy };
}
let browser; const N = {};
before(async () => {
  if (skip) return;
  N.on = await node({});                                            // the shipped defaults: P1 and P2 on
  N.off = await node({ boot_last_app_first: false });               // P1 on, P2 off
  N.p2only = await node({ ...P1_OFF });                             // P1 off, P2 on (case e: P2 alone)
  N.none = await node({ ...P1_OFF, boot_last_app_first: false });   // both off: today before P1
  N.noauto = await node({ auto_update: false });                    // P1 and P2 on, the automatic update off (ADR 0068)
  browser = await chromium.launch();
});
after(async () => { if (browser) await browser.close(); for (const n of Object.values(N)) { await n.proxy.close(); await stopWeb(n.web); rmTemp(n.root); } });

// The session is put in by warm(), not by an init script, so a case can replace it (a refused session) or end it (sign-out).
const context = () => browser.newContext({ viewport: { width: 820, height: 1180 } });
const appFrame = (p) => p.frames().find((f) => f !== p.mainFrame() && (f.url().includes('/app/owner/probe/') || f.url() === 'about:srcdoc')) || null;
const appShown = async (p) => {
  const up = await p.evaluate(() => typeof frameSlug === 'function' && frameSlug() === 'probe' && $('#frame').style.display === 'flex').catch(() => false);
  const f = up && appFrame(p); return !!(f && await f.evaluate(() => !!document.querySelector('#b')).catch(() => false));
};
// A first load on a fast link with Settings → open last app on: the probe app opened and kept on the device.
// The page stays open (goHome'd): Playwright's WebKit may give a restarted worker an empty view of its caches.
async function warm(n, ctx) {
  n.proxy.rule = () => 0;
  const p = await ctx.newPage();
  // The session goes in from a plain page of the origin first: a reload of the shell can leave WebKit's page uncontrolled.
  await p.goto(n.url + 'manifest.webmanifest'); await p.evaluate((t) => localStorage.setItem('pa_session', t), OWNER_TOKEN);
  await p.goto(n.url);
  await p.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok') && document.querySelector('#dApps .dapp'), null, { timeout: 30000 });
  await p.waitForFunction(() => navigator.serviceWorker.controller && PASW.status().bundle === 'ok', null, { timeout: 30000 })
    .catch(async (e) => { throw new Error(e.message + ' ' + JSON.stringify(await p.evaluate(() => ({ ctl: !!navigator.serviceWorker.controller, st: PASW.status() })).catch(() => null))); });
  await p.evaluate(() => { localStorage.setItem('pa_lastapp_on', '1'); openApp('owner', 'probe', 'probe'); });
  for (let i = 0; i < 200 && !(await appShown(p)); i++) await p.waitForTimeout(50);
  let kept = false;
  for (let i = 0; i < 150 && !kept; i++) { kept = await p.evaluate(async () => !!(await caches.match('/app/owner/probe/', { ignoreVary: true }))); if (!kept) await p.waitForTimeout(200); }
  assert.ok(kept, 'the app page is kept on the device');
  await p.evaluate(() => { goHome(); localStorage.removeItem('pa_last_app_run'); });
  await p.waitForTimeout(500);
  return p;
}
// A launch: → {appMs, dotMs, t0} (ms from the start of the load; null = not by capMs).
async function launch(n, ctx, capMs) {
  const p = await ctx.newPage(), t0 = Date.now(), out = { appMs: null, dotMs: null, t0, p };
  p.goto(n.url, { waitUntil: 'commit', timeout: capMs }).catch(() => { /* a stuck load is what some cases measure */ });
  while (Date.now() - t0 < capMs && out.appMs == null) {
    if (out.dotMs == null && await p.evaluate(() => !!document.querySelector('#dot.ok')).catch(() => false)) out.dotMs = Date.now() - t0;
    if (await appShown(p)) out.appMs = Date.now() - t0; else await p.waitForTimeout(25);
  }
  return out;
}
const log = (what, o) => console.log(`# ${ENG} ${what}: app ${o.appMs} ms, signed-in dot ${o.dotMs} ms`);

for (const [name, n, on] of [['switch on (P1 off)', 'p2only', true], ['CONTROL, both off', 'none', false]]) {
  test(`case e, node unreachable, ${name}: ${on ? 'the last app opens from the device and stays' : 'the app never shows (today\'s bug)'}`, { skip, timeout: 120000 }, async () => {
    const ctx = await context(), w = await warm(N[n], ctx);
    N[n].proxy.rule = () => 'drop';
    const r = await launch(N[n], ctx, 20000); log(`case e ${name}`, r);
    if (on) {
      assert.ok(r.appMs != null && r.appMs < 5000, `the app is on screen (${r.appMs} ms)`);
      await r.p.waitForTimeout(16000);   // past LAST_APP_SPEAK_MS: the watchdog must not take it Home
      assert.equal(await appShown(r.p), true, 'still open: it spoke, so it is not sent Home');
    } else assert.equal(r.appMs, null, 'not shown by 20 s: the case P2 fixes');
    N[n].proxy.rule = () => 0; await w.close(); await ctx.close();
  });
}

for (const [name, n, on] of [['switch on', 'on', true], ['CONTROL, switch off', 'off', false]]) {
  test(`loaders +3 s each, ${name}: ${on ? 'the app is up before the ping answers, and its read waits for the sign-in' : 'the app comes after the loaders'}`, { skip, timeout: 120000 }, async () => {
    const ctx = await context(), w = await warm(N[n], ctx);
    const seen = [];
    N[n].proxy.rule = (u) => { seen.push([Date.now(), u]); return LOADERS.test(u) ? LOADER_MS : 0; };
    const r = await launch(N[n], ctx, 30000); log(`loaders +3 s ${name}`, r);
    if (on) {
      assert.ok(r.appMs != null && r.appMs < LOADER_MS, `the app before the first loader answered (${r.appMs} ms)`);
      const f = appFrame(r.p), t = Date.now();
      const got = await f.evaluate(() => PA.req('data', { path: 'probe-p2.json' }));
      const ping = seen.find(([, u]) => u.startsWith('/api/ping')), data = seen.find(([, u]) => u.startsWith('/api/data/'));
      assert.ok(ping && data, 'both reached the node (R14)');
      assert.ok(data[0] >= ping[0] + LOADER_MS - 100, `the app's read reached the node ${data[0] - ping[0]} ms after the ping was asked: after its answer`);
      assert.ok(Date.now() - t < 15000 && got && 'ok' in got, 'and it was answered');
    } else {
      // These reads now run in parallel. Check each gate against its own start.
      for (const path of ['/api/ping', '/api/models']) {
        const request = seen.find(([, u]) => u.startsWith(path));
        assert.ok(request && r.appMs != null && r.t0 + r.appMs >= request[0] + LOADER_MS,
          `app must wait for ${path} (opened at ${r.appMs} ms)`);
      }
    }
    N[n].proxy.rule = () => 0; await w.close(); await ctx.close();
  });
}

for (const [name, n, on] of [['switch on', 'on', true], ['CONTROL, switch off', 'off', false]]) {
  test(`case f, everything hangs, ${name}`, { skip, timeout: 120000 }, async () => {
    const ctx = await context(), w = await warm(N[n], ctx);
    N[n].proxy.rule = () => 'hang';
    const r = await launch(N[n], ctx, 30000); log(`case f ${name}`, r);
    if (on) assert.ok(r.appMs != null && r.appMs < 6000, `the app within the shell limit and a moment (${r.appMs} ms), not after the 10 s read limits`);
    else assert.ok(r.appMs == null || r.appMs > 10000, `today: after the read limits at least (${r.appMs} ms)`);
    N[n].proxy.rule = () => 0; await w.close(); await ctx.close();
  });
}

// The device remembers the app and the account, as after a warm run; then the session is the case's.
const loginShown = (p) => p.waitForFunction(() => document.querySelector('#login[open]') || document.querySelector('#setup[open]'), null, { timeout: 20000 });
const frameUp = (p) => p.evaluate(() => $('#frame').style.display === 'flex' || !!frameSlug());

for (const n of ['on', 'off']) {
  test(`MUST HOLD (${n === 'on' ? 'switch on' : 'CONTROL, switch off'}): a refused session (signed out elsewhere) closes the early app before the sign-in dialog; its read never reaches the node; sign-in opens the last app as before; sign-out opens nothing`, { skip, timeout: 150000 }, async () => {
  const ctx = await context(), w = await warm(N[n], ctx);
  await w.evaluate(() => localStorage.setItem('pa_session', 'revoked-session-token-0000'));
  const seen = [];
  N[n].proxy.rule = (u) => { seen.push(u); return u.startsWith('/api/ping') ? 1500 : 0; };   // time for the early app to load and ask
  const p = await ctx.newPage(); await p.goto(N[n].url, { waitUntil: 'commit' });
  for (let i = 0; i < 60 && !appFrame(p); i++) await p.waitForTimeout(25);
  const f = appFrame(p);
  if (f) f.evaluate(() => { PA.req('data', { path: 'probe-p2.json' }); }).catch(() => { /* the frame may be closed under it: that is the point */ });
  await loginShown(p);
  await p.waitForTimeout(1000);
  assert.equal(await frameUp(p), false, 'no app behind the sign-in dialog');
  assert.ok(!seen.some((u) => u.startsWith('/api/data/')), `no app read reached the node: ${JSON.stringify(seen)}`);
  console.log(`# ${ENG} ${n} refused session: early frame ${f ? 'opened then closed' : 'not opened'}`);
  if (process.env.PA_P2_DEBUG) console.log('# state ' + JSON.stringify(await p.evaluate(() => ({ login: !!document.querySelector('#login[open]'), luser: getComputedStyle($('#luser')).display, lname: $('#lname').style.display, inert: [...document.querySelectorAll('[inert]')].map((e) => e.id || e.tagName), ltok: $('#ltok').style.display, dialogs: [...document.querySelectorAll('dialog[open]')].map((d) => d.id), rect: JSON.stringify($('#luser').getBoundingClientRect()) }))));
  await p.fill('#luser', 'owner'); await p.fill('#lpin', PASS); await p.click('#loginBtn');
  await p.waitForFunction(() => document.querySelector('#dot.ok'), null, { timeout: 20000 });
  for (let i = 0; i < 200 && !(await appShown(p)); i++) await p.waitForTimeout(50);
  assert.equal(await appShown(p), true, 'after sign-in the last app opens, as before');
  N[n].proxy.rule = (u) => { seen.push('after-signout ' + u); return 0; };
  await p.evaluate(() => logout()).catch(() => { /* the page reloads under it */ });
  await loginShown(p); await p.waitForTimeout(1500);
  assert.equal(await frameUp(p), false, 'signed out: no app opens');
  assert.ok(!seen.some((u) => u.startsWith('after-signout /app/owner/')), `and no app page is asked for: ${JSON.stringify(seen.filter((u) => u.startsWith('after-signout /app/')))}`);
  N[n].proxy.rule = () => 0; await w.close(); await ctx.close();
});
}

test('MUST HOLD: a signed-out boot and a first run open nothing, though the device remembers the last app', { skip, timeout: 120000 }, async () => {
  const ctx = await context(), w = await warm(N.on, ctx);
  const memory = await w.evaluate(() => Object.fromEntries(['pa_lastapp_on', 'pa_last_app', 'pa_uid', 'pa_apps'].map((k) => [k, localStorage.getItem(k)])));
  await w.close(); await ctx.close();
  for (const first of [false, true]) {
    // A browser that kept the memory but has no session. The first run (the node needs its owner) is the node's answer to
    // /api/setup-status, given here by a route on a context with no worker (a worker would answer past the route).
    const c = await browser.newContext({ viewport: { width: 820, height: 1180 }, serviceWorkers: first ? 'block' : 'allow' });
    await c.addInitScript((m) => { try { for (const [k, v] of Object.entries(m)) if (v != null) localStorage.setItem(k, v); } catch { /* app frame */ } }, memory);
    if (first) await c.route('**/api/setup-status', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"needsSetup":true}' }));
    const seen = []; N.on.proxy.rule = (u) => { seen.push(u); return 0; };
    const p = await c.newPage(); await p.goto(N.on.url);
    await loginShown(p); await p.waitForTimeout(1500);
    assert.equal(await p.evaluate((f) => !!document.querySelector(f ? '#setup[open]' : '#login[open]'), first), true, first ? 'the setup dialog' : 'the sign-in dialog');
    assert.equal(await frameUp(p), false, 'no app opened');
    assert.ok(!seen.some((u) => u.startsWith('/app/owner/') || u.startsWith('/api/data/')), `no app page or data asked for (the /app/-/signout of ADR 0037 is not one): ${JSON.stringify(seen)}`);
    await c.close();
  }
  N.on.proxy.rule = () => 0;
});

// Review finding, P2 round 1: after a deploy, with the shell from the device (its node answer hangs), the boot's update
// check found the early app open and idle and reloaded the page under the user, into the same cached build. The answer
// then was the line only (PABootFirst.holds, now removed). ADR 0068 (2026-12-19: the iPad ran old ink code after a deploy)
// replaces it: with offline.auto_update on, the boot check reloads ONCE by itself when nothing was touched since launch
// and nothing is unsaved; the launch's own restore brings the app back. F1 (ADR 0068): the new shell must be in hand
// first (offline.update_ready_ms), so a stuck shell gives no reload at all, only the line (no reload onto the same cached
// build, no loop). The 6 s shell reaches the new build with no tap. CONTROL (offline.auto_update off): the line, no reload.
const footerBuild = (p) => p.evaluate(() => { const m = /\bv\d[^ ]* · (.+)$/.exec(((document.querySelector('#ver-lbl') || {}).textContent || '').trim()); return m ? m[1] : ''; }).catch(() => '');
for (const [name, shell, rev, n] of [['stuck', 'hang', 'b', 'on'], ['slower than the shell limit (6 s)', 6000, 'c', 'on'], ['stuck, CONTROL auto update off', 'hang', 'b', 'noauto'], ['slower than the shell limit (6 s), CONTROL auto update off', 6000, 'c', 'noauto']]) {
  const auto = n === 'on', stuck = shell === 'hang';
  test(`a deploy with the shell ${name}: ${!auto ? 'the line, no reload under the user' : stuck ? 'the new shell never in hand: no reload, the line, no loop' : 'the new build by itself, no tap, the app open'}`, { skip, timeout: 150000 }, async () => {
    const ctx = await context(), w = await warm(N[n], ctx);   // open over the deploy: Playwright's WebKit quirk (test/cache-first-e2e.test.mjs slowDeploy)
    await N[n].deploy(rev);
    N[n].proxy.rule = (u) => (u === '/' || u === '/index.html' ? shell : 0);   // /api/build and the app page answer at once
    const p = await ctx.newPage(), t0 = Date.now(), shells = [];
    p.on('request', (r) => { if (r.isNavigationRequest() && r.frame() === p.mainFrame()) shells.push(Date.now() - t0); });
    p.goto(N[n].url, { waitUntil: 'commit', timeout: 30000 }).catch(() => { /* the stuck shell is the case */ });
    // Past the shell limit, the loaders, the check, the 10 s read limit an update reload waits, and its boot.
    await p.waitForTimeout(auto ? 40000 : 25000);
    const line = await p.evaluate(() => !!document.querySelector('#updBar.on')).catch(() => false), up = await appShown(p), build = await footerBuild(p);
    console.log(`# ${ENG} deploy, shell ${name}: shell loads asked at ${shells.join(', ')} ms; line ${line}; app ${up}; build ${build}`);
    assert.ok(shells.length >= 1, 'the launch was seen (R14: the case ran)');
    assert.equal(up, true, 'the last app is open');
    if (!auto) {
      assert.equal(line, true, 'the newer build is offered by the line (the deploy was seen)');
      assert.equal(shells.length, 1, 'no update reload under the open app');
    } else if (stuck) {
      assert.equal(line, true, 'the newer build is offered by the line');
      assert.equal(shells.length, 1, 'no reload: the new shell was never in hand (F1)');
      const at = shells.length; await p.waitForTimeout(10000);
      assert.equal(shells.length, at, 'no loop');
    } else {
      assert.ok(build.startsWith(rev.repeat(7)), `the new build, no tap (${build})`);
      assert.equal(line, false, 'nothing to tap');
      assert.equal(shells.length, 2, 'one automatic reload');
    }
    N[n].proxy.rule = () => 0; await p.close(); await w.close(); await ctx.close();
  });
}
