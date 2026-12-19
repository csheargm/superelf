// 记事本不因笔画形状擦除 · The note pad (PANote: the Journal, the Bible note panel and fullscreen) keeps every pen stroke,
// whatever its shape (owner decision 2026-12-19: the verse ink's scrub-to-erase gesture is removed, and the other apps
// that use the note component must not have it). In a REAL browser on a throwaway root (helpers-note-link: never the live
// node, empty data): a word, a pause past a writing burst, then fast hatching, dense shading, a back-and-forth strike and a
// joined word drawn ON it. Every stroke must be in memory, on disk and after a reload; the eraser tool and undo still work.
// PANote never had a shape eraser, so this is a guard (green on v5.82.5 too), not a repro. Pen events and shapes are
// synthetic (test/helpers-handwriting.mjs). PA_E2E_ENGINE=webkit runs it in Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skip, setup, teardown, newContext, openJournal, drawMode } from './helpers-note-link.mjs';
import { installPen, journalSettled } from './helpers-pen-replay.mjs';
import { word, overInk } from './helpers-handwriting.mjs';

before(async () => { if (skip) return; await setup({ from: 'workspace/apps/notes' }); });
after(teardown);
const IPAD = { viewport: { width: 1024, height: 1366 }, deviceScaleFactor: 2, hasTouch: true };
const PAUSE_MS = 2000;   // past the verse ink's old writing burst (1500 ms), the case where the scrub erased on the verses
const DT = 4;            // ms between samples (240 Hz); guessed, not measured on the iPad

async function openPad(ctx) {
  const p = await ctx.newPage(), frame = await openJournal(p);
  await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));
  await drawMode(frame); await installPen(frame); await p.waitForTimeout(300);
  return frame;
}
// Plays strokes given as [[dx,dy]...] CSS px from (120, 300) inside the ink surface; one pen id per stroke.
const play = (frame, strokes) => frame.evaluate(async ([list, dt]) => {
  const R = document.querySelector('.pan-ink').getBoundingClientRect();
  for (const [k, s] of list.entries()) { await __pen.stroke({ id: 200 + k, dt, pts: s.map(([x, y]) => [R.left + 120 + x, R.top + 300 + y]) }, () => [0, 0]); await __pen.sleep(40); }
}, [strokes, DT]);
const mem = (frame) => frame.evaluate(() => pad.inkBoxes().strokes.length);

test('note pad: hatching, shading, a strike and a word drawn on older ink all stay (memory, disk, reload); eraser and undo still work', { skip, timeout: 240000 }, async () => {
  const ctx = await newContext(IPAD);
  try {
    let frame = await openPad(ctx);
    const h = 14, base = word('missing', { h, slant: 0.18 }), o = overInk({ x0: 0, y0: 0, w: base.w, h });
    const marks = [o.hatch, o.shade, o.strike, ...word('missing', { x0: 2, y0: 2, h, slant: 0.18, seed: 11 }).strokes];
    const m0 = await mem(frame);
    await play(frame, base.strokes); await new Promise((r) => setTimeout(r, PAUSE_MS));
    assert.equal(await mem(frame) - m0, base.strokes.length, 'precondition: the word is on the page');
    await play(frame, marks);
    const N = base.strokes.length + marks.length;
    assert.equal(await mem(frame) - m0, N, 'every mark is kept and nothing under it was erased');
    assert.equal((await journalSettled(frame)).length - m0, N, 'every stroke on disk');
    await frame.page().close();
    frame = await openPad(ctx);
    assert.equal(await mem(frame) - m0, N, 'every stroke after a reload');
    // CONTROL: the eraser tool removes ink along its path, and undo brings it back.
    await frame.evaluate(() => document.querySelector('.pan-tool[data-tool="erase"]').click());
    await play(frame, [o.strike]);
    const erased = await mem(frame);
    assert.ok(erased < m0 + N, `the eraser tool removed ink: ${erased - m0} of ${N} left`);
    await frame.evaluate(() => document.querySelector('.pan-undo').click());
    assert.equal(await mem(frame), erased + 1, 'undo brings back the last stroke the eraser took');
  } finally { await ctx.close(); }
});
