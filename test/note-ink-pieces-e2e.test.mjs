// 笔迹缺块 · Small pieces of Journal handwriting go missing (owner iPad + Apple Pencil, 2026-12-13, Chinese writing), in a
// REAL browser on a throwaway root (helpers-note-link: never the live node, empty data). Each test was red on main 567cce38
// in WebKit (iPad Safari's engine): run with PA_E2E_ENGINE=webkit. Pen events are synthetic (test/helpers-pen-replay.mjs):
// they prove the code path, not that iPadOS sends these exact samples. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skip, setup, teardown, newContext, openJournal, drawMode } from './helpers-note-link.mjs';
import { installPen, journalSettled, compareStrokes, HOVER_ID } from './helpers-pen-replay.mjs';

before(async () => { if (skip) return; await setup({ from: 'workspace/apps/notes' }); });
after(teardown);
const IPAD = { viewport: { width: 1024, height: 1366 }, deviceScaleFactor: 2, hasTouch: true };
const NEAR = 0.0015;   // page fractions: ~1.2 CSS px on an 816 px page; points are stored to 0.0001
const near = (a, b) => Math.abs(a[0] - b[0]) < NEAR && Math.abs(a[1] - b[1]) < NEAR;

async function openPad() {
  const ctx = await newContext(IPAD); const p = await ctx.newPage();
  const frame = await openJournal(p);
  await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));
  await drawMode(frame); await installPen(frame); await p.waitForTimeout(300);
  return { ctx, p, frame };
}
// Plays strokes [{rel, up, hoverAt, hoverId, dt}] at (x0 + col * 70, y0 + row * 90) on the ink; returns the sent points
// as page fractions, the unit the Journal stores.
const play = (frame, strokes) => frame.evaluate(async (list) => {
  const ink = document.querySelector('.pan-ink'), R = ink.getBoundingClientRect(), sent = [];
  const toLocal = (x, y) => [(x - R.left) / R.width, (y - R.top) / R.width];
  for (const [k, s] of list.entries()) {
    const bx = R.left + 80 + (k % 10) * 80, by = R.top + 200 + Math.floor(k / 10) * 90;
    sent.push(await __pen.stroke({ ...s, id: 100 + k, pts: s.rel.map(([x, y]) => [bx + x, by + y]), up: s.up && [bx + s.up[0], by + s.up[1]] }, toLocal));
    await __pen.sleep(40);
  }
  return sent;
}, strokes);
// Whether the ink canvas has ink at each sent point (page fractions -> device px: the canvas spans the page width).
const pixMiss = (frame, sent) => frame.evaluate((list) => { const ink = document.querySelector('.pan-ink');
  return list.flatMap((s, i) => s.filter(([u, v]) => !__pen.inked(ink, u * ink.width, v * ink.width)).map((pt) => ({ i, pt }))); }, sent);
const stored = journalSettled;

test('a stray buttons-0 sample inside a contact (another pointerId, or ONE from the same pointer) keeps the stroke whole', { skip, timeout: 120000 }, async () => {
  const { ctx, frame } = await openPad();
  try {
    const line = Array.from({ length: 7 }, (_, i) => [i * 6, i * 4]);
    const strokes = [...Array.from({ length: 10 }, () => ({ rel: line, hoverAt: 1, hoverId: HOVER_ID, dt: 10 })),
      ...Array.from({ length: 10 }, (_, k) => ({ rel: line, hoverAt: 3, hoverId: 100 + 10 + k, dt: 10 }))];   // same id as its own contact
    const sent = await play(frame, strokes);
    const got = compareStrokes(sent, await stored(frame), near);
    assert.deepEqual({ stored: got.stored, short: got.short, missingPoints: got.missingPoints }, { stored: 20, short: 0, missingPoints: 0 },
      `every stroke is stored whole: ${JSON.stringify(got.firstBad)}`);
    assert.deepEqual(await pixMiss(frame, sent), [], 'ink at every sent point');
  } finally { await ctx.close(); }
});

// A re-render while the nib is down (a resize, a page redraw) cleared the canvas and drew only the SAVED strokes: the part
// of the live stroke already written vanished until the lift. Red on main: ink before, none after the re-render.
test('a re-render while the nib is down keeps the part of the stroke already drawn on screen', { skip, timeout: 120000 }, async () => {
  const { ctx, frame } = await openPad();
  try {
    const res = await frame.evaluate(async () => {
      const ink = document.querySelector('.pan-ink'), R = ink.getBoundingClientRect(), k = ink.width / R.width, out = [];
      const at = (x, y) => __pen.inked(ink, (x - R.left) * k, (y - R.top) * k);
      for (const [i, how] of ['redraw', 'resize'].entries()) {
        const x = R.left + 120 + i * 200, y = R.top + 300, id = 300 + i, tgt = __pen.send('pointerdown', x, y, { id });
        for (let m = 1; m <= 5; m++) { await __pen.sleep(10); __pen.send('pointermove', x + m * 6, y + m * 3, { id, target: tgt }); }
        if (how === 'redraw') pad.redraw(); else window.dispatchEvent(new Event('resize'));
        await __pen.sleep(60);
        out.push({ how, during: at(x + 12, y + 6) });
        __pen.send('pointerup', x + 30, y + 15, { id, target: tgt });
      }
      return out;
    });
    assert.deepEqual(res, [{ how: 'redraw', during: true }, { how: 'resize', during: true }], 'the written part stays while the nib is down');
  } finally { await ctx.close(); }
});
