// 跨页移动：空白新页 · The cross-page move (web/note-xmove) where the right side is NOT this note's page. [webkit-ci]
// Case c, the empty next sheet beside a note's last page: a drop there adds that page to the note and lands the items on
// it; undo puts them back and keeps the page, empty, with their tombstones (GPT #3); a cancelled drag adds no page. Case b,
// the NEXT DAY's first page, was a refusal until the move into the next day (docs/adr/0064): test/note-spread-xday-e2e.test.mjs.
// And 50 mixed cross moves with turns, undos and redos lose no item and duplicate none. iPad landscape 1180x820 and 1366x1024, finger and Pencil. Throwaway node, generated data.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skip, teardown } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';
import { ENGINE, SIZES, disk, seed, setupXmove, pageA, pageB, bboxOf, movedOnce, openXmove, shot } from './helpers-xmove.mjs';

before(async () => { if (skip) return; await setupXmove(); });
after(teardown);

const st = (f) => f.evaluate(() => __xd.state());
const undo = (f) => f.evaluate(() => document.querySelector('.pan-undo').click());
const redo = (f) => f.evaluate(() => document.querySelector('.pan-redo').click());
const pad3 = (b) => ({ x: b.x - 0.03, y: b.y - 0.03, w: b.w + 0.06, h: b.h + 0.06 });
const mid = (b) => [b.x + b.w / 2, b.y + b.h / 2];
const dev = (W, H) => ({ viewport: { width: W, height: H }, deviceScaleFactor: 2, hasTouch: true });

for (const [W, H] of SIZES) for (const type of ['touch', 'pen']) {
  test(`[webkit-ci] ${ENGINE} ${W}x${H} ${type}: case c, a drop on the empty next sheet adds exactly one page; undo empties it; a cancel adds none`, { skip, timeout: 240000 }, async () => {
    const id = `xc${W}${type}`, A = pageA('cA'); seed([{ id, created: Date.now(), pages: [A] }]);
    const { ctx, p, frame: f, saves } = await openXmove(dev(W, H), id);
    try {
      assert.match((await st(f)).lbl, /^1 \/ 1/, 'CONTROL: one page, the sheet beside it');
      const b = bboxOf(A.strokes, A.images), sh = await f.evaluate(() => __xd.shift());
      await f.evaluate(([t, r]) => __xd.box(t, r), [type, pad3(b)]);
      // A cancelled drag over the sheet: no page added (the drop stays on page 1, clamped, as any cancel).
      await f.evaluate(([t, a, c]) => __xd.drag(t, a, c, { end: 'pointercancel' }), [type, mid(b), [0.5 + sh, 0.6]]);
      await p.waitForTimeout(1500);
      assert.equal((await st(f)).pages, 1, 'a cancel adds no page (in the pad)');
      await waitFor(() => { const d = disk(id); return d && d.pages.length === 1; }, 'a cancel adds no page (stored)');
      const d0 = disk(id), b1 = bboxOf(d0.pages[0].strokes, d0.pages[0].images);
      await f.evaluate(([t, r]) => __xd.box(t, r), [type, pad3(b1)]);
      const n0 = saves.length, from = mid(b1), to = [0.5, 0.5];
      await f.evaluate(([t, a, c]) => __xd.hold(t, a, c), [type, from, [to[0] + sh, to[1]]]);
      await shot(p, `${W}-${type}-sheet-middrag`);
      await f.evaluate(() => __xd.release());
      const dx = to[0] - from[0], dy = to[1] - from[1], items = [...d0.pages[0].strokes, ...d0.pages[0].images];
      await waitFor(() => { const d = disk(id); return d && d.pages.length === 2 && movedOnce(items, [...d.pages[1].strokes, ...d.pages[1].images], dx, dy, 0.004); },
        'the sheet became page 2 with the items on it', { timeoutMs: 20000 });
      await shot(p, `${W}-${type}-sheet-dropped`);
      await p.waitForTimeout(1500);
      const d1 = disk(id), s1 = await st(f);
      assert.equal(d1.pages.length, 2, 'exactly ONE page added');
      assert.ok(!d1.pages[0].strokes.length && !d1.pages[0].images.length, 'page 1 kept none of them');
      assert.equal(saves.length - n0, 1, 'ONE save');
      assert.ok(s1.cur === 1 && s1.sel && /1–2 \/ 2/.test(s1.lbl), `the new page is live, the items selected (${JSON.stringify(s1)})`);
      await undo(f);
      await waitFor(() => { const d = disk(id); return d && d.pages.length === 2 && movedOnce(items, [...d.pages[0].strokes, ...d.pages[0].images], 0, 0, 2e-4)
        && !d.pages[1].strokes.length && !d.pages[1].images.length; }, 'undo: the items back on page 1, the added page kept and empty', { timeoutMs: 20000 });
      const d2 = disk(id), s2 = await st(f), gone = d1.pages[1].strokes.concat(d1.pages[1].images).map((x) => x.id);
      assert.ok(gone.every((k) => d2.pages[1].del && Object.prototype.hasOwnProperty.call(d2.pages[1].del, k)), 'the added page stores a tombstone for every item that left it');
      assert.ok(s2.cur === 1 && s2.pages === 2 && s2.redo, `undo turns no page; redo is offered (${JSON.stringify(s2)})`);
    } finally { await ctx.close(); }
  });
}

test(`[webkit-ci] ${ENGINE} 1180x820: 50 mixed cross moves with turns, undos and redos lose no item and duplicate none; zero per-move drawing`, { skip, timeout: 420000 }, async () => {
  const id = 'xmix', t = Date.now() - 60000, far = (pg, k) => ({ ...pg, strokes: pg.strokes.map((s) => ({ ...s, id: `${k}${s.id}`, p: s.p.map(([x, y, q]) => [x, y + 0.6, q]) })) });
  const G = pageA('m0', t); G.images = [];
  const g0 = { ...G, strokes: [...G.strokes.slice(0, 3), ...far(G, 'o').strokes.slice(3)] };   // G: 3 strokes at y 0.3; 7 others far below (y 0.9)
  const pages = [g0, far(pageB('m1', t), 'p'), far(pageB('m2', t), 'q'), far(pageB('m3', t), 'r')];
  const total = pages.reduce((n, pg) => n + pg.strokes.length, 0);
  seed([{ id, created: Date.now(), pages }]);
  const { ctx, p, frame: f } = await openXmove(dev(1180, 820), id);
  try {
    let seedN = 7; const rnd = () => (seedN = (seedN * 48271) % 2147483647) / 2147483647;   // a fixed sequence: the same run each time
    let b = bboxOf(g0.strokes.slice(0, 3));
    await f.evaluate(([r]) => __xd.box('touch', r), [pad3(b)]);
    for (let i = 0; i < 50; i++) {
      // A finger first, then the Pencil (a finger right after the Pencil is a resting palm for PEN_GRACE_MS: refused on purpose).
      const type = i < 25 ? 'touch' : 'pen', s = await st(f), sh = await f.evaluate(() => __xd.shift());
      assert.ok(s.sel, `move ${i}: G selected`);
      const to = [0.2 + 0.4 * rnd(), 0.15 + 0.45 * rnd()], during = await f.evaluate(([t2, a, c]) => __xd.drag(t2, a, c), [type, mid(s.sel), [to[0] + sh, to[1]]]);
      assert.deepEqual(during, { quad: 0, bgFill: 0, photo: 0 }, `move ${i}: no drawing per move`);
      const s2 = await st(f); assert.equal(s2.cur, 1 - s.cur, `move ${i}: G crossed to the other page`);
      if (i % 7 === 3) {   // undo and redo (each clears the selection, as every undo does): G is where it was; select it again
        await undo(f); await p.waitForTimeout(150); assert.equal((await st(f)).cur, s2.cur, `move ${i}: undo turns no page`);
        await redo(f); await p.waitForTimeout(150); await f.evaluate(([t2, r]) => __xd.box(t2, r), [type, pad3(s2.sel)]);
      }
      if (i % 10 === 9) {   // turn to the next spread and back, then select G again where it is
        const at = (await st(f)).cur; b = (await st(f)).sel || b;
        await f.evaluate(() => document.querySelector('.pan-next').click()); await f.waitForFunction(() => /3–4/.test(document.querySelector('.pan-lbl').textContent) && !pad.turning(), null, { timeout: 15000 });
        await f.evaluate(() => document.querySelector('.pan-prev').click()); await f.waitForFunction(() => /1–2/.test(document.querySelector('.pan-lbl').textContent) && !pad.turning(), null, { timeout: 15000 });
        await f.evaluate((k) => pad.goPage(k), at); await p.waitForTimeout(300);
        await f.evaluate(([t2, r]) => __xd.box(t2, r), [type, pad3(b)]);
      }
    }
    await p.waitForTimeout(2500);
    const d = disk(id), all = d.pages.flatMap((pg) => pg.strokes.map((x) => x.id));
    assert.equal(all.length, total, 'no stroke lost or added');
    assert.equal(new Set(all).size, all.length, 'no id twice');
    const gOn = d.pages.map((pg) => pg.strokes.filter((x) => bboxOf([x]).y < 0.8).length);
    assert.deepEqual(gOn.filter((n) => n).length === 1 && gOn.reduce((a, c) => a + c, 0), 3, `G (3 strokes) is on exactly one page (${gOn})`);
    assert.deepEqual(d.pages.map((pg) => pg.strokes.filter((x) => bboxOf([x]).y >= 0.8).length), pages.map((pg) => pg.strokes.length - (pg === g0 ? 3 : 0)), 'every other stroke stayed on its page');
  } finally { await ctx.close(); }
});
