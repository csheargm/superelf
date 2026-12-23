// 移到另一天 · In the landscape two-page spread a selection dropped on the NEXT DAY's page moves into that day's note (owner
// 2026-12-17: "finish move across. From user standpoint, it's a continuous page irrespective of the days"; docs/adr/0064).
// Before, that drop was refused with "Cut, turn the page, then Paste". [webkit-ci]
// Generated days d0 (Jan 1: 10 strokes and a photo) and d1 (Jan 2: 3 green strokes); d0 open, d1's first page painted
// beside it. Results are read from the notes ON DISK of a throwaway node (helpers-note-link: never a live node).
// Faults are injected on paths the app really uses, and each test asserts its injection was hit: the shell's own fetch
// of d1 (its read answers 500 or never answers; its node write answers 500 or "note deleted"), the browser offline, and
// the app's one writer DATA.write (refuses d0, or holds d0's write 5 s).
// INVARIANTS: after a move every item is on d1's first page ONCE, where released, under the ids the lift gave it, and on
// d0 none, its old and its lift ids tombstoned; d1 is open with them selected; a reload shows the same. d1's write must
// be confirmed by the node (docs/adr/0064): after any failure of d1's read or write, offline, or d1 deleted elsewhere, the
// drop is refused: a bilingual flash (Chinese first), every item on d0 where it was, d1 byte for byte unchanged. A failed
// save of d0 after d1 was written: a copy on BOTH days (never none) until d0's retry lands, and d0's history is gone (no
// Undo brings them back under new ids, review B1). A d0 save in flight at the drop is waited for (review B3).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { skip, teardown, openJournal } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';
import { skipIf } from './helpers-skip.mjs';
import { ENGINE, disk, entryFile, seed, setupXmove, pageA, pageB, bboxOf, movedOnce, openXmove, shot, XD } from './helpers-xmove.mjs';

before(async () => { if (skip) return; await setupXmove(); });
after(teardown);

const Y = new Date().getFullYear();
const tooEarly = skipIf(Date.now() < new Date(Y, 0, 4).getTime(), 'env-moot', 'needs two earlier days in this year (runs from Jan 4)');
const T0 = new Date(Y, 0, 1, 9).getTime(), T1 = new Date(Y, 0, 2, 9).getTime();
const dev = { viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, hasTouch: true };
const pad3 = (b) => ({ x: b.x - 0.03, y: b.y - 0.03, w: b.w + 0.06, h: b.h + 0.06 });
const mid = (b) => [b.x + b.w / 2, b.y + b.h / 2];
const all = (pg) => [...pg.strokes, ...pg.images];
const has = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
const st = (f) => f.evaluate(() => ({ ...__xd.state(), id: curId }));
const bytes = (id) => fs.readFileSync(entryFile(id), 'latin1');
const TO = [0.5, 0.5];   // the drop point on d1's first page (its own units)
const WAIT = 25000;      // a write, a save and a day's open under load (guessed margin, as the other spread suites)

// The shell's fetch of d1's note, as a test switch: __x.mode '' (pass), '500', 'hang' (never answers), 'slow' (answers after
// __x.ms). __x.hits counts the fetches it touched; __x.holding the ones still held. __x.post: d1's node write (POST
// /api/save-pages naming d1) answers '500' or 'deleted' (409 note_deleted, as lib/page-store.mjs) without reaching the node,
// or 'drop' / '502': the real POST goes to the node (which commits it), THEN its answer is replaced by a network error
// or by a tunnel's 502 (__x.dropped counts those; __x.real holds the node's own status, read before the injection).
// __x.posts counts them all. Init script: every frame, before the app.
// TODO(R4 seam): this file is over 300 lines; the refusal tests (assertBack and its callers) can move to their own file.
const FETCH = () => { const f = window.fetch; window.__x = { mode: '', hits: 0, holding: 0, ms: 3000, post: '', posts: 0, dropped: 0 };
  window.fetch = async (u, o) => { const x = window.__x, s = String((u && u.url) || u);
    if (x.post && /\/api\/save-pages$/.test(s) && o && typeof o.body === 'string' && o.body.includes('entry-d1.json')) { x.posts++;
      if (x.post === 'drop' || x.post === '502') { const r = await f(u, o); await r.text(); x.real = r.status; x.dropped++;
        if (x.post === '502') return new Response('<html>502 Bad Gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } });
        throw new TypeError('Failed to fetch (test: the answer was lost)'); }
      if (x.post === '500') return new Response('{"ok":false,"error":"test 500"}', { status: 500, headers: { 'content-type': 'application/json' } });
      return new Response('{"ok":false,"code":"note_deleted","error":"this note was deleted · 此笔记已删除"}', { status: 409, headers: { 'content-type': 'application/json' } }); }
    if (x.mode && /entry-d1\.json/.test(s) && !(o && o.method && o.method !== 'GET')) { x.hits++;
      if (x.mode === '500') return new Response('{"ok":false,"error":"test 500"}', { status: 500, headers: { 'content-type': 'application/json' } });
      x.holding++; try { await new Promise((r) => { if (x.mode !== 'hang') setTimeout(r, x.ms); }); } finally { x.holding--; } }
    return f(u, o); }; };
// The app's one writer refuses one note's path while __wf.re is set (__wf.hits counts refusals), and holds a write of a
// path matching __wf.slow for 5 s before sending it (__wf.slowHits, __wf.held: still held).
const WRITE_FAIL = (re) => { window.__wf = { re, hits: 0, slow: '', slowHits: 0, held: 0 }; const w = DATA.write;
  DATA.write = async (p, t, o) => { const x = window.__wf; if (x.re && new RegExp(x.re).test(p)) { x.hits++; return { ok: false, error: '测试写入失败 · test write refused' }; }
    if (x.slow && new RegExp(x.slow).test(p)) { x.slowHits++; x.held++; try { await new Promise((r) => setTimeout(r, 5000)); } finally { x.held--; } }
    return w(p, t, o); }; };

function seedDays() {
  const green = { ...pageB('d1p0', T1), strokes: [0.3, 0.45, 0.6].map((y, s) => ({ id: `g${s}`, t: 'pen', c: '#10a010', w: 0.02, p: [[0.1, y, 0.5], [0.5, y + 0.01, 0.5], [0.9, y, 0.5]] })) };
  const A = pageA('d0p0', T0); seed([{ id: 'd0', created: T0, pages: [A] }, { id: 'd1', created: T1, pages: [green] }]);
  return { A, green };
}
async function openD0(o = {}) {
  const r = await openXmove(o.device || dev, 'd0', { openId: 'd0', book: true, tips: !!o.tips, init: [FETCH] });
  // d1's first page is painted beside d0 (its green ink): the slot this suite drops on.
  await r.frame.waitForFunction(() => { const c = document.querySelector('.pnsp-pic'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0;
    for (let i = 0; i < d.length; i += 20) if (d[i + 1] > 140 && d[i] < 60 && d[i + 2] < 60) n++; return n > 200; }, null, { timeout: 20000, polling: 200 });
  await r.p.waitForTimeout(800); return r;
}
// Select everything d0 holds and drag it onto the next day's page at TO (release with `type`, or `release:false` to hold).
async function dropOnDay(f, type, items) {
  const b = bboxOf(items.filter((x) => x.p), items.filter((x) => !x.p)), sh = await f.evaluate(() => __xd.shift());
  assert.ok(Math.abs(sh - 1) < 0.1, `the next day's page is on the right (${sh})`);
  await f.evaluate(([t, r]) => __xd.box(t, r), [type, pad3(b)]);
  assert.ok((await st(f)).sel, 'selected');
  const from = mid(b); await f.evaluate(([t, a, c]) => __xd.drag(t, a, c), [type, from, [TO[0] + sh, TO[1]]]);
  return { dx: TO[0] - from[0], dy: TO[1] - from[1] };
}
// The move landed: items once on d1 at the drop point (ids from the lift), none on d0 (old and lift ids tombstoned).
async function assertMoved(items, green, { dx, dy }, tag) {
  let got = null;
  await waitFor(() => { const d = disk('d1'); got = d && movedOnce(items, all(d.pages[0]), dx, dy, 0.004); return !!got; }, `${tag}: every item on d1 once, where released`, { timeoutMs: WAIT });
  await waitFor(() => { const d = disk('d0'); return d && !d.pages[0].strokes.length && !d.pages[0].images.length; }, `${tag}: d0 keeps none of them`, { timeoutMs: WAIT });
  const d0 = disk('d0'), d1 = disk('d1');
  assert.ok(d0.id !== 'd0' && d1.id !== 'd1', `${tag}: seeded as real Journals store days (notebook id != entry id), else the test is vacuous (R14)`);
  for (const it of items) assert.ok(has(d0.pages[0].del, it.id), `${tag}: ${it.id} (old id) tombstoned on d0`);
  for (const it of got) { assert.ok(!items.some((o) => o.id === it.id), `${tag}: a new id on d1 (the lift's)`); assert.ok(has(d0.pages[0].del, it.id), `${tag}: ${it.id} (lift id) tombstoned on d0`); }
  assert.ok(green.strokes.every((g) => d1.pages[0].strokes.some((s) => s.id === g.id)), `${tag}: d1's own ink kept`);
  const ids = all(d1.pages[0]).map((x) => x.id); assert.equal(new Set(ids).size, ids.length, `${tag}: no id twice on d1`);
  assert.equal(ids.length, green.strokes.length + items.length, `${tag}: d1 holds its own ink plus every item, nothing more`);
  return got;
}

for (const type of ['touch', 'pen']) {
  test(`[webkit-ci] ${ENGINE} 1180x820 ${type}: writing and a photo dropped on the next day's page move into that day; it opens with them selected; a reload shows the same`, { skip: skip || tooEarly, timeout: 240000 }, async () => {
    const { A, green } = seedDays(), items = all(A);
    const { ctx, p, frame: f } = await openD0();   // every tip marked seen at the open, so none spent this open's one tip slot
    try {
      if (type === 'touch') {   // then all but this one (the shell re-pushes the prefs: the list is read again)
        await f.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id).filter((x) => x !== 'note-xday') }));
        await f.waitForFunction(() => !(PATips.seen() || []).includes('note-xday') && !PATips.current(), null, { timeout: 8000 });
      }
      const mv = await dropOnDay(f, type, items);
      await shot(p, `xday-${type}-dropped`);
      const got = await assertMoved(items, green, mv, type);
      await f.waitForFunction(() => curId === 'd1' && pad.inkBoxes().cur === 0 && !!pad.inkBoxes().sel && !document.querySelector('.pan-lock.on'), null, { timeout: WAIT, polling: 100 });
      const s = await st(f), b = bboxOf(got.filter((x) => x.p), got.filter((x) => !x.p));
      assert.ok(Math.abs(s.sel.x - b.x) < 1e-3 && Math.abs(s.sel.y - b.y) < 1e-3 && Math.abs(s.sel.w - b.w) < 1e-3, `the moved items are selected on d1 (${JSON.stringify(s.sel)} vs ${JSON.stringify(b)})`);
      assert.equal(s.ghosts, 0, 'no ghost left');
      assert.equal(s.undo, false, 'Undo on d1 has nothing (the move cannot be undone across days)');
      await shot(p, `xday-${type}-opened`);
      if (type === 'touch') {   // the one-time tip, Chinese first (this run's locale is zh-CN: the Chinese half shows)
        await f.waitForFunction(() => PATips.current() === 'note-xday', null, { timeout: 8000 }).catch(() => { /* asserted next */ });
        assert.equal(await f.evaluate(() => PATips.current()), 'note-xday', 'the tip shows beside the moved items');
        assert.ok(await f.evaluate(() => document.body.textContent.includes('已移到这一天。撤销不能移回')), 'its words on screen');
      }
      const f2 = await openJournal(p, { touch: true }); await f2.evaluate(XD);   // a reload: both days from the node
      await f2.evaluate(async () => { await openEntry('d1'); await pad.goPage(0); }); await p.waitForTimeout(800);
      assert.equal((await f2.evaluate(() => pad.inkBoxes())).strokes.length, green.strokes.length + A.strokes.length, 'reload: d1 shows its ink and the moved ink');
      await f2.evaluate(async () => { await openEntry('d0'); await pad.goPage(0); }); await p.waitForTimeout(800);
      assert.equal((await f2.evaluate(() => pad.inkBoxes())).strokes.length, 0, 'reload: d0 shows none');
      assert.ok(movedOnce(items, all(disk('d1').pages[0]), mv.dx, mv.dy, 0.004), 'reload: still once each on d1');
    } finally { await ctx.close(); }
  });
}

test(`[webkit-ci] ${ENGINE} 1180x820 mouse: a real mouse drag onto the next day's page moves the items there`, { skip: skip || tooEarly || skipIf(ENGINE !== 'chromium', 'other-engine', 'a desktop mouse drag runs in Chromium only'), timeout: 180000 }, async () => {
  const { A, green } = seedDays(), items = all(A);
  const { ctx, p, frame: f } = await openD0({ device: { viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2 } });
  try {
    const off = await (await f.frameElement()).boundingBox(), b = bboxOf(A.strokes, A.images), sh = await f.evaluate(() => __xd.shift());
    const at = async (x, y) => { const [cx, cy] = await f.evaluate(([a, c]) => __xd.at(a, c), [x, y]); return [cx + off.x, cy + off.y]; };
    const line = async (a, c) => { await p.mouse.move(...(await at(...a))); await p.mouse.down(); const B = await at(...c); await p.mouse.move(B[0], B[1], { steps: 16 }); await p.mouse.up(); await p.waitForTimeout(200); };
    const r = pad3(b); await line([r.x, r.y], [r.x + r.w, r.y + r.h]);
    const from = mid(b); await line(from, [TO[0] + sh, TO[1]]);
    await assertMoved(items, green, { dx: TO[0] - from[0], dy: TO[1] - from[1] }, 'mouse');
    await f.waitForFunction(() => curId === 'd1' && !!pad.inkBoxes().sel, null, { timeout: WAIT, polling: 100 });
  } finally { await ctx.close(); }
});

// After a failed or timed-out step on d1: the flash, d0 as before (every item where it was), d1 byte for byte, the pad free.
async function assertBack(f, p, items, d1Bytes, flashRe, tag) {
  let s = null; await waitFor(async () => { s = await st(f); return flashRe.test(s.flash); }, `${tag}: the flash`, { timeoutMs: WAIT }).catch(() => {});
  assert.match(s.flash, flashRe, `${tag}: bilingual flash, Chinese first (${s.flash})`);
  assert.ok(s.id === 'd0' && s.ghosts === 0 && s.strokes.length === items.filter((x) => x.p).length, `${tag}: still d0, every stroke there, no ghost (${JSON.stringify({ id: s.id, g: s.ghosts, n: s.strokes.length })})`);
  await f.evaluate(() => pad.flush()); await p.waitForTimeout(1500);
  const d0 = disk('d0'); assert.ok(movedOnce(items, all(d0.pages[0]), 0, 0, 2e-4), `${tag}: d0 on disk holds every item where it was`);
  assert.equal(all(d0.pages[0]).length, items.length, `${tag}: nothing twice on d0`);
  assert.equal(all(d0.pages[0]).filter((x) => has(d0.pages[0].del, x.id)).length, 0, `${tag}: no live item tombstoned on d0`);
  assert.equal(bytes('d1'), d1Bytes, `${tag}: d1 unchanged on disk`);
  await f.evaluate(([r]) => __xd.box('touch', r), [pad3(bboxOf(items.filter((x) => x.p), items.filter((x) => !x.p)))]);
  assert.ok((await st(f)).sel, `${tag}: the pad takes a new selection (not held)`);
}

test(`[webkit-ci] ${ENGINE} 1180x820: d1's read answers 500 (the shell's fetch) → the items stay on d0, d1 unchanged, a bilingual flash`, { skip: skip || tooEarly, timeout: 180000 }, async () => {
  const { A } = seedDays(), items = all(A), d1b = bytes('d1');
  const { ctx, p, frame: f } = await openD0();
  try {
    await p.evaluate(() => { window.__x.mode = '500'; window.__x.hits = 0; });
    await dropOnDay(f, 'touch', items);
    await assertBack(f, p, items, d1b, /^没能移到另一天，内容留在原处/, '500');
    assert.ok((await p.evaluate(() => window.__x.hits)) >= 1, 'the injected 500 was hit');
  } finally { await ctx.close(); }
});

test(`[webkit-ci] ${ENGINE} 1180x820: d1's read never answers → the move's backstop says it was not confirmed; the items stay on d0; d1 stays unchanged after the read's own deadline`, { skip: skip || tooEarly, timeout: 180000 }, async () => {
  const { A } = seedDays(), items = all(A), d1b = bytes('d1');
  const { ctx, p, frame: f } = await openD0();
  try {
    await f.evaluate(() => { PANoteXMove.CFG.dayMs = 4000; });   // the backstop shortened for the test (read at use time)
    await p.evaluate(() => { window.__x.mode = 'hang'; window.__x.hits = 0; });
    await dropOnDay(f, 'touch', items);
    await assertBack(f, p, items, d1b, /^移到另一天未获确认，内容留在原处/, 'hang');
    assert.ok((await p.evaluate(() => window.__x.holding)) >= 1, 'the injected hang was hit and still held when the backstop fired');
    await p.waitForTimeout(22000);   // past the host read's own 20 s deadline (LOAD_TIMEOUT_MS): the late read writes nothing
    assert.equal(bytes('d1'), d1b, 'd1 still unchanged after the late read ended');
    assert.equal(all(disk('d0').pages[0]).length, items.length, 'd0 still holds every item');
  } finally { await ctx.close(); }
});

test(`[webkit-ci] ${ENGINE} 1180x820: a 500 answers d1's write (it may have committed) → the hint names the possible copy; the items stay on d0, d1 unchanged`, { skip: skip || tooEarly, timeout: 180000 }, async () => {
  const { A } = seedDays(), items = all(A), d1b = bytes('d1');
  const { ctx, p, frame: f } = await openD0();
  try {
    await p.evaluate(() => { window.__x.post = '500'; window.__x.posts = 0; });
    await dropOnDay(f, 'touch', items);
    await assertBack(f, p, items, d1b, /^移到另一天未获确认，内容留在原处；若那一天也出现了，删掉一份即可/, 'write');   // a 5xx never proves nothing was written
    assert.ok((await p.evaluate(() => window.__x.posts)) >= 1, 'the injected refusal of d1\'s node write was hit');
  } finally { await ctx.close(); }
});

// The node COMMITS d1's write, THEN its answer is lost (a network error) or replaced by a tunnel's 502: the move may be
// on d1, so the hint must name the possible copy, never a plain "the items stay here" (a silent duplicate).
for (const how of ['drop', '502']) test(`[webkit-ci] ${ENGINE} 1180x820: d1's write commits on the node, then ${how === 'drop' ? 'its answer is lost' : 'a 502 replaces its answer'} → the hint names the copy on d1; every item still on d0; nothing lost`, { skip: skip || tooEarly, timeout: 180000 }, async () => {
  const { A, green } = seedDays(), items = all(A), d1b = bytes('d1');
  const { ctx, p, frame: f } = await openD0();
  try {
    await p.evaluate((h) => { window.__x.post = h; window.__x.posts = 0; window.__x.dropped = 0; window.__x.real = 0; }, how);
    const mv = await dropOnDay(f, 'touch', items);
    let s = null; await waitFor(async () => { s = await st(f); return /^(移到另一天未获确认|离线|没能|那一天)/.test(s.flash); }, 'the flash', { timeoutMs: WAIT }).catch(() => {});
    assert.match(s.flash, /^移到另一天未获确认，内容留在原处；若那一天也出现了，删掉一份即可/, `names the possible copy, Chinese first (${s.flash})`);
    assert.doesNotMatch(s.flash, /^离线/, 'never the offline text after a sent write');
    assert.ok((await p.evaluate(() => window.__x.dropped)) >= 1, `${how}: the injection was hit`);
    assert.equal(await p.evaluate(() => window.__x.real), 200, `${how}: injected AFTER the node answered the real POST (200: committed)`);
    assert.doesNotMatch(s.flash, /^没能/, `${how}: never the plain "could not move" after a sent write`);
    assert.notEqual(bytes('d1'), d1b, 'CONTROL: d1 really changed on disk (the node committed the write), else the test is vacuous (R14)');
    const d1 = disk('d1'); assert.ok(movedOnce(items, all(d1.pages[0]), mv.dx, mv.dy, 0.004), 'd1 holds the items once, where released');
    assert.ok(green.strokes.every((g) => d1.pages[0].strokes.some((x) => x.id === g.id)), "d1's own ink kept");
    assert.ok(s.id === 'd0' && s.ghosts === 0 && s.strokes.length === items.filter((x) => x.p).length, `still d0, every stroke there, no ghost (${JSON.stringify({ id: s.id, g: s.ghosts, n: s.strokes.length })})`);
    await f.evaluate(() => pad.flush()); await p.waitForTimeout(1500);
    const d0 = disk('d0'); assert.ok(movedOnce(items, all(d0.pages[0]), 0, 0, 2e-4), 'd0 on disk holds every item where it was: a copy on both days, said aloud, never none');
    assert.equal(all(d0.pages[0]).length, items.length, 'nothing twice on d0');
    assert.equal(all(d0.pages[0]).filter((x) => has(d0.pages[0].del, x.id)).length, 0, 'no live item tombstoned on d0');
  } finally { await ctx.close(); }
});

// Review B4: d1 is written only when the NODE confirms it. (This run's locale is zh-CN: the flash shows the Chinese half;
// both halves are pinned by test/note-xmove-day.test.mjs.) A copy kept only on this device could be deleted by another
// device's delete of d1 after the items left d0: on neither day. So offline, or d1 deleted elsewhere, refuses the drop.
test(`[webkit-ci] ${ENGINE} 1180x820: offline → the drop is refused with the offline hint; d0 and d1 unchanged on disk`, { skip: skip || tooEarly, timeout: 180000 }, async () => {
  const { A } = seedDays(), items = all(A), d1b = bytes('d1'), d0b = bytes('d0');
  const { ctx, p, frame: f } = await openD0();
  try {
    await ctx.setOffline(true);
    await dropOnDay(f, 'touch', items);
    await assertBack(f, p, items, d1b, /^离线时不能移到另一天，内容留在原处/, 'offline');
    assert.equal(bytes('d0'), d0b, 'offline: d0 on disk not touched either (the node was never reached)');
    await ctx.setOffline(false); await f.evaluate(() => pad.flush()); await p.waitForTimeout(7000);   // back online: d0's own save syncs (sync_ms 5 s)
    assert.ok(movedOnce(items, all(disk('d0').pages[0]), 0, 0, 2e-4), 'online again: d0 still holds every item where it was');
    assert.equal(bytes('d1'), d1b, 'and d1 is still unchanged (nothing was queued for it)');
  } finally { await ctx.close(); }
});

test(`[webkit-ci] ${ENGINE} 1180x820: the node answers that d1 was deleted → refused, d0 intact, a bilingual hint`, { skip: skip || tooEarly, timeout: 180000 }, async () => {
  const { A } = seedDays(), items = all(A), d1b = bytes('d1');
  const { ctx, p, frame: f } = await openD0();
  try {
    await p.evaluate(() => { window.__x.post = 'deleted'; window.__x.posts = 0; });
    await dropOnDay(f, 'touch', items);
    await assertBack(f, p, items, d1b, /^那一天已在别的设备上删除，内容留在原处/, 'deleted');
    assert.ok((await p.evaluate(() => window.__x.posts)) >= 1, 'the injected note_deleted answer was hit');
  } finally { await ctx.close(); }
});

// A same-page move and back: d0 then has undo history (CONTROL for every Undo assertion below), saved back in place.
async function withHistory(f, A, items) {
  const b = bboxOf(A.strokes, A.images);
  await f.evaluate(([r]) => __xd.box('touch', r), [pad3(b)]);
  await f.evaluate(([a, c]) => __xd.drag('touch', a, c), [mid(b), [mid(b)[0], mid(b)[1] + 0.02]]);
  await f.evaluate(([a, c]) => __xd.drag('touch', a, c), [[mid(b)[0], mid(b)[1] + 0.02], mid(b)]);
  await waitFor(() => { const d = disk('d0'); return d && movedOnce(items, all(d.pages[0]), 0, 0, 2e-4); }, 'CONTROL: back in place, saved', { timeoutMs: WAIT });
  assert.equal((await st(f)).undo, true, 'CONTROL: d0 has undo history before the move');
}

test(`[webkit-ci] ${ENGINE} 1180x820: d0's save fails after d1 was written → a copy on both days (never none), d1 not opened, d0's history gone (Undo brings nothing back); d0's retry then removes them`, { skip: skip || tooEarly, timeout: 240000 }, async () => {
  const { A, green } = seedDays(), items = all(A);
  const { ctx, p, frame: f } = await openD0();
  try {
    await withHistory(f, A, items);
    await f.evaluate(WRITE_FAIL, 'entry-d0\\.json');
    const mv = await dropOnDay(f, 'touch', items);
    await waitFor(() => { const d = disk('d1'); return d && movedOnce(items, all(d.pages[0]), mv.dx, mv.dy, 0.004); }, 'd1 holds the items once', { timeoutMs: WAIT });
    await waitFor(async () => /^已放到另一天，但这里的移除还没保存好/.test((await st(f)).flash), 'the flash: put on d1, d0 not saved yet', { timeoutMs: WAIT });
    assert.ok((await f.evaluate(() => window.__wf.hits)) >= 1, 'the injected refusal of d0 was hit');
    await p.waitForTimeout(1500);
    const s = await st(f); assert.ok(s.id === 'd0' && s.strokes.length === 0, `d1 not opened; d0's page shows none of them (${s.id}, ${s.strokes.length})`);
    assert.ok(movedOnce(items, all(disk('d0').pages[0]), 0, 0, 2e-4), 'd0 on disk still holds every item: a copy on both days, never none');
    // B1: the items left d0, so its history went with them (an Undo restored them under new ids: a silent duplicate).
    assert.equal(s.undo, false, 'B1: Undo is off on d0 after the items left it (it was on before the move)');
    await f.evaluate(() => { const b = document.querySelector('.pan-undo'); b.disabled = false; b.click(); b.click(); });   // the stack itself, not only the button
    await p.waitForTimeout(800);
    assert.equal((await st(f)).strokes.length, 0, 'B1: pressing Undo brings none of them back on d0');
    await f.evaluate(() => { window.__wf.re = ''; }); await f.evaluate(() => pad.flush());
    await waitFor(() => { const d = disk('d0'); return d && !all(d.pages[0]).length; }, "d0's retry landed: none left there", { timeoutMs: WAIT });
    assert.ok(movedOnce(items, all(disk('d1').pages[0]), mv.dx, mv.dy, 0.004), 'd1 still holds every item once');
    assert.equal(all(disk('d1').pages[0]).length, green.strokes.length + items.length);
  } finally { await ctx.close(); }
});

test(`[webkit-ci] ${ENGINE} 1180x820: Undo during the move does nothing (it was on); d1 opens with no history`, { skip: skip || tooEarly, timeout: 240000 }, async () => {
  const { A, green } = seedDays(), items = all(A);
  const { ctx, p, frame: f } = await openD0();
  try {
    // An earlier undo entry on d0 (a move on the same page, then back), so Undo is enabled when the day move starts.
    const b = bboxOf(A.strokes, A.images);
    await f.evaluate(([r]) => __xd.box('touch', r), [pad3(b)]);
    await f.evaluate(([a, c]) => __xd.drag('touch', a, c), [mid(b), [mid(b)[0], mid(b)[1] + 0.02]]);
    await f.evaluate(([a, c]) => __xd.drag('touch', a, c), [[mid(b)[0], mid(b)[1] + 0.02], mid(b)]);
    await waitFor(() => { const d = disk('d0'); return d && movedOnce(items, all(d.pages[0]), 0, 0, 2e-4); }, 'CONTROL: back in place, saved', { timeoutMs: WAIT });
    const now = disk('d0').pages[0], cur = all(now);
    await p.evaluate(() => { window.__x.mode = 'slow'; window.__x.ms = 4000; window.__x.hits = 0; });
    const mv = await dropOnDay(f, 'touch', cur);
    await f.waitForFunction(() => !document.querySelector('.pan-undo').disabled, null, { timeout: 4000 });   // the earlier entries are still there
    const h = await p.evaluate(() => window.__x.holding); assert.ok(h >= 1, `CONTROL: d1's read is held while Undo is pressed (${h})`);
    await f.evaluate(() => { document.querySelector('.pan-undo').click(); document.querySelector('.pan-undo').click(); });
    await p.evaluate(() => { window.__x.mode = ''; });
    await assertMoved(cur, green, mv, 'undo-during');
    await f.waitForFunction(() => curId === 'd1' && !document.querySelector('.pan-lock.on'), null, { timeout: WAIT });
    assert.equal((await st(f)).undo, false, 'Undo on d1: nothing (the open starts that day with no history)');
    assert.equal(all(disk('d1').pages[0]).length, green.strokes.length + cur.length, 'no duplicate on d1');
  } finally { await ctx.close(); }
});

// Review B3: a save of d0 in flight when d1's write lands. The removal's allowance was used up by that earlier write, the
// removal's own write was then refused (a blocked save) and the items stayed on both days for good. Now the move waits
// for d0's writes to settle first, and the removal's OWN write must be confirmed.
test(`[webkit-ci] ${ENGINE} 1180x820: a d0 save held 5 s in flight at the drop → the move waits; d0 ends with none, d1 with each once`, { skip: skip || tooEarly, timeout: 240000 }, async () => {
  const { A, green } = seedDays(), items = all(A);
  const { ctx, p, frame: f } = await openD0();
  try {
    await f.evaluate(WRITE_FAIL, '');
    const b = bboxOf(A.strokes, A.images);
    await f.evaluate(([r]) => __xd.box('touch', r), [pad3(b)]);
    await f.evaluate(([a, c]) => __xd.drag('touch', a, c), [mid(b), [mid(b)[0], mid(b)[1] + 0.02]]);
    await waitFor(() => { const d = disk('d0'); return d && movedOnce(items, all(d.pages[0]), 0, 0.02, 2e-4); }, 'the same-page move saved', { timeoutMs: WAIT });
    await f.evaluate(() => { window.__wf.slow = 'entry-d0\\.json'; });
    await f.evaluate(([a, c]) => __xd.drag('touch', a, c), [[mid(b)[0], mid(b)[1] + 0.02], mid(b)]);   // a same-page move back: its save is held
    await f.waitForFunction(() => window.__wf.held > 0, null, { timeout: 8000, polling: 50 });
    const mv = await dropOnDay(f, 'touch', items);
    assert.ok((await f.evaluate(() => window.__wf.held)) > 0 || (await f.evaluate(() => window.__wf.slowHits)) >= 1, 'CONTROL: d0\'s write was held while the drop happened');
    await assertMoved(items, green, mv, 'b3');
    await f.waitForFunction(() => curId === 'd1' && !document.querySelector('.pan-lock.on'), null, { timeout: WAIT });
    await f.evaluate(() => { window.__wf.slow = ''; }); await p.waitForTimeout(7000);   // every pending save and sync has had its time
    assert.equal(all(disk('d0').pages[0]).length, 0, 'd0 still none (no blocked save left them there)');
    assert.equal(all(disk('d1').pages[0]).length, green.strokes.length + items.length, 'd1: its own ink and each item once');
  } finally { await ctx.close(); }
});

test('[webkit-ci] selected photo moves right to left onto the preceding entry’s last page', { skip: skip || tooEarly, timeout: 75000 }, async () => {
  const src = pageA('right', T1);
  seed([{ id: 'd0', created: T0, pages: [0,1,2].map(i => pageB('left' + i, T0)) },
    { id: 'd1', created: T1, pages: [src] }]);
  const { ctx, p, frame: f } = await openXmove(dev, 'd1', { openId: 'd1', book: true });
  try {
    const shift = await f.evaluate(() => __xd.shift());
    assert.ok(Math.abs(shift + 1) < 0.1, 'the preceding entry is on the left');
    const image = src.images[0];
    await f.evaluate(a => __xd.drag('touch', a, a), mid(image));
    assert.ok((await st(f)).sel);
    await f.evaluate(([a,b]) => __xd.drag('touch',a,b), [mid(image), [TO[0]+shift,TO[1]]]);
    await waitFor(() => disk('d0').pages[2].images?.length === 1 && !disk('d1').pages[0].images.length,
      'one copy on the left sheet and none on the right', {timeoutMs:10000});
    await f.waitForFunction(() => curId === 'd0' && pad.inkBoxes().cur === 2 && !!pad.inkBoxes().sel, null, {timeout:WAIT});
    assert.equal(disk('d0').pages[2].images[0].path, image.path);
    assert.ok(disk('d0').pages.slice(0,2).every(pg => !pg.images?.length));
    assert.equal(disk('d1').pages[0].strokes.length, src.strokes.length);
    const reopened = await openJournal(p, { touch: true });
    await reopened.evaluate(async () => { await openEntry('d0'); await pad.goPage(2); });
    await reopened.evaluate(XD);
    await reopened.evaluate(() => document.querySelector('.pan-tool[data-tool="select"]').click());
    await reopened.evaluate(a => __xd.drag('touch', a, a), TO);
    assert.ok((await st(reopened)).sel, 'the photo can be selected where it landed after reopening');
  } finally { await ctx.close(); }
});
