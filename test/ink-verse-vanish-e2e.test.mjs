// 经文笔迹消失 · Ink on the verses vanishes (owner iPad portrait + Apple Pencil, John 7, 2026-12-19, an 18 s video): a bracket
// drawn down the margin was visible ~2 s, then gone when the next writing lifted; small fast words beside short verse lines
// kept only pieces ("missy", "W" and two dots). Cause (test/ink-anchor-lost-lift.test.mjs REPRO VANISH): the scrub gesture
// classed joined slanted letters as a scrub, dropped the word and erased every group within 12 px of it.
// The owner's flow in a REAL browser on a throwaway root (helpers-pen-replay startBible: never the live node, empty data):
// a one-stroke bracket, then joined words written fast just below it, a palm resting at the right edge the whole time,
// every save held SLOW_SAVE_MS. Every stroke must be in memory and on the canvas right after writing and SETTLE_LOOK_MS
// later, on disk, and after a reload. Pen events and letter shapes are synthetic (test/helpers-handwriting.mjs), not the
// owner's recorded Pencil samples. PA_E2E_ENGINE=webkit runs it in Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { skip } from './helpers-note-link.mjs';
import { readNoteJson } from '../lib/page-store.mjs';
import { startBible, openBible } from './helpers-pen-replay.mjs';
import { word, bracket } from './helpers-handwriting.mjs';

const SLOW_SAVE_MS = 1500;   // guessed: a slow home network, so strokes land while a save is in flight
const SETTLE_LOOK_MS = 3000; // the video: the bracket was gone ~2 s after it was drawn; look again past that
const SETTLE_MS = 20000;     // the last coalesced save plus a write, with room for a slow CI disk
const DT = 4, GAP = 60;      // ms between samples (240 Hz) and between strokes (fast writing); guessed, not measured on the iPad
const PAUSE_MS = 2000;       // after the bracket, before the words: the video shows it about 2 s alone (over BURST_MS, 1500)

let bib;
before(async () => { if (skip) return; bib = await startBible(); });
after(async () => { if (bib) await bib.stop(); });

const chapterFile = () => path.join(bib.root, 'workspace', 'data', 'bible', 'notes', '43-3.json');
const onDisk = () => { let j; try { j = readNoteJson(chapterFile()); } catch { return 0; /* not written yet */ }
  let n = 0; for (const k of Object.keys((j && j.ink) || {})) for (const g of j.ink[k] || []) n += (g.strokes || []).length; return n; };

// Where to write: the right part of verse `vi`'s English line, inside the text column (client px).
const spot = (frame, vi) => frame.evaluate(async (VI) => {
  const el = document.querySelectorAll('#verses .verse')[VI].querySelector('.ven'); el.scrollIntoView({ block: 'start' }); await __pen.sleep(200);
  const r = el.getBoundingClientRect(), c = document.getElementById('verses').getBoundingClientRect();
  return { x: r.left + r.width - 190, y: r.top + 2, right: c.right - 6 };
}, vi);
// The owner's strokes: a bracket three rows tall, then "is is", "is missing", "W rit" (x-height 12 px, slant ~10 deg)
// just under its foot, each word one joined stroke plus its dots and crosses.
function script({ x, y }) {
  const out = bracket({ x0: x, y0: y, tall: 72, foot: 30, pieces: 1 }), h = 12;
  [['is', 'is'], ['is', 'missing'], ['W', 'rit']].forEach((ws, row) => { let wx = x + 4;
    for (const w of ws) { const W = word(w, { x0: wx, y0: y + 80 + row * 24, h, slant: 0.18, joined: w !== 'W' }); out.push(...W.strokes); wx += W.w + 0.6 * h; } });
  return out;
}
// Plays the strokes with a palm (pointerType touch) resting at the right edge from first to last; returns, for each stroke,
// whether its middle sample is inked on the canvas, plus the strokes in memory, now and SETTLE_LOOK_MS later.
const play = (frame, strokes, palm, look, pause = PAUSE_MS) => frame.evaluate(async ([S, P, DT_, GAP_, LOOK, PAUSE_]) => {
  const c = document.getElementById('verses'), cv = INK.canvas, f = cv.width / parseFloat(cv.style.width);
  const dev = (x, y) => { const cr = c.getBoundingClientRect(); return [(x - cr.left - c.clientLeft + c.scrollLeft) * f, (y - cr.top - c.clientTop + c.scrollTop) * f]; };
  const mem = () => INK.groups().reduce((a, g) => a + g.strokes.length, 0), n0 = mem();
  const onCanvas = () => S.map((s) => { const m = s[Math.floor(s.length / 2)], [dx, dy] = dev(m[0], m[1]); return __pen.inked(cv, dx, dy); }).filter(Boolean).length;
  const palmAt = __pen.send('pointerdown', P.right, P.y, { id: 40, pt: 'touch', primary: false, w: 30, h: 40 });
  // A pen-down's target removed under the pen (a tip closing): a real browser sends the later samples to the captured
  // list or the element under the point, never to the removed node (det counts these).
  let k = 0, det = 0; const on = (t) => (t.isConnected ? t : undefined);
  // The owner dismissed the tips long ago: a tip that shows on this fresh root (one waits for the first pen) is closed before
  // each pen-down, or the pen-down lands on its close button instead of the verse (seen: tg .pat-x, 1 run in 8).
  const noTip = async () => { for (let i = 0; i < 10 && PATips.current(); i++) { PATips.dismiss(); await PATips.whenIdle(); await __pen.sleep(20); } };
  for (const s of S) {
    await noTip();
    const id = 60 + (k++ % 2), tgt = __pen.send('pointerdown', s[0][0], s[0][1], { id });
    for (let i = 1; i < s.length; i++) { if (i % 6 === 0) await __pen.sleep(DT_);   // a burst of samples per frame, as iPadOS coalesces them
      __pen.send('pointermove', s[i][0], s[i][1], { id, target: on(tgt) }); }
    const z = s[s.length - 1]; if (!tgt.isConnected) det++; __pen.send('pointerup', z[0], z[1], { id, target: on(tgt) });
    __pen.send('pointermove', P.right + (k % 2), P.y + (k % 3), { id: 40, pt: 'touch', primary: false, w: 30, h: 40, target: palmAt });   // the palm shifts a little
    await __pen.sleep(GAP_); if (k === 1) await __pen.sleep(PAUSE_);   // the first stroke (the bracket) stands alone a while
  }
  await __pen.sleep(100); const now = { mem: mem() - n0, canvas: onCanvas() };
  await __pen.sleep(LOOK); const later = { mem: mem() - n0, canvas: onCanvas() };
  __pen.send('pointerup', P.right, P.y, { id: 40, pt: 'touch', primary: false, target: palmAt });
  const kept = window.PAPencilLog && PAPencilLog.vinkLog ? PAPencilLog.vinkLog().filter((o) => o.d === 'finish-kept:lift').length : -1;
  const ds = {}; if (window.PAPencilLog && PAPencilLog.vinkLog) for (const o of PAPencilLog.vinkLog()) ds[o.d] = (ds[o.d] || 0) + 1;
  const miss = S.map((s, i) => { const m = s[Math.floor(s.length / 2)], [dx, dy] = dev(m[0], m[1]); return __pen.inked(cv, dx, dy) ? -1 : i; }).filter((i) => i >= 0);
  return { now, later, drawing: INK.isDrawing(), kept, ds, miss, det };
}, [strokes, palm, DT, GAP, look, pause]);

test('VANISH a bracket, then small joined words written fast under it, a palm at the right edge, slow saves: every stroke stays (memory, canvas, disk, reload)', { skip, timeout: 240000 }, async () => {
  const ctx = await bib.browser.newContext({ viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2 });   // iPad portrait
  await ctx.route(/\/api\/save-(data|pages)/, async (r) => { await new Promise((res) => setTimeout(res, SLOW_SAVE_MS)); return r.continue(); });
  try {
    const { frame } = await openBible(bib, ctx);
    const d0 = onDisk(), at = await spot(frame, 6), strokes = script(at), N = strokes.length;
    const r = await play(frame, strokes, { right: at.right, y: at.y + 90 }, SETTLE_LOOK_MS);
    const want = { mem: N, canvas: N };
    assert.deepEqual(r.now, want, `right after writing, all ${N} strokes: ${JSON.stringify(r)}`);
    assert.deepEqual(r.later, want, `${SETTLE_LOOK_MS} ms later, still all ${N}: ${JSON.stringify(r)}`);
    assert.equal(r.drawing, false, 'no stroke left open');
    assert.ok(r.kept >= N, `the on-device record names each kept stroke: ${r.kept}`);
    const t0 = Date.now(); let disk = 0;
    while (Date.now() - t0 < SETTLE_MS) { disk = onDisk() - d0; if (disk >= N) break; await new Promise((res) => setTimeout(res, 200)); }
    assert.equal(disk, N, 'every stroke on disk');
    const again = (await openBible(bib, ctx)).frame;
    assert.equal(await again.evaluate(() => INK.groups().reduce((a, g) => a + g.strokes.length, 0)) - d0, N, 'every stroke after a reload');
  } finally { await ctx.close(); }
});

// Review of 91b27069 (the scrub gesture was removed): the owner's scrub over ink written earlier still erases it. The
// reviewer's probe: a back-and-forth across the bracket erased it on 2e7b3435 and stayed as a scribble on 91b27069.
test('SCRUB a back-and-forth across a bracket drawn 2 s before erases the bracket, and the scrub is not kept', { skip, timeout: 120000 }, async () => {
  const ctx = await bib.browser.newContext({ viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2 });
  try {
    const { frame } = await openBible(bib, ctx);
    const at = await spot(frame, 1), z = [];   // verse 1: clear of the ink the test above left at verse 6
    for (let k = 0; k < 10; k++) for (let i = 0; i <= 8; i++) z.push([k % 2 ? at.x + 20 - 5 * i : at.x - 20 + 5 * i, at.y - 2 + k * 8 + i * 0.5]);
    const r = await play(frame, [...bracket({ x0: at.x, y0: at.y, tall: 72, foot: 30, pieces: 1 }), z], { right: at.right, y: at.y + 90 }, 200);
    assert.deepEqual(r.now, { mem: 0, canvas: 0 }, `the bracket is gone and the scrub left no ink: ${JSON.stringify(r)}`);
    assert.equal(r.ds['scrub:1'], 1, `the record names the scrub: ${JSON.stringify(r.ds)}`);
  } finally { await ctx.close(); }
});
