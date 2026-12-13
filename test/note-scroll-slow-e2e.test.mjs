// 慢网速甩动 · A fast fling across many days on a slow network (owner 2026-12-12: "a fast swipe reaches a page that is not
// cached, the app fetches it from the server, and the swipe feels blocked"). Every note read answers 2 s late; the fling
// moves the view every frame, through 20+ pages, and no frame takes over FRAME_MAX_MS. Throwaway root (helpers-note-link).
// PA_E2E_ENGINE=webkit runs it in Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

const Y = new Date().getFullYear(), at = (y, m, d, h) => new Date(y, m - 1, d, h).getTime();
const DAYS = 30, NET_DELAY_MS = 2000, FRAME_MAX_MS = 33, FLING_FRAMES = 240, FLING_PX = 200;   // 240 frames x 200 px (12000 px/s, a hard flick): ~4 s, over 20 pages
// A main-thread stall in the fling, longer than the page's own pause rules (IDLE_MS, DAY_IDLE_MS), at a frame by which the
// first reads are back. The stall CI's WebKit runners hit (runs 49143811179, 49148802458): the page's idle timer ran
// before the scroll event of the fling's last move, so the page took the view for still, opened a day, and that day's
// relayout put the view back where the page last saw it (measured locally: 200 px back, one frame's move, 10 runs of 10).
const STALL_MS = 2500, STALL_FRAME = 60;
const tooEarly = Date.now() < at(Y, 1, DAYS + 1, 0) ? `needs ${DAYS} earlier days in this year` : false;
const wave = (k) => Array.from({ length: 8 }, (_, j) => ({ c: '#000', w: 3, t: 'pen', p: Array.from({ length: 30 }, (_, q) => [0.05 + q * 0.03, 0.06 + j * 0.12 + 0.02 * Math.sin(q / 2 + k), 0.5]) }));
const NOTES = Array.from({ length: DAYS }, (_, i) => ({ id: `day${i + 1}`, created: at(Y, 1, i + 1, 8), updated: at(Y, 1, i + 1, 9),
  pages: [0, 1].map((j) => ({ id: `p${i}${j}`, strokes: wave(i + j), images: [], pageHtml: '' })) }));
before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages }));
  // No page counts in the index (an index from before they were kept): each day stands as one sheet until its copy lands,
  // so a copy landing above the view grows the column there and the page must keep the view where it is.
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '' })) })); });
after(teardown);

async function openSlow() {
  const ctx = await newContext({ viewport: { width: 1032, height: 1376 }, hasTouch: true }); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame: no storage */ } });
  // Every note read (not the journal's list) answers NET_DELAY_MS late.
  await p.route((u) => /entry-day\d+/.test(decodeURIComponent(u.href)), async (route) => { await new Promise((r) => setTimeout(r, NET_DELAY_MS)); await route.continue(); });
  const landed = [];   // when each note read finished (wall clock, the page's Date.now is the same clock)
  p.on('requestfinished', (q) => { if (/entry-day\d+/.test(decodeURIComponent(q.url()))) landed.push(Date.now()); });
  const f = await openJournal(p);
  await f.waitForFunction(() => document.querySelector('.pan').classList.contains('pans-on') && document.querySelector('.pans-col'), null, { timeout: 60000 });
  return { ctx, f, landed };
}

// The fling: FLING_PX up per frame. Every scrollTop write the PAGE makes is judged by the invariant, not by when it came:
// it may not move what the reader sees (the page in the middle of the view stays where the fling put it: a relayout that
// grew the column above keeps it in place), and it may not come while the view moves (within the page's own IDLE_MS of
// the fling's last move: iOS stops a fling dead at such a write). A write after the fling paused longer than IDLE_MS
// that keeps the view in place is the page doing its job (a shared runner can pause the fling's frames on its own).
const fling = (f, stall, stallMs = 0) => f.evaluate(async ({ n, px, stall, stallMs }) => { const st = document.querySelector('.pan-stage'), gaps = [], IDLE = window.PANoteScroll.IDLE_MS;
  const midPic = () => { const sr = st.getBoundingClientRect(), y = sr.top + sr.height / 2;   // the page in the middle: a picture always stands there mid-fling
  return [...document.querySelectorAll('canvas.pans-pg')].find((c) => { const r = c.getBoundingClientRect(); return r.top <= y && r.bottom > y; }); };
  let ref = null, refTop = 0, lastSet = 0;
  const d = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop'), writes = [];
  Object.defineProperty(st, 'scrollTop', { configurable: true, get() { return d.get.call(this); },
    set(v) { const cur = d.get.call(this), pic = ref && document.querySelector(`canvas.pans-pg[data-key="${ref}"]`);
      const jump = pic ? pic.getBoundingClientRect().top - (v - cur) - refTop : Infinity;   // where the reference page lands after this write
      writes.push({ from: Math.round(cur), to: Math.round(v), jump: Math.round(jump), since: Math.round(performance.now() - lastSet), at: String(new Error().stack).split('\n').slice(1, 6).join(' | ') }); d.set.call(this, v); } });
  const set = (v) => { d.set.call(st, v); lastSet = performance.now(); const c = midPic(); ref = c ? c.dataset.key : null; refTop = c ? c.getBoundingClientRect().top : 0; };
  // The page's OWN work in the fling (layout, paint, a day opening, a decode: each timed by the page), not wall-clock frame
  // gaps: a shared CI runner stalls whole frames for reasons of its own (run 49031325099: 886 ms with no page work).
  let work = 0; const L = window.PAPencilLog, orig = L.work; L.work = (name, ms) => { work = Math.max(work, ms); return orig(name, ms); };
  let want = st.scrollTop, stalled = null, timerFirst = null, scrolled = false; const start = want;
  const pageH = Math.max(...[...document.querySelectorAll('canvas.pans-pg')].map((c) => c.getBoundingClientRect().height));   // one page on screen
  let t = performance.now();
  for (let i = 0; i < n; i++) { want = Math.max(0, want - px); set(want);
    // The hazard's precondition: a timer due during the stall runs BEFORE the scroll event of the move made just before it.
    if (i === stall) { setTimeout(() => { timerFirst = !scrolled; }, 0); st.addEventListener('scroll', () => { scrolled = true; }, { once: true }); const s0 = performance.now(); while (performance.now() - s0 < stallMs) { /* the main thread is busy: the move's scroll event waits */ } stalled = [Date.now() - (performance.now() - s0), Date.now()]; }
    await new Promise((res) => requestAnimationFrame(res));
    const now = performance.now(); gaps.push(now - t); t = now; if (Math.abs(st.scrollTop - want) > 1) want = st.scrollTop;   // a page write: judged in `writes`
    if (want === 0) break; }
  delete st.scrollTop; L.work = orig;
  const bad = writes.filter((w) => Math.abs(w.jump) > 1 || w.since < IDLE);
  return { writes, bad, work, max: Math.max(...gaps.slice(2)), stalled, timerFirst, pages: Math.floor((start - st.scrollTop) / pageH), frames: gaps.length }; }, { n: FLING_FRAMES, px: FLING_PX, stall, stallMs });

test('scroll view, slow network: a fast fling over 20+ pages never waits and no frame is long', { skip: skip || tooEarly, timeout: 180000 }, async () => {
  const { ctx, f } = await openSlow();
  const r = await fling(f, -1);
  assert.ok(r.pages >= 20, `CONTROL (R14): the fling crossed 20+ pages (${r.pages} in ${r.frames} frames)`);
  assert.deepEqual(r.bad, [], `nothing stopped or moved the view but the fling (page writes: ${JSON.stringify(r.writes)})`);
  assert.ok(r.work <= FRAME_MAX_MS, `no page work over ${FRAME_MAX_MS} ms in any frame of the fling (longest ${Math.round(r.work)} ms; longest frame ${Math.round(r.max)} ms)`);
  await ctx.close();
});

test('scroll view, slow network: a main-thread stall in a fling does not throw the view back (a day opening is not a pause)', { skip: skip || tooEarly, timeout: 180000 }, async () => {
  const { ctx, f, landed } = await openSlow();
  for (const t0 = Date.now(); !landed.length && Date.now() - t0 < 30000;) await new Promise((res) => setTimeout(res, 100));   // a day in memory first (a read is NET_DELAY_MS late)
  const r = await fling(f, STALL_FRAME, STALL_MS);
  const ready = landed.filter((t) => t < r.stalled[0]).length;   // days in memory when the stall began: one can open at once
  assert.ok(r.pages >= 20, `CONTROL (R14): the fling crossed 20+ pages (${r.pages} in ${r.frames} frames)`);
  assert.ok(ready >= 1 && r.stalled[1] - r.stalled[0] >= STALL_MS, `CONTROL (R14): a ${STALL_MS} ms stall with days in memory (${ready} of ${landed.length} reads back before it; ms from the stall start: ${landed.map((t) => t - r.stalled[0])}; timerFirst ${r.timerFirst}; writes ${JSON.stringify(r.writes)})`);
  assert.equal(r.timerFirst, true, 'CONTROL (R14): after the stall a due timer ran before the pending scroll event (the case the page must read as movement)');
  assert.deepEqual(r.bad, [], `the stall did not throw the view back (page writes: ${JSON.stringify(r.writes)})`);
  await ctx.close();
});
