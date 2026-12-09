// 上下滚动 · Scroll view on a PHONE (ADR 0054; GPT post-release review v5.55.0): a phone fits a page with ink to the whole
// 816px page and a text-only page wider, so the zoom changes when the live page changes. The reader must stay on the page
// they scrolled to: no skipped page, no day opened by itself. Throwaway root (helpers-note-link), never the live node.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

const Y = new Date().getFullYear(), at = (y, m, d, h) => new Date(y, m - 1, d, h).getTime();
const tooEarly = Date.now() < at(Y, 1, 3, 0) ? 'needs two earlier days in this year (runs from Jan 3)' : false;
const ink = [{ t: 'pen', c: '#000', w: 0.004, p: [[0.1, 0.1, 0.5], [0.5, 0.2, 0.5], [0.9, 0.3, 0.5]] }];
const NOTES = [
  { id: 'p1note', created: at(Y, 1, 1, 8), updated: at(Y, 1, 1, 9), pages: [{ id: 'x1', strokes: [], images: [], pageHtml: '<div>ONE-A</div>' }] },
  { id: 'p2note', created: at(Y, 1, 2, 8), updated: at(Y, 1, 2, 9), pages: [
    { id: 'y1', strokes: [], images: [], pageHtml: '<div>TWO-TEXT</div>' },
    { id: 'y2', strokes: ink, images: [], pageHtml: '<div>TWO-INK</div>' },
    { id: 'y3', strokes: [], images: [], pageHtml: '<div>TWO-LAST</div>' }] },
];
before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '' })) })); });
after(teardown);

const liveText = (f) => f.evaluate(() => document.querySelector('.pan-textlayer').textContent);
async function toMiddle(f, sel) {
  await f.evaluate((s) => { const st = document.querySelector('.pan-stage'), el = document.querySelector(s);
    const r = el.getBoundingClientRect(), sr = st.getBoundingClientRect(); st.scrollTop += (r.top + r.height / 2) - (sr.top + sr.height / 2); }, sel);
}

test('phone: a page with ink and a text page change the zoom; the view stays on the page scrolled to', { skip: skip || tooEarly, timeout: 180000 }, async () => {
  const ctx = await newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame: no storage */ } });
  const f = await openJournal(p);
  await f.waitForFunction(() => document.querySelector('.pans-col') && /TWO-LAST/.test(document.querySelector('.pan-textlayer').textContent), null, { timeout: 15000 });
  const k0 = await f.evaluate(() => getComputedStyle(document.querySelector('.pans-col')).zoom);
  await toMiddle(f, 'canvas.pans-pg[data-kind=page][data-i="1"]');
  await f.waitForFunction(() => /TWO-INK/.test(document.querySelector('.pan-textlayer').textContent), null, { timeout: 10000 });
  const k1 = await f.evaluate(() => getComputedStyle(document.querySelector('.pans-col')).zoom);
  assert.notEqual(k1, k0, `CONTROL (R14): the ink page really has another zoom on a phone (${k0} → ${k1})`);
  await p.waitForTimeout(1500);   // several follow() settles
  assert.match(await liveText(f), /TWO-INK/, 'still the ink page: no page skipped, no day opened');
  assert.equal(await f.evaluate(() => document.querySelector('.pan-lbl').textContent), '2 / 3');
  assert.ok(await f.evaluate(() => { const st = document.querySelector('.pan-stage').getBoundingClientRect(), li = document.querySelector('.pan-pageInner').getBoundingClientRect(), mid = st.top + st.height / 2;
    return li.top <= mid && li.bottom >= mid; }), 'the live page is under the middle of the view');
  await ctx.close();
});
