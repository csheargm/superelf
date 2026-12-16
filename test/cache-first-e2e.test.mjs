// Cache-first P1 in a REAL browser (ADR 0060): the timed shell race and the read time limits, through a shaping
// proxy, on throwaway nodes with generated data only. PA_E2E_ENGINE=webkit runs it in iPad Safari's engine.
// USER FLOWS:
//  1. A deploy while the link is fast: the first load shows the new shell, and its app page is the new build's.
//  2. A deploy while the link is slower than the limit: the shell of the last build opens from the device at once;
//     the app opened under it is of that SAME build (plan attack 1, never an old shell with a new app page), and the
//     update then moves shell and app to the new build together.
//  3. A read that hangs fails at the read limit with code 'timeout' (never "offline" from a device copy), the
//     request is aborted (no request left running) and a read beside it still answers (R19).
//  4. Offline, the node sends a ping's headers and then stalls its body: the re-check's own deadline still ends it,
//     and the next re-check clears the Offline line (review P1 round 1: the caller's signal must reach the body).
// CONTROLS on a node with the switch off (offline.shell_timeout_ms = read_timeout_ms = 0): the slow shell is waited
// for and the hung read is still pending, as today. These are the cases that FAIL on origin/main.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';
import { startShapeProxy } from './helpers-shape-proxy.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { HEAD_TTL_MS, BUILD_MARKER } from '../lib/buildid.mjs';
import { CACHE_FIRST_DEFAULTS } from '../lib/offline.mjs';

const SHA = (c) => c.repeat(7).padEnd(40, '0');
const SHELL_SLOW_MS = 6000;   // slower than the shipped 2000 ms shell limit, inside the 10000 ms read limit
const PROBE = `<!doctype html><html><head><meta charset="utf-8"></head><body><p id="b">${BUILD_MARKER}</p><script>document.title='probe'</script></body></html>`;
// A node on a throwaway root with the build-probe app (its page prints the build it was made by), behind a proxy.
async function node(offline) {
  const port = await freePort(), root = mkWebRoot({ port, extraConfig: { offline: { apps: ['probe'], bible_prefetch: false, ...offline } } });
  fs.writeFileSync(path.join(root, 'REVISION'), `${SHA('a')}\n2026-12-15\n`);
  const app = path.join(root, 'workspace', 'apps', 'probe'); fs.mkdirSync(app, { recursive: true });
  fs.writeFileSync(path.join(app, 'index.html'), PROBE); fs.writeFileSync(path.join(app, 'meta.json'), '{"title":"probe"}');
  const web = startWeb(root); await waitReady(port);
  const proxy = await startShapeProxy(port);
  // A deploy: the new REVISION, and the probe page rebuilt (the node caches a built app page by its file's stamp;
  // a real deploy restarts the node, which empties that cache).
  const deploy = (c) => { fs.writeFileSync(path.join(root, 'REVISION'), `${SHA(c)}\n2026-12-15\n`); const t = Date.now() / 1000 + 1; fs.utimesSync(path.join(app, 'index.html'), t, t); };
  return { root, web, proxy, url: `http://127.0.0.1:${proxy.port}/`, deploy };
}
let browser, ON, OFF, FAST;
before(async () => {
  if (skip) return;
  ON = await node({});   // the shipped defaults: the switch on
  OFF = await node({ shell_timeout_ms: 0, read_timeout_ms: 0, persist_storage: false });
  FAST = await node({ shell_timeout_ms: 500, read_timeout_ms: 1500 });   // short limits, so the read case runs in seconds
  browser = await chromium.launch();
});
after(async () => { if (browser) await browser.close(); for (const n of [ON, OFF, FAST]) if (n) { await n.proxy.close(); await stopWeb(n.web); rmTemp(n.root); } });

async function context() {
  const ctx = await browser.newContext({ viewport: { width: 820, height: 1180 } });
  await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed app frame has no storage */ } }, OWNER_TOKEN);
  return ctx;
}
const footerBuild = (p) => p.evaluate(() => { const m = /\bv\d[^ ]* · (.+)$/.exec(((document.querySelector('#ver-lbl') || {}).textContent || '').trim()); return m ? m[1] : ''; }).catch(() => '');
const probeFrame = (p) => p.frames().find((f) => f !== p.mainFrame() && (f.url().includes('/app/owner/probe/') || f.url() === 'about:srcdoc')) || null;
const appBuild = async (p) => { const f = probeFrame(p); return f ? f.evaluate(() => (document.querySelector('#b') || {}).textContent || '').catch(() => '') : ''; };
// A first load on a fast link: signed in, the worker in control, the build handed over, the limits handed to it.
async function warm(n, ctx) {
  n.proxy.rule = () => 0;
  const p = await ctx.newPage();
  await p.goto(n.url);
  await p.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'), null, { timeout: 30000 });
  await p.waitForFunction(() => navigator.serviceWorker.controller && PASW.status().bundle === 'ok', null, { timeout: 30000 });
  await p.evaluate(() => openApp('owner', 'probe', 'probe'));
  for (let i = 0; i < 200 && !(await appBuild(p)); i++) await p.waitForTimeout(50);
  // The prefetch keeps the app page of this build on the device (offline.apps), as it does the Journal's.
  let kept = false;
  for (let i = 0; i < 150 && !kept; i++) { kept = await p.evaluate(async () => !!(await caches.match('/app/owner/probe/', { ignoreVary: true }))); if (!kept) await p.waitForTimeout(200); }
  assert.ok(kept, 'the prefetch kept the app page on the device');
  await p.waitForTimeout(500);   // the config's hand-over to the worker settles
  return p;
}
const waitBuild = async (n, c) => { n.deploy(c); await new Promise((r) => setTimeout(r, HEAD_TTL_MS + 500)); };   // the node reads REVISION at most every HEAD_TTL_MS

test('a deploy on a fast link: the first load shows the new shell, and the app under it is the new build', { skip, timeout: 120000 }, async () => {
  const ctx = await context(), p = await warm(ON, ctx);
  assert.match(await footerBuild(p), /^aaaaaaa/, 'build A to begin with');
  assert.match(await appBuild(p), /^aaaaaaa/);
  await p.close();
  await waitBuild(ON, 'b');
  const q = await ctx.newPage(); await q.goto(ON.url);
  await q.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'), null, { timeout: 30000 });
  assert.match(await footerBuild(q), /^bbbbbbb/, 'the new shell on the FIRST load after the deploy (the node answered within the limit)');
  await q.evaluate(() => openApp('owner', 'probe', 'probe'));
  for (let i = 0; i < 200 && !(await appBuild(q)); i++) await q.waitForTimeout(50);
  assert.match(await appBuild(q), /^bbbbbbb/, 'and the app page of the same build');
  await ctx.close();
});

// The deploy flow on a link where the shell takes SHELL_SLOW_MS: → {shellMs, pairs} (every footer/app build pair seen).
// The first page stays open over the deploy: Playwright's WebKit (an ephemeral profile) gives a worker that restarts
// an EMPTY view of its caches (watched on the Mac mini 2026-12-15; a page sees them), so with no client left the case
// would test that quirk, not this code. The restart path itself is pinned in test/cache-first-sw.test.mjs.
async function slowDeploy(n, ctx, next) {
  const first = await warm(n, ctx);
  await waitBuild(n, next);
  n.proxy.rule = (u) => (u === '/' || u === '/index.html' ? SHELL_SLOW_MS : 0);
  const p = await ctx.newPage(), t0 = Date.now(), pairs = [];
  await p.goto(n.url, { waitUntil: 'commit', timeout: 30000 });
  let shellMs = null;
  for (let i = 0; i < 300 && shellMs == null; i++) { if (await footerBuild(p)) shellMs = Date.now() - t0; else await p.waitForTimeout(50); }
  await first.close();
  await p.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'), null, { timeout: 30000 }).catch(() => null);
  await p.evaluate(() => openApp('owner', 'probe', 'probe')).catch(() => null);
  // Watch until shell and app both show the new build, tapping the update line if the app was busy.
  const end = Date.now() + 45000;
  let tapped = false;
  while (Date.now() < end) {
    const f = await footerBuild(p), a = await appBuild(p);
    if (f && a) pairs.push([f.slice(0, 7), a.slice(0, 7)]);
    if (f.startsWith(next.repeat(7)) && a.startsWith(next.repeat(7))) break;
    if (f && !a) await p.evaluate(() => { if (typeof frameSlug === 'function' && frameSlug() !== 'probe') openApp('owner', 'probe', 'probe'); }).catch(() => null);
    // One tap, as a person taps: each tap is a reload, and a reload every 150 ms never lets the slow shell arrive.
    if (!tapped) tapped = await p.evaluate(() => { const b = document.querySelector('#updBar.on'); if (b) b.click(); return !!b; }).catch(() => false);
    await p.waitForTimeout(150);
  }
  return { shellMs, pairs };
}

test('ATTACK 1: a deploy on a link slower than the limit opens the last shell at once, never with a newer app page, then both move on', { skip, timeout: 150000 }, async () => {
  const ctx = await context();
  const { shellMs, pairs } = await slowDeploy(ON, ctx, 'c');
  console.log(`# ${process.env.PA_E2E_ENGINE || 'chromium'} switch on: shell shown at ${shellMs} ms (shell answer held ${SHELL_SLOW_MS} ms); pairs ${JSON.stringify([...new Set(pairs.map(String))])}`);
  assert.ok(shellMs != null && shellMs < CACHE_FIRST_DEFAULTS.shell_timeout_ms + 2000, `the device's shell within the limit (${shellMs} ms), not after the ${SHELL_SLOW_MS} ms node`);
  assert.ok(pairs.length > 0, 'shell and app were seen together (R14: no vacuous pass)');
  for (const [f, a] of pairs) assert.equal(a, f, `never an old shell with a newer app page: shell ${f}, app ${a}`);
  assert.deepEqual(pairs.at(-1), ['ccccccc', 'ccccccc'], 'and the update moved both to the new build');
  await ctx.close();
});

test('ATTACK 1, stuck shell: the shell never answers but app pages do; the old shell runs only old app pages, and reloads once, not in a loop', { skip, timeout: 150000 }, async () => {
  const ctx = await context();
  const first = await warm(ON, ctx);   // open over the deploy: see slowDeploy
  await waitBuild(ON, 'd');
  ON.proxy.rule = (u) => (u === '/' || u === '/index.html' ? 'hang' : 0);   // /api/build and the app pages still answer, from build D
  const p = await ctx.newPage(), t0 = Date.now(), navs = [], pairs = [];
  p.on('framenavigated', (fr) => { if (fr === p.mainFrame()) navs.push(Date.now() - t0); });
  await p.goto(ON.url, { waitUntil: 'commit', timeout: 30000 });
  await p.waitForFunction(() => !!document.querySelector('#ver-lbl'), null, { timeout: 30000 }); await first.close();
  // The update check reloads once (that load waits up to the read limit, then the cache answers again), then shows its line.
  await p.waitForFunction(() => document.querySelector('#updBar.on'), null, { timeout: 40000 });
  await p.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'), null, { timeout: 30000 });
  await p.evaluate(() => openApp('owner', 'probe', 'probe'));
  for (let i = 0; i < 100 && pairs.length < 5; i++) { const f = await footerBuild(p), a = await appBuild(p); if (f && a) pairs.push([f.slice(0, 7), a.slice(0, 7)]); await p.waitForTimeout(100); }
  const navsAtEnd = navs.length; await p.waitForTimeout(12000);
  console.log(`# ${process.env.PA_E2E_ENGINE || 'chromium'} stuck shell: navigations at ${navs.join(', ')} ms; pairs ${JSON.stringify([...new Set(pairs.map(String))])}`);
  assert.ok(pairs.length > 0, 'shell and app were seen together (R14)');
  for (const [f, a] of pairs) { assert.equal(a, f, 'the last build\'s shell runs the last build\'s app page'); assert.notEqual(f, 'ddddddd', 'though the node serves build D'); }
  assert.equal(navs.length, navsAtEnd, 'no more reloads once the line shows: no loop');
  assert.ok(navs.length <= 4, `at most the first load and one update reload (${navs.length} navigation events)`);
  ON.proxy.rule = () => 0;
  await ctx.close();
});

test('CONTROL, switch off: the same slow shell is waited for (today\'s network-first)', { skip, timeout: 150000 }, async () => {
  const ctx = await context();
  const { shellMs, pairs } = await slowDeploy(OFF, ctx, 'c');
  console.log(`# ${process.env.PA_E2E_ENGINE || 'chromium'} switch off: shell shown at ${shellMs} ms`);
  assert.ok(shellMs >= SHELL_SLOW_MS - 200, `waited for the node (${shellMs} ms)`);
  for (const [f, a] of pairs) assert.equal(a, f);
  await ctx.close();
});

// A read the node never answers, asked through the app's broker (the Journal's own path: PA.req → relay → api()).
async function hungRead(n, ctx, waitMs) {
  const p = await warm(n, ctx);
  const f = probeFrame(p);
  await f.evaluate(() => PA.req('save-data', { path: 'probe.json', data: '{"v":1}' }));
  assert.equal((await f.evaluate(() => PA.req('data', { path: 'probe.json' }))).ok, true, 'read once while the link is fast (a device copy may exist)');
  n.proxy.rule = (u) => (u.startsWith('/api/data/') ? 'hang' : 0);
  const hung = f.evaluate(async (ms) => {
    const t0 = Date.now();
    const r = PA.req('data', { path: 'probe.json' }).then((x) => ({ ...x, ms: Date.now() - t0 }));
    return Promise.race([r, new Promise((ok) => setTimeout(() => ok('pending'), ms))]);
  }, waitMs);
  await p.waitForTimeout(200);
  const beside = await p.evaluate(async () => { const t0 = Date.now(); const r = await api('/api/ping'); return { ok: r.ok, ms: Date.now() - t0 }; });   // the shell's own read, while the other hangs
  const out = { r: await hung, beside };
  await new Promise((r) => setTimeout(r, 300));
  return { out, closed: n.proxy.log.closed.filter((k) => k.includes('/api/data/')), p };
}

test('a hung read fails at the read limit with code timeout, is aborted, and holds nothing behind it', { skip, timeout: 90000 }, async () => {
  const ctx = await context();
  const { out, closed } = await hungRead(FAST, ctx, 6000);
  assert.notEqual(out.r, 'pending', 'it ended');
  assert.equal(out.r.ok, false); assert.equal(out.r.code, 'timeout', 'a failure the app shows, never the device copy passed off as the node\'s');
  assert.match(out.r.error, /读取超时 · Read timed out/);
  assert.ok(out.r.ms >= 1400 && out.r.ms < 4000, `at the 1500 ms limit (${out.r.ms} ms), well before the app's own 20 s`);
  assert.equal(out.beside.ok, true, `a read beside it answered (${out.beside.ms} ms)`);
  assert.ok(closed.length >= 1, 'the browser closed the hung request: none left running');
  await ctx.close();
});

test('CONTROL, switch off: the same hung read is still pending', { skip, timeout: 90000 }, async () => {
  const ctx = await context();
  const { out } = await hungRead(OFF, ctx, 3000);
  assert.equal(out.r, 'pending', 'no limit: today\'s behaviour');
  assert.equal(out.beside.ok, true);
  await ctx.close();
});

// The offline re-check (web/index.html recheckWhileOffline): its deadline (OFF_RECHECK_DEADLINE_MS) must cut a ping whose body stalls after
// the headers, in both switch states; on origin/main's P1 commit the deadline was unwired at the headers and it hung.
for (const [name, pick] of [['switch on', () => FAST], ['CONTROL, switch off', () => OFF]]) {
  test(`${name}: offline, a ping body that stalls after its headers ends at the re-check deadline; the next re-check clears Offline`, { skip, timeout: 90000 }, async () => {
    const n = pick(), ctx = await context(), p = await warm(n, ctx);
    await p.evaluate(() => PAOffline.noteNet(false));
    assert.equal(await p.evaluate(() => PAOffline.offline()), true, 'the shell is offline');
    n.proxy.rule = (u) => (u.startsWith('/api/ping') ? 'stall-body' : 0);
    const out = await p.evaluate(async () => { const t0 = Date.now(); const r = recheckWhileOffline().then(() => Date.now() - t0); return Promise.race([r, new Promise((ok) => setTimeout(() => ok('pending'), 12000))]); });
    assert.notEqual(out, 'pending', 'the re-check ended (not held by the stalled body)');
    const dl = await p.evaluate(() => OFF_RECHECK_DEADLINE_MS);
    assert.ok(out >= dl - 500 && out < dl + 2000, `at the ${dl} ms re-check deadline (${out} ms)`);
    assert.equal(await p.evaluate(() => PAOffline.offline()), true, 'a cut body never clears Offline');
    n.proxy.rule = () => 0;
    await p.evaluate(() => recheckWhileOffline());
    assert.equal(await p.evaluate(() => PAOffline.offline()), false, 'the next re-check ran (not blocked by _offChecking) and cleared Offline');
    await ctx.close();
  });
}
