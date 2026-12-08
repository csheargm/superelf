// 跨日翻页（邻日未预读）· A cross-date swipe whose destination day was NOT read ahead still follows the finger and
// slides (the sibling test waits 800 ms so the neighbour is always cached). Here the neighbour's file is held back
// by a route for 1.5 s and the turn starts at once. Throwaway root (helpers-note-link), never the live node.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

const Y = new Date().getFullYear(), at = (y, m, d, h) => new Date(y, m - 1, d, h).getTime();
const tooEarly = Date.now() < at(Y, 1, 3, 0) ? 'needs two earlier days in this year (runs from Jan 3)' : false;
const page = (id, txt) => ({ id, strokes: [], images: [], pageHtml: `<div>${txt}</div>` });
const NOTES = [
  { id: 'jan1note', created: at(Y, 1, 1, 8), pages: [page('p1', 'JAN-ONE-A'), page('p2', 'JAN-ONE-B')] },
  { id: 'jan2note', created: at(Y, 1, 2, 8), pages: [page('p3', 'JAN-TWO')] },
];
before(async () => {
  if (skip || tooEarly) return;
  await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.created, preview: '' })) }));
});
after(teardown);

test('a cross-date back turn to a day that was not read ahead still slides and lands', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext(); const p = await ctx.newPage();
  await ctx.route('**/*jan1note*', async (r) => { await new Promise((x) => setTimeout(x, 1500)); await r.continue().catch(() => {}); });
  await p.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); localStorage.setItem('pa_noflip', '0'); } catch { /* app frame */ } });
  const frame = await openJournal(p);
  await frame.waitForFunction(() => document.querySelector('.pan-textlayer').textContent.includes('JAN-TWO'), null, { timeout: 10000 });
  await frame.evaluate(() => document.querySelector('.pan-tool[data-tool=pen]').click());
  const mid = await frame.evaluate(() => {   // no wait: Jan 1 is not cached yet
    const c = document.querySelector('.pan-ink'), r = c.getBoundingClientRect(), y = r.top + r.height / 2, x0 = r.left + r.width * 0.2;
    const ev = (t, x) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 52, isPrimary: true, clientX: x, clientY: y });
    c.dispatchEvent(ev('pointerdown', x0)); for (const k of [0.25, 0.5, 0.75, 1]) c.dispatchEvent(ev('pointermove', x0 + r.width * 0.5 * k));
    window.__d = { c, ev, x: x0 + r.width * 0.5 };
    return document.querySelector('.pan-flip').style.display;
  });
  assert.equal(mid, 'block', 'mid-drag: the page is on the turn overlay even though the day is not read yet');
  await frame.evaluate(() => { const d = window.__d; d.c.dispatchEvent(d.ev('pointerup', d.x)); });
  await frame.waitForFunction(() => document.querySelector('.pan-textlayer').textContent.includes('JAN-ONE-B'), null, { timeout: 15000 });
  await frame.waitForFunction(() => document.querySelector('.pan-flip').style.display === 'none');
  assert.equal(await frame.evaluate(() => document.querySelector('.pan-pageInner').style.visibility), '', 'the page is shown again');
  await ctx.close();
});
