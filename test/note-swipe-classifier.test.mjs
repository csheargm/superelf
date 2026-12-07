// THE SWIPE CLASSIFIER（翻页手势判定）— owner iPad 2026-12-07: with swipe-to-flip ON, a pinky/palm resting on
// the page to start writing still turned it. Synthetic sequences through the REAL routing (extracted by
// test/helpers-panote-routing.mjs); thresholds come from the engine (C.*), never restated (R3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { C, runPad, swipe } from './helpers-panote-routing.mjs';

const T = (pad, id, x, y = 400, o = {}) => ({ id, pt: 'touch', x, y, ...o });
const flipped = (pad, from) => pad.calls.begin.length > 0 && pad.S.cur !== from;

test('the pure verdict: arming, rested, scroll, diagonal, slow, flip', () => {
  const { swipeVerdict: v } = runPad({ noFlip: false });
  assert.equal(v(C.FLIP_ARM_PX - 5, 0, 0, 10), 'arming');
  assert.equal(v(-60, 0, C.FLIP_HOLD_MS + 1, 10), 'rested');
  assert.equal(v(10, 40, 0, 50), 'scroll');
  assert.equal(v(-40, 30, 0, 50), 'diagonal');
  assert.equal(v(-40, 0, 0, Math.ceil(40 / C.FLIP_MIN_SPEED)), 'slow');
  assert.equal(v(-80, 5, 0, 60), 'flip');
  assert.equal(v(-40, 0, 150, 20), 'flip', 'a short pause before a quick move is not "slow" (speed is over the move)');
});

test('a short pause, then a quick swipe, still turns the page', () => {
  const pad = runPad({ noFlip: false }); const from = pad.S.cur;
  pad.at(5000);
  pad.down(pad.ink, T(pad, 7, 600));
  pad.at(150);                                                    // under FLIP_HOLD_MS
  for (const x of [590, 560, 480, 380]) { pad.at(10); pad.move(pad.ink, T(pad, 7, x)); }
  pad.up(pad.ink, T(pad, 7, 380));
  assert.ok(flipped(pad, from));
});

test('the SECOND finger of a two-finger contact never arms a flip of its own', () => {
  const pad = runPad({ noFlip: false }); const from = pad.S.cur;
  pad.at(5000);
  pad.down(pad.ink, T(pad, 7, 300, 700));                         // the pinky
  pad.at(400);                                                    // (not a double-tap)
  pad.down(pad.ink, T(pad, 8, 600));                              // a second contact
  for (const x of [560, 480, 380]) { pad.at(10); pad.move(pad.ink, T(pad, 8, x)); }
  pad.up(pad.ink, T(pad, 8, 380));
  assert.equal(flipped(pad, from), false);
  pad.up(pad.ink, T(pad, 7, 300, 700));
  pad.at(400); swipe(pad, pad.ink, { id: 9 });                    // all fingers up: a swipe works again
  assert.ok(flipped(pad, from));
});

test('past the note edge (Continuous book) the turn is decided at RELEASE: a pen or short drag calls it off', () => {
  const run = (act) => {
    const pad = runPad({ noFlip: false, cur: 2 }); const goes = [];
    pad.S.edgeCan = () => true; pad.S.edgeGo = (d) => goes.push(d);
    pad.at(5000);
    pad.down(pad.ink, T(pad, 7, 600));
    for (const x of [560, 520]) { pad.at(10); pad.move(pad.ink, T(pad, 7, x)); }
    act(pad); return goes;
  };
  assert.deepEqual(run((p) => { p.move(p.ink, T(p, 7, 150)); p.up(p.ink, T(p, 7, 150)); }), [1], 'a full swipe turns to the next day');
  assert.deepEqual(run((p) => p.up(p.ink, T(p, 7, 520))), [], 'released early (short drag): no turn');
  assert.deepEqual(run((p) => { p.move(p.ink, { id: 2, pt: 'pen', x: 300, y: 300, buttons: 0, pressure: 0 }); p.up(p.ink, T(p, 7, 150)); }), [], 'a pen hover calls it off');
  assert.deepEqual(run((p) => { p.down(p.ink, T(p, 8, 200, 700)); p.up(p.ink, T(p, 7, 150)); }), [], 'a second touch calls it off');
});

test('a genuine quick finger swipe still turns the page (the feature survives)', () => {
  const pad = runPad({ noFlip: false }); const from = pad.S.cur;
  pad.at(5000);
  pad.down(pad.ink, T(pad, 7, 600));
  for (const x of [560, 480, 380, 260]) { pad.at(16); pad.move(pad.ink, T(pad, 7, x)); }
  pad.up(pad.ink, T(pad, 7, 260));
  assert.ok(flipped(pad, from), 'a ~2.5 px/ms horizontal swipe flips');
});

test('resting pinky, then the pen: no flip, before or after the nib', () => {
  const pad = runPad({ noFlip: false }); const from = pad.S.cur;
  pad.down(pad.ink, T(pad, 1, 620, 700));
  pad.at(C.FLIP_HOLD_MS + 100);                                   // the hand rests while the nib comes down
  for (const x of [600, 570, 520]) { pad.at(16); pad.move(pad.ink, T(pad, 1, x, 700)); }
  pad.down(pad.ink, { id: 2, pt: 'pen', x: 300, y: 300 });
  pad.up(pad.ink, T(pad, 1, 520, 700));
  assert.equal(flipped(pad, from), false);
});

test('a slow palm slide (under FLIP_MIN_SPEED) is refused', () => {
  const pad = runPad({ noFlip: false }); const from = pad.S.cur;
  pad.down(pad.ink, T(pad, 1, 600));
  const step = 10, ms = Math.ceil(step / (C.FLIP_MIN_SPEED / 2));  // half the minimum speed
  for (let x = 600 - step; x >= 400; x -= step) { pad.at(ms); pad.move(pad.ink, T(pad, 1, x)); }
  pad.up(pad.ink, T(pad, 1, 400));
  assert.equal(flipped(pad, from), false);
});

test('a large-contact touch (palm-sized width/height) never flips, even fast', () => {
  const big = C.PALM_CONTACT_PX + 30;
  const pad = runPad({ noFlip: false }); const from = pad.S.cur;
  swipe(pad, pad.ink, { id: 7 });                                 // control: a fingertip flips
  assert.ok(flipped(pad, from));
  const palm = runPad({ noFlip: false }); const f2 = palm.S.cur;
  palm.down(palm.ink, T(palm, 7, 600, 400, { w: big, h: big }));
  for (const x of [500, 400, 300]) palm.move(palm.ink, T(palm, 7, x, 400, { w: big, h: big }));
  palm.up(palm.ink, T(palm, 7, 300, 400, { w: big, h: big }));
  assert.equal(flipped(palm, f2), false);
});

test('a touch soon after a pen HOVER is the writing hand; after FLIP_PEN_RECENT_MS it may flip', () => {
  const pad = runPad({ noFlip: false }); const from = pad.S.cur;
  pad.move(pad.ink, { id: 2, pt: 'pen', x: 300, y: 300, buttons: 0, pressure: 0 });   // hover only: Scribble ate no down
  pad.at(C.FLIP_PEN_RECENT_MS - 200);
  swipe(pad, pad.ink, { id: 7 });
  assert.equal(flipped(pad, from), false, 'pen hover in the window → no flip');
  pad.at(C.FLIP_PEN_RECENT_MS + 50);
  swipe(pad, pad.ink, { id: 8 });
  assert.ok(flipped(pad, from), 'past the window a swipe flips');
});

test('a second touch or a pen move mid-gesture cancels a live flip and snaps back', () => {
  for (const intrude of ['touch', 'pen']) {
    const pad = runPad({ noFlip: false }); const from = pad.S.cur;
    pad.at(5000);
    pad.down(pad.ink, T(pad, 7, 600));
    for (const x of [560, 500]) pad.move(pad.ink, T(pad, 7, x));
    assert.equal(pad.calls.begin.length, 1, `${intrude}: precondition: the flip began`);
    if (intrude === 'touch') pad.down(pad.ink, T(pad, 8, 200, 700));
    else pad.move(pad.ink, { id: 2, pt: 'pen', x: 300, y: 300, buttons: 0, pressure: 0 });
    assert.deepEqual(pad.calls.end, [false], `${intrude}: snapped back`);
    pad.up(pad.ink, T(pad, 7, 300));
    assert.equal(pad.S.cur, from, `${intrude}: the page did not turn`);
  }
});

test('a diagonal drag is neither a flip nor a scroll', () => {
  const pad = runPad({ noFlip: false }); const from = pad.S.cur;
  pad.down(pad.ink, T(pad, 7, 600, 400));
  pad.move(pad.ink, T(pad, 7, 570, 425));
  pad.move(pad.ink, T(pad, 7, 500, 480));
  pad.up(pad.ink, T(pad, 7, 500, 480));
  assert.equal(flipped(pad, from), false);
});

test('a palm-sized contact does not scroll the page either', () => {
  const big = C.PALM_CONTACT_PX + 30;
  const pad = runPad({ noFlip: false }); pad.stage.scrollTop = 200;
  pad.down(pad.ink, T(pad, 11, 560, 700, { w: big, h: big }));
  for (const y of [676, 640, 600]) { pad.at(16); pad.move(pad.ink, T(pad, 11, 560, y, { w: big, h: big })); }
  assert.equal(pad.stage.scrollTop, 200);
  const finger = runPad({ noFlip: false }); finger.stage.scrollTop = 200;   // control: a fingertip scrolls
  finger.down(finger.ink, T(finger, 11, 560, 700));
  for (const y of [676, 640, 600]) { finger.at(16); finger.move(finger.ink, T(finger, 11, 560, y)); }
  assert.ok(finger.stage.scrollTop > 200);
});

test('jitter while resting does not start the movement clock: rest past FLIP_HOLD_MS then slide = no flip', () => {
  const pad = runPad({ noFlip: false }); const from = pad.S.cur;
  pad.at(5000);
  pad.down(pad.ink, T(pad, 7, 600));
  pad.at(10); pad.move(pad.ink, T(pad, 7, 600 - (C.FLIP_STILL_PX - 1)));   // jitter
  pad.at(C.FLIP_HOLD_MS + 50);
  for (const x of [560, 480, 380]) { pad.at(10); pad.move(pad.ink, T(pad, 7, x)); }
  pad.up(pad.ink, T(pad, 7, 380));
  assert.equal(flipped(pad, from), false);
});

test('a contact reported palm-sized at RELEASE never commits a turn', () => {
  const big = C.PALM_CONTACT_PX + 30;
  const pad = runPad({ noFlip: false }); const from = pad.S.cur;
  pad.at(5000);
  pad.down(pad.ink, T(pad, 7, 600));
  for (const x of [560, 480, 300]) { pad.at(10); pad.move(pad.ink, T(pad, 7, x)); }
  pad.up(pad.ink, T(pad, 7, 300, 400, { w: big, h: big }));
  assert.deepEqual(pad.calls.end, [false]);
  pad.at(C.FLIP_MS + 50);                                         // the snap-back settles
  assert.equal(pad.S.cur, from);
});
