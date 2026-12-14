// 笔迹保真 · Stroke fidelity, the user's flow: quick Chinese handwriting on the Journal page and on Bible verses (owner
// iPad + Apple Pencil, 2026-12-13: "handwriting sometimes loses small pieces"). In a REAL browser on throwaway roots
// (never the live node, empty data), each surface takes ~300 quick short pen strokes shaped like Chinese characters
// (test/helpers-pen-replay.mjs chineseScript: dots, coinciding-sample dots, 2-point ticks, short strokes, flicks whose
// lift lies past the last move, a stray hover sample inside some contacts) while a resting touch (a palm) stays on the
// glass. Then: strokes stored == strokes sent, every sent point stored, ink at every sent point; and the same after a
// reload and after a page turn and back (the Journal: + a page, then back; the Bible: the next chapter, then back).
// Run it in BOTH engines: PA_E2E_ENGINE=webkit (iPad Safari's) and the default Chromium. Red on main 567cce38 in both.
// What it cannot prove (R14): real Apple Pencil timing and the samples iPadOS really sends; the shapes are synthetic. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skip, setup, teardown, newContext, openJournal, drawMode, pageCmd } from './helpers-note-link.mjs';
import { installPen, chineseScript, journalSettled, compareStrokes, pairByFirst, startBible, openBible, HOVER_ID } from './helpers-pen-replay.mjs';

const N = 300;
const SCRIPT = chineseScript({ n: N });
const IPAD = { viewport: { width: 1024, height: 1366 }, deviceScaleFactor: 2, hasTouch: true };
const PALM = { pt: 'touch', id: 50, w: 120, h: 120 };   // a resting hand: PALM_CONTACT_PX is far below 120
let bib;
before(async () => { if (skip) return; await setup({ from: 'workspace/apps/notes' }); bib = await startBible(); });
after(async () => { await teardown(); if (bib) await bib.stop(); });

// The facts one check compares, zero when nothing was lost. `first` names the first loss, for the failure message.
// stored: every stored stroke; aligned: the stored stroke paired with each sent one (pairByFirst), [] when none.
function verdict(sent, stored, aligned, near, pixMiss) {
  const c = compareStrokes(sent, aligned, near);
  return { facts: { strokesSent: c.sent, strokesStored: stored.length, strokesShort: c.short, pointsMissing: c.missingPoints, pointsWithoutInk: pixMiss.length },
    first: JSON.stringify({ stroke: c.firstBad, noInk: pixMiss.slice(0, 3) }) };
}
const whole = (sentN) => ({ strokesSent: sentN, strokesStored: sentN, strokesShort: 0, pointsMissing: 0, pointsWithoutInk: 0 });

// ── The Journal page ────────────────────────────────────────────────────────────────────────────
const JNEAR = 0.0015;   // page fractions: ~1.2 CSS px on an 816 px page; points are stored to 0.0001
const jnear = (a, b) => Math.abs(a[0] - b[0]) < JNEAR && Math.abs(a[1] - b[1]) < JNEAR;
// 50 characters, 10 to a row, each a 75 x 95 px cell; sent points come back as page fractions (the stored unit).
const journalReplay = (frame, script) => frame.evaluate(async ([list, PALM, HOVER]) => {
  const ink = document.querySelector('.pan-ink'), R = ink.getBoundingClientRect(), sent = [];
  const toLocal = (x, y) => [(x - R.left) / R.width, (y - R.top) / R.width];
  const px = R.left + R.width * 0.85, py = Math.min(R.bottom, innerHeight) - 150;
  __pen.send('pointerdown', px, py, PALM);
  for (const [k, s] of list.entries()) {
    const bx = R.left + 60 + (s.char % 10) * 75, by = R.top + 150 + Math.floor(s.char / 10) * 95;
    sent.push(await __pen.stroke({ ...s, id: 1000 + k, hoverId: HOVER, pts: s.rel.map(([x, y]) => [bx + x, by + y]), up: s.up && [bx + s.up[0], by + s.up[1]] }, toLocal));
    await __pen.sleep(s.gap);
  }
  __pen.send('pointerup', px, py, PALM);
  return sent;
}, [script, PALM, HOVER_ID]);
const journalPix = (frame, sent) => frame.evaluate((list) => { const ink = document.querySelector('.pan-ink');
  return list.flatMap((s, i) => s.filter(([u, v]) => !__pen.inked(ink, u * ink.width, v * ink.width)).map((pt) => ({ i, pt }))); }, sent);

test('Journal: 300 quick Chinese-shaped strokes are stored and drawn whole, after a reload and after a page turn and back', { skip, timeout: 420000 }, async () => {
  const ctx = await newContext(IPAD);
  try {
    const p = await ctx.newPage();
    let frame = await openJournal(p);
    await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));
    await drawMode(frame); await installPen(frame); await p.waitForTimeout(300);
    const sent = await journalReplay(frame, SCRIPT);
    await p.waitForTimeout(200);
    const check = async (when) => { const got = await journalSettled(frame), v = verdict(sent, got, pairByFirst(sent, got, jnear), jnear, await journalPix(frame, sent));
      assert.deepEqual(v.facts, whole(N), `${when}: nothing lost; first loss ${v.first}`); };
    await check('as written');
    frame = await openJournal(p); await installPen(frame); await p.waitForTimeout(500);
    await check('after a reload');
    const onPage = (want) => frame.waitForFunction((w) => document.querySelector('.pan-lbl').dataset.page === w, want, { timeout: 10000 })
      .catch(async () => assert.fail(`the page counter reads ${await frame.evaluate(() => document.querySelector('.pan-lbl').dataset.page)}, not ${want}`));
    await pageCmd(frame, 'add'); await onPage('2 / 2');
    await p.waitForTimeout(800);                                          // its turn settles (FLIP_MS + 40): a press before is ignored, as a user's
    await pageCmd(frame, 'prev'); await onPage('1 / 2');
    await p.waitForTimeout(800);                                          // the turn's settle (FLIP_MS + 40) and its redraw
    await check('after a page turn and back');
  } finally { await ctx.close(); }
});

// ── Bible verse ink ─────────────────────────────────────────────────────────────────────────────
// Verse ink stores each stroke as its own group, its points in px from the group's box (the stroke's own top-left), and
// draws the group where its words are now (at.ox, at.oy, scale at.s). So a point is compared in the group's frame, and
// its ink is looked for where the group is drawn.
const VNEAR = 0.6;      // CSS px; points are stored to 0.01 px
const vnear = (a, b) => Math.abs(a[0] - b[0]) < VNEAR && Math.abs(a[1] - b[1]) < VNEAR;
const boxed = (s) => { const l = Math.min(...s.map((q) => q[0])), t = Math.min(...s.map((q) => q[1])); return s.map(([x, y]) => [x - l, y - t]); };
// 50 characters over the Chinese lines of verses 3..27 of John 3, two to a line; sent points in the list's content px.
const verseReplay = (frame, script) => frame.evaluate(async ([list, PALM, HOVER]) => {
  INK.clear();
  const c = document.getElementById('verses'), vs = document.querySelectorAll('#verses .verse'), sent = [];
  const toLocal = (x, y) => { const cr = c.getBoundingClientRect(); return [x - cr.left - c.clientLeft + c.scrollLeft, y - cr.top - c.clientTop + c.scrollTop]; };
  let palm = null;
  for (const [k, s] of list.entries()) {
    const el = vs[2 + (s.char % 25)].querySelector('.vzh');
    if (k % 6 === 0) { el.scrollIntoView({ block: 'center' }); await __pen.sleep(30); }
    if (!palm) { const cr = c.getBoundingClientRect(); palm = [cr.left + cr.width * 0.85, Math.min(cr.bottom, innerHeight) - 150]; __pen.send('pointerdown', ...palm, PALM); }
    const r = el.getBoundingClientRect(), bx = r.left + 20 + Math.floor(s.char / 25) * 120, by = r.top + 2;
    sent.push(await __pen.stroke({ ...s, id: 1000 + k, hoverId: HOVER, pts: s.rel.map(([x, y]) => [bx + x, by + y]), up: s.up && [bx + s.up[0], by + s.up[1]] }, toLocal));
    await __pen.sleep(s.gap);
  }
  __pen.send('pointerup', ...palm, PALM);
  return sent;
}, [script, PALM, HOVER_ID]);
// Every stored stroke: its points in its group's frame (rel) and where they are drawn (abs, content px), plus the stored
// points with no ink where they are drawn. A reload lists groups by verse, not in writing order, so stored strokes are
// paired with sent ones by where their first point is drawn (PAIR_PX, pairByFirst), never by index.
const verseRead = (frame) => frame.evaluate(() => {
  const cv = INK.canvas, f = cv.width / parseFloat(cv.style.width), placed = INK.placements(), groups = [], noInk = [];
  placed.forEach(({ g, at }, i) => { const p = g.strokes[0].p, a = at || { ox: NaN, oy: NaN, s: 1 };
    groups.push({ rel: p.map((q) => [q[0], q[1]]), abs: p.map((q) => [a.ox + q[0] * a.s, a.oy + q[1] * a.s]) });
    if (!at) { noInk.push({ i, why: 'not placed' }); return; }
    for (const q of p) if (!__pen.inked(cv, (at.ox + q[0] * at.s) * f, (at.oy + q[1] * at.s) * f)) noInk.push({ i, pt: q }); });
  return { groups, noInk, strokes: placed.reduce((n, x) => n + x.g.strokes.length, 0) };
});
const PAIR_PX = 2;   // CSS px between a sent first point and where its stored stroke draws it; the layout is the same, so ~0
const pairNear = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < PAIR_PX;

test('Bible verse ink: 300 quick Chinese-shaped strokes are stored and drawn whole, after a reload and after a chapter turn and back', { skip, timeout: 420000 }, async () => {
  let o = await openBible(bib, await bib.browser.newContext(IPAD));
  try {
    const sentAbs = await verseReplay(o.frame, SCRIPT), sent = sentAbs.map(boxed);
    await o.frame.waitForFunction(() => [...inkSaves.values()].every((s) => !s.run), null, { timeout: 30000 });   // the chapter file is written
    const check = async (when) => { const r = await verseRead(o.frame);
      assert.equal(r.strokes, r.groups.length, `${when}: one stroke per group (as written)`);
      const v = verdict(sent, r.groups, pairByFirst(sentAbs, r.groups.map((g) => g.abs), pairNear, r.groups.map((g) => g.rel)), vnear, r.noInk);
      assert.deepEqual(v.facts, whole(N), `${when}: nothing lost; first loss ${v.first}`); };
    await check('as written');
    await o.ctx.close(); o = await openBible(bib, await bib.browser.newContext(IPAD));
    await o.frame.waitForFunction((n) => INK.groups().length === n, N, { timeout: 30000 }).catch(() => { /* asserted by check() */ });
    await check('after a reload');
    await o.frame.evaluate(() => stepChapter(1)); await o.frame.waitForFunction(() => chapter === 4 && !ANN_LOADING && document.querySelectorAll('.verse').length > 30, null, { timeout: 30000 });
    await o.frame.evaluate(() => stepChapter(-1)); await o.frame.waitForFunction(() => chapter === 3 && !ANN_LOADING && document.querySelectorAll('.verse').length > 30, null, { timeout: 30000 });
    await o.frame.waitForFunction((n) => INK.groups().length === n, N, { timeout: 30000 }).catch(() => { /* asserted by check() */ });
    await o.frame.waitForTimeout(300);
    await check('after a chapter turn and back');
  } finally { await o.ctx.close(); }
});
