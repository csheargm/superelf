// 邻日一笔的两条规则 · The two simple rules for a press on the spread's neighbour-day picture (docs/adr/0065, review round 3:
// after two fix rounds the owner's rule applies, simplify, do not patch a third time). Runs the SHIPPED code: the pad's
// pointer routing (test/helpers-panote-routing.mjs runPad) and joinInk cut verbatim from web/note-ui.inline.html.
// RULE 1 (blocker A): a stroke there is kept only when it is held on the device by a page id that day stored. joinInk
// never places by position (no page id: false) and never joins onto a note a failed load left (guard locked: false).
// RULE 2 (blocker B): the pad's onMove/onUp act only for a pointer whose pointerdown the pad accepted, for every tool, so a
// drag that began on the picture never draws, erases or lassos on the live page. CONTROLS: the same drags begun on the
// ink do act, and a nib whose pointerdown never came still late-starts (the Pencil's lost down).
// The press side of rule 1 (not held: not kept, said) is in test/note-spread-press.test.mjs; both engines on disk in
// test/note-spread-onerule-e2e.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { runPad, makeNode } from './helpers-panote-routing.mjs';

const UI = fs.readFileSync(new URL('../web/note-ui.inline.html', import.meta.url), 'utf8');
const JOIN = UI.slice(UI.indexOf('function joinInk('), UI.indexOf('function spreadTurn('));

// joinInk in a scope holding only what it reads; → {join, applied, S}.
function joiner({ locked = false, id = 'd1', frozen = '' } = {}) {
  const applied = [], pages = [{ id: 'p0' }, { id: 'p1' }];
  const S = { NB: { id, pages }, guard: { state: () => ({ locked }) }, roFrozen: () => frozen, afterStroke: (f) => f(), page: () => pages[0],
    pushUndo() {}, curUndo: () => [{ s: [] }], imApplyAdds: (pg, kind, list) => applied.push([pg.id, list.map((s) => s.id)]),
    previewing: false, pvHeld: null, rebuildCommitted() {}, redrawPage() {}, scheduleSave() {} };
  const join = vm.runInNewContext(`${JOIN}\njoinInk`, S);
  return { join, applied };
}

test('rule 1: joinInk joins only by a stored page id, on a note that loaded; never by position, never onto a failed load', () => {
  const s = [{ id: 's1' }];
  let J = joiner(); assert.equal(J.join({ day: 'd1', pg: 'p1' }, s), true); assert.deepEqual(J.applied, [['p1', ['s1']]], 'control: on that page');
  J = joiner(); assert.equal(J.join({ day: 'd1', pg: null, i: 0 }, s), false, 'no page id: refused (no place by position)'); assert.deepEqual(J.applied, []);
  J = joiner({ locked: true }); assert.equal(J.join({ day: 'd1', pg: 'p1' }, s), false, 'a failed load (guard locked): refused'); assert.deepEqual(J.applied, []);
  J = joiner(); assert.equal(J.join({ day: 'd1', pg: 'pX' }, s), false, 'a page id the note does not hold (a fresh notebook): refused');
  J = joiner({ id: 'd2' }); assert.equal(J.join({ day: 'd1', pg: 'p1' }, s), false, 'another note live: refused');
  J = joiner({ frozen: 'ro' }); assert.equal(J.join({ day: 'd1', pg: 'p1' }, s), false, 'a read-only copy: refused');
});

// The pad with the spread's picture beside the ink (the class the pad knows it by, web/note-spread .pnsp-pic).
function pad(tool) { const P = runPad({ tool }); const pic = makeNode('canvas', P.stage, { className: 'pnsp-pic' });
  const sel = { move: 0, up: 0 }; P.S.selMove = () => { sel.move++; }; P.S.selUp = () => { sel.up++; };
  return { P, pic, sel }; }
// One drag: down on `from`, three moves and the lift on the ink (the picture's day opened in place under the pointer).
function drag({ P }, from, o) { P.down(from, { ...o, x: 900 }); for (const x of [700, 600, 500]) P.move(P.ink, { ...o, x }); P.up(P.ink, { ...o, x: 500 }); }
const MOUSE = { id: 1, pt: 'mouse', y: 400 }, PEN = { id: 5, pt: 'pen', y: 400 };

test('rule 2: an eraser drag that began on the picture erases nothing on the live page (mouse and pen); begun on the ink it erases', () => {
  for (const o of [MOUSE, PEN]) {
    const A = pad('erase'); drag(A, A.pic, o);
    assert.equal(A.P.calls.erase, 0, `${o.pt}: begun on the picture, nothing erased`);
    assert.equal(A.P.calls.startStroke, 0, `${o.pt}: and no stroke`);
    const C = pad('erase'); drag(C, C.P.ink, o);
    assert.equal(C.P.calls.erase, 4, `${o.pt} control: begun on the ink, the down and each move erase`);
  }
});

test('rule 2: a lasso or a pen drag that began on the picture selects and draws nothing on the live page; begun on the ink it does', () => {
  let A = pad('select'); drag(A, A.pic, MOUSE); assert.deepEqual(A.sel, { move: 0, up: 0 }, 'select: no box moves, no box ends');
  A = pad('select'); drag(A, A.P.ink, MOUSE); assert.deepEqual(A.sel, { move: 3, up: 1 }, 'select control');
  for (const o of [MOUSE, PEN]) {
    A = pad('pen'); drag(A, A.pic, o); assert.equal(A.P.calls.startStroke + A.P.calls.extendStroke, 0, `${o.pt}: no ink on the live page`);
    A = pad('pen'); drag(A, A.P.ink, o); assert.equal(A.P.calls.committed, 1, `${o.pt} control: one stroke`);
  }
});

test('rule 2 keeps the lost-down nib: a pen on the glass whose pointerdown never came still late-starts, and a later lift ends it', () => {
  const A = pad('pen'); for (const x of [700, 600, 500]) A.P.move(A.P.ink, { ...PEN, x, buttons: 1, pressure: 0.4 });
  A.P.up(A.P.ink, { ...PEN, x: 500 });
  assert.equal(A.P.calls.startStroke, 1, 'late start'); assert.equal(A.P.calls.committed, 1, 'its lift saves it');
  const E = pad('erase'); E.P.down(E.pic, { ...PEN, x: 900 }); E.P.move(E.P.ink, { ...PEN, x: 700, buttons: 1, pressure: 0.4 });
  assert.equal(E.P.calls.erase + E.P.calls.startStroke, 0, 'but never a nib whose down the picture took');
});
