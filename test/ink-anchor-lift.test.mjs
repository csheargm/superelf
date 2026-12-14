// 经文笔迹的抬笔点与合并采样 · Verse ink keeps the lift point of a flick and every coalesced sample. Owner iPad + Apple
// Pencil, 2026-12-13: Chinese handwriting on verses lost small pieces. Driven on the SHIPPED PAInkAnchor over the fake
// layout DOM (test/helpers-ink-dom.mjs) with the shipped renderer (ENG_INK). Each REPRO was red on main 567cce38.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENG_INK } from './helpers-app.mjs';
import { makeDom, VERSES } from './helpers-ink-dom.mjs';

function mount() {
  const dom = makeDom({ width: 400 });
  for (const v of VERSES) dom.addVerse(...v);
  const I = dom.PAInkAnchor.attach({ container: dom.container, ink: ENG_INK });
  const line = dom.verses[0].zh, y = line.getBoundingClientRect().top + 12;
  const pen = (type, x, extra = {}) => dom.fire(type === 'pointerdown' ? 'pointerdown:capture' : 'w:' + type,
    dom.ev(type, { pointerType: 'pen', pointerId: 7, clientX: x, clientY: y, pressure: type === 'pointerup' ? 0 : 0.6, ...extra }));
  return { dom, I, pen, y };
}
const xs = (I) => I.groups()[0].strokes[0].p.map((q) => q[0]);

test('REPRO a flick whose lift lies past its last move keeps the lift point (the stroke\'s tail)', () => {
  const { I, pen } = mount();
  pen('pointerdown', 20); pen('pointermove', 24); pen('pointermove', 28); pen('pointerup', 40);
  assert.equal(I.groups().length, 1);
  assert.deepEqual(xs(I), [0, 4, 8, 20], 'the lift point is the stroke\'s last point');
});
test('CONTROL a lift on the last move adds no point', () => {
  const { I, pen } = mount();
  pen('pointerdown', 20); pen('pointermove', 24); pen('pointermove', 28); pen('pointerup', 28.2);
  assert.deepEqual(xs(I), [0, 4, 8]);
});

// Verse ink read only the event's own position, never getCoalescedEvents(): iPadOS batches a fast Pencil's samples
// (240 Hz) into one pointermove, so every batched sample was dropped and the stroke's corners were cut. The pad reads them.
test('REPRO a pointermove carrying coalesced samples adds every one of them', () => {
  const { dom, I, pen, y } = mount();
  const sample = (x) => dom.ev('pointermove', { pointerType: 'pen', pointerId: 7, clientX: x, clientY: y, pressure: 0.6 });
  pen('pointerdown', 20);
  pen('pointermove', 32, { getCoalescedEvents: () => [sample(24), sample(28), sample(32)] });
  pen('pointerup', 32);
  assert.deepEqual(xs(I), [0, 4, 8, 12], 'the batched samples at 24 and 28 are in the stroke');
});
test('CONTROL a pointermove with no coalesced samples adds its own point', () => {
  const { I, pen } = mount();
  pen('pointerdown', 20); pen('pointermove', 32, { getCoalescedEvents: () => [] }); pen('pointerup', 32);
  assert.deepEqual(xs(I), [0, 12]);
});
