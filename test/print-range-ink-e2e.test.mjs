// 按日期打印：每页都要有墨迹 · Date-range print: every printed sheet carries its OWN colour of ink. The sibling test's
// classifier gives a blank sheet the mark 'r' (ties sort stable), so it could pass with the early note's ink missing.
// Here a sheet with no matching pixels is 'none', and the red pages must each have real red ink.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

const midnight = (() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); })();
const pg = (id, c) => ({ id, strokes: [{ c, w: 0.02, p: [[0.1, 0.1, 0.5], [0.3, 0.1, 0.5]] }], pageHtml: '', images: [] });
const NOTES = [
  { id: 'late', created: midnight + 5 * 3600000, pages: [pg('l1', '#0000d0')] },
  { id: 'early', created: midnight + 60000, pages: [pg('e1', '#d00000'), pg('e2', '#d00000')] },
];
before(async () => {
  if (skip) return;
  await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ v: 2, id: n.id, template: 'plain', pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.created })) }));
});
after(teardown);

test('every printed sheet has ink of its note\'s colour (a blank sheet is "none", never red)', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 1280, height: 850 } }); const p = await ctx.newPage();
  const frame = await openJournal(p);
  await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));
  await p.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  await frame.locator('.panf-more').click();
  await frame.locator('.panf-menu [data-panf=print]').click();
  await frame.waitForFunction(() => document.querySelector('dialog.paprr') && document.querySelector('dialog.paprr').open);
  await frame.locator('.paprr-go').click();
  await p.waitForFunction(() => window.__printed > 0 || (document.getElementById('actConfirm') && document.getElementById('actConfirm').open), null, { timeout: 30000 });
  if (await p.evaluate(() => window.__printed === 0)) await p.locator('#acOk').click();
  await p.waitForFunction(() => window.__printed > 0 && document.documentElement.classList.contains('pa-printing'), null, { timeout: 10000 });
  const out = await p.evaluate(() => [...document.querySelectorAll('#printRoot img')].map((im) => {
    const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
    const g = c.getContext('2d'); g.drawImage(im, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data;
    const n = { r: 0, b: 0 };
    for (let o = 0; o < d.length; o += 4 * 13) { if (d[o] > 150 && d[o + 1] < 80 && d[o + 2] < 80) n.r++; else if (d[o + 2] > 150 && d[o] < 80 && d[o + 1] < 80) n.b++; }
    return { mark: n.r === 0 && n.b === 0 ? 'none' : n.r >= n.b ? 'r' : 'b', n };
  }));
  assert.deepEqual(out.map((s) => s.mark), ['r', 'r', 'b'], `each sheet has its own ink (${JSON.stringify(out)})`);
  await ctx.close();
});
