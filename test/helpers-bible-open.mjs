// The rig of test/bible-open-device-e2e.test.mjs and test/bible-open-reader-e2e.test.mjs (R3: one rig, two files; R4: split
// at 300 lines): a throwaway node with generated notes only, behind the shaping proxy (test/helpers-shape-proxy.mjs), two
// generated accounts, the frame probe, the warm-up and a cold launch. A test file calls useRig() once at its top.
import { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';
import { startShapeProxy } from './helpers-shape-proxy.mjs';
import { rmTemp } from './helpers-tmp.mjs';
export { skip };

export const ENG = process.env.PA_E2E_ENGINE || 'chromium';
export const OTHER_TOKEN = 'test-other-token-bible-open-0123';   // a second, generated account on the throwaway node
export const MARK = 'BIBLE-OPEN-MARK-4508';
export const ROM = 44;   // Romans (bookIdx); its files are notes/45-<c>.json
export const DELAYS = [300, 1500];   // the plan's slow node: every answer held this long

// The throwaway node, its proxy and the browser, filled by useRig()'s before hook (one per test file).
export const N = {};
let browser = null;
export function useRig() { before(async () => {
  if (skip) return;
  const port = await freePort(), root = mkWebRoot({ port, extraConfig: { offline: { sync_ms: 150, bible_prefetch: false },
    users: [{ id: 'owner', name: 'Owner', role: 'owner', token: OWNER_TOKEN, workspace: 'workspace' },
      { id: 'other', name: 'Other', role: 'member', token: OTHER_TOKEN, workspace: 'ws-other', status: 'active' }] } });
  fs.symlinkSync(path.join(ROOT, 'bible-data'), path.join(root, 'bible-data'));
  for (const ws of ['workspace', 'ws-other']) {
    const app = path.join(root, ws, 'apps', 'bible'); fs.mkdirSync(app, { recursive: true });
    for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'workspace', 'apps', 'bible', f), path.join(app, f));
  }
  const d = path.join(root, 'workspace', 'data', 'bible'); fs.mkdirSync(path.join(d, 'notes'), { recursive: true });
  const file = (c) => path.join(d, 'notes', `45-${c}.json`);
  const reading = (c, at) => fs.writeFileSync(path.join(d, 'reading.json'), JSON.stringify({ v: 1, last: { b: ROM, c, at }, history: [{ b: ROM, c, at }] }));
  const reset = () => {
    for (const c of [8, 12]) if (fs.existsSync(file(c))) fs.renameSync(file(c), path.join(root, `old-${c}-${Date.now()}.json`));
    fs.writeFileSync(file(8), JSON.stringify({ notes: { v28: MARK }, draws: {}, chat: {} }));
    reading(8, Date.now() - 600000);
  };
  const web = startWeb(root); await waitReady(port);
  const proxy = await startShapeProxy(port);
  const disk = (c) => (fs.existsSync(file(c)) ? fs.readFileSync(file(c), 'utf8') : '');
  const inkN = (c) => { const t = disk(c), j = t ? JSON.parse(t) : null; return j && j.ink ? Object.values(j.ink).reduce((n, g) => n + (Array.isArray(g) ? g.length : 1), 0) : 0; };
  Object.assign(N, { root, web, proxy, url: `http://127.0.0.1:${proxy.port}/`, reset, reading, disk, inkN });
  browser = await chromium.launch();
});
after(async () => { if (browser) await browser.close(); if (N.proxy) { await N.proxy.close(); await stopWeb(N.web); rmTemp(N.root); } }); }

// In every app frame, from its first node: each moment a VISIBLE Loading line is in the page, when the verses first show,
// and the chapters drawn in order ([VERSES_AT, time]).
export function probe() {
  if (window === window.top) {   // the shell: is this page under the worker from its start, and when did one take it
    const W = (window.__sw = { start: !!(navigator.serviceWorker && navigator.serviceWorker.controller), changeAt: 0, reqs: [] });
    window.addEventListener('message', (e) => { if (e.data && e.data.pa === 'req' && W.reqs.length < 40) W.reqs.push([e.data.kind, e.data.id, Date.now()]); }, true);
    W.bf = []; const f0 = window.fetch;   // each Bible text fetch the shell makes: [chapter, sent, answered]
    window.fetch = function (u) { const t = Date.now(), p = f0.apply(this, arguments); if (String(u).includes('/api/bible?')) p.then(() => W.bf.push([String(u).replace(/.*book=(\d+)&chapter=(\d+)/, '$1:$2'), t, Date.now()]), () => {}); return p; };
    if (navigator.serviceWorker) navigator.serviceWorker.addEventListener('controllerchange', () => { W.changeAt = Date.now(); });
    return;
  }
  const M = (window.__m = { shown: 0, visMs: 0, versesAt: 0, seq: [], res: [], t0: Date.now() }); let vis = 0;
  window.addEventListener('message', (e) => { if (e.data && e.data.pa === 'res' && M.res.length < 40) M.res.push([e.data.id, Date.now()]); }, true);
  const check = () => {
    let at = ''; try { at = typeof VERSES_AT === 'string' ? VERSES_AT : ''; } catch { at = ''; /* the page's script has not declared it yet */ }   // eslint-disable-line no-undef
    const l = document.getElementById('loading'), now = Date.now(), v = !!document.querySelector('#verses .verse');
    const on = !!(l && l.isConnected && l.textContent.includes('加载中') && !l.hidden && getComputedStyle(l).display !== 'none');
    if (on && !vis) { vis = now; M.shown++; } else if (!on && vis) { M.visMs += now - vis; vis = 0; }
    if (v && !M.versesAt) M.versesAt = now;
    if (v && at && (!M.seq.length || M.seq[M.seq.length - 1][0] !== at)) M.seq.push([at, now]);
  };
  new MutationObserver(check).observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
  const raf = () => { check(); requestAnimationFrame(raf); }; requestAnimationFrame(raf);
}
export const ctxOf = async () => { const c = await browser.newContext({ viewport: { width: 820, height: 1180 }, hasTouch: true }); await c.addInitScript(probe); return c; };
export const frameOf = async (p) => { for (const f of p.frames()) if (f !== p.mainFrame() && await f.evaluate(() => !!document.getElementById('verses')).catch(() => false)) return f; return null; };
export const state = (f) => f.evaluate(() => ({ ...window.__m, at: typeof VERSES_AT === 'string' ? VERSES_AT : '', verses: document.querySelectorAll('#verses .verse').length,   // eslint-disable-line no-undef
  loading: typeof ANN_LOADING === 'boolean' ? ANN_LOADING : null, dots: document.querySelectorAll('#verses .ndot').length, ink: typeof INK === 'object' ? INK.groups().length : -1 })).catch(() => null);   // eslint-disable-line no-undef
export async function until(p, pred, ms, what) {
  const t0 = Date.now();
  for (;;) { const f = await frameOf(p), s = f && await state(f); if (s && pred(s)) return { s, f }; if (Date.now() - t0 > ms) throw new Error(`${what}: not by ${ms} ms (last ${JSON.stringify(s)})`); await p.waitForTimeout(25); }
}
// A Pencil stroke across the k-th verse's English line; → whether the ink layer took it (as test/bible-first-e2e.test.mjs).
export const stroke = (f, k = 0) => f.evaluate(async (i) => {
  const before = INK.groups().length;   // eslint-disable-line no-undef
  const v = document.querySelectorAll('#verses .verse .ven')[i], r = v.getBoundingClientRect(), y = r.top + r.height / 2;
  const ev = (t, x) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'pen', pointerId: 60 + i, clientX: x, clientY: y, pressure: 0.6, buttons: t === 'pointerup' ? 0 : 1 });
  v.dispatchEvent(ev('pointerdown', r.left + 4)); for (const x of [0.2, 0.3, 0.4]) { await new Promise((ok) => setTimeout(ok, 8)); v.dispatchEvent(ev('pointermove', r.left + r.width * x)); }
  v.dispatchEvent(ev('pointerup', r.left + r.width * 0.4)); await new Promise((ok) => setTimeout(ok, 30));
  return INK.groups().length > before; }, k);   // eslint-disable-line no-undef
export const settle = async (pred, what) => { for (let i = 0; i < 100 && !pred(); i++) await new Promise((r) => setTimeout(r, 100)); assert.ok(pred(), what); };
export const go = (f, c) => f.evaluate((x) => { goChapter(44, x); }, c);   // eslint-disable-line no-undef
export const placeOf = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('pa_bible_place') || 'null'));
// The reader scrolls the chapter (past RH_SCROLL_PX): reading history records it, and the Bible mirrors that record as
// this device's place (kind 'bible-place'). → the place, once the shell has it.
export async function markRead(p, f, c) {
  await f.evaluate(() => { document.getElementById('verses').scrollTop += 200; });
  for (let i = 0; i < 100; i++) { const pl = await placeOf(p); if (pl && pl.book === 45 && pl.chapter === c) return pl; await p.waitForTimeout(50); }
  throw new Error(`Romans ${c} never became this device's place (${JSON.stringify(await placeOf(p))})`);
}
export const READING = /^\/api\/data\/data\/bible\/reading\.json/;
// The app view closes and the crash mark goes, so the next launch reopens the Bible by itself (web/last-app.js).
export async function leave(p) { await p.evaluate(() => { goHome(); localStorage.removeItem('pa_last_app_run'); }).catch(() => {}); await p.waitForTimeout(300); await p.close(); }   // eslint-disable-line no-undef

// Fast link: the shell signs in, the Bible opens on Romans 8 (reading.json), one stroke is saved; after a relaunch Romans 9
// and 12 are read once so the worker holds them; back to Romans 8, the place this device remembers.
export async function warm(ctx) {
  N.reset(); N.proxy.rule = () => 0;
  const p = await ctx.newPage(); await p.goto(N.url);
  await p.evaluate((t) => { localStorage.setItem('pa_session', t); localStorage.setItem('pa_lastapp_on', '1'); }, OWNER_TOKEN); await p.reload();
  await p.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'), null, { timeout: 30000 });
  await p.evaluate(() => openApp('owner', 'bible', 'bible'));   // eslint-disable-line no-undef
  const { f } = await until(p, (s) => s.at === '44.8' && s.loading === false && s.dots >= 1, 30000, 'warm open on Romans 8');
  assert.equal(await stroke(f, 0), true, 'CONTROL: the pen writes once the notes are in');
  await settle(() => N.inkN(8) === 1, 'CONTROL: the warm stroke is on the node');
  await p.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 }).catch(() => null);
  await p.waitForTimeout(1500);   // the bundle hand-off and the cache writes settle
  await leave(p);
  // WebKit on the test machine: the FIRST launch after this page closes often took ~1 s more and its worker missed the
  // Bible cache (origin/main and this branch alike: A/B, 2 runs each). One relaunch reads the chapters into the cache,
  // so the cases measure the cached path they are about; the effect itself is reported, not hidden (docs/TODO.md).
  const q = await ctx.newPage(); await q.goto(N.url);
  const r = await until(q, (s) => s.verses > 5 && s.loading === false, 30000, 'warm relaunch');
  for (const c of [9, 12, 8]) { await go(r.f, c); await until(q, (s) => s.at === `44.${c}` && s.loading === false, 30000, `warm Romans ${c}`); }
  const pl = await markRead(q, r.f, 8);   // Romans 8 READ last: this device's place, and the same record in reading.json
  await settle(() => { const j = JSON.parse(fs.readFileSync(path.join(N.root, 'workspace', 'data', 'bible', 'reading.json'), 'utf8')).last; return j.c === 8 && j.at === pl.at; }, 'CONTROL: reading.json holds the very record the place mirrors');
  await q.waitForTimeout(1000);   // the cache writes settle
  await leave(q);
}
// A cold launch with every node answer held `delay` ms; arrivals: [url, ms] of each request at the proxy.
export async function launch(ctx, delay) {
  const arrivals = []; N.proxy.rule = (u) => { arrivals.push([u, Date.now()]); return delay; };
  const done0 = N.proxy.log.done.length, p = await ctx.newPage(), t0 = Date.now();
  p.goto(N.url).catch(() => { /* a held answer is the case under test */ });
  const doneAt = (re) => (N.proxy.log.done.slice(done0).find((x) => re.test(x.key)) || {}).at || 0;
  return { p, t0, arrivals, pingAt: () => doneAt(/^GET \/api\/ping/), pageAt: () => doneAt(/^GET \/app\/[^/]+\/bible\//), bibleAsks: () => arrivals.filter(([u]) => u.startsWith('/api/bible?')) };
}

// Where a launch's time went (printed, not asserted): the node's arrivals, the frame's broker asks and their answers.
export async function trace(tag, L, f) {
  const sw = await L.p.evaluate(() => window.__sw).catch(() => null), m = await state(f), at = (t) => t - L.t0;
  console.log(`# TRACE ${tag} node ${JSON.stringify(L.arrivals.slice(0, 12).map(([u, t]) => [u.slice(0, 32), at(t)]))}; frame start ${m && at(m.t0)}; asked ${JSON.stringify(sw && sw.reqs.slice(0, 12).map(([k, i, t]) => [k, i, at(t)]))}; answered ${JSON.stringify(m && m.res.slice(0, 12).map(([i, t]) => [i, at(t)]))}; Loading ${m && m.visMs} ms; text fetches ${JSON.stringify(sw && sw.bf.map(([c, a, b]) => [c, at(a), at(b)]))}`);
}

