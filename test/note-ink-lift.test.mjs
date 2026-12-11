// A STROKE ALWAYS ENDS ON LIFT OR HOVER（抬笔即收笔）— the phantom stroke.
// Scribble can take the Pencil's pointerup, leaving drawing=true: the next hover or contact used to
// extend the old stroke with a connector line, and a new pen-down replaced (lost) the open stroke.
// Driven through the SHIPPED routing (test/helpers-panote-routing.mjs). Each REPRO was red before the fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runPad } from './helpers-panote-routing.mjs';

const PEN = { id: 2, pt: 'pen' };
const write = (pad, pen, y) => { pad.down(pad.ink, { ...pen, x: 100, y }); for (let x = 110; x <= 200; x += 10) { pad.move(pad.ink, { ...pen, x, y }); pad.at(8); } };

test('REPRO lost pointerup then hover moves: no point is added and the stroke is saved', () => {
  const pad = runPad();
  write(pad, PEN, 200);                                   // the lift never arrives
  const mark = pad.calls.extendStroke;
  for (let x = 300; x <= 400; x += 20) { pad.move(pad.ink, { ...PEN, x, y: 300, buttons: 0, pressure: 0 }); pad.at(8); }
  assert.equal(pad.calls.extendStroke, mark, 'a hovering pen draws nothing');
  assert.equal(pad.S.drawing, false);
  assert.equal(pad.S.penId, null, 'the pen is let go, so touch scroll and flip work again');
  assert.equal(pad.calls.committed, 1, 'the stroke written before the lost lift is kept');
});

test('REPRO pen-down while a stroke is still open: both strokes are kept', () => {
  const pad = runPad();
  write(pad, PEN, 200);                                   // lost lift
  write(pad, PEN, 300);                                   // next word, same pointerId
  pad.up(pad.ink, { ...PEN, x: 200, y: 300 });
  assert.equal(pad.calls.lostStrokes, 0, 'the open stroke was not thrown away');
  assert.equal(pad.calls.committed, 2);
});

test('REPRO a new pointerId after a lost lift starts a fresh stroke', () => {
  const pad = runPad();
  write(pad, PEN, 200);                                   // lost lift
  const NEXT = { id: 7, pt: 'pen' };
  for (let x = 110; x <= 200; x += 10) { pad.move(pad.ink, { ...NEXT, x, y: 300 }); pad.at(8); }   // its pointerdown lost too
  assert.ok(pad.calls.extendBy.filter((i) => i === NEXT.id).length > 0, 'the new contact inks');
  pad.up(pad.ink, { ...NEXT, x: 200, y: 300 });
  assert.equal(pad.calls.lostStrokes, 0);
  assert.equal(pad.calls.committed, 2);
});

test('CONTROL a normal stroke with its lift: one stroke, hover after it draws nothing', () => {
  const pad = runPad();
  write(pad, PEN, 200);
  pad.up(pad.ink, { ...PEN, x: 200, y: 200 });
  const mark = pad.calls.extendStroke;
  pad.move(pad.ink, { ...PEN, x: 300, y: 300, buttons: 0, pressure: 0 });
  assert.equal(pad.calls.extendStroke, mark);
  assert.equal(pad.calls.committed, 1);
});
