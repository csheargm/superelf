// 笔画两端 · The ends of a stroke: a dot whose samples all coincide, and the lift point of a flick. Owner iPad + Apple
// Pencil, 2026-12-13: Chinese handwriting lost small pieces. Driven on the SHIPPED renderer (PANote.ink, extracted by
// test/helpers-app.mjs inkModule) with a context that records its calls. Real pixels: note-ink-pieces-e2e, ink-verse-pieces-e2e.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENG_INK } from './helpers-app.mjs';

const rec = () => { const ops = []; const ctx = { ops };
  for (const m of ['save', 'restore', 'beginPath', 'moveTo', 'lineTo', 'quadraticCurveTo', 'arc', 'fill', 'stroke']) ctx[m] = (...a) => ops.push([m, ...a]);
  return ctx; };
const count = (ctx, m) => ctx.ops.filter((o) => o[0] === m).length;
const P = (x, y, p = 0.5) => ({ x, y, p });

// WebKit paints NOTHING for a zero-length line or curve, even with round caps (probe canvas-caps.mjs: 0 px in WebKit,
// 16 in Chromium); only one sample took the arc. A 丶 dot whose samples coincide vanished at the next whole redraw.
test('a stroke whose samples all lie on one spot is drawn as a filled dot (drawStroke and drawPens)', () => {
  for (const pts of [[P(10, 10), P(10, 10)], [P(10, 10), P(10.3, 10.2), P(10.1, 9.8)]]) {
    const a = rec(); ENG_INK.drawStroke(a, pts, '#123456', 2, 'pen');
    assert.equal(count(a, 'arc'), 1, `drawStroke: one dot for ${JSON.stringify(pts)}`); assert.equal(count(a, 'fill'), 1);
    assert.equal(count(a, 'stroke'), 0, 'no zero-length line');
    const b = rec(); ENG_INK.drawPens(b, [{ c: '#123456', p: pts }], (s) => s.p, () => 2);
    assert.equal(count(b, 'arc'), 1, 'drawPens: the same dot'); assert.equal(count(b, 'fill'), 1);
  }
});
test('CONTROL a stroke that moves more than the dot threshold is drawn as a line', () => {
  const pts = [P(10, 10), P(12, 10)];
  const a = rec(); ENG_INK.drawStroke(a, pts, '#123456', 2, 'pen');
  assert.equal(count(a, 'arc'), 0); assert.ok(count(a, 'stroke') > 0);
  const b = rec(); ENG_INK.drawPens(b, [{ c: '#123456', p: pts }], (s) => s.p, () => 2);
  assert.equal(count(b, 'arc'), 0); assert.ok(count(b, 'stroke') > 0);
});

// THE LIFT POINT（抬笔点）: the pointerup position was never added to a stroke (pad onUp, verse ink onUp), so the tail of a
// flick (撇, 提, 钩) past the last move was lost (probe out-upfar.json: 20 of 20 strokes stored 4 of 5 points, no ink at
// the lift point). liftTail(pts, q) adds q when it lies more than UP_TAIL_PX from the last sample, at that pressure.
test('liftTail adds the lift point past the last sample, and nothing for a lift on it', () => {
  assert.equal(typeof ENG_INK.liftTail, 'function', 'the shared renderer exports liftTail (pad and verse ink use one rule)');
  const pts = [P(10, 10, 0.4), P(14, 12, 0.7)];
  assert.equal(ENG_INK.liftTail(pts, P(26, 18, 0.5)), true);
  assert.deepEqual(pts[2], { x: 26, y: 18, p: 0.7 }, 'the lift point, at the last sample\'s pressure (a lift reports 0)');
  assert.equal(ENG_INK.liftTail(pts, P(26.2, 18.1, 0.5)), false, 'a lift on the last sample adds nothing');
  assert.equal(pts.length, 3);
  assert.equal(ENG_INK.liftTail([], P(1, 1)), false, 'no stroke: nothing');
});
