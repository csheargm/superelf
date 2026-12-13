// 页码随滚动实时更新 · Scroll view: the page count names the page in the middle of the view AS IT SCROLLS, every page
// in order, on any day (owner iPhone Simulator 2026-12-13: it changed only at each settle, so it seemed to skip every
// other page). Throwaway root (helpers-note-link), never the live node. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

const Y = new Date().getFullYear(), at = (m, d) => new Date(Y, m - 1, d, 8).getTime();
const tooEarly = Date.now() < at(1, 7) ? 'needs six earlier days in this year (runs from Jan 7)' : false;
const NOTES = [1, 2, 3, 4, 5, 6].map((d) => ({ id: 'cnt' + d, created: at(1, d), updated: at(1, d) + 1,
  pages: [{ id: 'cp' + d, strokes: [], images: [], pageHtml: `<div>DAY${d}-TEXT</div>` }] }));
const STEP_PX = 12;   // per frame: a slow scroll, well under a page per second at 60 Hz

before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '' })) })); });
after(teardown);

test('phone: scrolling slowly through six pages, the count shows every page number in order, live', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 }); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame: no storage */ } });
  const f = await openJournal(p);
  await f.waitForFunction(() => document.querySelector('.pans-col') && /DAY6-TEXT/.test(document.querySelector('.pan-textlayer').textContent) && document.querySelector('.pnb-count'), null, { timeout: 15000 });
  // Every count the reader sees, recorded per frame while the view scrolls up from day 6 to day 1 without stopping.
  const seen = await f.evaluate((step) => new Promise((res) => { const st = document.querySelector('.pan-stage'), cnt = document.querySelector('.pnb-count'), out = [];
    const tick = () => { const n = parseInt(cnt.textContent, 10); if (out[out.length - 1] !== n) out.push(n);
      if (st.scrollTop <= 0) { res(out); return; } st.scrollTop -= step; requestAnimationFrame(tick); };
    requestAnimationFrame(tick); }), STEP_PX);
  assert.deepEqual(seen, [6, 5, 4, 3, 2, 1], `the count named each page in order as it passed (saw ${seen.join(' ')})`);
  await ctx.close();
});
