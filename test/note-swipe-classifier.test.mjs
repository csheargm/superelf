// THE SWIPE CLASSIFIER（翻页手势判定）— owner iPad 2026-12-07: with swipe-to-flip ON, a pinky/palm resting on
// the page to start writing still turned it. Synthetic sequences through the REAL routing (extracted by
// test/helpers-panote-routing.mjs); thresholds come from the engine (C.*), never restated (R3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { C, runPad, swipe } from './helpers-panote-routing.mjs';

const T = (pad, id, x, y = 400, o = {}) => ({ id, pt: 'touch', x, y, ...o });
const flipped = (pad, from) => pad.calls.begin.length > 0 && pad.S.cur !== from;

test('the pure verdict: arming, rested, scroll, diagonal, slow, flip', () => {
  const { swipeVerdict: v } = runPad();
  assert.equal(v(C.FLIP_ARM_PX - 5, 0, 0, 10), 'arming');
  assert.equal(v(-60, 0, C.FLIP_HOLD_MS + 1, 10), 'rested');
  assert.equal(v(10, 40, 0, 50), 'scroll');
  assert.equal(v(-40, 35, 0, 50), 'diagonal');
  assert.equal(v(-40, 0, 0, Math.ceil(40 / C.FLIP_MIN_SPEED)), 'slow');
  assert.equal(v(-80, 5, 0, 60), 'flip');
  assert.equal(v(-40, 0, 150, 20), 'flip', 'a short pause before a quick move is not "slow" (speed is over the move)');
});

test('a short pause, then a quick swipe, still turns the page', () => {
  const pad = runPad(); const from = pad.S.cur;
  pad.at(5000);
  pad.down(pad.ink, T(pad, 7, 600));
  pad.at(150);                                                    // under FLIP_HOLD_MS
  for (const x of [590, 560, 480, 380]) { pad.at(10); pad.move(pad.ink, T(pad, 7, x)); }
  pad.up(pad.ink, T(pad, 7, 380));
  assert.ok(flipped(pad, from));
});

// A task on the main thread holds the moves back: they arrive late, each stamped with the time the finger made it (CI
// 2026-12-15: a 100 ms rest, the first move handled 376 ms after the down, read as a resting palm).
test('a swipe whose moves arrive late is judged by their own time, and a real rest is still a palm', () => {
  const run = (rest) => {
    const pad = runPad(); const from = pad.S.cur;
    pad.at(5000); const t0 = pad.now();
    pad.down(pad.ink, T(pad, 7, 600, 400, { ts: t0 }));
    pad.at(C.FLIP_HOLD_MS + 150);                                 // the page is busy: nothing is handled meanwhile
    [590, 560, 480, 380].forEach((x, i) => pad.move(pad.ink, T(pad, 7, x, 400, { ts: t0 + rest + 16 * (i + 1) })));
    pad.up(pad.ink, T(pad, 7, 380, 400, { ts: t0 + rest + 70 }));
    return flipped(pad, from);
  };
  assert.ok(run(100), 'a 100 ms rest, then a quick swipe, turns the page however late its moves are handled');
  assert.equal(run(C.FLIP_HOLD_MS + 50), false, 'control: a finger that rested past FLIP_HOLD_MS is still a palm');
});

test('the SECOND finger of a two-finger contact never arms a flip of its own', () => {
  const pad = runPad(); const from = pad.S.cur;
  pad.at(5000);
  pad.down(pad.ink, T(pad, 7, 300, 700));                         // the pinky
  pad.at(400);                                                    // (not a double-tap)
  pad.down(pad.ink, T(pad, 8, 600, 400, { primary: false }));    // a second contact (the browser marks it not primary)
  for (const x of [560, 480, 380]) { pad.at(10); pad.move(pad.ink, T(pad, 8, x, 400, { primary: false })); }
  pad.up(pad.ink, T(pad, 8, 380, 400, { primary: false }));
  assert.equal(flipped(pad, from), false);
  pad.up(pad.ink, T(pad, 7, 300, 700));
  pad.at(400); swipe(pad, pad.ink, { id: 9 });                    // all fingers up: a swipe works again
  assert.ok(flipped(pad, from));
});

test('a non-primary finger never arms a flip, even when the finger count was reset under it (GPT r5)', () => {
  const pad = runPad(); const from = pad.S.cur;
  pad.at(5000);
  pad.down(pad.ink, T(pad, 8, 600, 400, { primary: false }));     // the count holds only this finger, but another is down
  for (const x of [560, 480, 380]) { pad.at(10); pad.move(pad.ink, T(pad, 8, x, 400, { primary: false })); }
  pad.up(pad.ink, T(pad, 8, 380, 400, { primary: false }));
  assert.equal(flipped(pad, from), false);
  pad.at(400); swipe(pad, pad.ink, { id: 9 });                    // CONTROL (R14): a primary swipe still turns
  assert.ok(flipped(pad, from));
});

test('past the note edge (Continuous book) the turn is decided at RELEASE: a pen or short drag calls it off', () => {
  const run = (act) => {
    const pad = runPad({ cur: 2 }); const goes = [];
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
  const pad = runPad(); const from = pad.S.cur;
  pad.at(5000);
  pad.down(pad.ink, T(pad, 7, 600));
  for (const x of [560, 480, 380, 260]) { pad.at(16); pad.move(pad.ink, T(pad, 7, x)); }
  pad.up(pad.ink, T(pad, 7, 260));
  assert.ok(flipped(pad, from), 'a ~2.5 px/ms horizontal swipe flips');
});

test('resting pinky, then the pen: no flip, before or after the nib', () => {
  const pad = runPad(); const from = pad.S.cur;
  pad.down(pad.ink, T(pad, 1, 620, 700));
  pad.at(C.FLIP_HOLD_MS + 100);                                   // the hand rests while the nib comes down
  for (const x of [600, 570, 520]) { pad.at(16); pad.move(pad.ink, T(pad, 1, x, 700)); }
  pad.down(pad.ink, { id: 2, pt: 'pen', x: 300, y: 300 });
  pad.up(pad.ink, T(pad, 1, 520, 700));
  assert.equal(flipped(pad, from), false);
});

test('a slow palm slide (under FLIP_MIN_SPEED) is refused', () => {
  const pad = runPad(); const from = pad.S.cur;
  pad.down(pad.ink, T(pad, 1, 600));
  const step = 10, ms = Math.ceil(step / (C.FLIP_MIN_SPEED / 2));  // half the minimum speed
  for (let x = 600 - step; x >= 400; x -= step) { pad.at(ms); pad.move(pad.ink, T(pad, 1, x)); }
  pad.up(pad.ink, T(pad, 1, 400));
  assert.equal(flipped(pad, from), false);
});

test('a large-contact touch (palm-sized width/height) never flips, even fast', () => {
  const big = C.PALM_CONTACT_PX + 30;
  const pad = runPad(); const from = pad.S.cur;
  swipe(pad, pad.ink, { id: 7 });                                 // control: a fingertip flips
  assert.ok(flipped(pad, from));
  const palm = runPad(); const f2 = palm.S.cur;
  palm.down(palm.ink, T(palm, 7, 600, 400, { w: big, h: big }));
  for (const x of [500, 400, 300]) palm.move(palm.ink, T(palm, 7, x, 400, { w: big, h: big }));
  palm.up(palm.ink, T(palm, 7, 300, 400, { w: big, h: big }));
  assert.equal(flipped(palm, f2), false);
});

test('a touch soon after a pen HOVER is the writing hand; after FLIP_PEN_RECENT_MS it may flip', () => {
  const pad = runPad(); const from = pad.S.cur;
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
    const pad = runPad(); const from = pad.S.cur;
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
  const pad = runPad(); const from = pad.S.cur;
  pad.down(pad.ink, T(pad, 7, 600, 400));
  pad.move(pad.ink, T(pad, 7, 570, 430));
  pad.move(pad.ink, T(pad, 7, 500, 480));
  pad.up(pad.ink, T(pad, 7, 500, 480));
  assert.equal(flipped(pad, from), false);
});

test('a palm-sized contact does not scroll the page either', () => {
  const big = C.PALM_CONTACT_PX + 30;
  const pad = runPad(); pad.stage.scrollTop = 200;
  pad.down(pad.ink, T(pad, 11, 560, 700, { w: big, h: big }));
  for (const y of [676, 640, 600]) { pad.at(16); pad.move(pad.ink, T(pad, 11, 560, y, { w: big, h: big })); }
  assert.equal(pad.stage.scrollTop, 200);
  const finger = runPad(); finger.stage.scrollTop = 200;   // control: a fingertip scrolls
  finger.down(finger.ink, T(finger, 11, 560, 700));
  for (const y of [676, 640, 600]) { finger.at(16); finger.move(finger.ink, T(finger, 11, 560, y)); }
  assert.ok(finger.stage.scrollTop > 200);
});

test('jitter while resting does not start the movement clock: rest past FLIP_HOLD_MS then slide = no flip', () => {
  const pad = runPad(); const from = pad.S.cur;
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
  const pad = runPad(); const from = pad.S.cur;
  pad.at(5000);
  pad.down(pad.ink, T(pad, 7, 600));
  for (const x of [560, 480, 300]) { pad.at(10); pad.move(pad.ink, T(pad, 7, x)); }
  pad.up(pad.ink, T(pad, 7, 300, 400, { w: big, h: big }));
  assert.deepEqual(pad.calls.end, [false]);
  pad.at(C.FLIP_MS + 50);                                         // the snap-back settles
  assert.equal(pad.S.cur, from);
});

// REAL iPad SEQUENCES (owner Pencil log 2026-12-07, v5.48.6: 26 fast swipes, none flipped). Numbers only:
// [ms since down, dx, dy, width] per sample from the pointerdown.
const REAL_SWIPES = {
  diagonalStart: [[0, 0, 0, 63], [40, 22, -16, 63], [45, 143, -64, 63], [52, 217, -73, 63], [69, 298, -74, 83], [77, 333, -74, 83], [86, 335, -74, 83]],
  growsTo83: [[0, 0, 0, 63], [42, 17, 0, 63], [47, 79, -8, 63], [56, 142, -18, 63], [81, 252, -32, 63], [98, 339, -35, 83], [123, 450, -35, 83], [140, 501, -33, 83]],
  shallowStart: [[0, 0, 0, 63], [33, 18, -14, 63], [38, 48, -25, 63], [57, 91, -33, 63], [74, 178, -43, 63], [99, 273, -56, 63], [108, 299, -63, 63]],
};
const replay = (seq, { cur = 2, x0 = 200, y0 = 700 } = {}) => {
  const pad = runPad({ cur }); const from = pad.S.cur;
  pad.at(5000); let t = 0;
  seq.forEach(([ms, dx, dy, w], i) => {
    pad.at(ms - t); t = ms; const ev = T(pad, 7, x0 + dx, y0 + dy, { w, h: w });
    if (i === 0) pad.down(pad.ink, ev); else pad.move(pad.ink, ev);
    if (i === seq.length - 1) pad.up(pad.ink, ev);
  });
  return flipped(pad, from);
};

for (const [name, seq] of Object.entries(REAL_SWIPES)) {
  test(`a real iPad fingertip swipe (${name}) turns the page`, () => {
    assert.ok(seq.every(([, , , w]) => w <= C.PALM_CONTACT_PX), 'a measured fingertip is under the palm size');
    assert.ok(replay(seq));
  });
}

test('a resting pinky (fingertip-sized) that then slides is still refused', () => {
  // Rests 600 ms (past FLIP_HOLD_MS) with jitter, then slides at a palm's pace: never a turn.
  const seq = [[0, 0, 0, 63], [200, 1, 1, 63], [600, 2, 1, 63], [650, 30, 4, 63], [700, 70, 8, 63], [760, 130, 10, 63]];
  assert.equal(replay(seq), false);
  const palm = [[0, 0, 0, 104], [30, 40, -5, 104], [60, 140, -10, 104], [90, 260, -14, 104]];
  assert.equal(replay(palm), false, 'a palm-sized contact (over PALM_CONTACT_PX) never flips, even fast');
});
