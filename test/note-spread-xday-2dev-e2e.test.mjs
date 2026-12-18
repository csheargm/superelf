// 移到下一天，两台设备 · A move into the next day (docs/adr/0064) while ANOTHER device edits both days. Device B (its own
// browser context and local store) writes one stroke on d1's first page and one on d0, both saved, while device A still
// shows d0 without B's stroke and holds d1's older copy; then A moves all of d0's items onto d1's page. B, whose pad still
// holds the items on d0 under their OLD ids, writes a second stroke on d0 and saves. [webkit-ci]
// INVARIANTS, read from the notes on the throwaway node (helpers-note-link: never a live node), generated data only:
// d1 holds its own ink, B's stroke and every item ONCE; d0 holds B's two strokes and none of the items (the tombstones
// A's save sent drop the copy B's save carried); a reload on B shows exactly that. CONTROL (R14): A's pad showed none of
// B's ink before the move, and B's pad still showed the items on d0 when it wrote its second stroke.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skip, teardown, openJournal } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';
import { skipIf } from './helpers-skip.mjs';
import { ENGINE, disk, seed, setupXmove, pageA, pageB, bboxOf, movedOnce, openXmove, XD } from './helpers-xmove.mjs';

before(async () => { if (skip) return; await setupXmove(); });
after(teardown);

const Y = new Date().getFullYear();
const tooEarly = skipIf(Date.now() < new Date(Y, 0, 4).getTime(), 'env-moot', 'needs two earlier days in this year (runs from Jan 4)');
const T0 = new Date(Y, 0, 1, 9).getTime(), T1 = new Date(Y, 0, 2, 9).getTime();
const dev = { viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, hasTouch: true };
const pad3 = (b) => ({ x: b.x - 0.03, y: b.y - 0.03, w: b.w + 0.06, h: b.h + 0.06 });
const mid = (b) => [b.x + b.w / 2, b.y + b.h / 2];
const all = (pg) => [...pg.strokes, ...pg.images];
const WAIT = 25000;   // a save, a sync and a day's open under load (guessed margin, as the other spread suites)
// A pen stroke by device d on the page it shows, at height y; → waits until the node holds n strokes on that day's page 0.
async function penStroke(d, id, y, n, what) {
  await d.frame.evaluate(() => document.querySelector('.pan-tool[data-tool="pen"]').click()); await d.p.waitForTimeout(300);
  await d.frame.evaluate((yy) => __xd.drag('pen', [0.2, yy], [0.6, yy + 0.01]), y);
  await d.frame.evaluate(() => pad.flush());
  await waitFor(() => { const x = disk(id); return x && x.pages[0].strokes.length === n; }, what, { timeoutMs: WAIT });
}

test(`[webkit-ci] ${ENGINE} 1180x820: another device's edits on both days survive a move into the next day; no item twice anywhere`, { skip: skip || tooEarly, timeout: 300000 }, async () => {
  const green = { ...pageB('d1p0', T1), strokes: [0.3, 0.45, 0.6].map((y, s) => ({ id: `g${s}`, t: 'pen', c: '#10a010', w: 0.02, p: [[0.1, y, 0.5], [0.5, y + 0.01, 0.5], [0.9, y, 0.5]] })) };
  const A0 = pageA('d0p0', T0), items = all(A0);
  seed([{ id: 'd0', created: T0, pages: [A0] }, { id: 'd1', created: T1, pages: [green] }]);
  const a = await openXmove(dev, 'd0', { openId: 'd0', book: true });
  let b = null;
  try {
    // B: one stroke on d1, then one on d0 (stays on d0, its pad holding the items).
    b = await openXmove(dev, 'd1', { openId: 'd1', book: true });
    await penStroke(b, 'd1', 0.85, green.strokes.length + 1, "B's stroke on d1 stored");
    await b.frame.evaluate(async () => { await openEntry('d0'); await pad.goPage(0); });
    await b.frame.waitForFunction(() => curId === 'd0' && !document.querySelector('.pan-lock.on'), null, { timeout: WAIT });
    await penStroke(b, 'd0', 0.85, A0.strokes.length + 1, "B's stroke on d0 stored");
    const bD1 = disk('d1').pages[0].strokes.find((s) => !green.strokes.some((g) => g.id === s.id)), bD0 = disk('d0').pages[0].strokes.find((s) => !A0.strokes.some((o) => o.id === s.id));
    assert.ok(bD1 && bD0, "B's strokes found on both days");
    assert.equal((await a.frame.evaluate(() => pad.inkBoxes())).strokes.length, A0.strokes.length, "CONTROL: A's pad shows d0 without B's stroke");
    // A moves all of d0's items (its pad's own: not B's stroke, which A never saw) onto d1's page at (0.5, 0.5).
    await a.frame.evaluate(() => document.querySelector('.pan-tool[data-tool="select"]').click()); await a.p.waitForTimeout(300);
    const bx = bboxOf(A0.strokes, A0.images), sh = await a.frame.evaluate(() => __xd.shift()), from = mid(bx), to = [0.5, 0.5];
    await a.frame.evaluate(([r]) => __xd.box('touch', r), [pad3(bx)]);
    await a.frame.evaluate(([f, t]) => __xd.drag('touch', f, t), [from, [to[0] + sh, to[1]]]);
    const dx = to[0] - from[0], dy = to[1] - from[1];
    await waitFor(() => { const d = disk('d1'); return d && movedOnce(items, all(d.pages[0]), dx, dy, 0.004); }, 'A: the items on d1', { timeoutMs: WAIT });
    await waitFor(() => { const d = disk('d0'); return d && !d.pages[0].images.length && d.pages[0].strokes.length === 1; }, "A: d0 keeps only B's stroke", { timeoutMs: WAIT });
    await a.frame.waitForFunction(() => curId === 'd1' && !document.querySelector('.pan-lock.on'), null, { timeout: WAIT });
    // B, still on d0 with the items on its pad (old ids), writes again and saves.
    assert.equal((await b.frame.evaluate(() => pad.inkBoxes())).strokes.length, A0.strokes.length + 1, "CONTROL: B's pad still shows the items on d0");
    await b.frame.evaluate(() => __xd.drag('pen', [0.2, 0.92], [0.6, 0.93])); await b.frame.evaluate(() => pad.flush());
    await waitFor(() => { const d = disk('d0'); return d && d.pages[0].strokes.length === 2; }, "B's second stroke on d0 stored", { timeoutMs: WAIT });
    await a.p.waitForTimeout(2500);   // every device's pending save and sync has had its time
    const d0 = disk('d0').pages[0], d1 = disk('d1').pages[0];
    assert.equal(d0.images.length, 0, 'd0: no photo');
    assert.equal(d0.strokes.length, 2, `d0: only B's two strokes (${d0.strokes.length})`);
    assert.ok(d0.strokes.some((s) => s.id === bD0.id), "d0: B's first stroke kept");
    assert.ok(movedOnce(items, all(d1), dx, dy, 0.004), 'd1: every item once, where A dropped it');
    assert.ok(d1.strokes.some((s) => s.id === bD1.id) && green.strokes.every((g) => d1.strokes.some((s) => s.id === g.id)), "d1: its own ink and B's stroke kept");
    assert.equal(all(d1).length, green.strokes.length + 1 + items.length, 'd1: nothing more');
    // B reloads: each day exactly as on disk.
    const f2 = await openJournal(b.p, { touch: true }); await f2.evaluate(XD);
    await f2.evaluate(async () => { await openEntry('d1'); await pad.goPage(0); }); await b.p.waitForTimeout(800);
    assert.equal((await f2.evaluate(() => pad.inkBoxes())).strokes.length, green.strokes.length + 1 + A0.strokes.length, 'B reload: d1');
    await f2.evaluate(async () => { await openEntry('d0'); await pad.goPage(0); }); await b.p.waitForTimeout(800);
    assert.equal((await f2.evaluate(() => pad.inkBoxes())).strokes.length, 2, 'B reload: d0');
  } finally { await a.ctx.close(); if (b) await b.ctx.close(); }
});
