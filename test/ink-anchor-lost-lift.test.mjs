// 快写丢笔画 · Verse ink ends a stroke on its lift OR on the first sign the nib is up (owner iPad + Apple Pencil,
// 2026-12-18: "if I write fast, some drawings are automatically removed"). Driven on the SHIPPED PAInkAnchor over the fake
// layout DOM (test/helpers-ink-dom.mjs) with the shipped PANote.ink (ENG_INK, its penLift the pad's own rule). Each REPRO
// was red on main 57776f44. The e2e twin in a real browser: test/ink-verse-lost-lift-e2e.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, ENG_INK } from './helpers-app.mjs';
import { makeDom, VERSES } from './helpers-ink-dom.mjs';

function mount() {
  const dom = makeDom({ width: 400 });
  for (const v of VERSES) dom.addVerse(...v);
  const I = dom.PAInkAnchor.attach({ container: dom.container, ink: ENG_INK });
  const y = dom.verses[0].en.getBoundingClientRect().top + 12;
  // One pen event at x (dy: px below the line's middle). buttons 1 = in contact, 0 = hovering (a lift reports 0).
  const pen = (type, x, o = {}) => dom.fire(type === 'pointerdown' ? 'pointerdown:capture' : 'w:' + type,
    dom.ev(type, { pointerType: 'pen', pointerId: o.id ?? 7, clientX: x, clientY: y + (o.dy || 0), buttons: o.buttons ?? (type === 'pointerup' ? 0 : 1), pressure: 0.6, timeStamp: o.ts ?? performance.now() }));
  // A short tick from x to x+12 (no x reversal: never a scrub), its lift left out when lift is false.
  const tick = (x, o = {}) => { pen('pointerdown', x, o); pen('pointermove', x + 4, o); pen('pointermove', x + 8, o); pen('pointermove', x + 12, o); if (o.lift !== false) pen('pointerup', x + 12, o); };
  return { dom, I, pen, tick };
}
const firstXs = (I) => I.groups().map((g) => g.strokes[0].p.length);
const points = (I) => I.groups().reduce((a, g) => a + g.strokes.reduce((b, st) => b + st.p.length, 0), 0);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const REST_MS = 45;   // above HOVER_END_MS (30): the pen rests in contact, or the main thread stalls (a save, a reflow)

// A stroke ended by a lone hover sample HOVER_END_MS after the last contact (its lift lost) must not drop the REST of the
// contact: the pad's lateStart begins a new stroke from those samples; verse ink dropped them at `if(!cur) return`
// (reviewer probe: 120 of 280 points kept). Each case keeps every contact sample.
for (const hoverId of [7, 1]) {
  test(`REPRO a pen resting ${REST_MS} ms, then one stray hover sample (id ${hoverId}), then more contact: every contact sample is kept`, async () => {
    const { I, pen } = mount();
    pen('pointerdown', 20); for (const x of [24, 28, 32, 36]) pen('pointermove', x);
    await sleep(REST_MS);
    pen('pointermove', 38, { id: hoverId, buttons: 0 });
    for (const x of [40, 44, 48, 52, 56, 60, 64, 68]) pen('pointermove', x);
    pen('pointerup', 68);
    assert.equal(points(I), 13, `all 13 contact samples kept, the hover none: ${firstXs(I)}`);
  });
}

test('REPRO a main-thread stall: a stray hover sample whose EVENT time is inside the contact ends nothing', async () => {
  const { I, pen } = mount();
  const t0 = performance.now();
  pen('pointerdown', 20, { ts: t0 }); pen('pointermove', 24, { ts: t0 + 8 });
  await sleep(REST_MS);   // the handler runs late; the samples were taken 8 ms apart
  pen('pointermove', 26, { ts: t0 + 12, buttons: 0 });
  pen('pointermove', 28, { ts: t0 + 16 }); pen('pointermove', 32, { ts: t0 + 24 }); pen('pointerup', 32, { ts: t0 + 28 });
  assert.deepEqual(firstXs(I), [4], 'one stroke, its contact samples only');
});

test('REPRO a pen pointercancel keeps the stroke already drawn (the pad keeps it too); a bare cancelled down keeps nothing', () => {
  const { I, pen } = mount();
  pen('pointerdown', 20); pen('pointermove', 24); pen('pointermove', 28); pen('pointercancel', 28);
  assert.deepEqual(firstXs(I), [3], 'the drawn stroke stays');
  pen('pointerdown', 60); pen('pointercancel', 60);
  assert.equal(I.groups().length, 1, 'a down cancelled before any ink was drawn adds nothing');
});

test('REPRO a pen-down before the last stroke\'s lift (fast writing) keeps BOTH strokes', () => {
  const { I, pen, tick } = mount();
  tick(20, { id: 7, lift: false });
  tick(60, { id: 8, lift: false });
  pen('pointerup', 32, { id: 7 });   // the first stroke's lift arrives late
  pen('pointerup', 72, { id: 8 });
  assert.equal(I.groups().length, 2, 'the second stroke was ignored for its whole life');
  assert.deepEqual(firstXs(I), [4, 4], 'each stroke keeps exactly its own samples');
});

test('REPRO a lost lift: two hover samples end the stroke, and the hover is never ink', () => {
  const { I, pen, tick } = mount();
  tick(20, { lift: false });
  pen('pointermove', 50, { buttons: 0 }); pen('pointermove', 55, { buttons: 0 });   // the nib is up
  tick(60);
  assert.equal(I.groups().length, 2, 'two strokes, not one glued by a connector');
  assert.deepEqual(firstXs(I), [4, 4], 'no hover sample was added to either stroke');
});

test('REPRO strokes glued by lost lifts are never a scrub that erases the writing around them', () => {
  const { I, pen, tick } = mount();
  tick(100);                                                                  // a kept stroke beside the writing
  assert.equal(I.groups().length, 1);
  // Three strokes over it, their lifts lost: glued, the back-and-forth joins read as a scrub and erased the stroke at 100.
  for (let k = 0; k < 4; k++) { pen('pointerdown', 96); pen('pointermove', 104); pen('pointermove', 112); pen('pointermove', 120); }
  pen('pointerup', 120);
  assert.equal(I.groups().length, 5, `nothing is erased and every stroke is kept: ${I.groups().length}`);
});

test('REPRO a contact sample under a new pointerId with no pointerdown ends the open stroke and starts a new one', () => {
  const { I, pen, tick } = mount();
  tick(20, { id: 7, lift: false });
  pen('pointermove', 60, { id: 9 }); pen('pointermove', 64, { id: 9 }); pen('pointerup', 68, { id: 9 });
  assert.equal(I.groups().length, 2);
  assert.deepEqual(firstXs(I), [4, 3], 'the old stroke keeps its points; the new one starts at its first sample');
});

test('one stray hover sample inside a contact (another id, or the owner once) ends nothing and is never ink', () => {
  const { I, pen } = mount();
  pen('pointerdown', 20); pen('pointermove', 24);
  pen('pointermove', 26, { id: 1, buttons: 0 });   // a stray sample under another id, inside the contact
  pen('pointermove', 28);
  pen('pointermove', 30, { buttons: 0 });          // one buttons-0 sample of the owner: the nib may still be down
  pen('pointermove', 32); pen('pointerup', 32);
  assert.equal(I.groups().length, 1, 'one stroke');
  assert.deepEqual(firstXs(I), [4], 'its contact samples only');
});

test('CONTROL a real scrub, lifted, still erases the stroke under it', () => {
  const { I, pen, tick } = mount();
  tick(100);
  pen('pointerdown', 96); for (const x of [120, 96, 120, 96, 120, 96, 120, 96]) pen('pointermove', x); pen('pointerup', 96);
  assert.equal(I.groups().length, 0, 'the scrub erased the stroke and is not kept');
});

test('penLift is the pad\'s rule: a late sample of the replaced pointer is skipped, a new contact restarts', () => {
  const L = ENG_INK.penLift();
  L.down({ pointerId: 7 });
  assert.equal(L.move({ pointerId: 7, buttons: 1 }), 'extend');
  L.down({ pointerId: 8 });
  assert.equal(L.move({ pointerId: 7, buttons: 1 }), 'skip', 'the old contact\'s late sample');
  assert.equal(L.move({ pointerId: 9, buttons: 1 }), 'restart');
  assert.equal(L.move({ pointerId: 8, buttons: 0 }), 'skip', 'one stray buttons-0 sample');
  assert.equal(L.move({ pointerId: 8, buttons: 0 }), 'end', 'two in a row: the nib is up');
  assert.equal(ENG_INK.HOVER_END_MS, 30);
  assert.equal(L.move({ pointerId: 8, buttons: 1 }), 'late', 'after a lift-less end, the same pointer in contact starts a new stroke');
  L.up({ pointerId: 8 });
  assert.notEqual(L.move({ pointerId: 8, buttons: 1 }), 'late', 'after its lift, nothing starts without a pen-down');
  const T = ENG_INK.penLift();
  T.down({ pointerId: 7, timeStamp: 100 });
  assert.equal(T.move({ pointerId: 7, buttons: 0, timeStamp: 120 }), 'skip', 'event time, not handler time');
  assert.equal(T.move({ pointerId: 7, buttons: 1, timeStamp: 128 }), 'extend');
  assert.equal(T.move({ pointerId: 7, buttons: 0, timeStamp: 160 }), 'end', 'HOVER_END_MS after the last contact sample');
});

// The faulty pattern, scanned: a pen-capture handler that RETURNS on a pen-down while its own stroke is open
// (`pointerType!=='pen'||cur||…`). Known limits: a regex over the shipped web/ sources; it finds this spelling only.
test('SCAN no ink surface ignores a pen-down because a stroke is still open', () => {
  const dir = path.join(ROOT, 'web'), bad = [];
  for (const f of fs.readdirSync(dir)) {
    if (!/\.(html|js)$/.test(f)) continue;
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of src.matchAll(/pointerType\s*!==?\s*['"]pen['"]\s*\|\|\s*(cur|drawing|stroke\w*|open\w*)\s*\|\|/g)) bad.push(`${f}: ${m[0]}`);
  }
  assert.deepEqual(bad, [], 'a pen-down while a stroke is open means its lift was lost: save that stroke, then start the new one');
});
