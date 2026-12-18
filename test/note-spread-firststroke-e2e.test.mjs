// 邻日第一笔 · The first stroke on the neighbour day's page (owner 2026-12-18, "continuous pages", docs/adr/0065 step 2).
// In the landscape spread the next day's first page is painted on the right of the open day. A Draw stroke there is kept
// as DATA: drawn live on the picture, handed at its lift to the held ink of THAT day's page (the device's pending adds,
// docs/adr/0057) with a stable id, and put on that page once the day is live. Generated days d0, d1, d2 of 1, 2 and 3
// pages (test/helpers-spread-days.mjs); results are read from the notes ON DISK. Engines: Chromium (default) and WebKit
// (PA_E2E_ENGINE=webkit). Throwaway root, generated data, never a live node.
// INVARIANTS: the stroke is on d1's first page once, where pressed (TOL page widths), and d0 keeps its ink; two strokes
// begun before d1 is live are both kept, in order; a reload right after the lift loses nothing; a stroke made offline and
// a tab closed before d1 opened reach d1 once back online; a stroke that crosses from the picture onto d0's live page
// stays one stroke on d1 and draws nothing on d0; d1 deleted elsewhere: nothing comes back to d1, d0 is unchanged, and
// the reader is told; a next day saved before page ids gets the stroke on its first page, with no new page.
// SLOW OPEN: some cases hold the day's open (the host's pad.reload) for HOLD_MS, so the strokes surely land on the picture
// before that day is live, as on a slow device or node.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, flashText } from './helpers-note-link.mjs';
import { ENGINE, tooEarly, ids, seed, disk, diskWait, open, WAIT_MS } from './helpers-spread-days.mjs';
import { readNoteJson } from '../lib/page-store.mjs';

const TOL = 0.01;       // page widths (~8 px on an 816 px page): a stored point vs the point pressed (rounding, the scale)
const HOLD_MS = 2500;   // the held open: longer than two strokes take here (each ~10 mouse moves)
const counts = (all) => all.map((d) => d.map((p) => p.length));
const BASE = [[3], [3, 3], [3, 3, 3]];   // the seeded strokes per page

before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);

// d0 open, the pen picked, d1's first page painted on the right: → the helpers and the right / left rects.
async function start(ctx) {
  const A = await open(ctx);
  await A.openDay('d0'); await A.tool('pen');
  const s = await A.shows(0, 1, 'd0 1 / 1', 'd0 open: d1\'s first page painted on its right');
  assert.equal(s[1].what, 'pic', 'control: the right side is the next day\'s picture');
  return { A, R: s[1].r, L: s[0].r };
}
// The open of the day turned to waits HOLD_MS before it starts (test-only instrumentation of the host's pad.reload).
const holdOpen = (A) => A.frame.evaluate((ms) => { const r0 = pad.reload; pad.reload = async (...a) => { await new Promise((r) => setTimeout(r, ms)); return r0(...a); }; }, HOLD_MS);
// The shell's pending adds on this device (web/local-save.js), waited for at most `ms`: 0 when none came.
const pendingWait = async (page, ms) => { for (const t0 = Date.now(); Date.now() - t0 < ms;) { const n = await page.evaluate(() => PALocalSave.pending()); if (n > 0) return n; await page.waitForTimeout(50); } return 0; };
const at = (A, r, fx, fy) => A.toScreen(r, fx, fy);
// The stroke added to d1#1 (the one not seeded): its first and last points against where it was pressed.
function newOn(got, R, from, to, what) {
  const added = got[1][0].filter((s) => !/^d1p0s/.test(s.id));
  assert.equal(added.length, 1, `${what}: one new stroke on d1#1`);
  const s = added[0], k = R.h / R.w, p0 = s.p[0], p1 = s.p[s.p.length - 1];
  assert.ok(Math.abs(p0[0] - from[0]) <= TOL && Math.abs(p0[1] - from[1] * k) <= TOL, `${what}: starts where pressed (${p0} vs ${from[0]},${from[1] * k})`);
  assert.ok(Math.abs(p1[0] - to[0]) <= TOL && Math.abs(p1[1] - to[1] * k) <= TOL, `${what}: ends where lifted (${p1} vs ${to[0]},${to[1] * k})`);
  return s;
}

test(`${ENGINE} the first stroke on the next day's page is on that day's file once, where pressed; the day left is unchanged`, { skip: skip || tooEarly, timeout: 240000 }, async () => {
  seed(); const ctx = await newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
  try {
    const { A, R } = await start(ctx); await holdOpen(A);
    await A.stroke(at(A, R, 0.2, 0.7), at(A, R, 0.6, 0.72));
    assert.ok(await pendingWait(A.page, 2000) > 0, 'at the lift, before d1 is live, the stroke is on this device (pending adds)');
    assert.equal(await A.frame.evaluate(() => curId), 'd0', 'control: d1 was not live yet');
    await A.frame.waitForFunction(() => curId === 'd1', null, { timeout: WAIT_MS }); await A.quiet();
    const got = await diskWait(A.page, (d) => d[1][0].length === 4, 'the stroke reaches d1#1');
    assert.deepEqual(counts(got), [[3], [4, 3], [3, 3, 3]], 'one new stroke, on d1#1 only');
    newOn(got, R, [0.2, 0.7], [0.6, 0.72], 'd1#1');
    assert.equal(await A.frame.evaluate(() => pad.inkBoxes().strokes.length), 4, 'd1 live shows it, once');
    await A.page.waitForTimeout(1500); assert.deepEqual(counts(ids.map(disk)), [[3], [4, 3], [3, 3, 3]], 'still once (the pad\'s save and the pending add are one stroke)');
    assert.deepEqual(A.errs, [], 'no page error');
  } finally { await ctx.close(); }
});

test(`${ENGINE} two fast strokes before the day is live are both kept, in order`, { skip: skip || tooEarly, timeout: 240000 }, async () => {
  seed(); const ctx = await newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
  try {
    const { A, R } = await start(ctx); await holdOpen(A);
    await A.stroke(at(A, R, 0.2, 0.6), at(A, R, 0.5, 0.6));
    await A.stroke(at(A, R, 0.2, 0.8), at(A, R, 0.5, 0.8));
    assert.equal(await A.frame.evaluate(() => curId), 'd0', 'control: both strokes were made before d1 was live');
    await A.frame.waitForFunction(() => curId === 'd1', null, { timeout: WAIT_MS }); await A.quiet();
    const got = await diskWait(A.page, (d) => d[1][0].length === 5, 'both strokes reach d1#1');
    assert.deepEqual(counts(got), [[3], [5, 3], [3, 3, 3]], 'two new strokes, on d1#1 only');
    const k = R.h / R.w, ys = got[1][0].slice(3).map((s) => s.p[0][1]);
    assert.ok(Math.abs(ys[0] - 0.6 * k) <= TOL && Math.abs(ys[1] - 0.8 * k) <= TOL, `in the order drawn (${ys})`);
    assert.deepEqual(A.errs, [], 'no page error');
  } finally { await ctx.close(); }
});

test(`${ENGINE} a next day saved before page ids: the stroke goes on its first page (in memory, by place), no new page, nothing held`, { skip: skip || tooEarly, timeout: 240000 }, async () => {
  // An older entry: its pages carry no id. The picture's copy and the open each give such a page a fresh random id, so an
  // id taken from the picture matched no page and the node made a NEW page for the held stroke (review 2026-12-18).
  seed(); const f = path.join(notesDir(), 'entry-d1.json'), old = readNoteJson(f);
  for (const pg of old.pages) delete pg.id;
  fs.writeFileSync(f, JSON.stringify(old));
  const ctx = await newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
  try {
    const { A, R } = await start(ctx); await holdOpen(A);
    await A.frame.evaluate(() => { const w = window.__said = [];   // every word shown (the flash element is made at its first word)
      new MutationObserver(() => { const f = document.querySelector('.pan-flash'); if (f && f.textContent && w[w.length - 1] !== f.textContent) w.push(f.textContent); })
        .observe(document.body, { childList: true, characterData: true, subtree: true }); });
    await A.stroke(at(A, R, 0.2, 0.7), at(A, R, 0.6, 0.72));
    assert.equal(await pendingWait(A.page, 1500), 0, 'no page id the node holds: nothing is held on the device for it');
    await A.frame.waitForFunction(() => curId === 'd1', null, { timeout: WAIT_MS }); await A.quiet();
    const got = await diskWait(A.page, (d) => d[1][0].length === 4, 'the stroke reaches d1#1');
    await A.page.waitForTimeout(7000);   // the shell's sync (sync_ms 5 s) has run: a held add would have made its page by now
    assert.deepEqual(counts(ids.map(disk)), [[3], [4, 3], [3, 3, 3]], 'one new stroke, on d1#1; d1 keeps two pages');
    newOn(got, R, [0.2, 0.7], [0.6, 0.72], 'd1#1 (no stored page id)');
    const said = await A.frame.evaluate(() => window.__said.join(' | '));
    assert.ok(!/那一天还没有打开|这一笔没有记下/.test(said), `no "kept for later" or "not kept" word: the stroke is on the page (${said})`);
    assert.deepEqual(A.errs, [], 'no page error');
  } finally { await ctx.close(); }
});

test(`${ENGINE} a reload right after the lift (the day not yet live) loses nothing; it is on that day's file once`, { skip: skip || tooEarly, timeout: 240000 }, async () => {
  seed(); const ctx = await newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
  try {
    const { A, R } = await start(ctx); await holdOpen(A);
    await A.stroke(at(A, R, 0.3, 0.6), at(A, R, 0.6, 0.62));
    await pendingWait(A.page, 1000);   // the device's store took it (a few ms); a build without it reloads after 1 s
    await A.page.reload();
    await openJournal(A.page);
    const got = await diskWait(A.page, (d) => d[1][0].length === 4, 'the stroke reaches d1#1 after the reload');
    assert.deepEqual(counts(got), [[3], [4, 3], [3, 3, 3]], 'once, on d1#1 only');
    newOn(got, R, [0.3, 0.6], [0.6, 0.62], 'after the reload');
  } finally { await ctx.close(); }
});

test(`${ENGINE} offline: a stroke whose tab closes before the day opened reaches that day once back online`, { skip: skip || tooEarly, timeout: 240000 }, async () => {
  // No service worker here: in Playwright's WebKit, after setOffline(false) the worker still answered the reopened tab's
  // app page with 503 and the Journal never loaded (test machine, 2026-12-18; docs/TODO.md). This case is about the
  // device's pending adds and their sync, which do not go through the worker.
  seed(); const ctx = await newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true, serviceWorkers: 'block' });
  try {
    const { A, R } = await start(ctx); await holdOpen(A);
    await ctx.setOffline(true);
    await A.stroke(at(A, R, 0.25, 0.55), at(A, R, 0.55, 0.57));
    await pendingWait(A.page, 1000);
    await A.page.close();
    await new Promise((r) => setTimeout(r, 300)); assert.deepEqual(counts(ids.map(disk)), BASE, 'control: offline, nothing reached the node');
    await ctx.setOffline(false);
    const p2 = await ctx.newPage(); await openJournal(p2);   // the same device (its store), online: its pending adds sync
    const got = await diskWait(p2, (d) => d[1][0].length === 4, 'the stroke reaches d1#1 once online');
    assert.deepEqual(counts(got), [[3], [4, 3], [3, 3, 3]], 'once, on d1#1 only');
    newOn(got, R, [0.25, 0.55], [0.55, 0.57], 'offline');
  } finally { await ctx.close(); }
});

test(`${ENGINE} a stroke from the picture onto the live page stays one stroke on the next day; nothing is drawn on the day left`, { skip: skip || tooEarly, timeout: 240000 }, async () => {
  seed(); const ctx = await newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
  try {
    const { A, R, L } = await start(ctx); await holdOpen(A);
    const to = at(A, L, 0.5, 0.75);
    await A.stroke(at(A, R, 0.3, 0.7), to);
    assert.ok(await pendingWait(A.page, 2000) > 0, 'at the lift, before d1 is live, the stroke is on this device (pending adds)');
    await A.frame.waitForFunction(() => curId === 'd1', null, { timeout: WAIT_MS }); await A.quiet();
    const got = await diskWait(A.page, (d) => d[1][0].length === 4, 'the stroke reaches d1#1');
    assert.deepEqual(counts(got), [[3], [4, 3], [3, 3, 3]], 'one stroke, on d1#1 only; none on d0');
    const s = got[1][0][3], last = s.p[s.p.length - 1], gap = (R.x - L.x) / R.w;   // d0's point in d1's page units: (screen - R.x) / R.w
    assert.ok(Math.abs(last[0] - (0.5 - gap)) <= TOL, `it ends past the left edge, under the lift (${last[0]} vs ${0.5 - gap})`);
  } finally { await ctx.close(); }
});

test(`${ENGINE} the next day deleted elsewhere: nothing comes back to it, the day left is unchanged, the reader is told`, { skip: skip || tooEarly, timeout: 240000 }, async () => {
  seed(); const ctx = await newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
  try {
    const { A, R } = await start(ctx);
    // Another device deletes d1: its file becomes the app's tombstone and the index loses its row (this device's list,
    // and its read-ahead picture, are still the old ones).
    const d = notesDir();
    fs.writeFileSync(path.join(d, 'entry-d1.json'), JSON.stringify({ v: 1, deleted: true }));
    const idx = readNoteJson(path.join(d, 'journal.json')); idx.entries = idx.entries.filter((e) => e.id !== 'd1');
    fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify(idx));
    await A.stroke(at(A, R, 0.2, 0.7), at(A, R, 0.6, 0.72));
    await A.frame.waitForFunction(() => /那一天/.test((document.querySelector('.pan-flash.on') || {}).textContent || ''), null, { timeout: 30000, polling: 100 });
    const said = await flashText(A.frame);
    assert.match(said, /那一天.*删除.*· .*deleted/, `a true bilingual word (${said})`);
    await A.page.waitForTimeout(7000);   // the shell's sync (sync_ms 5 s) has run
    assert.deepEqual(readNoteJson(path.join(d, 'entry-d1.json')), { v: 1, deleted: true }, 'd1 stays deleted: no stroke brings it back');
    assert.deepEqual(counts([disk('d0')]), [[3]], 'd0 unchanged');
    assert.equal(await A.page.evaluate(() => PALocalSave.pending()), 0, 'the pending add was dropped (the day was deleted on purpose)');
  } finally { await ctx.close(); }
});
