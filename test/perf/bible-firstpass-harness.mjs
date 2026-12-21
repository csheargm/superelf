// MEASUREMENT HARNESS, not a test (no assertions; not picked up by `node --test test/*.test.mjs`).
// Owner iPad v5.86.0: a heavily inked chapter scrolls in steps on the FIRST pass, smoothly after.
// A throwaway node (test/helpers-web.mjs, never the live node), the shipped Bible, Romans 8 seeded with
// SYNTHETIC dense ink through the app's own pen path (pointer events -> PAInkAnchor -> saveInk -> local-save -> disk).
// Then per engine: cold context (empty IndexedDB), 1180x820 landscape, dpr 2, scroll the chapter top->bottom
// (pass 1), back to top, again (pass 2). Records rAF frame gaps in the Bible frame, long tasks (Chromium), and
// time inside the ink functions (wrapped at definition by an init script).
// Usage:
//   PA_PLAYWRIGHT=/path/playwright/index.mjs node test/perf/bible-firstpass-harness.mjs \
//     --engine chromium|webkit [--throttle 4] [--input touch|wheel] [--idle 0|10000] [--ink on|off] [--trace] [--profile] [--hide-canvas]
//     [--viewport 1180x820|820x1180] [--step 30 --wait 20] [--notes-delay 1200 --early] [--save-ink f.json | --ink-file f.json]
// THE REVIEWER'S HARD CASE (2026-12-20, kept so before/after are measured the same way): ink WRITTEN IN WEBKIT (seed once with
// --engine webkit --save-ink, synthetic only), then each run on a fresh root with --ink-file, --engine webkit --input wheel
// --step 30 --wait 20 --notes-delay 1200 --early, both --viewport 1180x820 and 820x1180; --ink off for the no-ink control.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN, shellAppFrame } from '../helpers-web.mjs';
import { setInkAside, restoreInkAside, startChapter, refuseRemoved } from './harness-util.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); if (i < 0) return d; const v = process.argv[i + 1]; return v && !v.startsWith('--') ? v : true; };
const ENGINE = arg('engine', 'chromium'), THROTTLE = +arg('throttle', ENGINE === 'chromium' ? 4 : 1), INPUT = arg('input', ENGINE === 'chromium' ? 'touch' : 'wheel');
const IDLE = +arg('idle', 0), INK_ON = arg('ink', 'on') !== 'off', TRACE = !!arg('trace', false), PROFILE = !!arg('profile', false), HIDE = !!arg('hide-canvas', false);
const EARLY = !!arg("early", false);
const ROOT_KEEP = arg('root', '');   // reuse a seeded root (skips seeding)
const [VW, VH] = String(arg('viewport', '1180x820')).split('x').map(Number);
const STEP = +arg('step', 25), WAIT = arg('wait', null);   // wheel px per event, ms between events (default: SPEED)
const INK_FILE = arg('ink-file', ''), SAVE_INK = arg('save-ink', '');   // a saved chapter file instead of seeding; where to save the seeded one
const BOOK = 44, CH = 8, FILE = `notes/${BOOK + 1}-${CH}.json`;   // Romans 8, 39 verses
refuseRemoved(process.argv);
const pw = await import(pathToFileURL(process.env.PA_PLAYWRIGHT).href);
const SPEED = 1500;   // px/s scroll speed: a steady reading flick; guessed from the owner's video, not measured

// ── instrumentation, in every frame, from the first script ──
const INSTR = () => {
  const P = window.__perf = { t: {}, n: {}, lt: [], frames: null, loadAt: [] };
  const now = () => performance.now();
  const tm = (k, f) => function () { const a = now(); try { return f.apply(this, arguments); } finally { P.t[k] = (P.t[k] || 0) + now() - a; P.n[k] = (P.n[k] || 0) + 1; } };
  const hook = (name, wrap) => { let v; Object.defineProperty(window, name, { configurable: true, get: () => v, set: (x) => { v = x && !x.__w ? wrap(x) : x; } }); };
  hook('PAInkFrame', (F) => { const o = Object.assign({}, F); for (const k of ['places', 'shiftClusters', 'followEnclosures']) o[k] = tm('frame.' + k, F[k]); o.__w = 1; return o; });
  hook('PAInkPaint', (Pt) => { const o = Object.assign({}, Pt); o.surface = (opts) => { const s = Pt.surface(opts); let b0 = 0;
    return Object.assign({}, s, { begin: function (pl) { b0 = now(); const a = now(); const r = s.begin(pl); P.t['paint.begin'] = (P.t['paint.begin'] || 0) + now() - a; if (window.__hideInk) opts.canvas.style.visibility = 'hidden'; return r; },
      end: function (k) { const r = s.end(k); P.t['paint.draw(begin->end)'] = (P.t['paint.draw(begin->end)'] || 0) + now() - b0; P.n['paint.draw(begin->end)'] = (P.n['paint.draw(begin->end)'] || 0) + 1; const st = s.last(); if (st.full) { P.n["paint.full"] = (P.n["paint.full"] || 0) + 1; (P.fulls || (P.fulls = [])).push([Math.round(b0), Math.round(now() - b0), opts.canvas.width + "x" + opts.canvas.height]); } return r; } }); }; o.__w = 1; return o; });
  hook('PAInkAnchor', (A) => { const o = Object.assign({}, A); o.attach = (opts) => { if (window.__nodraw) opts = Object.assign({}, opts, { ink: Object.assign({}, opts.ink || window.PANote.ink, { drawStroke() {} }) });   // --no-draw: a diagnostic, never a measurement of the app
    const r = A.attach(opts), L0 = r.load, R0 = r.render, F0 = r.reflow;
    return Object.assign(r, { load: (x) => { const t0 = Object.assign({}, P.t), a = now(); const out = L0(x); P.loadAt.push({ at: a, ms: now() - a, fn: Object.fromEntries(Object.entries(P.t).map(([k, v]) => [k, Math.round(v - (t0[k] || 0))]).filter(([, v]) => v > 0)) });
      if (window.__tasks) queueMicrotask(() => { const b = now(); void document.getElementById('verses').offsetHeight; (P.slow || []).push([Math.round(b), Math.round(now() - b), 'layout after the load task (style+layout forced)']); }); P.t['ink.load'] = (P.t['ink.load'] || 0) + now() - a; return out; }, render: tm("ink.render", R0), reflow: tm("ink.reflow", F0) }); }; o.__w = 1; return o; });
  hook('PAVerseMarks', (V) => { const o = Object.assign({}, V); o.attach = (opts) => { const r = V.attach(opts), M0 = r.render; return Object.assign(r, { render: tm("marks.render", M0) }); }; o.__w = 1; return o; });
  for (const k of ['getBoundingClientRect', 'getClientRects']) Range.prototype[k] = tm('range.' + k, Range.prototype[k]);
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) P.lt.push({ s: e.startTime, d: e.duration }); }).observe({ type: 'longtask', buffered: true }); } catch { /* WebKit: no longtask; frame gaps stand in */ }
  // --tasks: every callback (timer, rAF, event listener) over 8 ms, with where it came from: WebKit has no longtask entries.
  if (window.__tasks) { P.slow = []; const W = (kind, fn) => typeof fn !== 'function' ? fn : function () { const a = now(); try { return fn.apply(this, arguments); } finally { const d = now() - a; if (d > 8) P.slow.push([Math.round(a), Math.round(d), kind + ' ' + (fn.name || String(fn).slice(0, 70).replace(/\s+/g, ' '))]); } };
    const st = window.setTimeout; window.setTimeout = function (f, ...r) { return st.call(this, W('timeout', f), ...r); };
    const ra = window.requestAnimationFrame; window.requestAnimationFrame = function (f) { return ra.call(this, W('raf', f)); };
    const ae = EventTarget.prototype.addEventListener, wm = new WeakMap(); EventTarget.prototype.addEventListener = function (t, f, o) { if (typeof f !== 'function') return ae.call(this, t, f, o); let w = wm.get(f); if (!w) wm.set(f, w = W('ev:' + t, f)); return ae.call(this, t, w, o); };
    const re = EventTarget.prototype.removeEventListener; EventTarget.prototype.removeEventListener = function (t, f, o) { return re.call(this, t, (typeof f === 'function' && wm.get(f)) || f, o); };
    const th = Promise.prototype.then; Promise.prototype.then = function (a, b) { return th.call(this, W('then', a), W('catch', b)); }; }
  P.reset = () => { P.t = {}; P.n = {}; P.lt = []; P.pendSeen = P.pendDone = 0; if (P.slow) P.slow = []; };
  P.startFrames = () => { P.ft = []; P.t0 = now(); const f = P.frames = []; let last = now(); const loop = (t) => { if (P.frames !== f) return; f.push(t - last); try { const n = typeof INK !== 'undefined' && INK.pending ? INK.pending() : 0; if (n > 0) P.pendSeen = t; else if (P.pendSeen && !P.pendDone) P.pendDone = t; } catch { /* no INK yet */ } (P.ft || (P.ft = [])).push(t); last = t; requestAnimationFrame(loop); }; requestAnimationFrame(loop); };
  P.stopFrames = () => { const f = P.frames; P.frames = null; return f; };
};

const port = await freePort();
let root = ROOT_KEEP, web, browser, restoreInk = () => {};
const cleanup = async () => { restoreInk(); if (browser) await browser.close().catch(() => {}); if (web) await stopWeb(web); };   // the file first, with no await before it: SIGINT too puts the notes back
process.on('SIGINT', async () => { await cleanup(); process.exit(130); });
try {
  if (!root) {
    root = mkWebRoot({ port });
    fs.symlinkSync(path.join(REPO, 'bible-data'), path.join(root, 'bible-data'));
    const d = path.join(root, 'workspace', 'apps', 'bible'); fs.mkdirSync(d, { recursive: true });
    for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(REPO, 'shared-apps', 'bible', f), path.join(d, f));
    fs.mkdirSync(path.join(root, 'workspace', 'data', 'bible', 'notes'), { recursive: true });
    if (INK_FILE) {   // the chapter file, and Romans 8 as the last read chapter, so the Bible OPENS on it (as the owner's iPad did) and --early works
      fs.copyFileSync(INK_FILE, path.join(root, 'workspace', 'data', 'bible', FILE));
      const last = { b: BOOK, c: CH, at: Date.now() };
      fs.writeFileSync(path.join(root, 'workspace', 'data', 'bible', 'reading.json'), JSON.stringify({ v: 1, last, history: [last] }));
    }
  } else {   // the reused root keeps its config; point it at this run's port
    const c = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8')); c.web_port = port; fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify(c, null, 2));
  }
  web = startWeb(root); await waitReady(port, { timeoutMs: 60000 });
  browser = await pw[ENGINE].launch();
  const annFile = path.join(root, 'workspace', 'data', 'bible', FILE);
  restoreInkAside(annFile);   // a reused root whose last run was killed outright

  async function open({ instr = true } = {}) {
    const ctx = await browser.newContext({ viewport: { width: VW, height: VH }, deviceScaleFactor: 2, hasTouch: true, locale: 'zh-CN' });
    await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* sandboxed frame */ } }, OWNER_TOKEN);
    if (arg('tasks', false)) await ctx.addInitScript(() => { window.__tasks = true; });
    if (arg('no-draw', false)) await ctx.addInitScript(() => { window.__nodraw = true; });
    if (instr) await ctx.addInitScript(INSTR);
    if (HIDE) await ctx.addInitScript(() => { window.__hideInk = true; });
    const page = await ctx.newPage();
    page.on('console', (m) => { if (m.type() === 'error') console.error('[console]', m.text().slice(0, 300)); }); page.on('pageerror', (e) => console.error('[pageerror]', String(e).slice(0, 300)));
    let cdp = null;
    if (ENGINE === 'chromium') { cdp = await ctx.newCDPSession(page); if (THROTTLE > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE }); }
    // The chapter file's read held back ND ms, so the ink arrives while the reader already scrolls (the owner's video).
    const ND = +arg('notes-delay', 0);
    if (arg('log-req', false)) page.on('request', (q) => { if (/\/api\//.test(q.url())) console.error('[req]', q.method(), q.url().slice(0, 140)); });
    // In the page, not page.route: Playwright's WebKit route never saw this read (tried 2026-12-20: neither a function nor a glob matcher fired).
    if (ND && instr) await ctx.addInitScript(([nd, re]) => { const f = window.fetch; window.fetch = function (u) { const s = String(u && u.url || u); const p = f.apply(this, arguments);
      return new RegExp(re).test(s) ? p.then((r) => new Promise((res) => setTimeout(() => res(r), nd))) : p; }; }, [ND, `/notes/${BOOK + 1}-${CH}\\.json`]);
    const t0 = Date.now();
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'), null, { timeout: 60000 });
    await page.evaluate(() => openApp(UID, 'bible', 'bible'));
    await page.waitForSelector('#fr', { timeout: 30000 });
    let frame = null;
    for (let i = 0; i < 400; i++) { try { frame = await shellAppFrame(page); if (await frame.evaluate(() => typeof INK !== 'undefined').catch(() => false)) break; } catch { /* not yet */ } frame = null; await page.waitForTimeout(50); }
    if (!frame) throw new Error('bible frame never loaded');
    await frame.waitForFunction((early) => document.querySelectorAll(".verse").length > 5 && (early || !ANN_LOADING), instr && EARLY, { timeout: 60000 });
    return { ctx, page, frame, cdp, t0 };
  }

  // ── seed: synthetic dense handwriting through the pen path ──
  if (!ROOT_KEEP && !INK_FILE) {
    const { ctx, frame, page } = await open({ instr: false });
    await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: [...new Set(['app-own-bar', 'settings-openAi', ...PATips.registered().map((t) => t.id)])] }));
    await frame.evaluate(([b, c]) => goChapter(b, c), [BOOK, CH]);
    await frame.waitForFunction(() => document.getElementById('end-next') && !ANN_LOADING && document.querySelectorAll('.verse').length > 30, null, { timeout: 30000 });
    const t = Date.now();
    const nv = await frame.evaluate(() => document.querySelectorAll('.verse').length);
    for (let v = 0; v < nv - 3; v++) {   // 36 of 39 verses
      await frame.evaluate((k) => {
        const RED = '#c1121f', BLUE = '#1d4ed8';
        let seed = k * 7919 + 1; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
        const verse = document.querySelectorAll('.verse')[k];
        let pid = 100;
        const strokeAt = (pts) => {
          const ev = (t, x, y, b) => new PointerEvent(t, { pointerType: 'pen', pointerId: pid, isPrimary: true, bubbles: true, cancelable: true, clientX: x, clientY: y, buttons: b, pressure: b ? 0.3 + 0.4 * rnd() : 0 });
          const at = document.elementFromPoint(pts[0][0], pts[0][1]); at.dispatchEvent(ev('pointerdown', pts[0][0], pts[0][1], 1));
          for (const p of pts.slice(1)) window.dispatchEvent(ev('pointermove', p[0], p[1], 1));
          const e = pts[pts.length - 1]; at.dispatchEvent(ev('pointerup', e[0], e[1], 0)); pid++;
        };
        for (const sel of ['.vzh', '.ven']) {
          const line = verse.querySelector(sel); line.scrollIntoView({ block: 'center' });
          const r = line.getBoundingClientRect();
          INK.setPen({ c: (k + (sel === '.ven' ? 1 : 0)) % 2 ? RED : BLUE, w: 2.2, t: 'pen' });
          // three handwritten words above/over the line: 4 small strokes each, ~50 points per stroke
          for (let w = 0; w < 3; w++) {
            const x0 = r.left + 30 + w * Math.min(140, (r.width - 80) / 3), y0 = r.top + 2;
            for (let s = 0; s < 4; s++) {
              const pts = []; const cx = x0 + s * 9, cy = y0 + 4;
              for (let i = 0; i < 50; i++) { const a = i / 49; pts.push([cx + 8 * a + 3 * Math.sin(a * 9 + s), cy + 12 * Math.sin(a * 6.3 + w) * (0.5 + 0.5 * rnd())]); }
              strokeAt(pts);
            }
          }
          // a circle round a word (an enclosure), 120 points
          if (k % 2 === 0) { const cx = r.left + r.width * 0.6, cy = r.top + r.height / 2, pts = [];
            for (let i = 0; i <= 120; i++) { const a = (i / 120) * Math.PI * 2.1; pts.push([cx + 46 * Math.cos(a), cy + 13 * Math.sin(a)]); }
            strokeAt(pts); }
          // an underline under the first part of the line
          if (k % 3 === 1) { const pts = []; for (let i = 0; i <= 60; i++) pts.push([r.left + 10 + i * 4, r.bottom - 2 + Math.sin(i / 3)]); strokeAt(pts); }
          // a highlight across the line (the highlighter tool)
          if (k % 3 === 0 && sel === '.vzh') { INK.setPen({ c: '#ffd60a', w: 14, t: 'highlighter', a: 0.35 });
            const pts = []; for (let i = 0; i <= 40; i++) pts.push([r.left + 12 + i * Math.min(12, (r.width - 30) / 40), r.top + r.height / 2]); strokeAt(pts); }
        }
      }, v);
      await page.waitForTimeout(1600);   // past BURST_MS (1500): the next verse's writing is a new burst, as by hand
    }
    const groups = await frame.evaluate(() => INK.groups().length);
    const pts = await frame.evaluate(() => INK.groups().reduce((a, g) => a + g.strokes.reduce((b, s) => b + s.p.length, 0), 0));
    // the save reached the disk
    let onDisk = 0;
    for (let i = 0; i < 200; i++) { try { const j = JSON.parse(fs.readFileSync(annFile, 'utf8')); onDisk = Object.values(j.ink || {}).reduce((a, x) => a + x.length, 0); } catch { /* not yet */ } if (onDisk === groups) break; await page.waitForTimeout(250); }
    console.log(JSON.stringify({ seed: { engine: ENGINE, verses: nv - 3, groups, points: pts, onDisk, bytes: fs.statSync(annFile).size, seedMs: Date.now() - t } }));
    if (SAVE_INK) fs.copyFileSync(annFile, SAVE_INK);
    await ctx.close();
  }
  if (!INK_ON) restoreInk = setInkAside(annFile);

  // ── measure: a cold context per run ──
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const stats = (frames, lt) => { const f = frames.slice(1); return { frames: f.length, worstMs: Math.round(Math.max(0, ...f)), over33: f.filter((x) => x > 33.4).length, over50: f.filter((x) => x > 50).length, sumOver33Ms: Math.round(sum(f.filter((x) => x > 33.4))), longTasks: lt.length, longTaskMs: Math.round(sum(lt.map((x) => x.d))) }; };
  const { ctx, page, frame, cdp, t0 } = await open();
  const at = await frame.evaluate(() => [bookIdx, chapter]);   // the page's own place, with --early too
  if (startChapter({ at, want: [BOOK, CH], early: EARLY }) === 'go') { await frame.evaluate(([b, c]) => goChapter(b, c), [BOOK, CH]); await frame.waitForFunction(() => document.getElementById('end-next') && !ANN_LOADING, null, { timeout: 30000 }); }
  if (!EARLY) await frame.waitForFunction((n) => !n || INK.groups().length > 0, INK_ON, { timeout: 30000 });
  const startLoading = await frame.evaluate(() => ANN_LOADING);
  const loadInfo = EARLY ? {} : await frame.evaluate(() => ({ groups: INK.groups().length, loads: __perf.loadAt.map((x) => ({ ms: Math.round(x.ms) })), t: Object.fromEntries(Object.entries(__perf.t).map(([k, v]) => [k, Math.round(v)])), n: __perf.n, canvas: (() => { const c = document.querySelector('.pia-ink'); return c && { w: c.width, h: c.height, cssH: c.style.height }; })(), scroll: (() => { const v = document.getElementById('verses'); return { h: v.scrollHeight, ch: v.clientHeight }; })() }));
  console.log(JSON.stringify({ engine: ENGINE, viewport: VW + 'x' + VH, step: STEP, wait: WAIT, throttle: THROTTLE, input: INPUT, idle: IDLE, ink: INK_ON, hideCanvas: HIDE, readyAfterMs: Date.now() - t0, annLoadingAtStart: startLoading, load: loadInfo }));
  if (IDLE) await page.waitForTimeout(IDLE); else if (!EARLY) await page.waitForTimeout(300);
  const box = await (await page.$('#fr')).boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const dist = await frame.evaluate(() => { const v = document.getElementById('verses'); return v.scrollHeight - v.clientHeight; });

  async function scrollPass(label) {
    if (arg('prewarm', false) && label === 'pass1') await frame.evaluate(() => { const c = document.querySelector('.pia-ink'), x = c && c.getContext('2d'); if (x) { x.fillStyle = 'rgba(0,0,0,0.01)'; x.fillRect(0, 0, 1, 1); } return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); });   // --prewarm: a diagnostic (one pixel drawn and cleared on the empty canvas first)
    if (arg('cfg', false)) await frame.evaluate((c) => { for (const kv of c.split(',')) { const [k, v] = kv.split('='); PAInkPaint.CFG[k] = +v; } }, String(arg('cfg')));   // e.g. --cfg NEAR_PX=0,POINTS=2000
    await frame.evaluate(() => { __perf.reset(); __perf.startFrames(); });
    let prof = null;
    if (PROFILE && cdp) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); await cdp.send('Profiler.start'); }
    if (TRACE && ENGINE === 'chromium') await browser.startTracing(page, { categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'blink', 'cc', 'gpu'] });
    const ts = Date.now();
    if (INPUT === 'touch' && cdp) {
      await cdp.send('Input.synthesizeScrollGesture', { x: Math.round(cx), y: Math.round(cy + 200), yDistance: -dist, speed: SPEED, gestureSourceType: 'touch', preventFling: true });
    } else {
      await page.mouse.move(cx, cy);
      const step = STEP, waitMs = WAIT != null ? +WAIT : 1000 * step / SPEED;   // STEP px per wheel event, every WAIT ms (default SPEED px/s)
      for (let y = 0; y < dist; y += step) { await page.mouse.wheel(0, step); await page.waitForTimeout(waitMs); }
    }
    await page.waitForTimeout(400);
    const wall = Date.now() - ts;
    let trace = null; if (TRACE && ENGINE === 'chromium') trace = await browser.stopTracing();
    if (PROFILE && cdp) prof = (await cdp.send('Profiler.stop')).profile;
    const res = await frame.evaluate(() => ({ t0: __perf.t0, frames: (__perf.frames0 = __perf.stopFrames()), lt: __perf.lt, t: __perf.t, n: __perf.n, top: document.getElementById("verses").scrollTop, long: __perf.ft.map((t, i) => [Math.round(t - __perf.t0), Math.round(__perf.frames0[i])]).filter((x) => x[1] > 33.4), loads: __perf.loadAt.filter((x) => x.at >= __perf.t0).map((x) => [Math.round(x.at - __perf.t0), Math.round(x.ms), x.fn]), inkDoneMsAfterLoad: (() => { const L = __perf.loadAt.filter((x) => x.at >= __perf.t0).pop(); return L && __perf.pendDone ? Math.round(__perf.pendDone - L.at) : null; })(), around: (() => { const L = __perf.loadAt.filter((x) => x.at >= __perf.t0).pop(); if (!L) return []; const a = L.at - __perf.t0; return __perf.ft.map((t, i) => [Math.round(t - __perf.t0), Math.round(__perf.frames0[i])]).filter((x) => x[0] > a - 40 && x[0] < a + 600); })(), slow: (__perf.slow || []).map((x) => [x[0] - Math.round(__perf.t0), x[1], x[2]]) }));
    const out = { pass: label, wallMs: wall, passStartMsSinceNav: Math.round(res.t0), reached: Math.round(res.top), of: dist, ...stats(res.frames, res.lt), inkFnMs: Object.fromEntries(Object.entries(res.t).map(([k, v]) => [k, Math.round(v)])), calls: res.n, longFrames_atMs_durMs: res.long.slice(0, 30), inkLoadsInPass_atMs_durMs: res.loads, inkAllDrawnMsAfterLoad: res.inkDoneMsAfterLoad, framesAfterLoad_endMs_durMs: res.around, ...(res.slow.length ? { slowCallbacks_atMs_durMs: res.slow.slice(0, 30) } : {}) };
    if (trace) out.trace = summarizeTrace(JSON.parse(trace.toString('utf8')));
    if (prof) out.profileTop = summarizeProfile(prof);
    console.log(JSON.stringify(out));
  }
  await scrollPass('pass1');
  await frame.evaluate(() => { document.getElementById('verses').scrollTop = 0; });
  await page.waitForTimeout(1500);
  await scrollPass("pass2");
  console.log(JSON.stringify({ after: await frame.evaluate(() => ({ groups: INK.groups().length, annLoading: ANN_LOADING, fullPaints_atMs_durMs_px: __perf.fulls, ticks: window.__ticks, loads_atMsSinceNav_durMs: __perf.loadAt.map((x) => [Math.round(x.at), Math.round(x.ms)]), now: Math.round(performance.now()) })) }));
  await ctx.close();
} finally {
  await cleanup();
  console.log(JSON.stringify({ root }));
}

function summarizeTrace(tr) {
  const ev = tr.traceEvents || tr; const names = {};
  for (const e of ev) if (e.ph === 'M' && e.name === 'thread_name') names[e.pid + ':' + e.tid] = e.args.name;
  const by = {}, tasks = [];
  for (const e of ev) {
    if (e.ph !== 'X' || !e.dur) continue; const th = names[e.pid + ':' + e.tid] || '?';
    if (th === 'CrRendererMain' && e.name === 'RunTask' && e.dur > 50000) tasks.push(Math.round(e.dur / 1000));
    if (!/CrRendererMain|Compositor|Raster|CrGpuMain|VizCompositor/.test(th)) continue;
    const k = th.replace(/\d+/g, '') + ' ' + e.name; by[k] = (by[k] || 0) + e.dur;
  }
  const top = Object.entries(by).filter(([k]) => !/RunTask|ThreadControllerImpl|TaskQueueManager|SequenceManager/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, 18).map(([k, v]) => [k, Math.round(v / 1000)]);
  return { mainTasksOver50ms: tasks.length, mainTasksOver50msTotal: tasks.reduce((a, b) => a + b, 0), topMs: top };
}
function summarizeProfile(p) {
  const byId = new Map(p.nodes.map((n) => [n.id, n])); const self = new Map();
  const dt = p.timeDeltas; for (let i = 0; i < p.samples.length; i++) { const n = byId.get(p.samples[i]); const cf = n.callFrame; const k = `${cf.functionName || '(anon)'} ${(cf.url || '').split('/').pop().slice(0, 30)}:${cf.lineNumber + 1}`; self.set(k, (self.get(k) || 0) + (dt[i] || 0)); }
  return [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, v]) => [k, Math.round(v / 1000)]);
}
