// 上下滚动 · Scroll view: a neighbour note is NEVER a blank white sheet (owner iPad 2026-12-10, three notes on one day).
// After a scroll opens the note above, the note just left sits below as a picture. It is not in the read-ahead yet, so
// it used to be painted plain white, and its ink came only at the NEXT scroll. Here its read is held back 2.5 s (a slow
// iPad link) and the view is left alone: the picture must show the paper (colour + lines) at once, and the ink once the
// copy lands, with no scroll. PA_E2E_ENGINE=webkit runs it in Safari's engine.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';

const Y = new Date().getFullYear(), at = (h) => new Date(Y, 0, 1, h).getTime();
const tooEarly = Date.now() < at(12) ? 'needs three notes earlier on Jan 1 this year' : false;
const PAPER = '#f3e7c4', PAPER_RGB = [243, 231, 196];   // a cream paper: plain white is the bug
const HOLD_MS = 2500;                                     // the held read: longer than the scroll view's idle follow (120 ms)
const ink = [0.15, 0.25, 0.35].map((y) => ({ t: 'pen', c: '#1030c0', w: 0.012, p: [[0.1, y, 0.5], [0.5, y, 0.5], [0.9, y, 0.5]] }));
const page = (id, txt) => ({ id, strokes: ink, images: [], pageHtml: `<div>${txt}</div>` });
const NOTES = ['n1', 'n2', 'n3'].map((id, i) => ({ id, created: at(8 + i), updated: at(8 + i), pages: [page(id + 'a', id.toUpperCase() + '-A'), page(id + 'b', id.toUpperCase() + '-B')] }));
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages, bgColor: PAPER, template: 'ruled' }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '' })) }));
}
before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); seed(); });
after(teardown);

// The picture's pixels: how many are the paper's colour, and how many are the ink's blue.
const pixels = (f, sel) => f.evaluate((a) => { const cv = document.querySelector(a.sel); if (!cv || !cv.width || !cv.height) return { paper: 0, ink: 0, n: 0 };
  const d = cv.getContext('2d').getImageData(0, 0, cv.width, Math.min(cv.height, Math.round(cv.width * 0.5))).data; let paper = 0, inkN = 0, n = 0;
  for (let i = 0; i < d.length; i += 16) { n++; const r = d[i], g = d[i + 1], b = d[i + 2];
    if (Math.abs(r - a.rgb[0]) < 6 && Math.abs(g - a.rgb[1]) < 6 && Math.abs(b - a.rgb[2]) < 6) paper++;
    if (b > 150 && r < 90) inkN++; }
  return { paper: paper / n, ink: inkN / n, n }; }, { sel, rgb: PAPER_RGB });

test('scroll view: the note just left shows its paper at once and its ink when read, with no scroll', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext(); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame: no storage */ } });
  let hold = false;
  await ctx.route(/entry-n3\.json/, async (r) => { if (hold) await new Promise((res) => setTimeout(res, HOLD_MS)); await r.continue().catch(() => {}); });
  const frame = await openJournal(p);
  await frame.waitForFunction(() => document.querySelector('.pans-col') && document.querySelector('.pan-textlayer').textContent.includes('N3-B'), null, { timeout: 15000 });
  await waitFor(async () => (await frame.evaluate(() => !!document.querySelector('canvas.pans-pg[data-kind=prev]'))), 'the note above is in the column', { timeoutMs: 10000 });
  hold = true;   // from now on note 3 reads slowly: its read-ahead lands well after the open of note 2
  await frame.evaluate(() => { const st = document.querySelector('.pan-stage'), el = document.querySelector('canvas.pans-pg[data-kind=prev]');
    const r = el.getBoundingClientRect(), sr = st.getBoundingClientRect(); st.scrollTop += (r.top + r.height / 2) - (sr.top + sr.height / 2); });
  await frame.waitForFunction(() => document.querySelector('.pan-textlayer').textContent.includes('N2-B'), null, { timeout: 15000 });
  await frame.waitForFunction(() => !!document.querySelector('canvas.pans-pg[data-kind=next]'), null, { timeout: 5000 });
  const first = await pixels(frame, 'canvas.pans-pg[data-kind=next]');
  assert.ok(first.paper > 0.5, `the note below shows its paper at once, not a white sheet (${JSON.stringify(first)})`);
  // No scroll from here on: the copy's arrival alone must draw the ink (bounded: the hold plus a margin).
  await waitFor(async () => (await pixels(frame, 'canvas.pans-pg[data-kind=next]')).ink > 0.002, 'the note below shows its ink once read, with no scroll', { timeoutMs: HOLD_MS + 5000 });
  const done = await pixels(frame, 'canvas.pans-pg[data-kind=next]');
  assert.ok(done.paper > 0.5, `and keeps its paper (${JSON.stringify(done)})`);
  await ctx.close();
});
