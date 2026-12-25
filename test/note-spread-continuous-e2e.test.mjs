// 连续的页 · Continuous pages (owner 2026-12-18; docs/adr/0066): in the landscape spread the Journal reads as ONE notebook
// irrespective of days. A day's first page takes the side its place in the notebook gives it, so the next day's page shown
// on the right STAYS on the right when it is opened (no jump, no slide), and a stroke that opened it is kept there.
// The generated days d0, d1, d2 of 1, 2 and 3 pages and the page helpers: test/helpers-spread-days.mjs.
// Results are read from the notes ON DISK. Engines: Chromium (default) and WebKit (PA_E2E_ENGINE=webkit). Throwaway root,
// generated data, never a live node.
// INVARIANTS: opening the next day from its page on the right (a pen stroke, a Text click) keeps that page's rect and side,
// with no slide; the stroke lands on that day's page where drawn, once, and nowhere else; the day before's page on the
// left opens the same way, mirrored; turning forward and back across the three days (‹ ›, swipes) shows each spread once,
// in notebook order, never a page twice and none skipped, with the counter naming the live day's pages; a press on the
// same day's right page still edits it on the first press.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { skip, setup, teardown, newContext, textMode } from './helpers-note-link.mjs';
import { ENGINE, tooEarly, ids, seed, disk, diskText, diskWait, open, near, WAIT_MS } from './helpers-spread-days.mjs';

before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);

test(`${ENGINE} the next day's page on the right stays there when a stroke opens it; the stroke is kept there; the day before's page opens in place too`, { skip: skip || tooEarly, timeout: 300000 }, async () => {
  seed(); const ctx = await newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
  try {
    const A = await open(ctx);
    await A.openDay('d0'); await A.tool('pen');
    const s0 = await A.shows(0, 1, 'd0 1 / 1', 'd0 open: d1\'s first page painted on its right');
    assert.equal(s0[1].what, 'pic', 'control: the right side is the next day\'s picture');
    const R = s0[1].r, L = s0[0].r;
    await A.watch();
    await A.stroke(A.toScreen(R, 0.2, 0.7), A.toScreen(R, 0.6, 0.72));
    await A.frame.waitForFunction(() => curId === 'd1', null, { timeout: WAIT_MS }); await A.quiet();
    const s1 = await A.shows(0, 1, 'd1 1 / 2', 'd1 open: the same spread, d1 live');
    assert.equal(await A.moved(), 0, 'no slide while d1 opened');
    assert.equal(s1[1].what, 'ink', 'd1\'s page is the live page now, on the RIGHT');
    near(s1[1].r, R, 'd1\'s live page has the rect its picture had'); near(s1[0].r, L, 'd0\'s page stays where it was, now a picture');
    assert.equal(await A.frame.evaluate(() => (document.querySelector('.pan-tool.on') || {}).dataset.tool), 'pen', 'the pen is kept');
    // The stroke: once, on d1's first page, where drawn (page units: x by width, y by width too); d0 and d1#2 untouched.
    const got = await diskWait(A.page, (d) => d[1][0].length === 4, 'the stroke reaches d1#1 on disk');
    assert.deepEqual(got.map((d) => d.map((p) => p.length)), [[3], [4, 3], [3, 3, 3]], 'one new stroke, on d1#1 only');
    const s = got[1][0][3], want = [0.2, 0.7 * R.h / R.w];
    assert.ok(Math.abs(s.p[0][0] - want[0]) < 0.01 && Math.abs(s.p[0][1] - want[1]) < 0.01, `it starts where it was drawn (${s.p[0]} vs ${want})`);
    assert.ok(s.p.length >= 5, 'the whole stroke, not a dot');
    // Mirrored: d0's page on the left (a picture now) opens d0 in place; in Text mode only the open, no caret, nothing written.
    const textWas = ids.map(diskText);   // every page's typed text before the Text click
    assert.ok(textWas.flat().length === 6 && textWas.flat().every((t) => typeof t === 'string' && t.includes('Day ')), 'CONTROL: each page has its seeded text on disk');
    await textMode(A.frame); await A.watch();
    await A.page.mouse.click(A.toScreen(L, 0.5, 0.8).x, A.toScreen(L, 0.5, 0.8).y);
    await A.frame.waitForFunction(() => curId === 'd0', null, { timeout: WAIT_MS }); await A.quiet();
    const s2 = await A.shows(0, 1, 'd0 1 / 1', 'd0 open again: the same spread');
    assert.equal(await A.moved(), 0, 'no slide while d0 opened'); assert.equal(s2[0].what, 'ink'); near(s2[0].r, L, 'd0\'s live page has the rect its picture had');
    await A.frame.evaluate(() => pad.flush()); await A.page.waitForTimeout(800);
    assert.deepEqual(ids.map(disk).map((d) => d.map((p) => p.length)), [[3], [4, 3], [3, 3, 3]], 'the Text click wrote nothing');
    // The strokes alone cannot show a text write (nightly review 2026-12-19): the typed text of every page is unchanged too.
    assert.deepEqual(ids.map(diskText), textWas, 'the Text click changed no typed text');
    assert.equal(await A.frame.evaluate(() => document.querySelector('.pan-textlayer').innerHTML), textWas[0][0], 'and the open page shows that same text (nothing typed, waiting unsaved)');
    assert.match(await A.frame.evaluate(() => PATips.registered().find((t) => t.id === 'note-spread-day-open').text), /文字模式.* · .*in Text mode/, 'the hint says it is for Text mode');
    assert.deepEqual(A.errs, [], 'no page error');
  } finally { await ctx.close(); }
});

test(`${ENGINE} turning across three days of 1, 2 and 3 pages shows each spread once, in order (‹ › and swipes); a same-day right page edits on the first press`, { skip: skip || tooEarly, timeout: 300000 }, async () => {
  seed(); const ctx = await newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
  try {
    const A = await open(ctx);
    await A.openDay('d0'); await A.tool('pen');
    const S1 = [0, 1], S2 = [2, 3], S3 = [4, 5];
    await A.shows(...S1, 'd0 1 / 1', 'start');
    await A.btn(1); await A.shows(...S2, 'd1 2 / 2', '› from (d0#1|d1#1): d1 opens in place, the turn goes on to (d1#2|d2#1)');
    await A.btn(1); await A.shows(...S3, 'd2 2–3 / 3', '› to (d2#2|d2#3)');
    await A.swipe(-1); await A.shows(...S2, 'd2 1 / 3', 'a swipe back to (d1#2|d2#1), d2 live on the right');
    await A.swipe(-1); await A.shows(...S1, 'd1 1 / 2', 'a swipe back to (d0#1|d1#1), d1 live on the right');
    await A.swipe(1); await A.shows(...S2, 'd1 2 / 2', 'a swipe forward to (d1#2|d2#1)');
    await A.swipe(1); await A.shows(...S3, 'd2 2–3 / 3', 'a swipe forward to (d2#2|d2#3)');
    await A.btn(-1); await A.shows(...S2, 'd2 1 / 3', '‹ to (d1#2|d2#1)');
    await A.btn(-1); await A.shows(...S1, 'd1 1 / 2', '‹ to (d0#1|d1#1)');
    // Same day: on (d2#2|d2#3) the right page is d2's own: the first stroke there draws there.
    await A.btn(1); await A.shows(...S2, 'd1 2 / 2', '› again'); await A.btn(1); const s = await A.shows(...S3, 'd2 2–3 / 3', 'back at the last spread');
    await A.stroke(A.toScreen(s[1].r, 0.2, 0.75), A.toScreen(s[1].r, 0.6, 0.77));
    await A.frame.evaluate(() => pad.flush());
    const got = await diskWait(A.page, (d) => d[2][2].length === 4, 'the stroke reaches d2#3');
    assert.deepEqual(got.map((d) => d.map((p) => p.length)), [[3], [3, 3], [3, 3, 4]], 'on d2#3 only, at the first press');
    assert.deepEqual(A.errs, [], 'no page error');
  } finally { await ctx.close(); }
});

test(`[webkit-ci] ${ENGINE} a spread shared by two days curls during the drag in either direction`, { skip: skip || tooEarly, timeout: 90000 }, async () => {
  seed([1, 1, 1, 1]);
  const ctx = await newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true, reducedMotion: 'no-preference' });
  try {
    const A = await open(ctx);
    await A.openDay('d0');
    await A.tool('pen');
    await A.shows(0, 1, 'd0 1 / 1', 'first spread');
    assert.ok(await A.swipe(1, true) > 0);
    await A.quiet();
    await A.shows(0, 1, 'd0 1 / 1', 'cancel keeps the starting spread');
    const forward = await A.swipe(1, false, true);
    await A.shows(2, 3, 'd2 1 / 1', 'one spread ahead');
    await A.openDay('d3');
    await A.shows(2, 3, 'd3 1 / 1', 'right page active');
    const backward = await A.swipe(-1, false, true);
    await A.shows(0, 1, 'd1 1 / 1', 'one spread back');
    assert.ok(forward.frames > 0 && backward.frames > 0);
    assert.deepEqual([forward.exposed, backward.exposed], [3, 0], 'the exposed canvas shows the destination ink before lift');
    assert.deepEqual(A.errs, []);
  } finally { await ctx.close(); }
});

test(`[webkit-ci] ${ENGINE} two-page entries expose the outer page of the adjacent date before lift`, { skip: skip || tooEarly, timeout: 90000 }, async () => {
  seed([2, 2]);
  const ctx = await newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true, reducedMotion: 'no-preference' });
  try {
    const A = await open(ctx);
    await A.openDay('d0');
    await A.tool('pen');
    await A.shows(0, 1, 'd0 1–2 / 2', 'first date');
    assert.equal((await A.swipe(1, false, true)).exposed, 3);
    await A.shows(2, 3, 'd1 1–2 / 2', 'second date');
    assert.equal((await A.swipe(-1, false, true)).exposed, 0);
    await A.shows(0, 1, 'd0 1–2 / 2', 'first date again');
    assert.deepEqual(A.errs, []);
  } finally { await ctx.close(); }
});
