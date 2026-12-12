// 慢设备上的滚动 · Scroll view under iPad-like load (owner iPad video 2026-12-12: a finger scroll showed the next page as a
// BLANK lined page, its ink came only once the scroll stopped, and the motion paused). In a REAL browser on a throwaway
// root (helpers-note-link: never the live node), three days of heavy ink, Scroll view on. Every note is visited once;
// then EVERY note read from the node is held for HOLD_MS, and each canvas stroke costs extra main-thread time (the
// iPad's slower CPU), and the view is scrolled across all three days and back, pausing so the days open. It fails if
// (1) a page in view has no ink for more than one frame, (2) a visited page is drawn as paper only (it waited on the
// node), or (3) the Pencil log's scroll timing holds no `ink` entries (the export would be empty, R14).
// PA_SCROLL_LOAD_LOG=1 prints the numbers. PA_E2E_ENGINE=webkit runs it in Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

const Y = new Date().getFullYear(), at = (m, d, h) => new Date(Y, m - 1, d, h).getTime();
const tooEarly = Date.now() < at(1, 4, 0) ? 'needs three earlier days in this year (runs from Jan 4)' : false;
const HOLD_MS = 4000;          // every node read waits this long: longer than the whole scripted scroll's day openings
const PAGE_COST_MS = 40;   // guessed: the extra main-thread time one heavy page costs on an iPad over this Mac (Mac: ~7 ms measured)
const heavy = (k) => Array.from({ length: 1200 }, (_, s) => ({ t: 'pen', c: '#123a80', w: 0.003,
  p: Array.from({ length: 30 }, (_, i) => [0.05 + (i / 30) * 0.9, 0.05 + ((s * 7 + k) % 120) / 100 + Math.sin(i / 3) * 0.004, 0.5]) }));
const NOTES = [1, 2, 3].map((d) => ({ id: `ld${d}`, created: at(1, d, 8), updated: at(1, d, 9),
  pages: [{ id: `ld${d}a`, strokes: heavy(d), images: [], pageHtml: `<div>LOAD-${d}</div>` }, { id: `ld${d}b`, strokes: heavy(d + 5), images: [], pageHtml: `<div>LOAD-${d}-B</div>` }] }));
before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '' })) })); });
after(teardown);

// Scroll by px per frame for n frames, watching each frame for a page in view with no ink.
const LOG = (...a) => { if (process.env.PA_SCROLL_LOAD_LOG) console.log('STEP', ...a); };
const SCROLL = async ({ px, n }) => { const st = document.querySelector('.pan-stage'); let worst = 0; const run = new Map();
  for (let f = 0; f < n; f++) { st.scrollTop += px; await new Promise((r) => requestAnimationFrame(r));
    // The VISIBLE box: the stage's client area, not its border box. On Linux Chromium a classic horizontal scrollbar
    // (15 px) covers the bottom of the border box, and the app (rightly) counts only what is visible: CI 2026-12-12
    // (runs 48963078852, 48967660255) flagged a page 13 px "in view" that sat under that scrollbar, never on a Mac.
    const sr0 = st.getBoundingClientRect(), sr = { top: sr0.top + st.clientTop, bottom: sr0.top + st.clientTop + st.clientHeight };
    for (const cv of document.querySelectorAll('canvas.pans-pg')) { const r = cv.getBoundingClientRect(); const vis = r.bottom > sr.top && r.top < sr.bottom;
      const k = cv.dataset.key; const c = vis && !k.startsWith('blank:') && !cv._inked ? (run.get(k) || 0) + 1 : 0; run.set(k, c); if (c > worst) { worst = c; window.__worstWho = [k, cv.dataset.d, cv.dataset.i, cv.width, !!cv._painted, cv._sig ? 1 : 0, Math.round(r.top - sr.top), Math.round(r.height)]; } } }
  return worst; };

test('scroll view under iPad-like load: a visited page is never blank in view, and never waits on the node', { skip: skip || tooEarly, timeout: 240000 }, async () => {
  const ctx = await newContext({ viewport: { width: 1032, height: 1376 } }); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame */ } });
  // The hold, in every frame (WebKit reads through the page's own fetch): set once the visits are done.
  await p.addInitScript((ms) => { const f = window.fetch; window.fetch = async (u, o) => {
    if (window.__hold && /entry-ld\d/.test(String(u) + (o && typeof o.body === 'string' ? o.body : ''))) { window.__held = (window.__held || 0) + 1; await new Promise((x) => setTimeout(x, ms)); } return f(u, o); }; }, HOLD_MS);
  let held = false, heldN = 0;
  await ctx.route(/entry-ld\d/, async (r) => { if (held) { heldN++; await new Promise((x) => setTimeout(x, HOLD_MS)); } await r.continue().catch(() => { /* closed */ }); });
  const frame = await openJournal(p);
  await frame.waitForFunction(() => document.querySelector('.pans-col') && document.querySelector('.pan-textlayer').textContent.includes('LOAD-3'), null, { timeout: 20000 });
  LOG('open');
  // Each page picture costs PAGE_COST_MS more (a busy wait in the pad's own printPage, live and kept copies alike).
  await frame.evaluate((cost) => { const busy = () => { const t = performance.now(); while (performance.now() - t < cost); };
    const wrap = (o) => { const f = o.printPage; o.printPage = (...a) => { busy(); return f.apply(o, a); }; return o; };
    wrap(pad); const pf = pad.printFor; pad.printFor = (...a) => wrap(pf.apply(pad, a)); }, PAGE_COST_MS);   // eslint-disable-line no-undef -- the Journal's pad
  // Visit every day: scroll up through all of them, pausing so each opens, then back down.
  for (const dir of [-1, 1]) for (let k = 0; k < 3; k++) { LOG('visit', dir, k); await frame.evaluate(SCROLL, { px: dir * 60, n: 40 }); await p.waitForTimeout(1500); }
  // From here every node read is slow and every stroke costs more.
  held = true; for (const f of p.frames()) await f.evaluate(() => { window.__hold = true; }).catch(() => { /* navigating */ });
  const t0 = await frame.evaluate(() => performance.now());
  let worst = 0;
  for (const dir of [-1, 1, -1]) for (let k = 0; k < 3; k++) { LOG('load', dir, k, worst); worst = Math.max(worst, await frame.evaluate(SCROLL, { px: dir * 60, n: 40 })); await p.waitForTimeout(400); }
  const perf = await frame.evaluate((t) => PAPencilLog.perfLog().filter((o) => o.t >= t), t0);   // eslint-disable-line no-undef -- the page's recorder
  const inks = perf.filter((o) => o.k === 'ink'), paper = await frame.evaluate(() => [...document.querySelectorAll('canvas.pans-pg')].filter((c) => c.width && !c._inked && !c.dataset.key.startsWith('blank:')).length);
  const tasks = perf.filter((o) => o.k === 'task').map((o) => o.ms), reads = perf.filter((o) => o.k === 'read');
  const msg = JSON.stringify({ worstFramesBlank: worst, inkMs: inks.map((o) => o.ms), srcs: [...new Set(inks.map((o) => o.src))], tasks, reads, who: await frame.evaluate(() => window.__worstWho), held: heldN + (await frame.evaluate(() => window.__held || 0)) });
  if (process.env.PA_SCROLL_LOAD_LOG) console.log('SCROLL-LOAD', msg);
  if (process.env.PA_SCROLL_LOAD_LOG) console.log('PICS', JSON.stringify(await frame.evaluate(() => ({ visits: ['ld1', 'ld2', 'ld3'].map((i) => VISITS.has(i)),   // eslint-disable-line no-undef
    pics: [...document.querySelectorAll('canvas.pans-pg')].map((c) => [c.dataset.d, c.dataset.i, c.width ? 1 : 0, c._inked ? 1 : 0, c._painted ? 1 : 0]) }))));
  assert.ok(tasks.length + inks.length + reads.length > 0, `the Pencil log's scroll timing recorded the run (${msg})`);
  // Since the fresh read-ahead (2026-12-12) the read-ahead answers from this device: none waits on the held node. The
  // open itself still asks the node (an edit is never made on a stale copy; GPT review 2026-12-12), shown from memory.
  assert.equal(reads.filter((o) => o.src === 'net' && o.why !== 'open').length, 0, `no read-ahead went to the held node (${msg})`);
  assert.ok(reads.every((o) => o.src !== 'fail'), `no read failed (${msg})`);
  assert.ok(worst <= 1, `no page in view without ink for more than one frame (${msg})`);
  assert.equal(paper, 0, `no visited page painted as paper only (${msg})`);
  await ctx.close();
});
