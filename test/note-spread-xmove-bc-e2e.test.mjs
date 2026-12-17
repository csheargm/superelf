// 跨页移动：空白新页与下一天 · The cross-page move (web/note-xmove) where the right side is NOT this note's page. [webkit-ci]
// Case c, the empty next sheet beside a note's last page: a drop there adds that page to the note and lands the items on
// it; undo puts them back and keeps the page, empty, with their tombstones (GPT #3); a cancelled drag adds no page. Case b, the NEXT DAY's first page (another
// note): the drop is refused, the items go back where they were lifted, nothing is saved (request log and bytes), and a
// flash says, Chinese first, to cut, turn the page and paste; the next ordinary save then stores no live item as tombstoned
// (the refusal put the lift's tombstones back), and a reload shows every stroke. And 50 mixed cross moves with turns, undos and redos lose no
// item and duplicate none. iPad landscape 1180x820 and 1366x1024, finger and Pencil. Throwaway node, generated data.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, teardown, notesDir, openJournal } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';
import { skipIf } from './helpers-skip.mjs';
import { ENGINE, SIZES, disk, seed, setupXmove, pageA, pageB, bboxOf, movedOnce, openXmove, shot, XD } from './helpers-xmove.mjs';

before(async () => { if (skip) return; await setupXmove(); });
after(teardown);

const Y = new Date().getFullYear();
// Tagged (test/helpers-skip.mjs): an untagged skip turns CI red, so Jan 1 to 3 would fail every run.
const tooEarly = skipIf(Date.now() < new Date(Y, 0, 4).getTime(), 'env-moot', 'needs two earlier days in this year (runs from Jan 4)');
const st = (f) => f.evaluate(() => __xd.state());
const undo = (f) => f.evaluate(() => document.querySelector('.pan-undo').click());
const redo = (f) => f.evaluate(() => document.querySelector('.pan-redo').click());
const pad3 = (b) => ({ x: b.x - 0.03, y: b.y - 0.03, w: b.w + 0.06, h: b.h + 0.06 });
const mid = (b) => [b.x + b.w / 2, b.y + b.h / 2];
const dev = (W, H) => ({ viewport: { width: W, height: H }, deviceScaleFactor: 2, hasTouch: true });
const liveIds = (pg) => [...pg.strokes, ...pg.images].map((x) => x.id);
// A live item whose id is also in its own page's tombstones (删除标记, `del`) is dropped by the next merge: data loss.
const tombstonedLive = (d) => d.pages.flatMap((pg) => liveIds(pg).filter((k) => pg.del && Object.prototype.hasOwnProperty.call(pg.del, k)));
function folder() {   // every file under the notes folder → its bytes: "nothing saved" is a plain comparison
  const out = {}, walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out[path.relative(notesDir(), p)] = fs.readFileSync(p, 'latin1'); } };
  walk(notesDir()); return out;
}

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

  test(`[webkit-ci] ${ENGINE} ${W}x${H} ${type}: case b, a drop on the next day's page is refused; the items return; nothing is saved`, { skip: skip || tooEarly, timeout: 240000 }, async () => {
    const t0 = new Date(Y, 0, 1, 9).getTime(), t1 = new Date(Y, 0, 2, 9).getTime(), id = 'd0';
    const day2 = { ...pageB('d1p0', t1), strokes: [0.3, 0.45, 0.6].map((y, s) => ({ id: `g${s}`, t: 'pen', c: '#10a010', w: 0.02, p: [[0.1, y, 0.5], [0.5, y + 0.01, 0.5], [0.9, y, 0.5]] })) };
    seed([{ id: 'd0', created: t0, pages: [pageA('d0p0', t0)] }, { id: 'd1', created: t1, pages: [day2] }]);
    const { ctx, p, frame: f, saves } = await openXmove(dev(W, H), id, { openId: 'd0', book: true });
    try {
      // The next day's first page is painted beside it (its green ink), the case this pins.
      await f.waitForFunction(() => { const c = document.querySelector('.pnsp-pic'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0;
        for (let i = 0; i < d.length; i += 20) if (d[i + 1] > 140 && d[i] < 60 && d[i + 2] < 60) n++; return n > 200; }, null, { timeout: 20000, polling: 200 });
      await p.waitForTimeout(800);
      const pre = await st(f), bytes = folder(), n0 = saves.length, A = disk('d0').pages[0], b = bboxOf(A.strokes, A.images), sh = await f.evaluate(() => __xd.shift());
      await f.evaluate(([t, r]) => __xd.box(t, r), [type, pad3(b)]);
      const sel0 = (await st(f)).sel;
      await f.evaluate(([t, a, c]) => __xd.drag(t, a, c), [type, mid(b), [0.5 + sh, 0.5]]);
      const s = await st(f);
      // The e2e runs in zh-CN (E2E_LOCALE): the app shows the Chinese half of the bilingual line (both are pinned in the unit test).
      assert.match(s.flash, /^不能移到另一天：请剪切，翻页，再粘贴/, `the flash says to cut, turn the page and paste (${s.flash})`);
      await shot(p, `${W}-${type}-day-refused`);
      await p.waitForTimeout(2500);   // past the save debounce: a save, if any, would have gone
      assert.equal(saves.length - n0, 0, 'nothing saved (request log)');
      assert.deepEqual(folder(), bytes, 'nothing saved (the notes folder byte for byte)');
      const s2 = await st(f);
      assert.deepEqual(s2.strokes, pre.strokes, 'every stroke back where it was lifted');
      assert.ok(s2.cur === 0 && s2.pages === 1 && s2.ghosts === 0, 'still page 1 of this day, no ghost left');
      assert.deepEqual(s2.sel, sel0, 'still selected, where it was');
      // The refusal must also put back the page's tombstones (the lift wrote the items' old ids there). Proof by the next
      // ordinary save: one unrelated pen stroke, then no live stroke or picture id may be in its page's `del` on disk.
      const live0 = liveIds(A).length;
      await f.evaluate(() => document.querySelector('.pan-tool[data-tool="pen"]').click()); await p.waitForTimeout(300);
      await f.evaluate(() => __xd.drag('pen', [0.2, 0.8], [0.6, 0.85]));
      await waitFor(() => { const d = disk('d0'); return d && liveIds(d.pages[0]).length === live0 + 1; }, 'the unrelated stroke saved', { timeoutMs: 20000 });
      await p.waitForTimeout(1500);   // past the save debounce, so a second (merge) write would also be on disk (guessed, as above)
      assert.deepEqual(tombstonedLive(disk('d0')), [], 'no live item tombstoned on its own page after the refusal and a save');
      const f2 = await openJournal(p, { touch: true }); await f2.evaluate(XD); await p.waitForTimeout(1500);
      await f2.evaluate(async () => { await openEntry('d0'); await pad.goPage(0); }); await p.waitForTimeout(800);
      assert.equal((await f2.evaluate(() => pad.inkBoxes())).strokes.length, A.strokes.length + 1, 'reload shows every stroke');
      const d2 = disk('d0'); assert.equal(liveIds(d2.pages[0]).length, live0 + 1, 'reload: every item still stored');
      assert.deepEqual(tombstonedLive(d2), [], 'reload: no live item tombstoned');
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
