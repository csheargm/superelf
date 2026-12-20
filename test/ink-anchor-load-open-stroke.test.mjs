// 载入时丢弃未结束的笔画 · load() drops an open stroke (its pointerup was lost) instead of letting the next pen-down
// save it into the chapter that load() just brought in (nightly review 2026-12-20, web/ink-anchor.inline.html load).
// The shipped PAInkAnchor over the fake layout DOM (test/helpers-ink-dom.mjs), as test/ink-anchor-lost-lift.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENG_INK } from './helpers-app.mjs';
import { makeDom, VERSES } from './helpers-ink-dom.mjs';

function mount() {
  const dom = makeDom({ width: 400 }), saved = [];
  for (const v of VERSES) dom.addVerse(...v);
  const I = dom.PAInkAnchor.attach({ container: dom.container, ink: ENG_INK, onChange: (packed, list) => saved.push(list) });
  const y = dom.verses[0].en.getBoundingClientRect().top + 12;
  const ev = (type, x) => dom.ev(type, { pointerType: 'pen', pointerId: 7, clientX: x, clientY: y, buttons: type === 'pointerup' ? 0 : 1, pressure: 0.6, target: dom.container });
  const openStroke = () => { dom.fire('pointerdown:capture', ev('pointerdown', 20)); for (const x of [24, 28, 32, 36]) dom.fire('w:pointermove', ev('pointermove', x)); };   // 5 points, no lift
  return { dom, I, ev, saved, openStroke };
}

test('load() while a stroke is open: the next pen-down does not save the old stroke into the new chapter', () => {
  const { dom, I, ev, saved, openStroke } = mount();
  openStroke();
  assert.ok(I.isDrawing(), 'precondition: a stroke is open (its lift was lost)');
  I.load([]);                                                   // the host changes chapter (shared-apps/bible: INK.load([]))
  assert.equal(I.isDrawing(), false, 'load closed the open stroke');
  assert.equal(saved.length, 0, 'load itself saves nothing');
  dom.fire('pointerdown:capture', ev('pointerdown', 60)); dom.fire('w:pointermove', ev('pointermove', 64)); dom.fire('w:pointerup', ev('pointerup', 64));
  assert.equal(I.groups().length, 1, 'only the new chapter\'s own stroke');
  assert.equal(saved.length, 1, 'one save: the new stroke');
  assert.equal(saved[0].length, 1, 'the save holds one group, not the old chapter\'s stroke too');
  assert.ok(I.groups()[0].strokes[0].p.length < 5, 'the kept stroke is the short new one, not the 5-point old one');
});

test('load() while a stroke is open: the late pointerup of the old stroke saves nothing', () => {
  const { dom, I, ev, saved, openStroke } = mount();
  openStroke(); I.load([]);
  dom.fire('w:pointerup', ev('pointerup', 36));
  assert.deepEqual([I.groups().length, saved.length], [0, 0], 'the new chapter stays empty and nothing is written');
});
