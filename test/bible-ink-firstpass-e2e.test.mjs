// 首次滚动卡顿 · The first scroll through a heavily inked chapter (owner, 2026-12-20, iPad landscape, v5.86.0, a video):
// "At the beginning the scrolling is sluggish; once the handwriting is loaded and passed, the scrolling seems smooth."
// The chapter's ink arrives (INK.load) while the reader already scrolls, and the whole chapter's ink was measured and drawn
// in ONE task the scroll waited behind (harness, Romans 8 with 936 synthetic groups: one 550 ms frame at 4x CPU in Chromium,
// 209 ms in WebKit; the second pass ran no ink code at all). Review (same day): drawing in bands was not enough, the load task
// in WebKit was nearly all MEASURING (placements()). Now a load is progressive: verse units are placed and drawn a slice a
// frame, nearest the view first (web/ink-paint.inline.html, PAInkPaint.progress and CFG); placements are those of one pass.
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
const ENGINE = process.env.PA_E2E_ENGINE || 'chromium';
const FRINGE = 3;          // WebKit only: the most a pixel may differ from a whole repaint (of 255, premultiplied); measured 1-2 (see check())

let bib;
before(async () => { if (skip) return; bib = await startBible(); });
after(async () => { if (bib) await bib.stop(); });

// In the frame: window.__fp = {synth, pass, drain, look, versusWhole, pending, identity, measured, draws, open}.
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
  const ctx = INK.canvas.getContext('2d'); let draws = 0, rects = 0;
  for (const k of ['stroke', 'fill']) { const f = ctx[k]; ctx[k] = function () { draws++; return f.apply(this, arguments); }; }
  // Measuring: every Range rect read (placements() anchors words with Ranges). Counts, not time: the speed pin below.
  for (const k of ['getBoundingClientRect', 'getClientRects']) { const f = Range.prototype[k]; Range.prototype[k] = function () { rects++; return f.apply(this, arguments); }; }
  function measured(fn) { const r0 = rects; fn(); return rects - r0; }
  // A chapter open as the host does it (loadChapter): the last chapter's ink goes first, so this one loads into an empty canvas.
  const open = (k) => { INK.load({}); INK.load(k); };
  // One pass top to bottom, STEP_PX a frame; with `ink`, INK.load(ink) at frame `loadAt` (timed, its draws counted).
  async function pass({ ink, loadAt, step, long }) {
    list.scrollTop = 0; await frameDone(); await frameDone();
    const gaps = [], slow = []; let last = performance.now(), loadMs = null, syncDraws = null, syncRects = null, draws0 = draws;
    for (let i = 0; i < 3000 && list.scrollTop < list.scrollHeight - list.clientHeight - 1; i++) {
      if (ink && i === loadAt) { const d0 = draws, r0 = rects, a = performance.now(); INK.load(ink); loadMs = performance.now() - a; syncDraws = draws - d0; syncRects = rects - r0; }
      list.scrollTop += step; await frameDone(); const t = performance.now(); gaps.push(t - last);
      if (t - last > long) slow.push({ frame: i, ms: Math.round(t - last), draws: draws - draws0, pending: pending() });
      last = t;
    }
    const worst = Math.max(...gaps.slice(1)), over50 = gaps.slice(1).filter((g) => g > long).length;
    return { frames: gaps.length, worst: Math.round(worst), over50, loadMs: loadMs && Math.round(loadMs), syncDraws, syncRects, passDraws: draws - draws0, pending: pending(), slow };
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
  // The canvas against the same canvas drawn in ONE whole repaint (render(): the layout changed). Per pixel, premultiplied
  // (an alpha-1 pixel's colour is noise): how many differ, by how much at most, and how many are inked.
  async function versusWhole() {
    const c = INK.canvas, x = c.getContext('2d'), A = x.getImageData(0, 0, c.width, c.height).data;
    INK.render(); await frameDone(); const B = x.getImageData(0, 0, c.width, c.height).data;
    let n = 0, max = 0, inked = 0;
    for (let i = 0; i < A.length; i += 4) { if (A[i + 3]) inked++; if (A[i] === B[i] && A[i + 1] === B[i + 1] && A[i + 2] === B[i + 2] && A[i + 3] === B[i + 3]) continue;
      let d = Math.abs(A[i + 3] - B[i + 3]); for (let k = 0; k < 3; k++) d = Math.max(d, Math.abs(A[i + k] * A[i + 3] - B[i + k] * B[i + 3]) / 255);
      n++; max = Math.max(max, d); }
    return { n, max: Math.round(max * 10) / 10, inked };
  }
  // The slice identity in this browser's layout: each verse unit's placements (INK.placements(keep), what a progressive load
  // measures) against one whole pass, byte for byte. Units as PAInkPaint makes them (verses joined by a cluster).
  function identity() {
    const gs = INK.groups(), rows = new Map(); for (const v of list.querySelectorAll('.verse')) rows.set(+v.dataset.n, { top: 0, height: 1 });
    const units = PAInkPaint.unitsOf(gs, rows, () => false), got = new Map(), key = (g) => (g.verse == null ? '-' : g.verse);
    for (const u of units) for (const p of INK.placements((g) => u.keep.has(key(g)))) got.set(p.g, p);
    const js = (pl) => JSON.stringify(pl.map((p) => p && [p.g.verse, p.g.lang, p.at, p.orphan]));
    return { units: units.length, same: js(gs.map((g) => got.get(g))) === js(INK.placements()) };
  }
  window.__fp = { synth, pass, drain, look, versusWhole, pending, identity, measured, draws: () => draws, open };
});

async function openJohn3(ctx) {
  const { page, frame } = await openBible(bib, ctx);
  await frame.evaluate(() => INK.load({}));   // a known start on this throwaway server
  await install(frame);
  return { page, frame, ink: await frame.evaluate(() => __fp.synth()) };
}
const strokesOf = (ink) => Object.values(ink).reduce((a, arr) => a + arr.reduce((b, g) => b + g.strokes.length, 0), 0);

test('ink that arrives mid-scroll: the load measures and draws one slice, the rest follows a slice a frame, and the first pass is as smooth as the second', { skip, timeout: 240000 }, async () => {
  const ctx = await bib.browser.newContext({ viewport: VIEW, deviceScaleFactor: 2 });
  try {
    const { frame, ink } = await openJohn3(ctx);
    const total = strokesOf(ink);
    assert.ok(total > 900, `CONTROL (R14): heavy ink: ${total} strokes`);
    const p1 = await frame.evaluate(([k, at, st, lg]) => __fp.pass({ ink: k, loadAt: at, step: st, long: lg }), [ink, LOAD_AT, STEP_PX, LONG_MS]);
    assert.equal(await frame.evaluate(() => __fp.drain()), 0, 'every band was drawn after the pass');
    const p2 = await frame.evaluate(([st, lg]) => __fp.pass({ step: st, long: lg }), [STEP_PX, LONG_MS]);
    console.log(JSON.stringify({ engine: ENGINE, view: VIEW, strokes: total, pass1: p1, pass2: p2 }));
    assert.deepEqual(await frame.evaluate(() => __fp.identity()).then((x) => x.same), true, 'each verse unit placed alone is placed as in one whole pass');
    assert.ok(p1.frames > 100 && p2.frames > 100, `CONTROL: both passes scrolled the chapter (${p1.frames}, ${p2.frames} frames)`);
    assert.ok(p1.syncDraws > 0, 'the ink nearest the view starts inside the load (never delayed a frame)');
    assert.ok(p1.syncDraws <= total * IN_VIEW_PART, `the load's own task drew ${p1.syncDraws} of ${total} strokes: one slice`);
    // THE MEASURING PIN (review 2026-12-20): a whole pass's Range reads against the load's own. Reverting the progressive
    // measuring makes the load read them all.
    const wholeRects = await frame.evaluate(() => __fp.measured(() => INK.render()));
    assert.ok(wholeRects > 100, `CONTROL: a whole pass reads Ranges (${wholeRects})`);
    assert.ok(p1.syncRects <= wholeRects * IN_VIEW_PART, `the load's own task read ${p1.syncRects} Range rects, a whole pass ${wholeRects}: one slice`);
    assert.ok(p1.passDraws >= total, `every stroke was drawn during the first pass (${p1.passDraws} draws for ${total} strokes)`);
    assert.equal(p2.passDraws, 0, 'the second pass draws nothing');
    assert.ok(p1.worst <= p2.worst * FACTOR + SLACK_MS, `first pass worst frame ${p1.worst} ms vs second pass ${p2.worst} ms`);
    assert.ok(p1.over50 <= 1, `frames over ${LONG_MS} ms in the first pass: ${p1.over50} (the slices must not stall)`);
  } finally { await ctx.close(); }
});

test('after a progressive load: every stroke is drawn where it is placed, placements and pixels are one whole pass\'s; a rotation, a language switch, A+ and a chapter change mid-load too', { skip, timeout: 300000 }, async () => {
  const ctx = await bib.browser.newContext({ viewport: VIEW, deviceScaleFactor: 2 });
  try {
    const { page, frame, ink } = await openJohn3(ctx);
    const loadMid = () => frame.evaluate((k) => { document.getElementById('verses').scrollTop = 1500; __fp.open(k); return __fp.pending(); }, ink);
    const check = async (tag) => {
      assert.equal(await frame.evaluate(() => __fp.drain()), 0, `${tag}: every band drawn`);
      const lk = await frame.evaluate(() => __fp.look());
      assert.equal(lk.placed, lk.groups, `${tag}: every group is placed`);
      assert.deepEqual(lk.miss, [], `${tag}: every group is on the canvas where it is placed`);
      const id = await frame.evaluate(() => __fp.identity());
      assert.ok(id.units > 10 && id.same, `${tag}: each of ${id.units} verse units placed alone is placed as in one whole pass`);
      const vs = await frame.evaluate(() => __fp.versusWhole()); console.log(JSON.stringify({ engine: ENGINE, tag, versusWhole: vs }));
      assert.ok(vs.inked > 10000, `${tag}: CONTROL: ink is on the canvas (${vs.inked} px)`);
      if (ENGINE !== 'webkit') assert.equal(vs.n, 0, `${tag}: the progressive canvas is the whole repaint's, pixel for pixel (${JSON.stringify(vs)})`);
      // WebKit: a translucent highlighter's faintest edge pixels depend on the OTHER highlighters in the same flush, even far ones
      // (measured 2026-12-20: one highlight drawn alone, or with its own region, leaves a cap pixel at alpha 0; drawn with the
      // highlights of verses 1-4, 1,500 px away, the same pixel is alpha 1). Any partial repaint meets this, the pen lift's too.
      else assert.ok(vs.max <= FRINGE && vs.n * 1000 < vs.inked, `${tag}: the progressive canvas is the whole repaint's but for faint highlight fringe (${JSON.stringify(vs)})`);
    };
    assert.ok(await loadMid() > 0, 'CONTROL: units were left for later (the load is progressive)');
    await check('landscape');
    assert.ok(await loadMid() > 0, 'CONTROL: units pending before the rotation');
    await page.setViewportSize(PORTRAIT);
    await check('rotated to portrait mid-load');
    await page.setViewportSize(VIEW);
    assert.ok(await loadMid() > 0, 'CONTROL: units pending before the language switch');
    await frame.evaluate(() => setOrder(true));   // 经文顺序: English first; the lines swap, the ink follows
    await check('English first mid-load');
    await frame.evaluate(() => setOrder(false));
    assert.ok(await loadMid() > 0, 'CONTROL: units pending before the font size change');
    await frame.evaluate(() => { document.documentElement.style.setProperty('--fs', '1.2'); window.postMessage({ pa: 'prefs', fontScale: 1.2 }, '*'); });   // the shell's A+ (the lines re-wrap)
    await new Promise((r) => setTimeout(r, 300));
    await check('A+ mid-load');
    await frame.evaluate(() => { document.documentElement.style.setProperty('--fs', '1'); window.postMessage({ pa: 'prefs', fontScale: 1 }, '*'); });
    assert.ok(await loadMid() > 0, 'CONTROL: units pending before the chapter change');
    await frame.evaluate(() => goChapter(42, 4));   // John 4, and back: the pending load is dropped with its chapter
    await frame.waitForFunction(() => chapter === 4 && document.querySelectorAll('.verse').length > 20 && !ANN_LOADING, null, { timeout: 30000 });
    assert.equal(await frame.evaluate(() => __fp.pending()), 0, 'nothing of John 3 is still being placed on John 4');
    assert.equal(await frame.evaluate(() => INK.groups().length), 0, 'John 4 has no ink here');
    await frame.evaluate(() => goChapter(42, 3));
    await frame.waitForFunction(() => chapter === 3 && document.querySelectorAll('.verse').length > 20 && !ANN_LOADING, null, { timeout: 30000 });
    assert.ok(await loadMid() > 0, 'CONTROL: John 3 again, loaded mid-chapter');
    await check('John 3 again');
  } finally { await ctx.close(); }
});

test('a stroke, the eraser and undo while a load is still placed and drawn: each kept, on the canvas, in memory and on disk', { skip, timeout: 240000 }, async () => {
  const ctx = await bib.browser.newContext({ viewport: VIEW, deviceScaleFactor: 2 });
  try {
    const { frame, ink } = await openJohn3(ctx);
    const n0 = Object.values(ink).reduce((a, arr) => a + arr.length, 0);
    const r = await frame.evaluate(async (k) => {
      const list = document.getElementById('verses'); list.scrollTop = 0; __fp.open(k); const pend = __fp.pending();
      const el = list.querySelectorAll('.verse')[2].querySelector('.ven'), b = el.getBoundingClientRect(), y = b.top + b.height - 3;
      const pts = []; for (let i = 0; i <= 12; i++) pts.push([b.left + 20 + i * 8, y]);
      await __pen.stroke({ pts, id: 77, dt: 8 }, (x, yy) => [x, yy]);
      return { pend, groups: INK.groups().length };
    }, ink);
    assert.ok(r.pend > 0, 'CONTROL: the stroke went in while units were pending');
    assert.equal(r.groups, n0 + 1, 'the stroke is in memory beside the loaded ink');
    assert.equal(await frame.evaluate(() => __fp.drain()), 0, 'every band drawn');
    const lk = await frame.evaluate(() => __fp.look());
    assert.equal(lk.groups, n0 + 1); assert.deepEqual(lk.miss, [], 'every group, the new stroke too, is on the canvas');
    const file = path.join(bib.root, 'workspace', 'data', 'bible', 'notes', NOTES), t0 = Date.now(); let disk = 0;
    while (Date.now() - t0 < 20000) { try { const j = readNoteJson(file); disk = Object.values((j && j.ink) || {}).reduce((a, arr) => a + arr.length, 0); } catch { /* not written yet */ } if (disk === n0 + 1) break; await new Promise((res) => setTimeout(res, 200)); }
    assert.equal(disk, n0 + 1, 'the save carries the loaded ink and the new stroke');
    // The eraser across a verse while units are pending, then undo: what it crossed goes, and comes back, nothing else moves.
    const e = await frame.evaluate(async (k) => {
      const list = document.getElementById('verses'); list.scrollTop = 0; __fp.open(k); const pend = __fp.pending(), n1 = INK.groups().length;
      INK.setPen({ t: 'erase' }); const el = list.querySelectorAll('.verse')[1].querySelector('.ven'), b = el.getBoundingClientRect(), pts = [];
      for (let x = b.left + 4; x < b.right - 4; x += 4) pts.push([x, b.top - 2]);
      await __pen.stroke({ pts, id: 78, dt: 2 }, (x, y) => [x, y]); const n2 = INK.groups().length;
      INK.undo(); INK.setPen({ t: 'pen' }); return { pend, n1, n2, n3: INK.groups().length };
    }, ink);
    assert.ok(e.pend > 0, 'CONTROL: the eraser went in while units were pending');
    assert.ok(e.n2 < e.n1, `the eraser took what it crossed (${e.n1} -> ${e.n2})`);
    assert.equal(e.n3, e.n1, 'undo brought it back');
    assert.equal(await frame.evaluate(() => __fp.drain()), 0, 'every unit placed');
    const lk2 = await frame.evaluate(() => __fp.look());
    assert.equal(lk2.groups, e.n1); assert.deepEqual(lk2.miss, [], 'after erase and undo every group is on the canvas');
  } finally { await ctx.close(); }
});

// Review round 3 (2026-12-20): the host loads the SAME ink again while it is on screen, at two sites (shared-apps/bible/index.html):
// deleteChapterNote (a note deleted in the drawer: its marks must leave the text) and annReread (the network is back). The
// progressive path cleared the canvas and drew one slice there: 100-136 of ~205 strokes in view blinked off for 1-2 frames
// (WebKit). A load while ink is shown is one whole repaint: every stroke in view is on the canvas when the load's task ends.
test('a re-read of the chapter while its ink is on screen (a note deleted in the drawer; annReread) draws every stroke in view inside the load', { skip, timeout: 240000 }, async () => {
  const ctx = await bib.browser.newContext({ viewport: VIEW, deviceScaleFactor: 2 });
  try {
    const { frame, ink } = await openJohn3(ctx);
    await frame.evaluate(async (k) => {   // the synthetic ink on disk through the host's own writer, then read as a chapter open reads it
      const r = await DATA.write(chapterFile(bookIdx, chapter), JSON.stringify({ ink: k })); if (!r.ok) throw new Error('write: ' + r.error);
      await annReread(); if (ANN_BLOCKED) throw new Error('read: ' + ANN_BLOCKED);
    }, ink);
    assert.ok(await frame.evaluate(() => __fp.pending()) > 0, 'CONTROL: the first read (into an empty canvas) is progressive');
    assert.equal(await frame.evaluate(() => __fp.drain()), 0, 'CONTROL: all of it drawn');
    const seen = [];   // both sites measured first, then judged: a failure names every site it hits
    for (const site of ['drawer note delete', 'annReread']) {
      await frame.evaluate(() => __fp.drain());
      const r = await frame.evaluate(async (site) => {
        const list = document.getElementById('verses'), cv = INK.canvas, f = cv.width / parseFloat(cv.style.width);
        list.scrollTop = 1500; await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
        // Probes taken BEFORE the load (INK.placements() would finish a pending load): each group in view, its first stroke's middle.
        const top = list.scrollTop, bot = top + list.clientHeight, probes = [];
        for (const { g, at } of INK.placements()) { if (!at) continue; const s = g.strokes[0], q = s.p[Math.floor(s.p.length / 2)], x = at.ox + q[0] * at.s, y = at.oy + q[1] * at.s;
          if (y > top && y < bot) probes.push({ x: x * f, y: y * f, n: g.strokes.length }); }
        const load = INK.load; let got = null;
        INK.load = function (x) { const d0 = __fp.draws(); load.call(this, x);   // still the load's own task: what is on the canvas now
          got = { draws: __fp.draws() - d0, pending: __fp.pending(), miss: probes.filter((p) => !__pen.inked(cv, p.x, p.y)).length }; };
        try { if (site === 'annReread') await annReread(); else { const r = await deleteChapterNote({ bookIdx, chapter }); if (!r.ok) throw new Error(r.error); } } finally { INK.load = load; }
        return { probes: probes.length, inView: probes.reduce((a, p) => a + p.n, 0), got };
      }, site);
      console.log(JSON.stringify({ engine: ENGINE, site, ...r })); seen.push([site, r]);
    }
    for (const [site, r] of seen) {
      assert.ok(r.got, `${site}: the host loaded the ink again`);
      assert.ok(r.probes > 50, `${site}: CONTROL: ink in view (${r.probes} groups)`);
      assert.equal(r.got.pending, 0, `${site}: nothing left for later frames`);
      assert.equal(r.got.miss, 0, `${site}: every group in view is on the canvas at the end of the load (${r.got.miss} of ${r.probes} missing)`);
      assert.ok(r.got.draws >= r.inView, `${site}: the load drew ${r.got.draws} pieces for the ${r.inView} strokes in view`);
    }
  } finally { await ctx.close(); }
});
