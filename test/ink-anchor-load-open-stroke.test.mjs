// 载入丢弃未结束的笔画 · load() drops an open stroke (its lift was lost) instead of saving it into the next chapter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENG_INK } from './helpers-app.mjs';
import { makeDom, VERSES } from './helpers-ink-dom.mjs';

test('load() while a stroke is open: the old stroke is not saved into the new chapter by a later pen-down', () => {
  const dom = makeDom({ width: 400 });
  for (const v of VERSES) dom.addVerse(...v);
  const I = dom.PAInkAnchor.attach({ container: dom.container, ink: ENG_INK });
  const y = dom.verses[0].en.getBoundingClientRect().top + 12;
  const ev = (type, x) => dom.ev(type, { pointerType: 'pen', pointerId: 7, clientX: x, clientY: y, buttons: type === 'pointerup' ? 0 : 1, pressure: 0.6, target: dom.container });
  dom.fire('pointerdown:capture', ev('pointerdown', 20));
  dom.fire('w:pointermove', ev('pointermove', 24)); dom.fire('w:pointermove', ev('pointermove', 28));
  assert.ok(I.isDrawing(), 'precondition: a stroke is open');
  I.load([]);
  assert.ok(!I.isDrawing(), 'load closed the open stroke');
  dom.fire('pointerdown:capture', ev('pointerdown', 60)); dom.fire('w:pointerup', ev('pointerup', 60));
  assert.equal(I.groups().length, 1, 'only the new chapter\'s own stroke');
});
