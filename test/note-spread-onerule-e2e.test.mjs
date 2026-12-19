// 邻日一笔的两条规则 · The two simple rules for a press on the spread's neighbour-day picture, in the real app (docs/adr/0066,
// review round 3). Generated days d0, d1, d2 of 1, 2 and 3 pages (test/helpers-spread-days.mjs); results read from the notes
// ON DISK. Engines: Chromium (default) and WebKit (PA_E2E_ENGINE=webkit). Throwaway root, generated data, never a live node.
// RULE 2 (blocker B, a regression vs main): a drag that began on the next day's picture never acts on the live page: the
// eraser held down while that day opens in place under it erases nothing; the lasso selects nothing. CONTROL: the same
// eraser drag begun on that day's live page erases.
// RULE 1 (blocker A): a stroke there is kept only when held on the device by a stored page id. A day saved before page
// ids whose read then FAILS: the stroke is not kept, the reader is told, and nothing reaches either day (no blank locked
// notebook takes it). A day WITH ids whose read fails: the stroke stays in this device's pending adds, the reader is told,
// and it reaches that day once.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, notesDir } from './helpers-note-link.mjs';
import { ENGINE, tooEarly, ids, seed, disk, diskWait, open, WAIT_MS } from './helpers-spread-days.mjs';
import { readNoteJson } from '../lib/page-store.mjs';

const counts = (all) => all.map((d) => d.map((p) => p.length));
const BASE = [[3], [3, 3], [3, 3, 3]];   // the seeded strokes per page
const SYNC_MS = 7000;                    // the shell's sync (sync_ms 5 s) has surely run once (as the first-stroke suite)

before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);

// d0 open with tool t, d1's first page painted on the right → {A, R}.
async function start(ctx, t) {
  const A = await open(ctx); await A.openDay('d0'); await A.tool(t);
  const s = await A.shows(0, 1, 'd0 1 / 1', 'd0 open: d1\'s first page painted on its right');
  assert.equal(s[1].what, 'pic', 'control: the right side is the next day\'s picture');
  return { A, R: s[1].r };
}
// Every word shown (the flash element is made at its first word).
const words = (A) => A.frame.evaluate(() => { const w = window.__said = [];
  new MutationObserver(() => { const f = document.querySelector('.pan-flash'); if (f && f.textContent && w[w.length - 1] !== f.textContent) w.push(f.textContent); })
    .observe(document.body, { childList: true, characterData: true, subtree: true }); });
const said = (A) => A.frame.evaluate(() => window.__said.join(' | '));
// One mouse drag that starts at (fx0, fy0) of rect R, waits with the button held until `held` is true, then sweeps across
// the seeded strokes of that page (y 0.3, 0.45, 0.6 page widths) and lifts.
async function sweep(A, R, held) {
  const k = R.h / R.w, p0 = A.toScreen(R, 0.05, 0.2 / k);
  await A.page.mouse.move(p0.x, p0.y); await A.page.mouse.down();
  if (held) { await A.frame.waitForFunction(held, null, { timeout: WAIT_MS }); await A.quiet(); }
  for (const y of [0.3, 0.45, 0.6]) for (let i = 0; i <= 10; i++) { const p = A.toScreen(R, 0.1 + 0.08 * i, y / k); await A.page.mouse.move(p.x, p.y); }
  await A.page.mouse.up();
}
const liveStrokes = (A) => A.frame.evaluate(() => pad.inkBoxes().strokes.length);

test(`${ENGINE} an eraser drag that began on the next day's picture erases nothing on that day once it opens under it; begun there it erases`, { skip: skip || tooEarly, timeout: 240000 }, async () => {
  seed(); const ctx = await newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
  try {
    const { A, R } = await start(ctx, 'erase');
    await sweep(A, R, () => curId === 'd1');
    assert.equal(await liveStrokes(A), 3, 'd1 live: its three strokes are all there');
    await A.frame.evaluate(() => pad.flush()); await A.page.waitForTimeout(800);
    assert.deepEqual(counts(ids.map(disk)), BASE, 'nothing erased on disk, on either day');
    await sweep(A, R, null);   // CONTROL: the same sweep, begun on d1's live page
    assert.ok(await liveStrokes(A) < 3, 'control: begun on the live page, the eraser erases');
    assert.deepEqual(A.errs, [], 'no page error');
  } finally { await ctx.close(); }
});

test(`${ENGINE} a lasso drag that began on the next day's picture selects nothing on that day once it opens under it`, { skip: skip || tooEarly, timeout: 240000 }, async () => {
  seed(); const ctx = await newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
  try {
    const { A, R } = await start(ctx, 'select');
    await sweep(A, R, () => curId === 'd1');
    assert.equal(await A.frame.evaluate(() => !!pad.inkBoxes().sel), false, 'no selection on d1');
    assert.equal(await A.frame.evaluate(() => ((document.querySelector('.pan-tool.on') || {}).dataset || {}).tool), 'select', 'Select kept');
    await sweep(A, R, null);   // CONTROL
    assert.equal(await A.frame.evaluate(() => !!pad.inkBoxes().sel), true, 'control: begun on the live page, the lasso selects');
    assert.deepEqual(A.errs, [], 'no page error');
  } finally { await ctx.close(); }
});

// The node's read of d1 fails (500) from now on; writes (the pending adds' sync) still pass. → {stop(), failed()}: failed is
// the count of reads refused (a precondition: the open did read and fail). The context blocks service workers, so no
// worker answers the read from its cache (WebKit).
async function failReads(ctx) { let on = true, n = 0;
  await ctx.route(/entry-d1/, (r) => (on && r.request().method() === 'GET' ? (n++, r.fulfill({ status: 500, body: 'test: read failed' })) : r.continue()).catch(() => { /* the context closed */ }));
  return { stop: () => { on = false; }, failed: () => n }; }
const FAIL_CTX = { viewport: { width: 1280, height: 800 }, hasTouch: true, serviceWorkers: 'block' };
// The errors a blocked worker itself raises (the app frame asks for it); any other page error still fails.
const realErrs = (A) => A.errs.filter((e) => !/service ?worker is disabled|'serviceWorker' property/i.test(e));

test(`${ENGINE} a day saved before page ids whose read fails: the stroke is not kept, the reader is told, neither day changes`, { skip: skip || tooEarly, timeout: 240000 }, async () => {
  seed(); const f = path.join(notesDir(), 'entry-d1.json'), old = readNoteJson(f);
  for (const pg of old.pages) delete pg.id;
  fs.writeFileSync(f, JSON.stringify(old));
  const ctx = await newContext(FAIL_CTX);
  try {
    const { A, R } = await start(ctx, 'pen'); await words(A);
    const F = await failReads(ctx);
    await A.stroke(A.toScreen(R, 0.2, 0.7), A.toScreen(R, 0.6, 0.72));
    await A.frame.waitForFunction(() => /这一笔没有记下/.test(window.__said.join('|')), null, { timeout: WAIT_MS, polling: 100 });
    assert.match(await said(A), /这一笔没有记下，请再写一次/, 'the true bilingual word');
    assert.equal(await A.page.evaluate(() => PALocalSave.pending()), 0, 'nothing held on the device for it');
    await A.frame.waitForFunction(() => curId === 'd1', null, { timeout: WAIT_MS });
    await A.page.waitForTimeout(SYNC_MS); assert.ok(F.failed() > 0, 'precondition: the open read d1 and the read failed');
    F.stop(); await A.openDay('d0'); await A.openDay('d1'); await A.frame.evaluate(() => pad.flush());
    assert.deepEqual(counts(ids.map(disk)), BASE, 'neither day got the stroke, and d1 was not overwritten');
    assert.equal(await liveStrokes(A), 3, 'd1 read again: its own three strokes, no more');
    assert.deepEqual(realErrs(A), [], 'no page error');
  } finally { await ctx.close(); }
});

test(`${ENGINE} a day with page ids whose read fails: the stroke stays on this device, the reader is told, and it reaches that day once`, { skip: skip || tooEarly, timeout: 240000 }, async () => {
  seed(); const ctx = await newContext(FAIL_CTX);
  try {
    const { A, R } = await start(ctx, 'pen'); await words(A);
    const F = await failReads(ctx);
    await A.stroke(A.toScreen(R, 0.2, 0.7), A.toScreen(R, 0.6, 0.72));
    await A.frame.waitForFunction(() => curId === 'd1', null, { timeout: WAIT_MS });
    await A.frame.waitForFunction(() => /那一天还没有打开/.test(window.__said.join('|')), null, { timeout: 30000, polling: 100 })
      .catch(async (e) => { assert.fail(`no "kept on this device" word: reads failed ${F.failed()}, said: ${await said(A)} (${e.message})`); });
    assert.ok(F.failed() > 0, 'precondition: the open read d1 and the read failed');
    assert.ok(!/这一笔没有记下/.test(await said(A)), 'not the "not kept" word: it is kept');
    const got = await diskWait(A.page, (d) => d[1][0].length === 4, 'the pending add reaches d1#1 (the node joins it)');
    assert.deepEqual(counts(got), [[3], [4, 3], [3, 3, 3]], 'once, on d1#1 only');
    F.stop(); await A.openDay('d0'); await A.openDay('d1');
    assert.equal(await liveStrokes(A), 4, 'd1 read again: the stroke once');
    await A.frame.evaluate(() => pad.flush()); await A.page.waitForTimeout(800);
    assert.deepEqual(counts(ids.map(disk)), [[3], [4, 3], [3, 3, 3]], 'still once on disk');
    assert.deepEqual(realErrs(A), [], 'no page error');
  } finally { await ctx.close(); }
});
