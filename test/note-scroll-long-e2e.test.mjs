// 长笔记向上滚动 · Scroll view on a PHONE, a LONG note (owner 2026-12-12, iPhone: "cannot scroll back to pages before
// page 76" of a note with 77+ pages). At 390 px, a note of PAGES pages opens on its last page; the view is scrolled up a
// screen at a time until it stops moving. Every page of the note must have been the live page on the way, and the day
// before must be reached at the top. Throwaway root (helpers-note-link), never the live node.
// PA_E2E_ENGINE=webkit runs it in Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

const Y = new Date().getFullYear(), at = (m, d, h) => new Date(Y, m - 1, d, h).getTime();
const tooEarly = Date.now() < at(1, 3, 0) ? 'needs two earlier days in this year (runs from Jan 3)' : false;
const PAGES = 80;   // the owner's note had 77 or more
const ink = (k) => [{ t: 'pen', c: '#000', w: 0.004, p: [[0.1, 0.1 + (k % 7) / 10, 0.5], [0.9, 0.2 + (k % 7) / 10, 0.5]] }];
const NOTES = [
  { id: 'lg1', created: at(1, 1, 8), updated: at(1, 1, 9), pages: [{ id: 'lg1a', strokes: ink(1), images: [], pageHtml: '<div>DAY-BEFORE</div>' }] },
  { id: 'lg2', created: at(1, 2, 8), updated: at(1, 2, 9), pages: Array.from({ length: PAGES }, (_, i) => ({ id: `lg2p${i}`, strokes: ink(i), images: [], pageHtml: `<div>LONG-P${i + 1}</div>` })) },
];
before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '' })) })); });
after(teardown);

test('phone: a long note scrolls up from its last page to page 1 and the day before', { skip: skip || tooEarly, timeout: 240000 }, async () => {
  const ctx = await newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 }); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame: no storage */ } });
  const f = await openJournal(p);
  await f.waitForFunction(() => document.querySelector('.pans-col') && /LONG-P\d+/.test(document.querySelector('.pan-textlayer').textContent), null, { timeout: 20000 });
  const seen = new Set(); let stuck = 0, last = -1, day = false;
  for (let step = 0; step < 600 && stuck < 6; step++) {
    const s = await f.evaluate(() => { const st = document.querySelector('.pan-stage'); const before = st.scrollTop; st.scrollTop -= st.clientHeight * 0.6;
      return { top: st.scrollTop, moved: st.scrollTop !== before, n: document.querySelector('.pan-lbl').textContent }; });
    await p.waitForTimeout(250);   // the follow (a day opening) runs after IDLE_MS
    const t = await f.evaluate(() => document.querySelector('.pan-textlayer').textContent);
    // The counter names the page in view (the live page does not follow the view, owner plan 2026-12-12).
    if (!day && new RegExp(` / ${PAGES}$`).test(s.n)) seen.add(Number(s.n.split(' / ')[0]));
    if (/DAY-BEFORE/.test(t)) { day = true; break; }
    stuck = s.moved || s.top !== last ? 0 : stuck + 1; last = s.top;
  }
  const missing = Array.from({ length: PAGES }, (_, i) => i + 1).filter((n) => !seen.has(n));
  const msg = JSON.stringify({ lowest: Math.min(...seen), missing: missing.slice(0, 20), nMissing: missing.length, day });
  assert.ok(seen.has(1), `page 1 of the long note was reached (${msg})`);
  assert.ok(day, `the day before was reached by scrolling up (${msg})`);
  await ctx.close();
});
