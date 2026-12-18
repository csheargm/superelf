// PANote — a MOUSE press that lands while a page turn settles draws, as a nib does (test/note-flip-settle-pen.test.mjs).
// CI 2026-12-18 (test/note-spread-facing-edit-more-e2e, Chromium): a press on the spread's next-day page opened that day
// with the FLIP_MS slide; the next mouse stroke began inside the slide, was refused ('refused-flipping') on its
// pointerdown and every move after, and the whole stroke was lost with no ink and no word. A pen there settles the turn
// and draws; the mouse now takes the same settle path. Runs the SHIPPED routing and flip code (realFlip).
// CONTROL: with the mouse lines cut out of the source, the same press draws nothing (the defect, reproduced).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runPad, makeNode } from './helpers-panote-routing.mjs';
import { decisions } from './helpers-flip-settle.mjs';
import { cut } from './helpers-flip-settle-scenarios.mjs';

const MOUSE = { id: 1, pt: 'mouse', x: 300, y: 400 };
const NO_MOUSE_SETTLE = (s) => cut("host.addEventListener('pointerdown',e=>{ if(e.pointerType==='mouse'&&!onSpreadPic(e)) penLandsInFlip(e); },{capture:true});")(
  cut("listenG(window,'pointerdown',e=>{ if(e.pointerType==='mouse') turnAtNib=flipping; },{capture:true});")(s));
const flipPad = (o = {}) => { const pad = runPad({ realFlip: true, cur: 1, classifier: false, ...o }); pad.at(5000); return pad; };
// A button turn (flipTo, the path a next-day press's slide shares: turnSlide), then a mouse press 100 ms into it.
async function pressMidTurn(o, on = 'ink') {
  const pad = flipPad(o);
  assert.equal(await pad.flipTo(2), true); assert.equal(pad.S.flipping, true, 'precondition: the turn is animating');
  pad.at(100);
  pad.down(pad[on], MOUSE);
  for (let i = 1; i <= 5; i++) { pad.at(16); pad.move(pad.ink, { ...MOUSE, x: 300 + 10 * i }); }
  pad.up(pad.ink, MOUSE);
  return pad;
}

test('a mouse press on the ink while a page turn settles ends the turn and draws the whole stroke, on the new page', async () => {
  const pad = await pressMidTurn();
  assert.equal(pad.S.flipping, false, 'the turn ended at the press');
  assert.deepEqual([pad.calls.startStroke, pad.S.strokePage, pad.S.cur], [1, 2, 2], 'one stroke, on the page turned to');
  assert.equal(pad.calls.committed, 1, 'and it is committed');
  assert.deepEqual(decisions(pad, 'pointerdown', 'mouse'), ['ink:flip-settled-pen>draw']);
});

test('a mouse press that hit-tests off the ink mid-turn (bare stage, the page box slid aside) still draws there', async () => {
  const pad = await pressMidTurn({}, 'stage');
  assert.deepEqual([pad.calls.startStroke, pad.S.strokePage], [1, 2]);
  assert.deepEqual(decisions(pad, 'pointerdown', 'mouse'), ['stage:flip-settled-pen>pen-off-ink>draw']);
});

test('CONTROL: without the mouse settle the same press is refused and the stroke is lost (the CI failure)', async () => {
  const pad = await pressMidTurn({ mutate: NO_MOUSE_SETTLE });
  assert.equal(pad.calls.startStroke, 0, 'no stroke');
  assert.deepEqual(decisions(pad, 'pointerdown', 'mouse'), ['ink:refused-flipping']);
});

test('outside a turn a mouse press on bare stage is a margin and draws nothing; on a bar it leaves a turn alone', async () => {
  const quiet = runPad();
  quiet.down(quiet.stage, { ...MOUSE, x: 10 }); quiet.up(quiet.stage, { ...MOUSE, x: 10 });
  assert.equal(quiet.calls.startStroke, 0, 'a margin press draws nothing');
  const pad = flipPad();
  assert.equal(await pad.flipTo(2), true); pad.at(100);
  pad.down(pad.toolBtn, MOUSE); pad.up(pad.toolBtn, MOUSE);
  assert.equal(pad.S.flipping, true, 'a click on a bar does not cut the animation short');
});

test('a mouse press on the spread\'s facing picture mid-turn is the picture\'s own: no stroke on the live page', async () => {
  const pad = flipPad();
  const pic = makeNode('canvas', pad.stage, { className: 'pnsp-pic' });
  assert.equal(await pad.flipTo(2), true); pad.at(100);
  pad.down(pic, { ...MOUSE, x: 1200 }); pad.up(pic, { ...MOUSE, x: 1200 });
  assert.equal(pad.calls.startStroke, 0, 'the live page takes no stroke from a press on the other page');
});
