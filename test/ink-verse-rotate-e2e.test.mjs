// 转屏后笔迹缺失 · Verse handwriting after a rotation (owner iPad + Apple Pencil, 2026-12-18, John 7:46: a line of 7
// handwritten characters complete in landscape showed its last character partly missing in portrait, near the right
// edge). In a REAL browser on a throwaway root (helpers-pen-replay startBible: never the live node, empty data): 7 glyphs
// of 6 fast strokes written toward the right end of a verse line in landscape, then portrait, landscape, a reload and
// portrait again. Stored ink never changes, and every stroke point is drawn inside the canvas and the list's width.
// The narrow case was red before the slide (PAInkFrame.placeLine): 166 points past a 600 px canvas, Chromium. The iPad 11"
// rotation passed before and after (nothing ran off there).
// Pen events are synthetic. PA_E2E_ENGINE=webkit runs it in Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { skip } from './helpers-note-link.mjs';
import { readNoteJson } from '../lib/page-store.mjs';
import { startBible, openBible } from './helpers-pen-replay.mjs';

const GLYPHS = 7, PER = 6, N = GLYPHS * PER;
const SETTLE_MS = 20000;   // the last coalesced save plus a write, with room for a slow CI disk

let bib;
before(async () => { if (skip) return; bib = await startBible(); });
after(async () => { if (bib) await bib.stop(); });

const stored = () => { try { const j = readNoteJson(path.join(bib.root, 'workspace', 'data', 'bible', 'notes', '43-3.json')); return JSON.stringify((j && j.ink) || {}); } catch { return '{}'; /* not written yet */ } };
const strokesIn = (s) => { let n = 0; const o = JSON.parse(s); for (const k of Object.keys(o)) for (const g of o[k]) n += g.strokes.length; return n; };

// 7 glyphs, each 6 short strokes (a 3x2 grid of ticks, no x reversal), from x0 (a fraction of the line's width) to the
// line's right end, 8 ms between samples and 30 ms between strokes.
const write = (frame, vi, x0) => frame.evaluate(async ([VI, X0, G, P]) => {
  const el = document.querySelectorAll('#verses .verse')[VI].querySelector('.ven'); el.scrollIntoView({ block: 'center' }); await __pen.sleep(150);
  const r = el.getBoundingClientRect(), c = document.getElementById('verses').getBoundingClientRect();
  const left = r.left + (c.right - 8 - r.left) * X0, step = (c.right - 8 - left) / G, h = Math.min(18, step * 0.8);
  let id = 40;
  for (let g = 0; g < G; g++) for (let s = 0; s < P; s++) {
    const x = left + g * step + (s % 3) * h / 3, y = r.top + 2 + Math.floor(s / 3) * h / 2, tgt = __pen.send('pointerdown', x, y, { id: ++id, target: el });
    for (let i = 1; i <= 4; i++) { await __pen.sleep(8); __pen.send('pointermove', x + i * h / 16, y + i * h / 10, { id, target: tgt }); }
    __pen.send('pointerup', x + h / 4, y + h / 2.5, { id, target: tgt }); await __pen.sleep(30);
  }
  await __pen.sleep(200);
}, [vi, x0, GLYPHS, PER]);

// Every placed stroke point against the canvas and the list's own width (CSS px), plus the stored records.
const measure = (frame) => frame.evaluate(() => {
  const list = document.getElementById('verses'), cw = parseFloat(INK.canvas.style.width), vis = list.clientWidth;
  let n = 0, pts = 0, offCanvas = 0, offList = 0, maxX = 0;
  for (const { g, at } of INK.placements()) { if (!at) continue; for (const s of g.strokes) { n++; for (const p of s.p) { pts++; const x = at.ox + p[0] * at.s;
    maxX = Math.max(maxX, x); if (x < 0 || x > cw) offCanvas++; if (x > vis) offList++; } } }
  return { n, pts, offCanvas, offList, maxX: Math.round(maxX), canvasW: Math.round(cw), listW: vis, records: JSON.stringify(INK.groups()) };
});

async function settled(want) { const t0 = Date.now(); let s = stored(); while (Date.now() - t0 < SETTLE_MS && strokesIn(s) < want) { await new Promise((r) => setTimeout(r, 200)); s = stored(); } return s; }

// sizes: [landscape, portrait] viewports. x0: where the writing starts, as a fraction of the line's width.
async function rotate(sizes, x0, vi) {
  const [L, P] = sizes, ctx = await bib.browser.newContext({ viewport: L, deviceScaleFactor: 2 });
  const out = [];
  try {
    const base = strokesIn(stored());
    let { page, frame } = await openBible(bib, ctx);
    await write(frame, vi, x0);
    const disk = await settled(base + N);
    const look = async (tag) => { await frame.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); await page.waitForTimeout(300); out.push({ tag, ...(await measure(frame)), disk: stored() }); };
    await look('landscape');
    await page.setViewportSize(P); await look('portrait');
    await page.setViewportSize(L); await look('landscape again');
    ({ page, frame } = await openBible(bib, ctx)); await look('reload');
    await page.setViewportSize(P); await look('portrait after reload');
    return { base, disk, out };
  } finally { await ctx.close(); }
}

function check(r) {
  assert.equal(strokesIn(r.disk) - r.base, N, `every stroke reached the disk: ${strokesIn(r.disk) - r.base}`);
  const first = r.out[0];
  assert.equal(r.out.length, 5, 'CONTROL (R14): all five views were measured');
  // Not just "the same count in every view": a count that is 0, or short, in ALL of them would agree with itself.
  assert.equal(first.n, r.base + N, `every stroke on the disk is placed (this run's ${N} and the ${r.base} already there): ${first.n}`);
  assert.ok(first.pts >= first.n * 2, `every placed stroke carries points to check (${first.pts} points in ${first.n} strokes)`);
  for (const o of r.out) {
    assert.equal(o.disk, r.disk, `${o.tag}: the stored ink never changes`);
    assert.equal(o.records, first.records, `${o.tag}: the records in memory never change`);
    assert.equal(o.n, first.n, `${o.tag}: every stroke is placed`);
    assert.equal(o.pts, first.pts, `${o.tag}: every stroke point is checked`);
    assert.equal(o.offCanvas, 0, `${o.tag}: no stroke point falls off the canvas: ${JSON.stringify({ ...o, records: undefined, disk: undefined })}`);
    assert.equal(o.offList, 0, `${o.tag}: no stroke point falls past the list's width: ${JSON.stringify({ ...o, records: undefined, disk: undefined })}`);
  }
}

test('iPad 11" landscape to portrait and back, and a reload: writing at the line\'s right end stays whole', { skip, timeout: 300000 }, async () => {
  check(await rotate([{ width: 1180, height: 820 }, { width: 820, height: 1180 }], 0.55, 14));
});

test('a much narrower portrait (split view): writing that cannot shrink below the floor still stays on screen', { skip, timeout: 300000 }, async () => {
  check(await rotate([{ width: 1366, height: 1024 }, { width: 600, height: 1024 }], 0.5, 22));
});
