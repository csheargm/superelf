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

// A day this device already holds opens from its read-ahead copy while the node read is in flight. When the read
// landed, pull() waited for "pen quiet" at most PEN_HOLD_MAX_MS (5 s), then ENDED a stroke still under the nib and
// refused the rest of that contact (penId stayed set): the tail of the stroke was lost. Here the copy is stale (the
// read differs), so the page is redrawn under the nib too. Red on main: 131 points sent, ~100 stored. Run in WebKit
// AND Chromium (PA_E2E_ENGINE).
test('a stroke held down across the read of a day landing is stored whole and stays on screen', { skip, timeout: 120000 }, async () => {
  const { ctx, frame } = await openPad();
  try {
    await play(frame, [{ rel: [[0, 0], [20, 0], [40, 0]], dt: 10 }]);   // the note exists on the node
    const before = await stored(frame);
    assert.ok(before.length >= 1, 'precondition: the note is saved (the suite shares one day: earlier tests\' strokes are on it)');
    await frame.evaluate(async () => {
      const id = curId, orig = DATA.read; window.__done = false;
      DATA.read = async (...a) => { await new Promise((r) => setTimeout(r, 600)); return orig(...a); };   // the node read is slow
      const copy = JSON.parse(JSON.stringify((await orig(entryPath(id))).data)); copy.pages[0].strokes = [];   // a stale copy
      pad.reload(() => { curId = id; }, { preview: copy }).then(() => { window.__done = true; DATA.read = orig; });
    });
    await frame.waitForTimeout(150);                                      // the copy shows; its read is in flight
    const res = await frame.evaluate(async () => {
      const ink = document.querySelector('.pan-ink'), R = ink.getBoundingClientRect(), k = ink.width / R.width, sent = [];
      const x = R.left + 100, y = R.top + 500, id = 400, at = (px) => __pen.inked(ink, (px - R.left) * k, (y - R.top) * k);
      const tgt = __pen.send('pointerdown', x, y, { id }); sent.push([(x - R.left) / R.width, (y - R.top) / R.width]);
      let landedUnderNib = false, headWhileDown = null;
      for (let i = 1; i <= 130; i++) {                                    // 6.5 s: past the 5 s cap
        await __pen.sleep(50); __pen.send('pointermove', x + i * 3, y, { id, target: tgt }); sent.push([(x + i * 3 - R.left) / R.width, (y - R.top) / R.width]);
        if (window.__done && !landedUnderNib) { landedUnderNib = true; await __pen.sleep(60); headWhileDown = at(x + 6); }
      }
      __pen.send('pointerup', x + 390, y, { id, target: tgt }); await __pen.sleep(100);
      return { sent, landedUnderNib, headWhileDown, tail: at(x + 388) };
    });
    assert.equal(res.landedUnderNib, true, 'precondition: the read landed while the nib was down');
    const after = await stored(frame);
    const got = compareStrokes([res.sent], after.slice(-1), near);
    assert.deepEqual({ added: after.length - before.length, short: got.short, missingPoints: got.missingPoints }, { added: 1, short: 0, missingPoints: 0 },
      `the held stroke is stored whole: ${after.length} strokes, last has ${(after[after.length - 1] || []).length} of ${res.sent.length} points`);
    assert.deepEqual({ headWhileDown: res.headWhileDown, tail: res.tail }, { headWhileDown: true, tail: true }, 'on screen while down after the read, and to its end');
  } finally { await ctx.close(); }
});

// Review of the held-stroke fix: when the read of the opening day FAILED, the stroke left open past the cap was lifted
// into the locked blank page that replaces the copy (previewing over, saves refused) and the curtain's Retry dropped it:
// all 131 points lost. Main ended it on the copy at the cap, so it was held (pending add) and kept. Red before this fix.
test('a stroke held down while the read of a day FAILS is kept after the curtain\'s retry', { skip, timeout: 120000 }, async () => {
  const { ctx, frame } = await openPad();
  try {
    await play(frame, [{ rel: [[0, 0], [20, 0], [40, 0]], dt: 10 }]);
    const before = await stored(frame);
    const res = await frame.evaluate(async () => {
      const id = curId, orig = DATA.read;
      DATA.read = async (...a) => { await new Promise((r) => setTimeout(r, 600)); throw new Error('node down (test)'); };
      const copy = JSON.parse(JSON.stringify((await orig(entryPath(id))).data)); copy.pages[0].strokes = [];
      pad.reload(() => { curId = id; }, { preview: copy }).then(() => { DATA.read = orig; });
      await __pen.sleep(150);
      const ink = document.querySelector('.pan-ink'), R = ink.getBoundingClientRect(), sent = [];
      const x = R.left + 100, y = R.top + 560, pid = 400;
      const tgt = __pen.send('pointerdown', x, y, { id: pid }); sent.push([(x - R.left) / R.width, (y - R.top) / R.width]);
      for (let i = 1; i <= 130; i++) { await __pen.sleep(50); __pen.send('pointermove', x + i * 3, y, { id: pid, target: tgt }); sent.push([(x + i * 3 - R.left) / R.width, (y - R.top) / R.width]); }
      __pen.send('pointerup', x + 390, y, { id: pid, target: tgt }); await __pen.sleep(100);
      return { sent, locked: !!document.querySelector('.pan-lock.on') };
    });
    assert.equal(res.locked, true, 'precondition: the failed read put the curtain up');
    await frame.evaluate(async () => { const b = document.querySelector('.pan-lock button, .pan-lockbtn'); if (b) b.click(); });
    await frame.waitForTimeout(3000);
    const after = await stored(frame);
    assert.equal(after.length - before.length, 1, `the held stroke is kept after the retry (${before.length} -> ${after.length} strokes)`);
    const last = after[after.length - 1];
    assert.ok(near(last[0], res.sent[0]) && last.length >= res.sent.length / 2,
      `the kept stroke is the held one, at most its tail past the cap lost: ${last.length} of ${res.sent.length} points`);
  } finally { await ctx.close(); }
});

// A dot whose samples all coincide (a Pencil tap, a 丶) showed live (startStroke's arc) and vanished at the next whole
// redraw (a page turn, a reopen, an erase): WebKit paints nothing for a zero-length curve. Red on main in WebKit.
test('a dot whose samples all lie on one spot is still on the page after a redraw', { skip, timeout: 120000 }, async () => {
  const { ctx, frame } = await openPad();
  try {
    const sent = await play(frame, [{ rel: [[0, 0], [0, 0], [0, 0]], dt: 12 }, { rel: [[0, 0], [0.2, 0.1]], dt: 12 }]);
    assert.deepEqual(await pixMiss(frame, sent), [], 'precondition: both dots show live');
    await frame.evaluate(() => pad.redraw());
    assert.deepEqual(await pixMiss(frame, sent), [], 'both dots are on the page after a whole redraw');
  } finally { await ctx.close(); }
});
