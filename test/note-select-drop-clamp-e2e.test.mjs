// 选区放下时留在页面上 · A dropped selection stays on the page (owner iPad 2026-12-16: "selected writing cannot be moved
// to the other page"). The drop moved the items by the whole drag with no bound, so writing or a picture dropped past
// the spine of the landscape spread, or past any edge of a single page, was stored at x>1, x<0 or above the top: drawn
// nowhere, selectable nowhere, back only by undo. Now the drop pushes the selection's box back inside the page
// (clampDrop). In the spread a drop past the spine moves to the other page (web/note-xmove, its own e2e).
// On a throwaway root (helpers-note-link: never a live node) with generated pages. PA_E2E_ENGINE=webkit runs it in iPad
// Safari's engine. Pointer types touch, pen and mouse, each aimed at the ink layer as the browser's capture delivers
// it (iPad touch and the Pencil keep sending to the element they began on). [webkit-ci]
// For each edge (right = past the spine in the spread, left, top, bottom) and each pointer type it pins:
//   1. the stored box is inside the live page and against the edge it was dropped past;
//   2. the writing is drawn there and can be box-selected again; a drag inside the page then moves it by exactly the
//      drag (an in-page drop is unchanged);
//   3. two undos put every stroke and the picture back where they started.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { skip, setup, teardown, newContext, openJournal, notesDir, drawMode } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';
import { readNoteJson } from '../lib/page-store.mjs';
import { DRAG, densePage, solidPng } from './helpers-select-drag.mjs';

const EXACT = 0.0002;   // stored coordinates are rounded to 1e-4 of the page width (round4)
const ROUND_PX = 0.003; // the page height read from the canvas's on-screen box: a px of layout rounding on an 816 px page
const SPREAD = { viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, hasTouch: true };   // iPad landscape: two pages
const PORTRAIT = { viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2, hasTouch: true }; // iPad portrait: one page
const entryFile = (id) => path.join(notesDir(), `entry-${id}.json`);
function seed(id, pages) {
  fs.writeFileSync(entryFile(id), JSON.stringify({ pages }));
  const now = Date.now();
  fs.writeFileSync(path.join(notesDir(), 'journal.json'), JSON.stringify({ v: 1, entries: [{ id, title: '', created: now, updated: now, preview: '' }] }));
}
const onDisk = (id) => { try { return readNoteJson(entryFile(id)).pages[0]; } catch { return null; /* mid-write: the next poll reads it */ } };
before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') });
  fs.mkdirSync(notesDir(), { recursive: true });
  const up = path.join(path.dirname(path.dirname(notesDir())), 'uploads'); fs.mkdirSync(up, { recursive: true });
  fs.writeFileSync(path.join(up, 'selphoto0.png'), solidPng(zlib, 800, 600));
});
after(teardown);

// The page: 10 strokes (x 0.30-0.44, y ~0.30) and one picture beside them. Everything on it is the selection.
function page() {
  const pg = densePage({ lines: 1, perLine: 10, y0: 0.3 });
  pg.images = [{ id: 'img0', path: 'uploads/selphoto0.png', x: 0.45, y: 0.25, w: 0.2, h: 0.15 }];
  return pg;
}
function bboxOf(pg) {
  let x0 = 1 / 0, y0 = 1 / 0, x1 = -1 / 0, y1 = -1 / 0;
  for (const s of pg.strokes) for (const [x, y] of s.p) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  for (const im of pg.images) { x0 = Math.min(x0, im.x); x1 = Math.max(x1, im.x + im.w); y0 = Math.min(y0, im.y); y1 = Math.max(y1, im.y + im.h); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
const near = (a, b, t = EXACT) => Math.abs(a - b) <= t;
// Every stroke and the picture at the seed's place moved by (dx, dy). Moved strokes get new ids, so matched by order.
const at = (want, d, dx, dy) => d && d.strokes.length === want.strokes.length && d.images.length === want.images.length
  && want.strokes.every((o, i) => o.p.every((q, j) => near(d.strokes[i].p[j][0], q[0] + dx) && near(d.strokes[i].p[j][1], q[1] + dy)))
  && want.images.every((o, i) => near(d.images[i].x, o.x + dx) && near(d.images[i].y, o.y + dy));

async function open(id, device, pages) {
  seed(id, pages);
  const ctx = await newContext(device); const p = await ctx.newPage();
  const frame = await openJournal(p); await drawMode(frame);
  await frame.waitForFunction(() => document.querySelector('.pan-ink').width > 0);
  await frame.evaluate(DRAG);
  await frame.evaluate(() => document.querySelector('.pan-tool[data-tool="select"]').click());
  await p.waitForTimeout(1200);   // the picture decoded, the open's own save settled
  return { ctx, p, frame };
}
// A drag from page point (x, y) by (dx, dy) page widths, in 12 moves, with pointer `type`.
const drag = (f, type, x, y, dx, dy) => f.evaluate(async ([type, x, y, dx, dy]) => { const [ax, ay] = __drag.at(x, y), [bx, by] = __drag.at(x + dx, y + dy);
  return __drag.run(Array.from({ length: 13 }, (_, i) => [ax + (bx - ax) * i / 12, ay + (by - ay) * i / 12]), { type }); }, [type, x, y, dx, dy]);
const boxSel = (f, type, r) => drag(f, type, r.x, r.y, r.w, r.h);
const pageH = (f) => f.evaluate(() => { const r = document.querySelector('.pan-ink').getBoundingClientRect(); return r.height / r.width; });   // the live page's height, in page widths
const undo = (f) => f.evaluate(() => document.querySelector('.pan-undo').click());

// Past which edge, how far (page widths), and the small drag back into the page after it.
const EDGES = [
  { edge: 'right', dx: 1.3, dy: 0, back: [-0.05, 0], hug: (b) => b.x + b.w, to: () => 1 },
  { edge: 'left', dx: -1.3, dy: 0, back: [0.05, 0], hug: (b) => b.x, to: () => 0 },
  { edge: 'top', dx: 0, dy: -1.5, back: [0, 0.05], hug: (b) => b.y, to: () => 0 },
  { edge: 'bottom', dx: 0, dy: 6, back: [0, -0.05], hug: (b) => b.y + b.h, to: (H) => H },
];

async function edgeDrops(device, label) {
  const pg = page(), p2 = densePage({ lines: 1, perLine: 5, y0: 0.5 }), id = `clamp-${label}`;
  const pg2 = { ...p2, id: 'pg2', strokes: p2.strokes.map((s) => ({ ...s, id: `b${s.id}` })) };
  const { ctx, frame } = await open(id, device, [pg, pg2]);
  try {
    const lbl = await frame.evaluate(() => document.querySelector('.pan-lbl').textContent);
    if (label === 'spread') assert.match(lbl, /1–2/, `CONTROL: the spread is on (${lbl})`);
    else assert.doesNotMatch(lbl, /1–2/, `CONTROL: one page (${lbl})`);
    const b0 = bboxOf(pg);
    // In the spread, past the spine is the OTHER page now: the cross-page move (note-spread-xmove-e2e) owns that drop.
    const edges = label === 'spread' ? EDGES.filter((E) => E.edge !== 'right') : EDGES;
    for (const type of ['touch', 'mouse', 'pen']) for (const E of edges) {
      const what = `${label} ${type} past the ${E.edge}`, H = await pageH(frame);
      await boxSel(frame, type, { x: b0.x - 0.03, y: b0.y - 0.03, w: b0.w + 0.06, h: b0.h + 0.06 });
      await drag(frame, type, b0.x + b0.w / 2, b0.y + b0.h / 2, E.dx, E.dy);
      await waitFor(() => { const d = onDisk(id); return d && !at(pg, d, 0, 0) && d.strokes.length === pg.strokes.length; }, `${what}: the drop saved`, { timeoutMs: 20000 });
      const d = onDisk(id), b = bboxOf(d);
      const inside = b.x >= -EXACT && b.x + b.w <= 1 + EXACT && b.y >= -EXACT && b.y + b.h <= H + ROUND_PX;
      assert.ok(inside, `${what}: the stored box is inside the page (page height ${H.toFixed(4)}): ${JSON.stringify(b)}`);
      assert.ok(near(E.hug(b), E.to(H), E.edge === 'bottom' ? ROUND_PX : EXACT), `${what}: against that edge: ${JSON.stringify(b)}`);
      const s0 = d.strokes[0].p[5];
      assert.ok(await frame.evaluate(([x, y]) => __drag.inkAt(x, y), s0), `${what}: the writing is drawn where it was dropped`);
      // Selectable again: a fresh box around it, then a drag inside the page moves it by exactly that drag.
      await boxSel(frame, type, { x: b.x - 0.03, y: b.y - 0.03, w: b.w + 0.06, h: b.h + 0.06 });
      const before1 = JSON.stringify(d);
      await drag(frame, type, b.x + b.w / 2, b.y + b.h / 2, E.back[0], E.back[1]);
      await waitFor(() => { const e = onDisk(id); return e && JSON.stringify(e) !== before1 && e.strokes.length === pg.strokes.length; }, `${what}: the in-page drag saved`, { timeoutMs: 20000 });
      const ok = at(d, onDisk(id), E.back[0], E.back[1]);
      assert.ok(ok, `${what}: selected again and an in-page drop moves it by exactly the drag: ${JSON.stringify(bboxOf(onDisk(id)))}`);
      await undo(frame); await undo(frame);
      await waitFor(() => at(pg, onDisk(id), 0, 0), `${what}: two undos put it back where it started`, { timeoutMs: 20000 });
    }
    assert.deepEqual(await frame.evaluate(() => window.__errs || []), []);
  } finally { await ctx.close(); }
}

test('landscape spread (1180x820): a selection dropped past the spine or any edge stays on the page; touch, mouse, pen', { skip, timeout: 420000 },
  () => edgeDrops(SPREAD, 'spread'));
test('portrait single page (820x1180): a selection dropped past any edge stays on the page; touch, mouse, pen', { skip, timeout: 420000 },
  () => edgeDrops(PORTRAIT, 'portrait'));
