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

// A HOVER SAMPLE INSIDE A CONTACT（书写中的悬停采样）. Owner iPad, 2026-12-13: Chinese handwriting lost small pieces.
// 34d6173c (v5.60.7) ended the live stroke on ANY pen move with buttons 0, before reading its pointerId, so one
// buttons-0 sample landing inside a contact split the stroke in two and dropped the segment between the halves.
// Each REPRO was red on main 567cce38 (startStroke 2, committed 2: the stroke was split).
const strokeWithHover = (pad, hover) => {
  pad.down(pad.ink, { ...PEN, x: 100, y: 200 });
  for (let i = 1; i <= 8; i++) {
    pad.at(8);
    if (i === 3) { pad.move(pad.ink, { ...hover, x: 100 + i * 10 - 5, y: 200, buttons: 0, pressure: 0 }); pad.at(2); }
    pad.move(pad.ink, { ...PEN, x: 100 + i * 10, y: 200 });
  }
  pad.up(pad.ink, { ...PEN, x: 180, y: 200 });
};
test('REPRO a buttons-0 sample from ANOTHER pointerId inside a contact: one stroke, every contact sample extends it', () => {
  const pad = runPad();
  strokeWithHover(pad, { id: 1, pt: 'pen' });
  assert.equal(pad.calls.startStroke, 1, 'the stroke was not split');
  assert.equal(pad.calls.committed, 1, 'one stroke saved');
  assert.equal(pad.calls.extendBy.filter((i) => i === PEN.id).length, 8, 'all 8 contact samples are in the stroke');
  assert.equal(pad.calls.extendBy.filter((i) => i === 1).length, 0, 'the hover sample adds no point');
});
test('REPRO ONE buttons-0 sample from the OWNING pointerId inside a contact: one stroke, no gap', () => {
  const pad = runPad();
  strokeWithHover(pad, PEN);
  assert.equal(pad.calls.startStroke, 1, 'the stroke was not split');
  assert.equal(pad.calls.committed, 1);
  assert.equal(pad.calls.extendBy.length, 8, 'the 8 contact samples extend it; the hover sample does not');
});
test('CONTROL two buttons-0 samples in a row from the owner end the stroke (the lost-pointerup backstop)', () => {
  const pad = runPad();
  write(pad, PEN, 200);
  pad.move(pad.ink, { ...PEN, x: 210, y: 200, buttons: 0, pressure: 0 }); pad.at(4);
  assert.equal(pad.S.drawing, true, 'one hover sample alone does not end a stroke the nib may still be drawing');
  pad.move(pad.ink, { ...PEN, x: 212, y: 200, buttons: 0, pressure: 0 });
  assert.equal(pad.S.drawing, false, 'the second ends it');
  assert.equal(pad.S.penId, null);
  assert.equal(pad.calls.committed, 1);
});
test('CONTROL one buttons-0 sample from the owner long after its last contact sample ends the stroke', () => {
  const pad = runPad();
  write(pad, PEN, 200);
  pad.at(60);                                             // no contact sample for 60 ms: the nib is up, its lift was lost
  pad.move(pad.ink, { ...PEN, x: 300, y: 300, buttons: 0, pressure: 0 });
  assert.equal(pad.S.drawing, false);
  assert.equal(pad.calls.committed, 1);
});

test('REPRO lost pointerup, then hover under ANOTHER pointerId: the stroke is saved, the pen let go, a finger flips again', () => {
  // Review of fix 1: the foreign-id hover returned before the time check, so with a lost lift the stroke stayed open and
  // the pen held (finger flip and scroll refused as palm) until the next Pencil touch. Red before: drawing true, penId 2.
  const pad = runPad();
  write(pad, PEN, 200);                                   // the lift never arrives
  const mark = pad.calls.extendStroke;
  for (let x = 300; x <= 500; x += 8) { pad.move(pad.ink, { id: 1, pt: 'pen', x, y: 300, buttons: 0, pressure: 0 }); pad.at(8); }
  assert.equal(pad.calls.extendStroke, mark, 'the hover draws nothing');
  assert.equal(pad.S.drawing, false, 'the stroke is ended');
  assert.equal(pad.S.penId, null, 'the pen is let go');
  assert.equal(pad.calls.committed, 1, 'the stroke written before the lost lift is kept');
  pad.at(3000);
  pad.down(pad.ink, { id: 5, pt: 'touch', x: 620, y: 700 }); pad.at(16);
  for (const x of [600, 560, 500, 420, 300]) { pad.move(pad.ink, { id: 5, pt: 'touch', x, y: 700 }); pad.at(16); }
  pad.up(pad.ink, { id: 5, pt: 'touch', x: 300, y: 700 });
  assert.equal(pad.calls.begin.length, 1, 'a finger swipe after it flips the page');
});

// THE LIFT POINT（抬笔点）: the pad's onUp never added the pointerup position, so a flick's tail past its last move was
// lost. The owning pen's pointerup now goes to tailStroke (liftTail: test/ink-stroke-ends.test.mjs) before the stroke ends.
test('REPRO the owning pen\'s pointerup reaches the stroke before it ends; a cancel and another pen do not', () => {
  const pad = runPad();
  write(pad, PEN, 200);
  pad.up(pad.ink, { ...PEN, x: 215, y: 205 });
  assert.deepEqual(pad.calls.tail, [{ id: PEN.id, x: 215, drawing: true }], 'the lift point is offered to the open stroke');
  assert.equal(pad.calls.committed, 1);
  write(pad, PEN, 300);
  pad.up(pad.ink, { id: 9, pt: 'pen', x: 400, y: 300 });                 // another pen's lift: not this stroke's
  pad.cancel(pad.ink, { ...PEN, x: 500, y: 300 });                       // a cancel carries no trusted position
  assert.equal(pad.calls.tail.length, 1, 'neither reaches the stroke');
  assert.equal(pad.calls.committed, 2, 'the cancelled stroke is still kept');
});

// A lift seen OFF ink (onPenGone: capture lost, e.g. the nib lifted over the toolbar) has missed the moves between, so
// its far position must not join the stroke: it drew a straight phantom line to the toolbar (review 2026-12-14).
test('REPRO the owning pen\'s lift hit-tested off ink is not added to the stroke; the stroke is still saved', () => {
  const pad = runPad();
  write(pad, PEN, 200);
  pad.up(pad.toolbar, { ...PEN, x: 700, y: 20 });
  assert.deepEqual(pad.calls.tail, [], 'the far lift point is not offered to the stroke');
  assert.equal(pad.calls.committed, 1, 'the stroke is saved');
  assert.equal(pad.S.drawing, false);
});
