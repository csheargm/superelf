// 首次滚动卡顿 · The first scroll through a heavily inked chapter (owner, 2026-12-20, iPad landscape, v5.86.0, a video):
// "At the beginning the scrolling is sluggish; once the handwriting is loaded and passed, the scrolling seems smooth."
// The chapter's ink arrives (INK.load) while the reader already scrolls, and the whole chapter's ink was measured and drawn
// in ONE task the scroll waited behind (harness, Romans 8 with 936 synthetic groups: one 550 ms frame at 4x CPU in Chromium,
// 209 ms in WebKit; the second pass ran no ink code at all). Now a load draws only the band round the view at once and the
// rest in bands, nearest the view first, a few ms per frame (web/ink-paint.inline.html, PAInkPaint.CFG).
// In a REAL browser on a throwaway root (helpers-pen-replay startBible: never the live node, empty data, the shipped Bible),
// John 3 at 1180x820 (iPad 11" landscape), dpr 2. The ink is SYNTHETIC, built on the lines as they lie (records shaped as
// the pen path writes them): per verse line 12 handwritten strokes of 50 points on the line frame, a circle round a word,
// and on the 中文 line a highlight. The scroll is scripted (scrollTop per frame), so it waits for the main thread as an iPad
// finger scroll over the list's non-passive touch listeners does. What it CANNOT stand in for (R14): the iPad's own CPU,
// its canvas compositing, real touch input and the owner's own ink. PA_E2E_ENGINE=webkit runs it in Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { skip } from './helpers-note-link.mjs';
import { readNoteJson } from '../lib/page-store.mjs';
import { startBible, openBible } from './helpers-pen-replay.mjs';

const VIEW = { width: 1180, height: 820 }, PORTRAIT = { width: 820, height: 1180 };
const STEP_PX = 24;        // px scrolled per frame: a steady 1440 px/s reading flick at 60 Hz (the harness used 1500 px/s)
const LOAD_AT = 4;         // the frame of the first pass at which the ink arrives: the reader is already scrolling
const IN_VIEW_PART = 0.5;  // at most this part of the chapter's strokes is drawn inside the load's own task; guessed: the view is ~1/6 of John 3
// The REGRESSION PIN is the draw count above (deterministic). The frame bound below guards a gross stall only: Chromium
// presents the whole 16-megapixel canvas on any frame it changed (~25 ms at 1x on an M3 Max), a cost the iPad's engine
// does not have for a band (web/ink-paint.inline.html SCAR), so a tight bound here would measure Chromium, not the fix.
// Measured (M3 Max, 1x, this test): first pass worst 45-54 ms Chromium / 47 ms WebKit after; 102 / 101 ms before.
const SLACK_MS = 50;       // first pass worst frame <= second pass worst x FACTOR + this; guessed: one slow CI frame
const FACTOR = 3;          // see SLACK_MS; the second pass runs no ink code
const LONG_MS = 50;        // a frame this long is a visible step; at most ONE in the first pass (the load's own frame)
const NOTES = '43-3.json'; // John 3, the Bible's first chapter

let bib;
before(async () => { if (skip) return; bib = await startBible(); });
after(async () => { if (bib) await bib.stop(); });

// In the frame: window.__fp = {synth, pass, drain, look, hash, whole, pending}.
const install = (frame) => frame.evaluate(() => {
  const list = document.getElementById('verses'), r2 = (n) => Math.round(n * 100) / 100;
  const frameDone = () => new Promise((r) => requestAnimationFrame(() => r()));
  const pending = () => (INK.pending ? INK.pending() : 0);   // an older INK draws everything at once: nothing pending
  // Synthetic heavy ink on every verse line, as stored records (pack shape {vN:[group]}).
  function synth() {
    let seed = 20261220; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const out = {}, lr = list.getBoundingClientRect();
    for (const v of list.querySelectorAll('.verse')) {
      const n = +v.dataset.n, arr = out['v' + n] = [];
      for (const [lang, sel, c] of [['zh', '.vzh', '#c1121f'], ['en', '.ven', '#1d4ed8']]) {
        const el = v.querySelector(sel), left = el.getBoundingClientRect().left - lr.left - list.clientLeft, colW = r2(list.clientWidth - 2 * left);
        for (let w = 0; w < 3; w++) for (let s = 0; s < 4; s++) {   // handwriting: three words of four strokes above the line
          const p = []; for (let i = 0; i < 50; i++) { const a = i / 49; p.push([r2(8 * a + 3 * Math.sin(a * 9 + s)), r2(6 + 6 * Math.sin(a * 6.3 + w) * (0.5 + 0.5 * rnd())), 0.5]); }
          arr.push({ verse: n, lang, frame: 'line', fx: 30 + w * 120 + s * 9, fy: 0, fw: colW, ww: colW, strokes: [{ p, c, w: 2.2, t: 'pen' }] });
        }
        const m = PAInkAnchor.measurer(el), cs = Math.min(2, m.text.length - 1), ce = Math.min(m.text.length, cs + 4), run = m.runRect(cs, ce);
        if (run && run.width > 0) {   // a circle round a word (an enclosure), pinned to its characters
          const rx = run.width / 2 + 8, ry = run.height / 2 + 6, p = [];
          for (let i = 0; i <= 120; i++) { const a = (i / 120) * Math.PI * 2.05; p.push([r2(rx + rx * Math.cos(a)), r2(ry + ry * Math.sin(a)), 0.5]); }
          arr.push({ verse: n, lang, charStart: cs, charEnd: ce, quote: m.text.slice(cs, ce), dx: -8, dy: -6, w: r2(run.width), ww: colW, strokes: [{ p, c, w: 2.2, t: 'pen' }] });
          if (lang === 'zh') arr.push({ verse: n, lang, charStart: cs, charEnd: ce, quote: m.text.slice(cs, ce), dx: 0, dy: 0, w: r2(run.width),
            strokes: [{ p: [[0, r2(run.height / 2), 0.5], [r2(run.width), r2(run.height / 2), 0.5]], c: '#ffd60a', w: 14, t: 'highlighter', a: 0.35 }] });
        }
      }
    }
    return out;
  }
  // Draw calls on the ink canvas (a stroke() or fill() per drawn piece): counts what a task drew.
  const ctx = INK.canvas.getContext('2d'); let draws = 0;
  for (const k of ['stroke', 'fill']) { const f = ctx[k]; ctx[k] = function () { draws++; return f.apply(this, arguments); }; }
  // One pass top to bottom, STEP_PX a frame; with `ink`, INK.load(ink) at frame `loadAt` (timed, its draws counted).
  async function pass({ ink, loadAt, step, long }) {
    list.scrollTop = 0; await frameDone(); await frameDone();
    const gaps = []; let last = performance.now(), loadMs = null, syncDraws = null, draws0 = draws;
    for (let i = 0; i < 3000 && list.scrollTop < list.scrollHeight - list.clientHeight - 1; i++) {
      if (ink && i === loadAt) { const d0 = draws, a = performance.now(); INK.load(ink); loadMs = performance.now() - a; syncDraws = draws - d0; }
      list.scrollTop += step; await frameDone(); const t = performance.now(); gaps.push(t - last); last = t;
    }
    const worst = Math.max(...gaps.slice(1)), over50 = gaps.slice(1).filter((g) => g > long).length;
    return { frames: gaps.length, worst: Math.round(worst), over50, loadMs: loadMs && Math.round(loadMs), syncDraws, passDraws: draws - draws0, pending: pending() };
  }
  async function drain() { for (let i = 0; i < 600 && pending() > 0; i++) await frameDone(); await frameDone(); return pending(); }
  // Every placed group: is the canvas inked at the middle of its first stroke? (device px, a 7x7 box; scrolled to it first)
  async function look() {
    const cv = INK.canvas, f = cv.width / parseFloat(cv.style.width), miss = [];
    const pl = INK.placements().filter((p) => p.at);
    for (const { g, at } of pl) {
      const s = g.strokes[0], q = s.p[Math.floor(s.p.length / 2)], x = at.ox + q[0] * at.s, y = at.oy + q[1] * at.s;
      if (y < list.scrollTop || y > list.scrollTop + list.clientHeight) { list.scrollTop = Math.max(0, y - list.clientHeight / 2); await frameDone(); }
      if (!__pen.inked(cv, x * f, y * f)) miss.push(g.verse + g.lang + (g.frame ? ':line' : ':word'));
    }
    return { placed: pl.length, groups: INK.groups().length, miss };
  }
  // The canvas pixels as one number per band of rows (the whole store, summed in the page).
  function hash() { const c = INK.canvas, x = c.getContext('2d'), out = []; let inked = 0;
    for (let y = 0; y < c.height; y += 512) { const d = x.getImageData(0, y, c.width, Math.min(512, c.height - y)).data; let h = 0; for (let i = 0; i < d.length; i++) if (d[i]) { h = (h * 31 + d[i] + i) | 0; inked++; } out.push(h); }
    return { bands: out, inked }; }
  // The same canvas drawn in ONE whole repaint (render(): the layout changed), for the pixel comparison.
  async function whole() { INK.render(); await frameDone(); return hash(); }
  window.__fp = { synth, pass, drain, look, hash, whole, pending };
});

async function openJohn3(ctx) {
  const { page, frame } = await openBible(bib, ctx);
  await frame.evaluate(() => INK.load({}));   // a known start on this throwaway server
  await install(frame);
  return { page, frame, ink: await frame.evaluate(() => __fp.synth()) };
}
const strokesOf = (ink) => Object.values(ink).reduce((a, arr) => a + arr.reduce((b, g) => b + g.strokes.length, 0), 0);

test('ink that arrives mid-scroll: the load draws only round the view, the rest follows in bands, and the first pass is as smooth as the second', { skip, timeout: 240000 }, async () => {
  const ctx = await bib.browser.newContext({ viewport: VIEW, deviceScaleFactor: 2 });
  try {
    const { frame, ink } = await openJohn3(ctx);
    const total = strokesOf(ink);
    assert.ok(total > 900, `CONTROL (R14): heavy ink: ${total} strokes`);
    const p1 = await frame.evaluate(([k, at, st, lg]) => __fp.pass({ ink: k, loadAt: at, step: st, long: lg }), [ink, LOAD_AT, STEP_PX, LONG_MS]);
    assert.equal(await frame.evaluate(() => __fp.drain()), 0, 'every band was drawn after the pass');
    const p2 = await frame.evaluate(([st, lg]) => __fp.pass({ step: st, long: lg }), [STEP_PX, LONG_MS]);
    console.log(JSON.stringify({ engine: process.env.PA_E2E_ENGINE || 'chromium', view: VIEW, strokes: total, pass1: p1, pass2: p2 }));
    assert.ok(p1.frames > 100 && p2.frames > 100, `CONTROL: both passes scrolled the chapter (${p1.frames}, ${p2.frames} frames)`);
    assert.ok(p1.syncDraws > 0, 'the ink in view is drawn inside the load, at once (never delayed)');
    assert.ok(p1.syncDraws <= total * IN_VIEW_PART, `the load's own task drew ${p1.syncDraws} of ${total} strokes: only the view's band`);
    assert.ok(p1.passDraws >= total, `every stroke was drawn during the first pass (${p1.passDraws} draws for ${total} strokes)`);
    assert.equal(p2.passDraws, 0, 'the second pass draws nothing');
    assert.ok(p1.worst <= p2.worst * FACTOR + SLACK_MS, `first pass worst frame ${p1.worst} ms vs second pass ${p2.worst} ms`);
    assert.ok(p1.over50 <= 1, `frames over ${LONG_MS} ms in the first pass: ${p1.over50} (the bands must not stall)`);
  } finally { await ctx.close(); }
});

test('after the bands: every stroke is drawn where it is placed, the pixels are those of one whole repaint, and a rotation and a language switch mid-bands too', { skip, timeout: 300000 }, async () => {
  const ctx = await bib.browser.newContext({ viewport: VIEW, deviceScaleFactor: 2 });
  try {
    const { page, frame, ink } = await openJohn3(ctx);
    const loadMid = () => frame.evaluate((k) => { document.getElementById('verses').scrollTop = 1500; INK.load(k); return __fp.pending(); }, ink);
    const check = async (tag) => {
      assert.equal(await frame.evaluate(() => __fp.drain()), 0, `${tag}: every band drawn`);
      const banded = await frame.evaluate(() => __fp.hash()), lk = await frame.evaluate(() => __fp.look());
      assert.equal(lk.placed, lk.groups, `${tag}: every group is placed`);
      assert.deepEqual(lk.miss, [], `${tag}: every group is on the canvas where it is placed`);
      assert.deepEqual(await frame.evaluate(() => __fp.whole()), banded, `${tag}: the banded canvas is the whole repaint's, pixel for pixel`);
      assert.ok(banded.inked > 10000, `${tag}: CONTROL: ink is on the canvas (${banded.inked} px)`);
    };
    assert.ok(await loadMid() > 0, 'CONTROL: bands were left for later (the load is sliced)');
    await check('landscape');
    assert.ok(await loadMid() > 0, 'CONTROL: bands pending before the rotation');
    await page.setViewportSize(PORTRAIT);
    await check('rotated to portrait mid-bands');
    await page.setViewportSize(VIEW);
    assert.ok(await loadMid() > 0, 'CONTROL: bands pending before the language switch');
    await frame.evaluate(() => setOrder(true));   // 经文顺序: English first; the lines swap, the ink follows
    await check('English first mid-bands');
    await frame.evaluate(() => setOrder(false));
  } finally { await ctx.close(); }
});

test('a stroke written while the bands are still being drawn is kept: on the canvas, in memory and on disk', { skip, timeout: 240000 }, async () => {
  const ctx = await bib.browser.newContext({ viewport: VIEW, deviceScaleFactor: 2 });
  try {
    const { frame, ink } = await openJohn3(ctx);
    const n0 = Object.values(ink).reduce((a, arr) => a + arr.length, 0);
    const r = await frame.evaluate(async (k) => {
      const list = document.getElementById('verses'); list.scrollTop = 0; INK.load(k); const pend = __fp.pending();
      const el = list.querySelectorAll('.verse')[2].querySelector('.ven'), b = el.getBoundingClientRect(), y = b.top + b.height - 3;
      const pts = []; for (let i = 0; i <= 12; i++) pts.push([b.left + 20 + i * 8, y]);
      await __pen.stroke({ pts, id: 77, dt: 8 }, (x, yy) => [x, yy]);
      return { pend, groups: INK.groups().length };
    }, ink);
    assert.ok(r.pend > 0, 'CONTROL: the stroke went in while bands were pending');
    assert.equal(r.groups, n0 + 1, 'the stroke is in memory beside the loaded ink');
    assert.equal(await frame.evaluate(() => __fp.drain()), 0, 'every band drawn');
    const lk = await frame.evaluate(() => __fp.look());
    assert.equal(lk.groups, n0 + 1); assert.deepEqual(lk.miss, [], 'every group, the new stroke too, is on the canvas');
    const file = path.join(bib.root, 'workspace', 'data', 'bible', 'notes', NOTES), t0 = Date.now(); let disk = 0;
    while (Date.now() - t0 < 20000) { try { const j = readNoteJson(file); disk = Object.values((j && j.ink) || {}).reduce((a, arr) => a + arr.length, 0); } catch { /* not written yet */ } if (disk === n0 + 1) break; await new Promise((res) => setTimeout(res, 200)); }
    assert.equal(disk, n0 + 1, 'the save carries the loaded ink and the new stroke');
  } finally { await ctx.close(); }
});
