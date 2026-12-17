// 选区拖动：快且准 · Moving a selection is fast and lands exactly (owner iPad, 2026-12-14 and 2026-12-16: "selecting the
// writing and moving it is very slow", and a crash mid-drag on the older 12.9-inch iPad). Every pointermove used to
// redraw the whole page (every stroke, the photos, the paper). On a throwaway root (helpers-note-link: never a live
// node) with generated pages, the Journal at iPad 12.9" landscape 1366x1024, scale 2, touch.
// PA_E2E_ENGINE=webkit runs it in iPad Safari's engine. Work is COUNTED (canvas calls), never timed (R17: the timed
// numbers come from test/select-drag-measure.mjs on the quiet mini). [webkit-ci]
// What it pins, the user's flow first:
//   1. Per move: no stroke, photo or paper is drawn, on a 350-stroke page as on a 20-stroke one (work per move does not
//      grow with the page); the first move draws the page once (CONTROL, R14).
//   2. The selection (writing and a photo) ends where it was dropped, the rest stays, it is saved ONCE, and one undo
//      puts it back, redo moves it again.
//   3. A tap that does not move changes nothing and saves nothing; a cancelled touch keeps the move (as before).
//   4. The same in the Scroll view and the two-page spread.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { skip, setup, teardown, newContext, openJournal, notesDir, drawMode } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';
import { readNoteJson } from '../lib/page-store.mjs';
import { PROBE, DRAG, densePage, solidPng, pinchOut } from './helpers-select-drag.mjs';

const IPAD13 = { viewport: { width: 1366, height: 1024 }, deviceScaleFactor: 2, hasTouch: true };
const EXACT = 0.0002;   // stored coordinates are rounded to 1e-4 of the page width (round4): 0.16 css px on an 816 px page
const entryFile = (id) => path.join(notesDir(), `entry-${id}.json`);
function seed(id, pages) {   // one entry, the newest: the Journal opens on it
  fs.writeFileSync(entryFile(id), JSON.stringify({ pages }));
  const now = Date.now();
  fs.writeFileSync(path.join(notesDir(), 'journal.json'), JSON.stringify({ v: 1, entries: [{ id, title: '', created: now, updated: now, preview: '' }] }));
}
const onDisk = (id) => { try { return readNoteJson(entryFile(id)).pages[0]; } catch { return null; /* mid-write: the next poll reads it */ } };
before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') });
  fs.mkdirSync(notesDir(), { recursive: true });
  const up = path.join(path.dirname(path.dirname(notesDir())), 'uploads'); fs.mkdirSync(up, { recursive: true });
  for (let i = 0; i < 2; i++) fs.writeFileSync(path.join(up, `selphoto${i}.png`), solidPng(zlib, 1600, 1200));
});
after(teardown);

async function open(id, pages, { scroll = false } = {}) {
  seed(id, pages);
  const ctx = await newContext(IPAD13); await ctx.addInitScript(PROBE);
  if (scroll) await ctx.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame: no storage */ } });
  const p = await ctx.newPage();
  // The note's own writes (the whole file or its pages); the Journal's index (journal.json) is another file.
  const saves = []; p.on('request', (r) => { const body = r.method() === 'POST' && /\/api\/save-(data|pages)$/.test(r.url()) ? (r.postDataBuffer() || Buffer.alloc(0)).toString('latin1') : '';
    if (body.includes(`entry-${id}.json`)) saves.push(`${r.url().split('/api/')[1]} ${body.slice(0, 60)}`); });
  const frame = await openJournal(p); await drawMode(frame);
  await frame.waitForFunction(() => document.querySelector('.pan-ink').width > 0);
  await frame.evaluate(DRAG);
  await frame.evaluate(() => document.querySelector('.pan-tool[data-tool="select"]').click());
  await p.waitForTimeout(1200);   // photos decoded, neighbours drawn ahead, the open's own save settled: nothing left at idle
  return { ctx, p, frame, saves };
}
const box = (f, [x0, y0, x1, y1]) => f.evaluate(([a, b, c, d]) => __drag.run([__drag.at(a, b), __drag.at((a + c) / 2, (b + d) / 2), __drag.at(c, d)]), [x0, y0, x1, y1]);
const line = (f, x, y, dx, dy, n) => f.evaluate(([x, y, dx, dy, n]) => { const [ax, ay] = __drag.at(x, y);
  return Array.from({ length: n + 1 }, (_, i) => [ax + dx * i / n, ay + dy * i / n]); }, [x, y, dx, dy, n]);
const near = (a, b) => Math.abs(a - b) <= EXACT;
const movedBy = (o, s, dx, dy) => s.p.length === o.p.length && s.p.every((q, i) => near(q[0], o.p[i][0] + dx) && near(q[1], o.p[i][1] + dy));
// Moved strokes get new ids (ADR 0057), so they are matched by their points.
const countMoved = (want, disk, dx, dy) => want.filter((o) => disk.strokes.some((s) => movedBy(o, s, dx, dy))).length;
const settled = (ms = 1500) => new Promise((r) => setTimeout(r, ms));   // the save after a drop (scheduleSave) has gone out

// The heavy page: 7 lines x 50 strokes + 2 photos. The box takes lines 0..2 (150 strokes) and photo 0.
const HEAVY_BOX = [0.01, 0.01, 0.97, 0.10];
const heavySel = (pg) => ({ strokes: pg.strokes.slice(0, 150), photo: pg.images[0] });

test('heavy page (350 strokes, 2 photos): no stroke, photo or paper drawn per move; lands exactly, saved once; undo and redo', { skip, timeout: 240000 }, async () => {
  const pg = densePage({ lines: 7, photos: 2 }), id = 'heavy';
  const { ctx, frame, saves } = await open(id, [pg]);
  try {
    await box(frame, HEAVY_BOX);
    const { strokes: sel, photo } = heavySel(pg), rest = pg.strokes.slice(150);
    const n0 = saves.length;
    const r = await frame.evaluate((pts) => __drag.run(pts), await line(frame, 0.5, 0.07, 12, 330, 30));   // dx small: the box spans x 0.02-0.95, and a drop past an edge is clamped (note-select-drop-clamp-e2e)
    assert.ok(r.first.quad > 0, 'CONTROL (R14): the counter counts (the first move draws the page and the selection once)');
    assert.equal(r.during.quad, 0, `no stroke drawn per move (was ~3,850 curve segments a move); got ${r.during.quad} in ${r.moves} moves`);
    assert.equal(r.during.photo, 0, 'no photo drawn per move');
    assert.equal(r.during.bgFill, 0, 'no paper drawn per move');
    assert.ok(r.drop.quad > 0, 'the drop draws the page once');
    await waitFor(() => { const d = onDisk(id); return d && countMoved(sel, d, r.dx, r.dy) === sel.length; }, 'the 150 strokes saved where they were dropped', { timeoutMs: 20000 });
    await settled();
    const d = onDisk(id), im = d.images.find((x) => x.path === photo.path);
    assert.equal(d.strokes.length, pg.strokes.length, 'no stroke lost or doubled');
    assert.ok(rest.every((o) => d.strokes.some((s) => s.id === o.id && movedBy(o, s, 0, 0))), 'the strokes not selected did not move');
    assert.ok(near(im.x, photo.x + r.dx) && near(im.y, photo.y + r.dy), `the photo moved with the writing (${JSON.stringify(im)})`);
    const other = d.images.find((x) => x.path === pg.images[1].path);
    assert.ok(near(other.x, pg.images[1].x) && near(other.y, pg.images[1].y), 'the photo not selected stayed');
    assert.equal(saves.length - n0, 1, `the move is saved once: ${JSON.stringify(saves.slice(n0))}`);
    assert.ok(await frame.evaluate(([x, y]) => __drag.inkAt(x, y), [sel[0].p[5][0] + r.dx, sel[0].p[5][1] + r.dy]), 'the moved writing is drawn where it was dropped');
    assert.equal(await frame.evaluate(([x, y]) => __drag.inkAt(x, y), [sel[60].p[5][0], sel[60].p[5][1]]), false, 'nothing left behind at its old place');
    await frame.evaluate(() => document.querySelector('.pan-undo').click());
    await waitFor(() => { const u = onDisk(id); return u && countMoved(sel, u, 0, 0) === sel.length && u.strokes.length === pg.strokes.length; }, 'one undo puts every stroke back', { timeoutMs: 20000 });
    const u = onDisk(id).images.find((x) => x.path === photo.path);
    assert.ok(near(u.x, photo.x) && near(u.y, photo.y), 'and the photo');
    await frame.evaluate(() => document.querySelector('.pan-redo').click());
    await waitFor(() => { const v = onDisk(id); return v && countMoved(sel, v, r.dx, r.dy) === sel.length && v.strokes.length === pg.strokes.length; }, 'redo moves them again', { timeoutMs: 20000 });
    assert.deepEqual(await frame.evaluate(() => window.__errs), []);
  } finally { await ctx.close(); }
});

test('light page (20 strokes): per move the same zero work as the heavy page; the move lands exactly', { skip, timeout: 180000 }, async () => {
  const pg = densePage({ lines: 1, perLine: 20, y0: 0.1 }), id = 'light';
  const { ctx, frame } = await open(id, [pg]);
  try {
    await box(frame, [0.28, 0.08, 0.6, 0.12]);
    const r = await frame.evaluate((pts) => __drag.run(pts), await line(frame, 0.42, 0.1, 200, 300, 30));
    assert.ok(r.first.quad > 0, 'CONTROL (R14): the counter counts');
    assert.deepEqual([r.during.quad, r.during.bgFill], [0, 0], 'no stroke and no paper drawn per move: the work does not grow with the page');
    await waitFor(() => { const d = onDisk(id); return d && countMoved(pg.strokes, d, r.dx, r.dy) === 20; }, 'saved where dropped', { timeoutMs: 20000 });
  } finally { await ctx.close(); }
});

test('a tap inside the selection changes and saves nothing; a cancelled touch keeps the move and saves it once', { skip, timeout: 180000 }, async () => {
  const pg = densePage({ lines: 2, photos: 0 }), id = 'cancel';
  const { ctx, frame, saves } = await open(id, [pg]);
  try {
    await box(frame, [0.28, 0.02, 0.97, 0.08]);
    await settled(); const n0 = saves.length, before0 = JSON.stringify(onDisk(id).strokes.map((s) => s.p));
    await frame.evaluate((pts) => __drag.run(pts), (await line(frame, 0.5, 0.06, 0, 0, 1)).slice(0, 1));   // down and up, no move between
    await settled();
    assert.equal(saves.length, n0, 'a tap saves nothing');
    assert.equal(JSON.stringify(onDisk(id).strokes.map((s) => s.p)), before0, 'a tap moves nothing');
    const r = await frame.evaluate((pts) => __drag.run(pts, { end: 'pointercancel' }), await line(frame, 0.5, 0.06, 12, 160, 20));   // stays on the page (drops are clamped)
    await waitFor(() => { const d = onDisk(id); return d && countMoved(pg.strokes, d, r.dx, r.dy) === pg.strokes.length; }, 'the cancelled drag kept its move (unchanged behaviour)', { timeoutMs: 20000 });
    await settled();
    assert.equal(saves.length - n0, 1, `saved once: ${JSON.stringify(saves.slice(n0))}`);
    assert.ok(await frame.evaluate(([x, y]) => __drag.inkAt(x, y), [pg.strokes[0].p[5][0] + r.dx, pg.strokes[0].p[5][1] + r.dy]), 'drawn where it stopped');
    assert.deepEqual(await frame.evaluate(() => window.__errs), []);
  } finally { await ctx.close(); }
});

test('Scroll view: the drag draws nothing per move and the writing lands and saves exactly', { skip, timeout: 180000 }, async () => {
  const pg = densePage({ lines: 7, photos: 1 }), id = 'scroll';
  const { ctx, frame } = await open(id, [pg], { scroll: true });
  try {
    await frame.waitForFunction(() => document.querySelector('.pan').classList.contains('pans-on'));
    await box(frame, HEAVY_BOX);
    const r = await frame.evaluate((pts) => __drag.run(pts), await line(frame, 0.5, 0.07, 12, 200, 30));   // stays on the page (drops are clamped)
    assert.ok(r.first.quad > 0, 'CONTROL (R14): the counter counts');
    assert.deepEqual([r.during.quad, r.during.photo, r.during.bgFill], [0, 0, 0], 'no stroke, photo or paper drawn per move');
    const { strokes: sel, photo } = heavySel(pg);
    await waitFor(() => { const d = onDisk(id); return d && countMoved(sel, d, r.dx, r.dy) === sel.length; }, 'saved where dropped', { timeoutMs: 20000 });
    const im = onDisk(id).images[0];
    assert.ok(near(im.x, photo.x + r.dx) && near(im.y, photo.y + r.dy), 'the photo moved with it');
    assert.deepEqual(await frame.evaluate(() => window.__errs), []);
  } finally { await ctx.close(); }
});

test('two-page spread: the live page\'s selection drags with no per-move drawing and lands exactly', { skip, timeout: 180000 }, async () => {
  const pg = densePage({ lines: 4 }), id = 'spread', p2 = densePage({ lines: 1 });
  const pg2 = { ...p2, id: 'pg2', strokes: p2.strokes.map((s) => ({ ...s, id: `b${s.id}` })) };   // ids unique across the note
  const { ctx, frame } = await open(id, [pg, pg2]);
  try {
    const lbl = await frame.evaluate(() => document.querySelector('.pan-lbl').textContent);
    assert.match(lbl, /1–2/, `CONTROL: the spread is on (the counter names both pages: ${lbl})`);
    await box(frame, [0.28, 0.02, 0.97, 0.12]);
    const r = await frame.evaluate((pts) => __drag.run(pts), await line(frame, 0.5, 0.07, 12, 200, 30));   // stays on the page (drops are clamped)
    assert.ok(r.first.quad > 0, 'CONTROL (R14): the counter counts');
    assert.deepEqual([r.during.quad, r.during.bgFill], [0, 0], 'no stroke or paper drawn per move');
    await waitFor(() => { const d = onDisk(id); return d && countMoved(pg.strokes, d, r.dx, r.dy) === pg.strokes.length; }, 'saved where dropped', { timeoutMs: 20000 });
    assert.deepEqual(await frame.evaluate(() => window.__errs), []);
  } finally { await ctx.close(); }
});


// LANDSCAPE ONE PAGE（横屏放大一页, R13 review of the first fix): a pinch out of the spread shows one page at full width,
// zoom ~1.67 on the 12.9-inch iPad. The page's canvases then hold more than the pad's whole canvas budget at rest, so the
// layer found no room and every move drew the whole page again (~1,900-3,850 curve segments a move). The idle page-turn
// canvas is let go for the drag, and the layer fits.
test('landscape one page (pinched out of the spread, 12.9-inch): 250 strokes and a photo drag with no per-move drawing; lands exactly', { skip, timeout: 240000 }, async () => {
  const pg = densePage({ lines: 7, photos: 2 }), id = 'onepage', p2 = densePage({ lines: 1 });
  const pg2 = { ...p2, id: 'pg2', strokes: p2.strokes.map((s) => ({ ...s, id: `b${s.id}` })) };
  const { ctx, p, frame } = await open(id, [pg, pg2]);
  try {
    const k0 = await frame.evaluate(() => document.querySelector('.pan-ink').getBoundingClientRect().width);   // the page's on-screen width: its zoom
    await pinchOut(frame);
    await frame.waitForFunction(() => document.querySelector('.pnsp-pill.on'), null, { timeout: 5000 });
    await p.waitForTimeout(1200);   // the relayout's drawing settled
    const k1 = await frame.evaluate(() => document.querySelector('.pan-ink').getBoundingClientRect().width);   // the page's on-screen width: its zoom
    assert.ok(k1 > k0 * 1.5, `CONTROL: one page at full width (page width ${k0} -> ${k1} px)`);
    const px = await frame.evaluate(() => window.__canvasPx());
    assert.ok(px > 40e6, `CONTROL (R14): the state the review found, canvases past the 40M px budget at rest (${px})`);
    await box(frame, [0.01, 0.01, 0.97, 0.145]);
    const sel = pg.strokes.slice(0, 250), photo = pg.images[0];
    const r = await frame.evaluate((pts) => __drag.run(pts), await line(frame, 0.5, 0.07, 12, 330, 30));   // stays on the page (drops are clamped)
    assert.ok(r.first.quad > 0, 'CONTROL (R14): the counter counts');
    assert.deepEqual([r.during.quad, r.during.photo, r.during.bgFill], [0, 0, 0], `no stroke, photo or paper drawn per move: ${JSON.stringify(r.during)} in ${r.moves} moves`);
    await waitFor(() => { const d = onDisk(id); return d && countMoved(sel, d, r.dx, r.dy) === sel.length; }, 'the 250 strokes saved where dropped', { timeoutMs: 20000 });
    const im = onDisk(id).images.find((x) => x.path === photo.path);
    assert.ok(near(im.x, photo.x + r.dx) && near(im.y, photo.y + r.dy), 'the photo moved with them');
    assert.ok(await frame.evaluate(([x, y]) => __drag.inkAt(x, y), [sel[0].p[5][0] + r.dx, sel[0].p[5][1] + r.dy]), 'drawn where dropped');
    assert.ok(await frame.evaluate(() => { const f = document.querySelector('.pan-flip'), b = document.querySelector('.pan-bg'); return f.width === b.width && f.height === b.height; }),
      'the page-turn canvas is backed again after the drop (a turn shows the outgoing page)');
    assert.deepEqual(await frame.evaluate(() => window.__errs), []);
  } finally { await ctx.close(); }
});
