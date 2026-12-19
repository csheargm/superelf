// 快写丢笔画 · Fast handwriting on the verses loses strokes (owner iPad + Apple Pencil, 2026-12-18, John 7, a regression
// report: "if I write fast, some drawings are automatically removed"). In a REAL browser on a throwaway root
// (helpers-pen-replay startBible: never the live node, empty data), with the chapter save slowed to SLOW_SAVE_MS.
// Two event shapes the pad already handles (note-ui: flush-open-stroke, hover-ends-stroke) and verse ink did not:
//   · OVERLAP: the next stroke's pointerdown comes before this stroke's pointerup (fast writing). Verse ink ignored a
//     pen-down while a stroke was open, so every second stroke was dropped (red on main 57776f44: 15 of 30 kept).
//   · LOST LIFT: a pointerup never arrives (Scribble took it); the hover samples and the next contact were appended to
//     the open stroke, gluing strokes with connector lines (red: 20 of 30); glued back-and-forth strokes also passed the
//     scrub test and ERASED the writing around them (test/ink-anchor-lost-lift.test.mjs).
// Pen events are synthetic: real Pencil timing and whether iPadOS sends these shapes to the Bible page are NOT proven
// here. PA_E2E_ENGINE=webkit runs it in Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip } from './helpers-note-link.mjs';
import { readNoteJson } from '../lib/page-store.mjs';
import { startBible, openBible } from './helpers-pen-replay.mjs';

const N = 30;               // strokes per run: about five handwritten characters
const SLOW_SAVE_MS = 1500;  // guessed: a slow home network; long enough that many strokes land while one save is in flight
const SETTLE_MS = 20000;    // the last coalesced save plus a write, with room for a slow CI disk

let bib;
before(async () => { if (skip) return; bib = await startBible(); });
after(async () => { if (bib) await bib.stop(); });

const chapterFile = () => path.join(bib.root, 'workspace', 'data', 'bible', 'notes', '43-3.json');
// Strokes stored for John 3 on this root's disk (every verse key, every group).
const onDisk = () => { let j; try { j = readNoteJson(chapterFile()); } catch { return 0; /* not written yet */ }
  let n = 0; for (const k of Object.keys((j && j.ink) || {})) for (const g of j.ink[k] || []) n += (g.strokes || []).length; return n; };
async function settledDisk(want) {
  const t0 = Date.now(); let n = 0;
  while (Date.now() - t0 < SETTLE_MS) { n = onDisk(); if (n >= want) return n; await new Promise((r) => setTimeout(r, 200)); }
  return n;
}
const onScreen = (frame) => frame.evaluate(() => INK.groups().reduce((a, g) => a + g.strokes.length, 0));
// Points, not only strokes: a stroke cut short still counts as one stroke.
const pts = (gs) => gs.reduce((a, g) => a + (g.strokes || []).reduce((b, st) => b + ((st.p || []).length), 0), 0);
const pointsOnScreen = (frame) => frame.evaluate(() => INK.groups().reduce((a, g) => a + g.strokes.reduce((b, st) => b + st.p.length, 0), 0));
const pointsOnDisk = () => { let j; try { j = readNoteJson(chapterFile()); } catch { return 0; /* not written yet */ }
  let n = 0; for (const k of Object.keys((j && j.ink) || {})) n += pts(j.ink[k] || []); return n; };

// N short ticks (no x reversal: never a scrub) across verse `vi`'s English line, 5 samples 8 ms apart, 20 ms between
// strokes. mode 'overlap': stroke k+1 goes down (a new pointerId) 3 ms before stroke k's lift. mode 'lostlift': every
// third stroke's lift is lost; two hover samples (buttons 0, the same pointerId) lead to the next stroke's start.
const draw = (frame, vi, mode) => frame.evaluate(async ([VI, MODE, COUNT]) => {
  const el = document.querySelectorAll('#verses .verse')[VI].querySelector('.ven'); el.scrollIntoView({ block: 'center' }); await __pen.sleep(150);
  const r = el.getBoundingClientRect(), y0 = r.top + 4, x0 = r.left + 8, cols = 10, colW = Math.max(18, (r.width - 30) / cols);
  const at = (k) => [x0 + (k % cols) * colW, y0 + Math.floor(k / cols) * 6];
  const id = (k) => (MODE === 'overlap' ? 100 + k : 7);
  let open = null;   // the stroke whose lift is still owed: {k, tgt, x, y}
  for (let k = 0; k < COUNT; k++) {
    const [x, y] = at(k);
    if (open && MODE === 'lostlift') { __pen.send('pointermove', x - 4, y, { id: id(k), buttons: 0, pressure: 0, target: open.tgt }); await __pen.sleep(8);
      __pen.send('pointermove', x - 1, y, { id: id(k), buttons: 0, pressure: 0, target: open.tgt }); await __pen.sleep(8); open = null; }
    const tgt = __pen.send('pointerdown', x, y, { id: id(k), target: el });
    if (open) { await __pen.sleep(3); __pen.send('pointerup', open.x, open.y, { id: id(open.k), target: open.tgt }); open = null; }
    let lx = x, ly = y;
    for (let i = 1; i <= 4; i++) { await __pen.sleep(8); lx = x + i * 2.5; ly = y + i * 2; __pen.send('pointermove', lx, ly, { id: id(k), target: tgt }); }
    const last = k === COUNT - 1;
    if (MODE === 'overlap' && !last) open = { k, tgt, x: lx, y: ly };
    else if (MODE === 'lostlift' && k % 3 === 1 && !last) open = { k, tgt };
    else __pen.send('pointerup', lx, ly, { id: id(k), target: tgt });
    await __pen.sleep(20);
  }
  await __pen.sleep(200);
}, [vi, mode, N]);

async function run(mode, vi) {
  const ctx = await bib.browser.newContext({ viewport: { width: 1024, height: 1366 }, deviceScaleFactor: 2 });
  await ctx.route(/\/api\/save-(data|pages)/, async (r) => { await new Promise((res) => setTimeout(res, SLOW_SAVE_MS)); return r.continue(); });
  try {
    const { frame } = await openBible(bib, ctx);
    const before0 = await onScreen(frame);
    await draw(frame, vi, mode);
    const screen = (await onScreen(frame)) - before0;
    const disk = await settledDisk(before0 + N);
    const again = (await openBible(bib, ctx)).frame;
    return { screen, disk: disk - before0, reload: (await onScreen(again)) - before0 };
  } finally { await ctx.close(); }
}

test('30 fast strokes whose pen-downs overlap the last lift are all kept: on screen, on disk, after a reload (slow save)', { skip, timeout: 240000 }, async () => {
  const r = await run('overlap', 12);
  assert.deepEqual(r, { screen: N, disk: N, reload: N }, `every stroke is kept: ${JSON.stringify(r)}`);
});

// REST: the pen rests in contact (or the main thread stalls) REST_MS, then ONE stray buttons-0 sample (iPadOS sends them
// inside a contact, note-ui 2026-12-13; under the owner's id on even strokes, id 1 on odd), then the contact goes on to its
// lift. ONE stray sample is no lift (THE STROKE RULE 2), whoever's id: each contact stays ONE stroke (reviewer probe on
// e1dc6cb5: 80 strokes from 40, a dashed tick) and no contact sample is dropped (probe on b21672c3: 120 of 280 points).
const REST_N = 40, REST_SAMPLES = 7, REST_MS = 45;   // REST_MS: guessed, a short pause at a corner; no time gap decides anything
const drawRest = (frame, vi) => frame.evaluate(async ([VI, COUNT, SAMPLES, REST]) => {
  const el = document.querySelectorAll('#verses .verse')[VI].querySelector('.ven'); el.scrollIntoView({ block: 'center' }); await __pen.sleep(150);
  const r = el.getBoundingClientRect(), y0 = r.top + 4, x0 = r.left + 8, cols = 10, colW = Math.max(18, (r.width - 30) / cols);
  for (let k = 0; k < COUNT; k++) {
    const x = x0 + (k % cols) * colW, y = y0 + Math.floor(k / cols) * 6, half = Math.floor(SAMPLES / 2);
    const tgt = __pen.send('pointerdown', x, y, { target: el });
    let lx = x;
    for (let i = 1; i < SAMPLES; i++) {
      if (i === half) { await __pen.sleep(REST); __pen.send('pointermove', lx + 0.5, y, { id: k % 2 ? 1 : 7, buttons: 0, pressure: 0, target: tgt }); }
      await __pen.sleep(8); lx = x + i * 2; __pen.send('pointermove', lx, y, { target: tgt });
    }
    __pen.send('pointerup', lx, y, { target: tgt });
    await __pen.sleep(20);
  }
  await __pen.sleep(200);
}, [vi, REST_N, REST_SAMPLES, REST_MS]);

test('40 strokes with a rest and one stray hover sample inside each keep every contact point (slow save)', { skip, timeout: 240000 }, async () => {
  const want = REST_N * REST_SAMPLES;
  const ctx = await bib.browser.newContext({ viewport: { width: 1024, height: 1366 }, deviceScaleFactor: 2 });
  await ctx.route(/\/api\/save-(data|pages)/, async (r) => { await new Promise((res) => setTimeout(res, SLOW_SAVE_MS)); return r.continue(); });
  try {
    const { frame } = await openBible(bib, ctx);
    const s0 = await pointsOnScreen(frame), d0 = pointsOnDisk(), g0 = await onScreen(frame);
    await drawRest(frame, 24);
    const screen = (await pointsOnScreen(frame)) - s0, strokes = (await onScreen(frame)) - g0;
    assert.equal(strokes, REST_N, 'one stroke per contact: a stray hover sample never splits it');
    const t0 = Date.now(); let disk = 0;
    while (Date.now() - t0 < SETTLE_MS) { disk = pointsOnDisk() - d0; if (disk >= want) break; await new Promise((r) => setTimeout(r, 200)); }
    const reload = (await pointsOnScreen((await openBible(bib, ctx)).frame)) - s0;
    assert.deepEqual({ screen, disk, reload }, { screen: want, disk: want, reload: want }, 'every contact sample is kept, no hover sample is ink');
  } finally { await ctx.close(); }
});

test('30 fast strokes with lost lifts and hover between them are all kept and erase nothing (slow save)', { skip, timeout: 240000 }, async () => {
  const r = await run('lostlift', 18);
  assert.deepEqual(r, { screen: N, disk: N, reload: N }, `every stroke is kept: ${JSON.stringify(r)}`);
});

// GHOST INK (review of 9aa9f5cb, the 'late' restart): after a stroke and some hover, a pen press on the floating undo
// button (.pip-cl on document.body) started a stroke, and so did a pen drag of the cluster. THE STROKE RULE 1: nothing
// outside the verse list can start ink. Red on 9aa9f5cb; on main 57776f44 there was no ghost either.
const ghost = (frame, kind) => frame.evaluate(async (KIND) => {
  const el = document.querySelectorAll('#verses .verse')[6].querySelector('.ven'); el.scrollIntoView({ block: 'center' }); await __pen.sleep(150);
  const r = el.getBoundingClientRect(), x = r.left + 20, y = r.top + 6;
  const t = __pen.send('pointerdown', x, y, { target: el });
  for (let i = 1; i <= 4; i++) { await __pen.sleep(8); __pen.send('pointermove', x + i * 3, y + i, { target: t }); }
  __pen.send('pointerup', x + 12, y + 4, { target: t }); await __pen.sleep(30);
  for (let i = 0; i < 3; i++) { await __pen.sleep(8); __pen.send('pointermove', x + 40 + i * 5, y, { buttons: 0, pressure: 0 }); }
  const cl = document.querySelector('.pip-cl'), ub = cl && cl.querySelector('.pip-hb');
  if (!ub || !cl.classList.contains('on')) return { error: 'the floating pen cluster is not shown' };
  const n0 = INK.groups().length, b = (KIND === 'undo' ? ub : cl).getBoundingClientRect(), bx = b.left + b.width / 2, by = b.top + b.height / 2;
  const tgt = __pen.send('pointerdown', bx, by, { target: KIND === 'undo' ? ub : cl });
  const steps = KIND === 'undo' ? [[1, 0], [2, 1]] : Array.from({ length: 12 }, (_, i) => [-(i + 1) * 15, (i + 1) * 10]);
  for (const [dx, dy] of steps) { await __pen.sleep(8); __pen.send('pointermove', bx + dx, by + dy, { target: tgt }); }
  const [ex, ey] = steps[steps.length - 1]; __pen.send('pointerup', bx + ex, by + ey, { target: tgt });
  await __pen.sleep(50);
  const n1 = INK.groups().length;
  if (KIND === 'undo') { ub.click(); await __pen.sleep(50); }
  return { n0, n1, n2: INK.groups().length, drawing: INK.isDrawing() };
}, kind);

for (const kind of ['undo', 'drag']) {
  test(`GHOST a pen ${kind === 'undo' ? 'press on the floating undo' : 'drag of the floating pen cluster'} after a stroke and hover draws no ink`, { skip, timeout: 120000 }, async () => {
    const { ctx, frame } = await openBible(bib);
    try {
      const r = await ghost(frame, kind);
      assert.ok(!r.error, r.error);
      assert.equal(r.n1, r.n0, `no stroke from the cluster: ${JSON.stringify(r)}`);
      assert.equal(r.drawing, false, 'no stroke left open');
      if (kind === 'undo') assert.equal(r.n2, r.n0 - 1, `undo removes the owner's stroke: ${JSON.stringify(r)}`);
    } finally { await ctx.close(); }
  });
}
