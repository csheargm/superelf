// The paper at every screen size · 每种屏幕尺寸的纸 (owner, 2026-12-09): the same notes on an iPad 11-inch and a 13-inch;
// on the 11-inch the Cream Letter paper stopped above the page bottom. A size matrix in a real browser on a throwaway
// root (PA_E2E_ENGINE=webkit is iPad Safari's engine): iPhone, iPad mini, iPad 11-inch (two heights), iPad 13-inch, each
// in portrait and landscape (spread on), with the floating panel and the old top-bar mode. Pins at every size:
//   - the paper colour and its lines reach the bottom of the page (live page, and the spread's partner page);
//   - one stroke sits at the same place relative to the page width at every size (ink scales, no drift);
//   - the year count and the floating panel do not cover the page's edge text (the first typed line).
// PAPER_SHOTS=<dir> saves one screenshot per size, paper-<w>x<h>.png, to look at.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, showTopBar } from './helpers-note-link.mjs';

const SIZES = [[390, 844], [744, 1133], [834, 1194], [834, 1210], [1032, 1376]];
const SHOTS = process.env.PAPER_SHOTS || '';
const STROKE = { x: 0.4, y: 0.5 };   // the seeded stroke's centre, in page-width units (PANote stores ink as fractions of W)
const INK_TOL = 0.01;                // 1% of the page width: a real drift (a scale or offset bug) is far larger; guessed
const pg = (i) => ({ id: `p${i}`, created: 1, updated: 1, images: [], pageHtml: i ? '' : '<div>EDGE-TOP words at the top of the page</div>',
  strokes: i ? [] : [{ t: 'pen', c: '#111111', w: 0.005, p: [...Array(9)].map((_, k) => [STROKE.x - 0.08 + k * 0.02, STROKE.y, 0.5]) }] });

before(async () => {
  if (skip) return;
  await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  const t = Date.now() - 86400000;
  fs.writeFileSync(path.join(d, 'entry-old.json'), JSON.stringify({ v: 2, id: 'old', created: t, updated: t, template: 'plain', bgColor: '#ffffff',
    stationery: { id: 'cream-letter', source: 'bundled' }, pages: [pg(0), pg(1)] }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [{ id: 'old', title: 'old', created: t, updated: t, preview: '', pc: 2 }] }));
});
after(teardown);

// One page canvas (live .pan-bg, or the spread's .pnsp-pic): its bottom band, and whether it reaches the page's bottom edge.
const paperBottom = (frame, sel) => frame.evaluate((s) => {
  const c = document.querySelector(s); if (!c || c.style.display === 'none' || !c.width) return null;
  const x = c.getContext('2d'), rows = Math.round(c.height * 0.12), d = x.getImageData(Math.round(c.width / 2), c.height - rows, 1, rows).data, px = [];
  for (let i = 0; i < d.length; i += 4) px.push([d[i], d[i + 1], d[i + 2], d[i + 3]]);
  const r = c.getBoundingClientRect(), page = s === '.pan-bg' ? document.querySelector('.pan-pageInner').getBoundingClientRect() : r;
  return { px, cssH: r.height, backH: c.height, cssW: r.width, gap: page.bottom - r.bottom };
}, sel);
const isWhite = (p) => p[0] >= 0xfd && p[1] >= 0xfd && p[2] >= 0xfd;
function assertPaper(b, what) {
  assert.ok(b, `${what}: the page canvas is there`);
  assert.ok(Math.abs(b.gap) <= 1, `${what}: the paper canvas reaches the page bottom (gap ${b.gap})`);
  assert.ok(b.backH >= b.cssH, `${what}: the canvas is drawn at full height (${b.backH} px for ${b.cssH} css)`);
  const body = b.px.slice(0, -2);   // the last device rows are anti-aliased
  assert.ok(body.every((q) => q[3] === 255), `${what}: every bottom row is painted`);
  const mid = body[Math.floor(body.length / 2)], last = body[body.length - 1];
  assert.ok(!isWhite(mid) && mid[2] < mid[0] - 8, `${what}: the cream sheet in the bottom band ${mid}`);
  assert.ok(!isWhite(last), `${what}: the design, not white ground, at the bottom row ${last}`);
  assert.ok(new Set(body.map((q) => q.join())).size > 1, `${what}: the design's lines cross the bottom band`);
}
// The seeded stroke's centre, measured from the ink canvas pixels, in page-width units.
const inkAt = (frame) => frame.evaluate(() => {
  const c = document.querySelector('.pan-ink'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0, sx = 0, sy = 0;
  for (let y = 0; y < c.height; y += 2) for (let x = 0; x < c.width; x += 2) { if (d[(y * c.width + x) * 4 + 3] > 128) { n++; sx += x; sy += y; } }
  return n ? { x: sx / n / c.width, y: sy / n / c.width, n } : null;
});
const box = (frame, sel) => frame.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect();
  return getComputedStyle(e).display === 'none' || !r.width ? null : { l: r.left, t: r.top, r: r.right, b: r.bottom }; }, sel);
const edgeText = (frame) => frame.evaluate(() => { const tl = document.querySelector('.pan-textlayer'), it = document.createTreeWalker(tl, NodeFilter.SHOW_TEXT);
  for (let n; (n = it.nextNode());) { if (!n.nodeValue.includes('EDGE-TOP')) continue; const g = document.createRange(); g.selectNodeContents(n);
    const r = g.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; } return null; });
const meets = (a, b) => a && b && a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;

async function check(w, h, topBar, inks) {
  const ctx = await newContext({ viewport: { width: w, height: h }, hasTouch: true, deviceScaleFactor: 2 }); const p = await ctx.newPage();
  const what = `${w}x${h}${topBar ? ' top bar' : ' floating'}`;
  try {
    const frame = await openJournal(p, { touch: true });
    await frame.evaluate(async () => { if (window.PATips) { await PATips.whenIdle(); if (PATips.current()) PATips.dismiss(); } });
    if (topBar) await showTopBar(frame);
    await frame.evaluate(() => pad.goPage(0)); await p.waitForTimeout(1200);
    assertPaper(await paperBottom(frame, '.pan-bg'), `${what} live page`);
    if (w > h && w >= 1000) assertPaper(await paperBottom(frame, '.pnsp-pic'), `${what} spread partner`);   // the spread shows from iPad landscape
    const ink = await inkAt(frame); assert.ok(ink, `${what}: the stroke is drawn`); inks.push([what, ink]);
    const text = await edgeText(frame); assert.ok(text, `${what}: the edge text is on the page`);
    for (const sel of ['.pnb-count', '.panf']) assert.ok(!meets(await box(frame, sel), text), `${what}: ${sel} does not cover the edge text`);
    if (SHOTS && !topBar) await p.screenshot({ path: path.join(SHOTS, `paper-${w}x${h}.png`) });
  } finally { await ctx.close(); }
}

for (const [a, b] of SIZES) {
  for (const [w, h] of [[a, b], [b, a]]) {
    test(`${w}x${h}: paper reaches the bottom, ink in place, nothing covers the edge text (floating, then top bar)`, { skip, timeout: 120000 }, async () => {
      const inks = [];
      await check(w, h, false, inks); await check(w, h, true, inks);
      all.push(...inks);
    });
  }
}
const all = [];
test('the same stroke sits at the same place relative to the page at every size', { skip }, () => {
  assert.ok(all.length >= SIZES.length * 4, `control: every size measured (${all.length})`);
  for (const [what, k] of all) {
    assert.ok(Math.abs(k.x - STROKE.x) <= INK_TOL && Math.abs(k.y - STROKE.y) <= INK_TOL, `${what}: the stroke at ${k.x.toFixed(3)},${k.y.toFixed(3)} (seeded ${STROKE.x},${STROKE.y})`);
  }
});
