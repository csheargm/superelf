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
// The copy on the node gets one more stroke, in red, after the note was shown: only a picture drawn again from the
// copy that was READ can show red. The kept picture has none (nightly review 2026-12-13: the kept ink alone passed).
const RED = { t: 'pen', c: '#e01010', w: 0.012, p: [[0.1, 0.45, 0.5], [0.5, 0.45, 0.5], [0.9, 0.45, 0.5]] };
const entryText = (n, more = []) => JSON.stringify({ pages: n.pages.map((pg, i) => (i ? pg : { ...pg, strokes: pg.strokes.concat(more) })), bgColor: PAPER, template: 'ruled' });
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), entryText(n));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '' })) }));
}
before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); seed(); });
after(teardown);

// The picture's pixels: how many are the paper's colour, and how many are the ink's blue.
const pixels = (f, sel) => f.evaluate((a) => { const cv = document.querySelector(a.sel); if (!cv || !cv.width || !cv.height) return { paper: 0, ink: 0, n: 0 };
  const d = cv.getContext('2d').getImageData(0, 0, cv.width, Math.min(cv.height, Math.round(cv.width * 0.5))).data; let paper = 0, inkN = 0, red = 0, n = 0;
  for (let i = 0; i < d.length; i += 16) { n++; const r = d[i], g = d[i + 1], b = d[i + 2];
    if (Math.abs(r - a.rgb[0]) < 6 && Math.abs(g - a.rgb[1]) < 6 && Math.abs(b - a.rgb[2]) < 6) paper++;
    if (b > 150 && r < 90) inkN++;
    if (r > 180 && g < 70 && b < 70) red++; }
  return { paper: paper / n, ink: inkN / n, red: red / n, n }; }, { sel, rgb: PAPER_RGB });

const inFrames = (p, fn) => Promise.all(p.frames().map((f) => f.evaluate(fn).catch(() => 0)));   // a frame mid-navigation answers nothing
test('scroll view: the note just left keeps its paper and ink while its copy is read, and shows the copy once read', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext(); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame: no storage */ } });
  // The slow read of note 3, held two ways, because the engines read by different roads: the context's route (it sees
  // the read in Chromium, not in WebKit) and the page's own fetch (WebKit; the init script runs in every frame, and
  // the flag and the count are set and read in every frame). `held` + __held count the reads that were really held.
  let hold = false, held = 0;
  await ctx.route(/entry-n3\.json/, async (r) => { if (hold) { held++; await new Promise((res) => setTimeout(res, HOLD_MS)); } await r.continue().catch(() => { /* the context closed during the hold */ }); });
  await p.addInitScript((ms) => { const f = window.fetch; window.__held = 0; window.fetch = async (u, o) => {
    if (window.__hold && String(u).includes('entry-n3.json')) { window.__held++; await new Promise((x) => setTimeout(x, ms)); } return f(u, o); }; }, HOLD_MS);
  const frame = await openJournal(p);
  await frame.waitForFunction(() => document.querySelector('.pans-col') && document.querySelector('.pan-textlayer').textContent.includes('N3-B'), null, { timeout: 15000 });
  await waitFor(async () => (await frame.evaluate(() => !!document.querySelector('canvas.pans-pg[data-kind=prev]'))), 'the note above is in the column', { timeoutMs: 10000 });
  // Note 3 is no longer among the kept copies (as when the cap of PANoteVisits pushed it out), and from now on it reads
  // slowly: its read-ahead lands well after the open of note 2. Since v5.60.0 the copy kept at its own open drew the
  // ink at once, so this test passed without ever showing the paper-only picture (nightly review 2026-12-11).
  await frame.evaluate(() => VISITS.drop('n3'));   // eslint-disable-line no-undef -- the Journal's own cache
  fs.writeFileSync(path.join(notesDir(), 'entry-n3.json'), entryText(NOTES[2], [RED]));   // what the read will bring: the same note with a red stroke
  hold = true; await inFrames(p, () => { window.__hold = true; });
  // The column may not have laid out note 2's last page yet (CI run 49245173206, chromium: the canvas was null here).
  await frame.waitForFunction(() => !!document.querySelector('canvas.pans-pg[data-d="-1"][data-i="1"]'), null, { timeout: 10000 });
  await frame.evaluate(() => { const st = document.querySelector('.pan-stage'), el = document.querySelector('canvas.pans-pg[data-d="-1"][data-i="1"]');   // note 2's last page: every page of a note stands in the column
    const r = el.getBoundingClientRect(), sr = st.getBoundingClientRect(); st.scrollTop += (r.top + r.height / 2) - (sr.top + sr.height / 2); });
  await frame.waitForFunction(() => document.querySelector('.pan-textlayer').textContent.includes('N2-B'), null, { timeout: 15000 });
  await frame.waitForFunction(() => !!document.querySelector('canvas.pans-pg[data-d="1"][data-i="0"]'), null, { timeout: 5000 });
  const first = await pixels(frame, 'canvas.pans-pg[data-d="1"][data-i="0"]');
  // v5.66.7: the note just left keeps the picture drawn while it was open (paint 'keep'), ink and all, until its copy
  // is back: no paper-only sheet for the length of the read (owner iPad video 2026-12-13: the page went blank at a settle).
  assert.ok(first.paper > 0.5, `the note below shows its paper at once, not a white sheet (${JSON.stringify(first)})`);
  assert.ok(first.ink > 0.002, `and its ink at once, kept from when it was open, while its copy is read (${JSON.stringify(first)})`);
  assert.equal(first.red, 0, `CONTROL (R14): the kept picture has no red stroke; only the copy being read has it (${JSON.stringify(first)})`);
  await waitFor(async () => (await inFrames(p, () => window.__held || 0)).reduce((a, b) => a + b, held) >= 1, 'CONTROL: the read of the note below was held', { timeoutMs: 10000 });   // the read-ahead starts once note 2 is open
  // No scroll from here on: the copy's arrival alone must draw the ink (bounded: the hold plus a margin).
  await waitFor(async () => (await pixels(frame, 'canvas.pans-pg[data-d="1"][data-i="0"]')).ink > 0.002, 'the note below shows its ink once read, with no scroll', { timeoutMs: HOLD_MS + 5000 });
  // The read copy really is painted over the kept picture: its red stroke shows, with no scroll (bounded like the ink).
  await waitFor(async () => (await pixels(frame, 'canvas.pans-pg[data-d="1"][data-i="0"]')).red > 0.002, 'the picture is drawn again from the copy that was read (its red stroke shows)', { timeoutMs: 2 * HOLD_MS + 5000 });
  const done = await pixels(frame, 'canvas.pans-pg[data-d="1"][data-i="0"]');
  assert.ok(done.paper > 0.5, `and keeps its paper (${JSON.stringify(done)})`);
  assert.ok(done.ink > 0.002, `and its blue ink (${JSON.stringify(done)})`);
  await ctx.close();
});
