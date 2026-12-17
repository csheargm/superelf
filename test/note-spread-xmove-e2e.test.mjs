// 跨页移动 · In the landscape two-page spread, selected writing and a picture can be dragged to the other page (owner iPad
// 2026-12-16, approved "move across"). Before: the drag stopped at the spine (the ink canvas is one page) and the drop was
// clamped back onto its own page. [webkit-ci]
// Case a, this note's other page, both directions, at iPad 11-inch (1180x820) and 12.9-inch (1366x1024) landscape, with a
// finger and with the Pencil (pointer types touch and pen, each aimed at the ink layer as the browser's capture delivers
// it), and a real mouse in Chromium (pointer capture: its moves over the facing picture must still reach the drag).
// INVARIANTS, read from the note file on the throwaway node (helpers-note-link: never a live node), generated data only:
//   mid-drag the selection is a ghost over the facing page (visible there) and the moves draw nothing (per-move counters 0);
//   after the drop the items are on the target page ONCE, under new ids, exactly where released; the source keeps none of
//   them and tombstones their old ids; the target is live with them still selected; ONE save; both pages' `updated` grew;
//   one undo puts them back, redo moves them again; a reload shows the same. CONTROL (R14): a release on the live page's
//   own side stays on that page.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skip, teardown, openJournal } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';
import { skipIf } from './helpers-skip.mjs';
import { ENGINE, SIZES, disk, seed, setupXmove, pageA, pageB, bboxOf, movedOnce, openXmove, shot, XD } from './helpers-xmove.mjs';

before(async () => { if (skip) return; await setupXmove(); });
after(teardown);

const ZERO = { quad: 0, bgFill: 0, photo: 0 };
const st = (f) => f.evaluate(() => __xd.state());
const undo = (f) => f.evaluate(() => document.querySelector('.pan-undo').click());
const redo = (f) => f.evaluate(() => document.querySelector('.pan-redo').click());
const pad3 = (b) => ({ x: b.x - 0.03, y: b.y - 0.03, w: b.w + 0.06, h: b.h + 0.06 });
const mid = (b) => [b.x + b.w / 2, b.y + b.h / 2];

const inBox = (b) => (it) => { const q = bboxOf(it.p ? [it] : [], it.p ? [] : [it]); return q.x >= b.x - 1e-9 && q.y >= b.y - 1e-9 && q.x + q.w <= b.x + b.w + 1e-9 && q.y + q.h <= b.y + b.h + 1e-9; };
// Moves what page `fromI` holds inside box b (read from the note file now, ids as stored) to page `toI`, the pointer
// released at target point `to`; asserts the drop.
async function cross(f, p, saves, id, { type, b, fromI, toI, to, tag }) {
  const before0 = disk(id), items = [...before0.pages[fromI].strokes, ...before0.pages[fromI].images].filter(inBox(b)), sh = await f.evaluate(() => __xd.shift()), inkW = await f.evaluate(() => document.querySelector('.pan-ink').getBoundingClientRect().width);
  const tol = 1.5 / inkW + 2e-4;   // the pointer's client px rounding (1.5 screen px in page widths) plus round4
  assert.ok(items.length > 0, `${tag}: items to move`);
  assert.ok(Math.abs(Math.abs(sh) - 1) < 0.1 && Math.sign(sh) === (toI > fromI ? 1 : -1), `${tag}: the facing page is beside the live one (${sh})`);
  await f.evaluate(([t, r]) => __xd.box(t, r), [type, pad3(b)]);
  assert.ok((await st(f)).sel, `${tag}: selected`);
  const n0 = saves.length, from = mid(b);
  const during = await f.evaluate(([t, a, c]) => __xd.hold(t, a, c), [type, from, [to[0] + sh, to[1]]]);
  const g = await f.evaluate(() => __xd.ghost());
  await shot(p, `${tag}-middrag`);
  assert.deepEqual(during, ZERO, `${tag}: the moves draw no stroke, photo or paper`);
  assert.ok(g.ghost && g.over && g.ink > 50 && g.z > g.picZ && g.inStage, `${tag}: mid-drag the selection shows over the facing page (${JSON.stringify(g)})`);
  await f.evaluate(() => __xd.release());
  const dx = to[0] - from[0], dy = to[1] - from[1];
  let got = null;
  await waitFor(() => { const d = disk(id); got = d && movedOnce(items, [...d.pages[toI].strokes, ...d.pages[toI].images], dx, dy, tol); return !!got; },
    `${tag}: every item on page ${toI + 1} once, where released`, { timeoutMs: 20000 });
  await shot(p, `${tag}-dropped`);
  await p.waitForTimeout(1500);   // a second save, if any, has had its time
  const d = disk(id), src = d.pages[fromI], s = await st(f);
  assert.equal(saves.length - n0, 1, `${tag}: ONE save of the note`);
  for (const it of items) {
    assert.ok(!src.strokes.some((x) => x.id === it.id) && !src.images.some((x) => x.id === it.id), `${tag}: ${it.id} left page ${fromI + 1}`);
    assert.ok(src.del && Object.prototype.hasOwnProperty.call(src.del, it.id), `${tag}: ${it.id} tombstoned on page ${fromI + 1}`);
  }
  assert.ok(got.every((x) => !items.some((o) => o.id === x.id)), `${tag}: new ids on the target`);
  const all = d.pages.flatMap((pg) => [...pg.strokes, ...pg.images].map((x) => x.id));
  assert.equal(new Set(all).size, all.length, `${tag}: no id twice`);
  assert.equal(all.length, before0.pages.reduce((n, pg) => n + pg.strokes.length + pg.images.length, 0), `${tag}: no item lost or added`);
  for (const i of [fromI, toI]) assert.ok(d.pages[i].updated > before0.pages[i].updated, `${tag}: page ${i + 1} updated stamped`);
  assert.equal(s.cur, toI, `${tag}: the target page is live`);
  assert.ok(s.sel && s.ghosts === 0, `${tag}: the items are still selected; the ghost is gone (${JSON.stringify({ sel: s.sel, g: s.ghosts })})`);
  assert.doesNotMatch(s.flash, /拒绝|refused/, `${tag}: the save was not refused by the shrink guard`);
  return { got, dx, dy, tol, sh };
}

for (const [W, H] of SIZES) for (const type of ['touch', 'pen']) {
  test(`[webkit-ci] ${ENGINE} ${W}x${H} ${type}: writing and a picture cross the spine both ways; undo, redo, reload`, { skip, timeout: 300000 }, async () => {
    const id = `xa${W}${type}`, A = pageA(), B = pageB();
    seed([{ id, created: Date.now(), pages: [A, B] }]);
    const { ctx, p, frame: f, saves } = await openXmove({ viewport: { width: W, height: H }, deviceScaleFactor: 2, hasTouch: true }, id);
    try {
      const s0 = await st(f); assert.match(s0.lbl, /1–2 \/ 2/, 'CONTROL: the spread is on'); assert.equal(s0.cur, 0);
      // CONTROL (R14): released on the live page's own side, it stays there (clamped), on page 1.
      const bA = bboxOf(A.strokes, A.images);
      await f.evaluate(([t, r]) => __xd.box(t, r), [type, pad3(bA)]);
      await f.evaluate(([t, a, c]) => __xd.drag(t, a, c), [type, mid(bA), [mid(bA)[0] + 0.05, mid(bA)[1] + 0.1]]);
      await waitFor(() => { const d = disk(id); return d && movedOnce(A.strokes, d.pages[0].strokes, 0.05, 0.1, 0.003); }, 'CONTROL: a drop on its own side stays on page 1', { timeoutMs: 20000 });
      await undo(f); await waitFor(() => { const d = disk(id); return d && movedOnce(A.strokes, d.pages[0].strokes, 0, 0, 2e-4); }, 'CONTROL undone');
      // Left to right: the 10 strokes and the picture of page 1 to (0.5, 0.9) of page 2.
      const a = await cross(f, p, saves, id, { type, b: bA, fromI: 0, toI: 1, to: [0.5, 0.9], tag: `${W}-${type}-LR` });
      assert.match((await st(f)).lbl, /1–2 \/ 2/, 'the spread did not turn');
      // One undo puts every item back on page 1 at its old place; redo moves it again.
      await undo(f);
      await waitFor(() => { const d = disk(id); return d && movedOnce([...A.strokes, ...A.images], [...d.pages[0].strokes, ...d.pages[0].images], 0, 0, 2e-4) && d.pages[1].strokes.length === B.strokes.length && !d.pages[1].images.length; },
        'undo: back on page 1, page 2 as it was', { timeoutMs: 20000 });
      assert.equal((await st(f)).cur, 1, 'undo turns no page');
      await redo(f);
      await waitFor(() => { const d = disk(id); return d && movedOnce([...A.strokes, ...A.images], [...d.pages[1].strokes, ...d.pages[1].images], a.dx, a.dy, a.tol) && !d.pages[0].strokes.length && !d.pages[0].images.length; },
        'redo: on page 2 again', { timeoutMs: 20000 });
      // Right to left: page 2 is live; its own 5 strokes to (0.5, 0.75) of page 1.
      const bB = bboxOf(B.strokes);
      const r = await cross(f, p, saves, id, { type, b: bB, fromI: 1, toI: 0, to: [0.5, 0.75], tag: `${W}-${type}-RL` });
      // A reload shows the same: each page's strokes as stored.
      const want = disk(id);
      const f2 = await openJournal(p, { touch: true }); await f2.evaluate(XD);   // the page loaded again from the node
      for (const i of [0, 1]) {
        await f2.evaluate((k) => pad.goPage(k), i); await p.waitForTimeout(300);
        const boxes = await f2.evaluate(() => pad.inkBoxes());
        assert.equal(boxes.strokes.length, want.pages[i].strokes.length, `reload: page ${i + 1} shows its ${want.pages[i].strokes.length} strokes`);
      }
      assert.ok(movedOnce(B.strokes, disk(id).pages[0].strokes, r.dx, r.dy, r.tol), 'reload: the right-to-left move is still where it was dropped');
      assert.deepEqual(await f2.evaluate(() => window.__errs || []), [], 'no uncaught error');
    } finally { await ctx.close(); }
  });
}

test(`[webkit-ci] ${ENGINE} 1180x820: a one-time bilingual tip beside the selection (中文 first)`, { skip, timeout: 120000 }, async () => {
  const id = 'xtip', A = pageA(), B = pageB(); seed([{ id, created: Date.now(), pages: [A, B] }]);
  const { ctx, frame: f } = await openXmove({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, hasTouch: true }, id, { tips: true });
  try {
    await f.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id).filter((x) => x !== 'note-xmove') }));
    await f.evaluate(() => PATips.dismiss()).catch(() => { /* none shown */ });
    await f.evaluate(([r]) => __xd.box('touch', r), [pad3(bboxOf(A.strokes, A.images))]);
    await f.waitForFunction(() => PATips.current() === 'note-xmove', null, { timeout: 8000 }).catch(() => { /* asserted next */ });
    assert.equal(await f.evaluate(() => PATips.current()), 'note-xmove', 'the tip shows beside the selection');
    const shown = await f.waitForFunction(() => document.body.textContent.includes('拖过中缝可移到另一页 · Drag across the middle'), null, { timeout: 4000 }).then(() => true, () => false);
    assert.ok(shown, 'its words on screen, Chinese first');
  } finally { await ctx.close(); }
});

test(`[webkit-ci] ${ENGINE} 1180x820: a real mouse drag crosses the spine (pointer capture over the facing picture)`, { skip: skip || skipIf(ENGINE !== 'chromium', 'other-engine', 'a desktop mouse drag runs in Chromium only'), timeout: 120000 }, async () => {
  const id = 'xmouse', A = pageA(), B = pageB(); seed([{ id, created: Date.now(), pages: [A, B] }]);
  const { ctx, p, frame: f } = await openXmove({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2 }, id);
  try {
    const off = await (await f.frameElement()).boundingBox(), bA = bboxOf(A.strokes, A.images), sh = await f.evaluate(() => __xd.shift());
    const at = async (x, y) => { const [cx, cy] = await f.evaluate(([a, b]) => __xd.at(a, b), [x, y]); return [cx + off.x, cy + off.y]; };
    const line = async (a, b) => { await p.mouse.move(...(await at(...a))); await p.mouse.down(); const B2 = await at(...b); await p.mouse.move(B2[0], B2[1], { steps: 16 }); await p.mouse.up(); await p.waitForTimeout(200); };
    const r = pad3(bA); await line([r.x, r.y], [r.x + r.w, r.y + r.h]);
    const from = mid(bA), to = [0.5, 0.9]; await line(from, [to[0] + sh, to[1]]);
    await waitFor(() => { const d = disk(id); return d && movedOnce(A.strokes, d.pages[1].strokes, to[0] - from[0], to[1] - from[1], 0.004) && !d.pages[0].strokes.length; },
      'the mouse moved the writing to page 2', { timeoutMs: 20000 });
  } finally { await ctx.close(); }
});
