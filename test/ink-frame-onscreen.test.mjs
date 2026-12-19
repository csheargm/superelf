// 转屏后笔迹不出屏 · Verse handwriting held at the readable floor scale stays on screen (owner iPad + Apple Pencil,
// 2026-12-18: written in landscape, the line's last character was cut at the right edge in portrait). Below MIN_LINE_S
// the writing used to run off the column and past the canvas. Now the line's writing slides left until its right end
// meets the column's, never past the line's start. Runs the shipped PAInkFrame / PAInkAnchor on the fake layout DOM
// (helpers-ink-dom). Each REPRO was red on main 57776f44; the e2e twin: test/ink-verse-rotate-e2e.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENG_INK } from './helpers-app.mjs';
import { PADL, makeDom } from './helpers-ink-dom.mjs';

const TEXT = 'But now, having died to what bound us, we have been released from the law';
function letter(dom, x, y, id) {   // a small handwriting stroke, 10 px wide, top-left at (x, y)
  const pts = [[x, y], [x + 5, y + 10], [x + 10, y]];
  dom.fire('pointerdown:capture', dom.ev('pointerdown', { pointerType: 'pen', pointerId: id, clientX: pts[0][0], clientY: pts[0][1], pressure: 0.5 }));
  for (const [cx, cy] of pts.slice(1)) dom.fire('w:pointermove', dom.ev('pointermove', { pointerType: 'pen', pointerId: id, clientX: cx, clientY: cy, buttons: 1, pressure: 0.5 }));
  dom.fire('w:pointerup', dom.ev('pointerup', { pointerType: 'pen', pointerId: id, clientX: pts[2][0], clientY: pts[2][1], buttons: 0 }));
}
const setWidth = (dom, w) => { dom.L.width = w; dom.fire('w:resize', dom.ev('resize')); dom.flush(); };
const rightEdge = (I) => Math.max(...I.placements().map((p) => p.at.ox + 10 * p.at.s));
const leftEdge = (I) => Math.min(...I.placements().map((p) => p.at.ox));

test('REPRO pure: past the floor scale, placeLine slides the line\'s writing left so its right end meets the column', () => {
  const Fr = makeDom().window.PAInkFrame;
  const items = [{ fx: 200, fy: 0, ext: { w: 100, h: 10 } }, { fx: 500, fy: 5, ext: { w: 100, h: 10 } }];
  const at = Fr.placeLine({ left: 10, top: 50 }, 300, items);
  assert.equal(at[0].s, Fr.MIN_LINE_S, 'held at the floor');
  assert.deepEqual(at.map((a) => Math.round(a.ox * 100) / 100), [70, 250], 'slid left by 60 px');
  assert.equal(Math.round((at[1].ox + 100 * at[1].s) * 100) / 100, 10 + 300, 'its right end is the column\'s');
  // CONTROLS: writing that starts at the line's start cannot slide (it runs off, as before); one that fits never slides
  assert.equal(Fr.placeLine({ left: 10, top: 50 }, 100, [{ fx: 0, fy: 0, ext: { w: 400, h: 10 } }])[0].ox, 10, 'never past the line\'s start');
  assert.deepEqual(Fr.placeLine({ left: 10, top: 50 }, 320, [{ fx: 0, fy: 0, ext: { w: 100, h: 10 } }, { fx: 300, fy: 5, ext: { w: 100, h: 10 } }]),
    [{ ox: 10, oy: 50, s: 0.8 }, { ox: 250, oy: 54, s: 0.8 }], 'shrunk to fit: no slide, the shape of the output unchanged');
});

test('REPRO writing at the right end of a wide line stays inside a much narrower column; the records never change', () => {
  const dom = makeDom({ width: 600 });
  const v = dom.addVerse(6, TEXT, '但我们既然在捆我们的律法上死了');
  const I = dom.PAInkAnchor.attach({ container: dom.container, ink: ENG_INK });
  for (let i = 0; i < 12; i++) letter(dom, 400 + i * 14, v.en.top + 6, 10 + i);   // x 400..574 on a 576 px column
  const wide = I.placements().map((p) => p.at), records = JSON.stringify(I.groups());
  setWidth(dom, 300);   // a 276 px column: 0.48 to fit, so held at 0.6, which used to put the writing 66 px past the column
  const col = 300 - 2 * PADL;
  assert.ok(I.placements().every((p) => p.at.s === dom.window.PAInkFrame.MIN_LINE_S), 'held at the floor scale');
  assert.ok(rightEdge(I) <= PADL + col + 0.01, `the writing ends inside the column: right edge ${rightEdge(I)} > ${PADL + col}`);
  assert.ok(leftEdge(I) >= PADL - 0.01, 'and never starts before the line');
  assert.equal(JSON.stringify(I.groups()), records, 'rotation is display only: the records are never rewritten');
  setWidth(dom, 600);
  assert.deepEqual(I.placements().map((p) => p.at), wide, 'back on the wide line: drawn exactly where it was written');
});

test('a stroke written beside slid writing stays where the pen put it', () => {
  const dom = makeDom({ width: 600 });
  const v = dom.addVerse(6, TEXT, '但我们既然在捆我们的律法上死了');
  const I = dom.PAInkAnchor.attach({ container: dom.container, ink: ENG_INK });
  for (let i = 0; i < 12; i++) letter(dom, 400 + i * 14, v.en.top + 6, 10 + i);
  setWidth(dom, 300);
  const before = I.placements().map((p) => p.at.ox), x = Math.round(before[before.length - 1] - 40);
  letter(dom, x, v.en.top + 6, 98); letter(dom, x + 12, v.en.top + 6, 99);   // two quick strokes: a burst, both go onto the slid line
  const gs = I.groups().slice(-2), at = gs.map((g) => I.placements().find((p) => p.g === g).at);
  assert.ok(gs.every((g) => g.frame === 'line'), 'precondition: both are on the line frame');
  assert.ok(at[0].sh > 0, 'precondition: the line is slid');
  assert.deepEqual(at.map((a) => Math.round(a.ox)), [x, x + 12], 'each drawn where the pen went');
  assert.equal(I.groups().length, 14, 'every stroke kept');
});
