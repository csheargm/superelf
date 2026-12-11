// 上下留白相等 · Balanced ruled lines (owner photo, page 77 on a 13-inch iPad: the top margin was larger than the bottom).
// The gap above the first ruled line must equal the gap below the last one, within 1 css px, at every page height,
// for an EXISTING ruled note (nothing is stored: the lines are drawn from the page height). Measured from the live
// paper canvas's pixels in a real browser (PA_E2E_ENGINE=webkit is iPad Safari's engine).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

const SIZES = [[390, 844], [744, 1133], [834, 1194], [1032, 1376], [1376, 1032]];
const RULE_RGB = [0xe7, 0xe6, 0xe1];   // RULE_INK in web/note-ui.inline.html, on white paper
const pg = (i) => ({ id: `p${i}`, created: 1, updated: 1, images: [], pageHtml: '', strokes: [] });

before(async () => {
  if (skip) return;
  await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  const t = Date.now() - 86400000;
  fs.writeFileSync(path.join(d, 'entry-old.json'), JSON.stringify({ v: 2, id: 'old', created: t, updated: t, template: 'ruled', bgColor: '#ffffff', pages: [pg(0), pg(1)] }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [{ id: 'old', title: 'old', created: t, updated: t, preview: '', pc: 2 }] }));
});
after(teardown);

// The rows of the live paper canvas's middle column that carry the rule colour, in css px from the page top.
const ruleRows = (frame) => frame.evaluate((rgb) => {
  const c = document.querySelector('.pan-bg'), r = c.getBoundingClientRect(), k = c.height / r.height;
  const d = c.getContext('2d').getImageData(Math.round(c.width / 2), 0, 1, c.height).data, rows = [];
  for (let y = 0; y < c.height; y++) { const i = y * 4; if (Math.abs(d[i] - rgb[0]) < 8 && Math.abs(d[i + 1] - rgb[1]) < 8 && Math.abs(d[i + 2] - rgb[2]) < 8) rows.push(y / k); }
  return { rows, h: r.height };
}, RULE_RGB);

for (const [w, h] of SIZES) {
  test(`${w}x${h}: the gap above the first rule equals the gap below the last`, { skip, timeout: 120000 }, async () => {
    const ctx = await newContext({ viewport: { width: w, height: h }, hasTouch: true, deviceScaleFactor: 2 }); const p = await ctx.newPage();
    try {
      const frame = await openJournal(p, { touch: true });
      await frame.evaluate(() => pad.goPage(0)); await p.waitForTimeout(800);   // eslint-disable-line no-undef -- the Journal's pad
      const { rows, h: ph } = await ruleRows(frame);
      assert.ok(rows.length > 4, `${w}x${h}: the ruled lines are drawn (${rows.length} rule rows)`);
      // Each line's centre: the mean of its run of consecutive rule rows (a 1 px line spans ~2 device rows).
      const lines = []; for (const y of rows) { const l = lines[lines.length - 1]; if (l && y - l[l.length - 1] < 1.01) l.push(y); else lines.push([y]); }
      const mid = (l) => l.reduce((a, b) => a + b, 0) / l.length + 0.25;   // + half a device row: a row's sample sits at its top
      const top = mid(lines[0]), bottom = ph - mid(lines[lines.length - 1]);
      assert.ok(Math.abs(top - bottom) <= 1, `${w}x${h}: top gap ${top.toFixed(1)} vs bottom gap ${bottom.toFixed(1)} (page ${ph})`);
    } finally { await ctx.close(); }
  });
}
