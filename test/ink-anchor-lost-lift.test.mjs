// 快写丢笔画 · Verse ink by THE STROKE RULE (web/ink-anchor.inline.html, top): owner iPad + Apple Pencil, 2026-12-18, "if I
// write fast, some drawings are automatically removed". Driven on the SHIPPED PAInkAnchor over the fake layout DOM
// (test/helpers-ink-dom.mjs) with the shipped PANote.ink (ENG_INK). One block per rule; each REPRO was red on main 57776f44,
// each GHOST case red on b21672c3..9aa9f5cb (the 'late' restart). The e2e twin in a real browser: ink-verse-lost-lift-e2e.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, ENG_INK } from './helpers-app.mjs';
import { makeDom, VERSES } from './helpers-ink-dom.mjs';

const OUTSIDE = { id: 'floating-undo' };   // an element on document.body (the floating undo/redo/pen cluster), not in the list
const OFF_Y = 700;                         // below the fake list's 600 px box: a point outside the container
const ABOVE_Y = -8;                        // just above the list's top edge (the header bar): outside, near the first line

function mount() {
  const dom = makeDom({ width: 400 });
  for (const v of VERSES) dom.addVerse(...v);
  const I = dom.PAInkAnchor.attach({ container: dom.container, ink: ENG_INK });
  const y = dom.verses[0].en.getBoundingClientRect().top + 12;
  // One pen event at x (dy: px below the line's middle). buttons 1 = in contact, 0 = hovering (a lift reports 0).
  const ev = (type, x, o = {}) => dom.ev(type, { pointerType: 'pen', pointerId: o.id ?? 7, clientX: x, clientY: o.y ?? y + (o.dy || 0),
    buttons: o.buttons ?? (type === 'pointerup' ? 0 : 1), pressure: 0.6, target: o.target ?? dom.container });
  // A pen-down reaches the window's capture listener first, then the list's (only when its target is inside the list).
  const pen = (type, x, o = {}) => {
    const e = ev(type, x, o);
    if (type !== 'pointerdown') return dom.fire('w:' + type, e);
    if (dom.L.listeners.has('w:pointerdown')) dom.fire('w:pointerdown', e);   // absent in an older component (the red-first run)
    if (e.target === dom.container) dom.fire('pointerdown:capture', e);
  };
  // A short tick from x to x+12 (no x reversal: never a scrub), its lift left out when lift is false.
  const tick = (x, o = {}) => { pen('pointerdown', x, o); pen('pointermove', x + 4, o); pen('pointermove', x + 8, o); pen('pointermove', x + 12, o); if (o.lift !== false) pen('pointerup', x + 12, o); };
  return { dom, I, pen, tick };
}
const firstXs = (I) => I.groups().map((g) => g.strokes[0].p.length);
const points = (I) => I.groups().reduce((a, g) => a + g.strokes.reduce((b, st) => b + st.p.length, 0), 0);
const hover = (pen, x, n = 2, o = {}) => { for (let i = 0; i < n; i++) pen('pointermove', x + i * 3, { ...o, buttons: 0 }); };

// ── Rule 1: a stroke starts only from a pen-down inside the list (or rule 4) ──────────────────────
test('RULE 1 a contact move with no open stroke starts nothing, before or after a stroke and its hover', () => {
  const { I, pen, tick } = mount();
  for (const x of [20, 24, 28]) pen('pointermove', x);
  assert.equal(I.groups().length, 0, 'no pen-down: no ink');
  tick(40); hover(pen, 60);
  for (const x of [70, 74, 78]) pen('pointermove', x); pen('pointerup', 78);
  assert.deepEqual(firstXs(I), [4], 'only the stroke that had its own pen-down');
});

test('RULE 1 a contact sample under a new pointerId with no pen-down starts nothing; the open stroke is kept at its own lift', () => {
  const { I, pen, tick } = mount();
  tick(20, { id: 7, lift: false });
  pen('pointermove', 60, { id: 9 }); pen('pointermove', 64, { id: 9 }); pen('pointerup', 68, { id: 9 });
  assert.equal(I.groups().length, 0, 'another pointer\'s lift ends nothing (rule 5)');
  pen('pointerup', 32, { id: 7 });
  assert.deepEqual(firstXs(I), [4], 'the open stroke, its own samples only');
});

// ── The reviewer's ghost probes (b21672c3..9aa9f5cb), pinned ───────────────────────────────────
test('GHOST a pen press on the floating undo after a stroke and some hover adds no stroke, and undo removes the owner\'s stroke', () => {
  const { I, pen, tick } = mount();
  tick(20); hover(pen, 40, 3);
  const before = I.groups().length;
  pen('pointerdown', 80, { target: OUTSIDE }); pen('pointermove', 81, { target: OUTSIDE }); pen('pointermove', 82, { target: OUTSIDE }); pen('pointerup', 82, { target: OUTSIDE });
  assert.equal(I.groups().length, before, 'the press on the button is not ink');
  assert.ok(!I.isDrawing(), 'no stroke is open');
  assert.equal(I.undo(), true, 'the button\'s undo runs'); assert.equal(I.groups().length, 0, 'and removes the owner\'s stroke');
});

test('GHOST dragging the floating pen cluster with the pen draws nothing (with and without a stroke before)', () => {
  for (const first of [false, true]) {
    const { I, pen, tick } = mount();
    if (first) { tick(20); hover(pen, 40, 3); }
    const n0 = I.groups().length;
    pen('pointerdown', 300, { target: OUTSIDE });
    for (let i = 1; i <= 20; i++) pen('pointermove', 300 - i * 10, { target: OUTSIDE, dy: i * 4 });
    pen('pointerup', 100, { target: OUTSIDE });
    assert.equal(I.groups().length, n0, `no ink from the drag (stroke before: ${first})`);
  }
});

// ── Rule 2: only the stroke's own contact samples are points; hover only sets liftedMaybe ───────
test('RULE 2 hover samples are never points, and another pointer\'s samples are not this stroke\'s', () => {
  const { I, pen } = mount();
  pen('pointerdown', 20); pen('pointermove', 24);
  pen('pointermove', 26, { id: 1, buttons: 0 }); pen('pointermove', 27, { id: 1 });   // a stray sample under another id: ignored
  pen('pointermove', 28); pen('pointermove', 32); pen('pointerup', 32);
  assert.deepEqual(firstXs(I), [4], 'one stroke, its own contact samples only');
});

// ── Rule 3: a pen-down while a stroke is open ──────────────────────────────────────────────────
test('REPRO RULE 3 a pen-down before the last stroke\'s lift (fast writing) keeps BOTH strokes; the late lift ends nothing', () => {
  const { I, pen, tick } = mount();
  tick(20, { id: 7, lift: false });
  pen('pointerdown', 60, { id: 8 });
  pen('pointerup', 32, { id: 7 });   // the first stroke's lift arrives late, inside the second stroke
  for (const x of [64, 68, 72]) pen('pointermove', x, { id: 8 });
  pen('pointerup', 72, { id: 8 });
  assert.deepEqual(firstXs(I), [4, 4], 'each stroke keeps exactly its own samples');
});

test('RULE 3 a pen-down outside the list while a stroke is open keeps that stroke and starts nothing', () => {
  const { I, pen, tick } = mount();
  tick(20, { lift: false });
  pen('pointerdown', 80, { target: OUTSIDE });
  assert.deepEqual(firstXs(I), [4], 'the open stroke is kept');
  assert.ok(!I.isDrawing());
  pen('pointermove', 84, { target: OUTSIDE }); pen('pointerup', 84, { target: OUTSIDE });
  assert.equal(I.groups().length, 1, 'nothing started');
});

// ── Rule 4: contact after liftedMaybe ──────────────────────────────────────────────────────────
// One stray buttons-0 sample of the owner's pointer inside a contact (iPadOS sends them; the pad's bug of 2026-12-13,
// web/note-ui.inline.html) is ignored: the stroke stays ONE line, no dashed tick (reviewer probe on e1dc6cb5: 80 strokes from 40).
for (const [n, want] of [[1, [13]], [2, [5, 8]]]) {
  test(`REPRO RULE 2+4 a contact after ${n} hover sample(s) of the same pointer: ${want.length} piece(s), every contact sample kept, the hover none`, () => {
    const { I, pen } = mount();
    pen('pointerdown', 20); for (const x of [24, 28, 32, 36]) pen('pointermove', x);
    hover(pen, 38, n);
    for (const x of [40, 44, 48, 52, 56, 60, 64, 68]) pen('pointermove', x);
    pen('pointerup', 68);
    assert.deepEqual(firstXs(I), want, n === 1 ? 'one stray hover sample never splits the stroke' : 'two in a row: a lift, two pieces');
    assert.equal(points(I), 13);
  });
}

test('REPRO RULE 2 a stroke that passes off the list (over the floating cluster) with one stray hover sample there keeps every contact sample', () => {
  const { I, pen } = mount();
  pen('pointerdown', 20); for (const x of [24, 28, 32, 36, 40]) pen('pointermove', x);
  for (const x of [44, 48, 52, 56]) pen('pointermove', x, { y: ABOVE_Y });
  pen('pointermove', 57, { y: ABOVE_Y, buttons: 0 });
  for (const x of [60, 64, 68, 72]) pen('pointermove', x, { y: ABOVE_Y });
  for (const x of [76, 80, 84, 88, 92, 96]) pen('pointermove', x);
  pen('pointerup', 96);
  assert.deepEqual(firstXs(I), [20], 'one stroke, all 20 contact samples (reviewer probe on e1dc6cb5: 8 of 21 kept)');
});

test('REPRO RULE 2 hover never adds a point: a late lift after hover adds no tail to where the pen hovered', () => {
  const { I, pen } = mount();
  pen('pointerdown', 20); for (const x of [24, 28, 32]) pen('pointermove', x);
  hover(pen, 60, 3);
  pen('pointerup', 120, { buttons: 0 });
  assert.deepEqual(firstXs(I), [4], 'only the contact samples');
  const s = I.groups()[0].strokes[0].p, span = Math.max(...s.map((p) => p[0])) - Math.min(...s.map((p) => p[0]));
  assert.ok(span <= 12 + 1e-9, `no jump line to the hover side: span ${span} px`);
});

test('RULE 4 a contact after hover OUTSIDE the list finishes the stroke and starts nothing', () => {
  const { I, pen, tick } = mount();
  tick(20, { lift: false }); hover(pen, 40);
  for (const x of [50, 54, 58]) pen('pointermove', x, { y: OFF_Y });
  pen('pointerup', 58, { y: OFF_Y });
  assert.deepEqual(firstXs(I), [4], 'the open stroke kept, nothing from the samples off the list');
});

test('REPRO RULE 4 a lost lift: hover then the next contact are two strokes, never glued by a connector', () => {
  const { I, pen, tick } = mount();
  tick(20, { lift: false });
  hover(pen, 50);
  tick(60);
  assert.deepEqual(firstXs(I), [4, 4], 'no hover sample in either stroke');
});

// ── Rule 5: lift and cancel ────────────────────────────────────────────────────────────────────
test('REPRO RULE 5 a pen pointercancel keeps the stroke already drawn; a bare cancelled down keeps nothing; a tapped dot is kept', () => {
  const { I, pen } = mount();
  pen('pointerdown', 20); pen('pointermove', 24); pen('pointermove', 28); pen('pointercancel', 28);
  assert.deepEqual(firstXs(I), [3], 'the drawn stroke stays');
  pen('pointerdown', 60); pen('pointercancel', 60);
  assert.equal(I.groups().length, 1, 'a down cancelled before any ink was drawn adds nothing');
  pen('pointerdown', 90); pen('pointerup', 90);
  assert.deepEqual(firstXs(I), [3, 1], 'a tap on the verse is a dot, as before');
  assert.ok(!I.isDrawing());
});

// ── Rule 6: only a stroke's own lift can make it a scrub ───────────────────────────────────────
const SCRUB_XS = [120, 96, 120, 96, 120, 96, 120, 96];
test('REPRO RULE 6 strokes glued by lost lifts (rule 3) are never a scrub that erases the writing around them', () => {
  const { I, pen, tick } = mount();
  tick(100);
  for (let k = 0; k < 4; k++) { pen('pointerdown', 96); pen('pointermove', 104); pen('pointermove', 112); pen('pointermove', 120); }
  pen('pointerup', 120);
  assert.equal(I.groups().length, 5, `nothing is erased and every stroke is kept: ${I.groups().length}`);
});

for (const end of ['rule 4', 'cancel', 'a pen-down outside']) {
  test(`RULE 6 a scrub-shaped stroke ended by ${end} erases nothing and is kept`, () => {
    const { I, pen, tick } = mount();
    tick(100);
    pen('pointerdown', 96); for (const x of SCRUB_XS) pen('pointermove', x);
    if (end === 'rule 4') { hover(pen, 96); pen('pointermove', 200); pen('pointerup', 200); }
    else if (end === 'cancel') pen('pointercancel', 96);
    else pen('pointerdown', 300, { target: OUTSIDE });
    assert.equal(I.groups()[0].strokes[0].p.length, 4, 'the stroke under it is still there');
    assert.ok(I.groups().length >= 2, 'the scrub-shaped stroke is ink');
  });
}

test('CONTROL a real scrub, lifted, still erases the stroke under it', () => {
  const { I, pen, tick } = mount();
  tick(100);
  pen('pointerdown', 96); for (const x of SCRUB_XS) pen('pointermove', x); pen('pointerup', 96);
  assert.equal(I.groups().length, 0, 'the scrub erased the stroke and is not kept');
});

// ── Scans over the shipped sources (known limits: regexes; they find these spellings only) ───────
test('SCAN no ink surface ignores a pen-down because a stroke is still open', () => {
  const dir = path.join(ROOT, 'web'), bad = [];
  for (const f of fs.readdirSync(dir)) {
    if (!/\.(html|js)$/.test(f)) continue;
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of src.matchAll(/pointerType\s*!==?\s*['"]pen['"]\s*\|\|\s*(cur|drawing|stroke\w*|open\w*)\s*\|\|/g)) bad.push(`${f}: ${m[0]}`);
  }
  assert.deepEqual(bad, [], 'a pen-down while a stroke is open means its lift was lost: save that stroke, then start the new one');
});

test('SCAN verse ink decides strokes by no timer and no time gap, and a move never calls the pen-down handler', () => {
  const src = fs.readFileSync(path.join(ROOT, 'web', 'ink-anchor.inline.html'), 'utf8');
  const capture = src.slice(src.indexOf('// ── Pen capture'), src.indexOf('const onClick'));
  assert.ok(capture.length > 200, 'the capture block is found');
  assert.doesNotMatch(capture, /timeStamp|performance\.now|HOVER_|penLift/, 'no time gap or lift-guess helper');
  assert.doesNotMatch(capture.slice(capture.indexOf('function onMove'), capture.indexOf('const onUp')), /onDown\(/, 'a move never starts a stroke through onDown');
});
