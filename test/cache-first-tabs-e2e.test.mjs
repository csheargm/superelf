// Cache-first in a REAL browser, the nightly review of 2026-12-16 (ADR 0060): two tabs, and a node whose answer
// starts and then stalls. PA_E2E_ENGINE=webkit runs it in iPad Safari's engine. Throwaway nodes, generated data only.
// USER FLOWS:
//  1. Two tabs across a deploy: tab A opened on a slow link gets the last build's shell from the device; tab B opened
//     after the link is fast gets the new shell from the node. Tab A's app is still of A's build (or the line asking
//     to reopen), never the new build's page: the worker kept the running shell per page, not one for all pages.
//  2. A node that sends the headers of the shell and of the app page at once and then stalls the body: the shell and
//     the app still open from the device within the shell limit (the limit covers the body, not only the headers).
// /api/build hangs in both, so the update check cannot reload tab A to the new build in the middle of the case.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';
import { startShapeProxy } from './helpers-shape-proxy.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { HEAD_TTL_MS, BUILD_MARKER } from '../lib/buildid.mjs';

const ENGINE = process.env.PA_E2E_ENGINE || 'chromium';
const SHELL_MS = 500, READ_MS = 1500;   // short limits, so each case runs in seconds (the shipped ones are 2000 / 10000)
const SHELL_SLOW_MS = 3000;             // slower than SHELL_MS, so the device's shell answers
const SHA = (c) => c.repeat(7).padEnd(40, '0');
const PROBE = `<!doctype html><html><head><meta charset="utf-8"></head><body><p id="b">${BUILD_MARKER}</p></body></html>`;
const STALE_TXT = 'A new version is out';   // web/sw.js STALE_HTML
let browser, N;

before(async () => {
  if (skip) return;
  const port = await freePort(), root = mkWebRoot({ port, extraConfig: { offline: { apps: ['probe'], bible_prefetch: false, shell_timeout_ms: SHELL_MS, read_timeout_ms: READ_MS } } });
  fs.writeFileSync(path.join(root, 'REVISION'), `${SHA('a')}\n2026-12-16\n`);
  const app = path.join(root, 'workspace', 'apps', 'probe'); fs.mkdirSync(app, { recursive: true });
  fs.writeFileSync(path.join(app, 'index.html'), PROBE); fs.writeFileSync(path.join(app, 'meta.json'), '{"title":"probe"}');
  const web = startWeb(root); await waitReady(port);
  const proxy = await startShapeProxy(port);
  const deploy = async (c) => { fs.writeFileSync(path.join(root, 'REVISION'), `${SHA(c)}\n2026-12-16\n`); const t = Date.now() / 1000 + 1; fs.utimesSync(path.join(app, 'index.html'), t, t); await new Promise((r) => setTimeout(r, HEAD_TTL_MS + 500)); };
  N = { root, web, proxy, url: `http://127.0.0.1:${proxy.port}/`, deploy };
  browser = await chromium.launch();
});
after(async () => { if (browser) await browser.close(); if (N) { await N.proxy.close(); await stopWeb(N.web); rmTemp(N.root); } });

async function context() {
  const ctx = await browser.newContext({ viewport: { width: 820, height: 1180 } });
  await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed app frame has no storage */ } }, OWNER_TOKEN);
  return ctx;
}
const footerBuild = (p) => p.evaluate(() => { const m = /\bv\d[^ ]* · (.+)$/.exec(((document.querySelector('#ver-lbl') || {}).textContent || '').trim()); return m ? m[1].slice(0, 7) : ''; }).catch(() => '');
const probeFrame = (p) => p.frames().find((f) => f !== p.mainFrame() && (f.url().includes('/app/owner/probe/') || f.url() === 'about:srcdoc')) || null;
// What the app frame shows: the build its page was made by, 'stale' for the line asking to reopen, '' for nothing yet.
const appShows = async (p) => { const f = probeFrame(p); if (!f) return '';
  return f.evaluate((stale) => { const b = document.querySelector('#b'); if (b) return b.textContent.slice(0, 7); return document.body && document.body.textContent.includes(stale) ? 'stale' : ''; }, STALE_TXT).catch(() => ''); };
const hangBuild = (rest) => (u) => (u.startsWith('/api/build') ? 'hang' : rest(u));
const isShell = (u) => u === '/' || u === '/index.html';
const ready = (p) => p.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'), null, { timeout: 30000 });
async function openProbe(p, ms = 15000) {
  await p.evaluate(() => openApp('owner', 'probe', 'probe'));
  const t0 = Date.now(); let seen = '';
  while (!seen && Date.now() - t0 < ms) { seen = await appShows(p); if (!seen) await p.waitForTimeout(50); }
  return { seen, ms: Date.now() - t0 };
}
// The first load on a fast link: the worker in control, the build handed over, the probe page kept on the device.
async function warm(ctx) {
  N.proxy.rule = hangBuild(() => 0);
  const p = await ctx.newPage(); await p.goto(N.url); await ready(p);
  await p.waitForFunction(() => navigator.serviceWorker.controller && PASW.status().bundle === 'ok', null, { timeout: 30000 });
  assert.ok((await openProbe(p)).seen, 'the app opened once');
  let kept = false;
  for (let i = 0; i < 150 && !kept; i++) { kept = await p.evaluate(async () => !!(await caches.match('/app/owner/probe/', { ignoreVary: true }))); if (!kept) await p.waitForTimeout(200); }
  assert.ok(kept, 'the prefetch kept the app page on the device');
  await p.waitForTimeout(500);   // the limits' hand-over to the worker settles
  return p;   // kept open: Playwright's WebKit gives a restarted worker an empty view of its caches (cache-first-e2e)
}

test('two tabs across a deploy: the tab on the device\'s old shell never runs the new build\'s app page', { skip, timeout: 150000 }, async () => {
  const ctx = await context(), first = await warm(ctx), was = await footerBuild(first);
  await N.deploy(was === 'aaaaaaa' ? 'b' : 'c');
  const next = (was === 'aaaaaaa' ? 'b' : 'c').repeat(7);
  N.proxy.rule = hangBuild((u) => (isShell(u) ? SHELL_SLOW_MS : 0));
  const a = await ctx.newPage(); await a.goto(N.url, { waitUntil: 'commit', timeout: 30000 }); await ready(a);
  assert.equal(await footerBuild(a), was, 'tab A: the old shell, from the device');
  await a.waitForTimeout(SHELL_SLOW_MS + 500);   // the node's late answer for tab A arrived; tab B asks on its own
  N.proxy.rule = hangBuild(() => 0);
  const b = await ctx.newPage(); await b.goto(N.url); await ready(b);
  assert.equal(await footerBuild(b), next, 'tab B: the new shell, from the node');
  const inB = await openProbe(b);
  assert.equal(inB.seen, next, 'tab B runs the new app page');
  const inA = await openProbe(a), shellA = await footerBuild(a);
  console.log(`# ${ENGINE} two tabs: tab A shell ${shellA} app ${inA.seen}; tab B shell ${next} app ${inB.seen}`);
  assert.equal(shellA, was, 'tab A still runs the old shell (no reload happened: the case is not vacuous)');
  assert.ok(inA.seen === was || inA.seen === 'stale', `tab A: its own build's app or the line to reopen, never ${next} (saw '${inA.seen}')`);
  await ctx.close();
});

test('headers at once, body stalled: the shell and the app still open from the device within the shell limit', { skip, timeout: 120000 }, async () => {
  const ctx = await context(), first = await warm(ctx), was = await footerBuild(first);
  N.proxy.rule = hangBuild((u) => (isShell(u) || u.startsWith('/app/owner/probe/') ? 'stall-body' : 0));
  const p = await ctx.newPage(), t0 = Date.now();
  await p.goto(N.url, { waitUntil: 'commit', timeout: 30000 });
  let shellMs = null;
  for (let i = 0; i < 300 && shellMs == null; i++) { if (await footerBuild(p)) shellMs = Date.now() - t0; else await p.waitForTimeout(50); }
  await ready(p).catch(() => null);
  const app = await openProbe(p, 10000);
  console.log(`# ${ENGINE} stalled bodies: shell at ${shellMs} ms, app '${app.seen}' at ${app.ms} ms (limit ${SHELL_MS} ms)`);
  assert.ok(shellMs != null && shellMs < SHELL_MS + 3000, `the device's shell, not a page stuck on the stalled body (${shellMs} ms)`);
  assert.equal(await footerBuild(p), was);
  assert.equal(app.seen, was, 'the app page from the device, not stuck on the stalled body');
  assert.ok(app.ms < SHELL_MS + 3000, `within the limit and some load time (${app.ms} ms)`);
  N.proxy.rule = () => 0;
  await ctx.close();
});
