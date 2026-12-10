// The paper fills the whole page · 纸铺满整页 (owner iPad portrait, 2026-12-09): lined cream paper ended with a ragged
// edge about an inch above the page bottom, white below. A live page is never shorter than the screen it is shown on,
// so it outgrows the 816x1056 design (more so since the header floats); Cream Letter was drawn once at 1056.
// Pins, in a real browser on a throwaway root: a note opened SHORT, then shown TALL, has its paper colour (and, for
// ruled paper, its lines) right down to the bottom of the background canvas. PA_E2E_ENGINE=webkit: iPad Safari's engine.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

before(async () => {
  if (skip) return;   // the live Journal source: the one that opts in to stationery
  await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  const t = Date.now() - 86400000, pg = { id: 'p0', created: t, updated: t, strokes: [], pageHtml: '<div>yesterday</div>', images: [] };
  fs.writeFileSync(path.join(d, 'entry-old.json'), JSON.stringify({ v: 2, id: 'old', created: t, updated: t, template: 'ruled', bgColor: '#fbf5e6', pages: [pg] }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [{ id: 'old', title: 'old', created: t, updated: t, preview: '' }] }));
});
after(teardown);

// The bottom rows of the background canvas: is every row painted (no transparent/white band), and how many rows differ (lines)?
const bottom = (frame) => frame.evaluate(() => {
  const c = document.querySelector('.pan-bg'), x = c.getContext('2d'), rows = Math.round(c.height * 0.12);
  const d = x.getImageData(Math.round(c.width / 2), c.height - rows, 1, rows).data, px = [];
  for (let i = 0; i < d.length; i += 4) px.push([d[i], d[i + 1], d[i + 2], d[i + 3]]);
  return { px, h: c.height };
});
const ground = (p, c) => p[3] === 255 && Math.abs(p[0] - c[0]) <= 8 && Math.abs(p[1] - c[1]) <= 8 && Math.abs(p[2] - c[2]) <= 8;
const isWhite = (p) => p[0] >= 0xfd && p[1] >= 0xfd && p[2] >= 0xfd;

async function shortThenTall() {   // opened on a short screen first: the page height comes from the screen it was opened on
  const ctx = await newContext({ viewport: { width: 820, height: 640 }, hasTouch: true }); const p = await ctx.newPage();
  return { ctx, p, frame: await openJournal(p) };
}

test('ruled cream, opened short then shown tall: cream and lines reach the bottom', { skip, timeout: 120000 }, async () => {
  const { ctx, p, frame } = await shortThenTall();
  const h0 = (await bottom(frame)).h;
  await p.setViewportSize({ width: 820, height: 1180 }); await p.waitForTimeout(900);
  const b = await bottom(frame);
  assert.ok(b.h > h0, `control: the page grew (${h0} -> ${b.h})`);
  const CREAM = [0xfb, 0xf5, 0xe6];
  assert.ok(b.px.slice(0, -2).every((q) => q[3] === 255 && !isWhite(q)), 'no unpainted or white band at the bottom');   // the last device row is anti-aliased
  assert.ok(ground(b.px[b.px.length - 3], CREAM), `cream at the very bottom ${b.px[b.px.length - 3]}`);
  assert.ok(b.px.some((q) => !ground(q, CREAM)), 'a rule line crosses the bottom band');
  await ctx.close();
});

test('Cream Letter stationery, shown tall: the design reaches the bottom (no white band)', { skip, timeout: 120000 }, async () => {
  const f = path.join(notesDir(), 'entry-old.json'), nb = JSON.parse(fs.readFileSync(f, 'utf8'));
  fs.writeFileSync(f, JSON.stringify({ ...nb, template: 'plain', bgColor: '#ffffff', stationery: { id: 'cream-letter', source: 'bundled' } }));
  const { ctx, p, frame } = await shortThenTall();
  await p.setViewportSize({ width: 820, height: 1180 }); await p.waitForTimeout(1500);
  assert.ok(await frame.evaluate(() => !!window.PAStationery), 'control: the Journal carries stationery');
  const b = await bottom(frame);
  const last = b.px[b.px.length - 3], mid = b.px[Math.floor(b.px.length / 2)];
  assert.ok(b.px.slice(0, -2).every((q) => q[3] === 255), 'every bottom row is painted');
  assert.ok(!isWhite(mid) && mid[2] < mid[0] - 8, `the cream sheet, not bare ground, in the bottom band ${mid}`);
  assert.ok(!isWhite(last), `the design (its own #fbfaf7 margin), not the white ground, at the bottom row ${last}`);
  await ctx.close();
});
