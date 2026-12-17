// 跨页移动到新页后撤销，另一台设备写过那一页 · Undo of a move onto the added sheet after ANOTHER device wrote on that sheet
// (post-release GPT review #3, v5.76.1). Device A moves a selection onto the empty next sheet (the note gets page 2) and
// saves; device B opens the note and writes one stroke on page 2; A, which never saw B's stroke, undoes the move.
// Before the fix the undo removed page 2 from A's note, so A's save carried no tombstones for it, and the node kept B's
// copy of page 2 (changed since A's base), items included: every moved item was on BOTH pages for good.
// INVARIANTS, read from the note file on the throwaway node (helpers-note-link: never a live node), generated data only:
// after A's undo every moved item is on page 1 once, at its old place; page 2 holds B's stroke and none of the items.
// CONTROL (R14): A's pad shows none of B's ink before the undo (else A would keep the page anyway: a vacuous pass).
// One size and one pointer type (the move itself is covered by note-spread-xmove-bc-e2e). [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skip, teardown } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';
import { ENGINE, disk, seed, setupXmove, pageA, bboxOf, movedOnce, openXmove } from './helpers-xmove.mjs';

before(async () => { if (skip) return; await setupXmove(); });
after(teardown);

const pad3 = (b) => ({ x: b.x - 0.03, y: b.y - 0.03, w: b.w + 0.06, h: b.h + 0.06 });
const mid = (b) => [b.x + b.w / 2, b.y + b.h / 2];
const dev = { viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, hasTouch: true };
const all = (pg) => [...pg.strokes, ...pg.images];

test(`[webkit-ci] ${ENGINE} 1180x820: undo of a move onto the added sheet, after another device wrote there, leaves each item once`, { skip, timeout: 300000 }, async () => {
  const id = 'x2dev', A = pageA('dA'); seed([{ id, created: Date.now(), pages: [A] }]);
  const a = await openXmove(dev, id);
  let b = null;
  try {
    const items = all(A), bx = bboxOf(A.strokes, A.images), sh = await a.frame.evaluate(() => __xd.shift()), to = [0.5, 0.5], from = mid(bx);
    await a.frame.evaluate(([r]) => __xd.box('touch', r), [pad3(bx)]);
    await a.frame.evaluate(([f, t]) => __xd.drag('touch', f, t), [from, [to[0] + sh, to[1]]]);
    const dx = to[0] - from[0], dy = to[1] - from[1];
    await waitFor(() => { const d = disk(id); return d && d.pages.length === 2 && movedOnce(items, all(d.pages[1]), dx, dy, 0.004); },
      'A: the sheet became page 2 with the items on it', { timeoutMs: 20000 });
    // Device B (its own browser context and local store) opens the note and writes one stroke on page 2.
    b = await openXmove(dev, id);
    await b.frame.evaluate(async () => { await pad.goPage(1); document.querySelector('.pan-tool[data-tool="pen"]').click(); });
    await b.frame.waitForFunction(() => pad.inkBoxes().cur === 1 && !pad.turning(), null, { timeout: 15000 });
    await b.frame.evaluate(() => __xd.drag('pen', [0.2, 0.85], [0.6, 0.85]));
    const nA = A.strokes.length;
    await waitFor(() => { const d = disk(id); return d && d.pages[1].strokes.length === nA + 1; }, 'B: its stroke stored on page 2', { timeoutMs: 20000 });
    const bStroke = disk(id).pages[1].strokes.find((s) => !movedOnce([s], A.strokes.map((o) => ({ ...o, p: o.p.map(([x, y, w]) => [x + dx, y + dy, w]) })), 0, 0, 0.004));
    assert.ok(bStroke, 'B: its stroke is the one not moved');
    const sA = await a.frame.evaluate(() => pad.inkBoxes());
    assert.ok(sA.cur === 1 && sA.strokes.length === nA, `CONTROL: A's pad shows page 2 without B's stroke (${sA.cur}, ${sA.strokes.length})`);
    await a.frame.evaluate(() => document.querySelector('.pan-undo').click());
    await waitFor(() => { const d = disk(id); return d && movedOnce(items, all(d.pages[0]), 0, 0, 2e-4); }, 'A: undo put the items back on page 1', { timeoutMs: 20000 });
    await a.p.waitForTimeout(2500);   // A's later saves and B's pending ones have had their time
    let d = null; await waitFor(() => (d = disk(id)), 'the note file read');
    const p2 = d.pages[1];
    assert.ok(movedOnce(items, all(d.pages[0]), 0, 0, 2e-4), 'every item on page 1 once, at its old place');
    const elsewhere = d.pages.slice(1).flatMap(all).filter((x) => movedOnce([x], items.map((o) => (o.p ? { ...o, p: o.p.map(([x0, y0, w]) => [x0 + dx, y0 + dy, w]) } : { ...o, x: o.x + dx, y: o.y + dy })), 0, 0, 0.004));
    assert.equal(elsewhere.length, 0, `no moved item is also on another page (${elsewhere.length} found)`);
    assert.ok(p2 && p2.strokes.some((s) => s.id === bStroke.id), "page 2 keeps B's stroke");
  } finally { await a.ctx.close(); if (b) await b.ctx.close(); }
});
