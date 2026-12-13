// 上下滚动 · Scroll view rebuilt to scroll natively across days (docs/plans/journal-native-scroll.md), in a REAL browser:
// the owner's Journal (workspace/apps/notes) on a throwaway root (helpers-note-link: never the live node), three days
// seeded this year, two pages each (text + ink on page 1). The flow: open with the switch on, the three notes stand in one
// column, text and ink are drawn on each, far pictures are released, a pen on page 2 writes on page 2, a note above
// arriving does not move the view, and the column scrolls with the pen-free finger natively (touch-action). Frame times
// while flinging are measured and printed (PA_SCROLL_FRAMES=1). PA_E2E_ENGINE=webkit runs it in Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, drawMode } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';
import { readNoteJson } from '../lib/page-store.mjs';   // a note saved by pages reads as written (ADR 0056)

const Y = new Date().getFullYear(), at = (y, m, d, h) => new Date(y, m - 1, d, h).getTime();
const tooEarly = Date.now() < at(Y, 1, 4, 0) ? 'needs three earlier days in this year (runs from Jan 4)' : false;
const ink = [{ t: 'pen', c: '#000', w: 0.006, p: [[0.1, 0.12, 0.6], [0.5, 0.2, 0.6], [0.9, 0.3, 0.6]] }];
const day = (n) => ({ id: `day${n}`, created: at(Y, 1, n, 8), updated: at(Y, 1, n, 9),
  pages: [{ id: `p${n}a`, strokes: ink, images: [], pageHtml: `<div>DAY${n}-TEXT</div>` }, { id: `p${n}b`, strokes: [], images: [], pageHtml: `<div>DAY${n}-B</div>` }] });
const NOTES = [day(1), day(2), day(3)];
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '' })) }));
}
const onDiskNote = (id) => { try { return readNoteJson(path.join(notesDir(), `entry-${id}.json`)); } catch { return null; /* mid-write: the next poll reads it */ } };
before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); seed(); });
after(teardown);

const IPAD13 = { viewport: { width: 1032, height: 1376 } };   // iPad Air 13-inch portrait in CSS px: the largest page a user sees
const pic = (n, i) => `canvas.pans-pg[data-key="${NOTES[n - 1].created}:${i}"]`;   // day n's page i, wherever the open note is
// In ONE task: bring the picture to the middle, let the scroll's frame paint it, count dark pixels (all channels < 100) in
// two bands (page px): the typed text at the top, the ink below it. One task, so the settle (120 ms) cannot open that day first.
const drawn = (f, sel) => f.evaluate(async (s) => { const st = document.querySelector('.pan-stage'), el = document.querySelector(s);
  const r = el.getBoundingClientRect(), sr = st.getBoundingClientRect(); st.scrollTop += (r.top + r.height / 2) - (sr.top + sr.height / 2);
  for (let k = 0; k < 3; k++) await new Promise((res) => requestAnimationFrame(res));
  const c = document.querySelector(s); if (!c || !c.width) return null;
  const k = c.width / parseFloat(c.style.width), band = (a, b) => { const d = c.getContext('2d').getImageData(0, Math.round(a * k), c.width, Math.round((b - a) * k)).data;
    let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 100 && d[i + 1] < 100 && d[i + 2] < 100) n++; return n; };
  return { text: band(8, 88), ink: band(90, 250) }; }, sel);   // text band: line 1 is centred between rules 1 and 2 (owner 2026-12-12), lower than the old baseline-on-rule row
const liveTop = (f) => f.evaluate(() => document.querySelector('.pan-pageInner').getBoundingClientRect().top);

test('scroll view runs straight across three notes: text and ink on each, far pages released, pen lands on page 2, no jump', { skip: skip || tooEarly, timeout: 240000 }, async () => {
  const ctx = await newContext(IPAD13); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame: no storage */ } });
  const frame = await openJournal(p);
  await frame.waitForFunction(() => document.querySelector('.pan').classList.contains('pans-on') && document.querySelector('.pans-col'));
  // The open note is day 3 (the book's end); days 1 and 2 stand above it, every page, once read ahead.
  await waitFor(async () => frame.evaluate(() => ['-2', '-1'].every((d) => [...document.querySelectorAll(`canvas.pans-pg[data-d="${d}"]`)].filter((c) => c.dataset.ready === '1').length === 2)),
    'both earlier notes in the column, both pages each', { timeoutMs: 15000 });
  assert.match(await frame.evaluate(() => document.querySelector('.pan-textlayer').textContent), /DAY3-B/, 'opens on day 3, page 2');

  // A finger scrolls natively in Draw (touch-action pan-y, momentum by the browser); a pen down takes that away at once.
  await drawMode(frame); await frame.evaluate(() => document.querySelector('.pan-tool[data-tool="pen"]').click());
  assert.equal(await frame.evaluate(() => getComputedStyle(document.querySelector('.pan-stage')).touchAction), 'pan-y', 'native finger scroll');

  // Page 1 of the open note in the middle: the counter names it (a label; the live page stays where it was).
  await frame.evaluate((s) => { const st = document.querySelector('.pan-stage'), r = document.querySelector(s).getBoundingClientRect(), sr = st.getBoundingClientRect();
    st.scrollTop += (r.top + r.height / 2) - (sr.top + sr.height / 2); }, pic(3, 0));
  await frame.waitForFunction(() => document.querySelector('.pan-lbl').textContent === '1 / 2' && document.querySelector('canvas.pans-pg[data-d="0"][data-i="1"]'), null, { timeout: 10000 });
  await frame.evaluate(() => pad.goPage(0));   // page 1 live, so the press below is on a page that is not
  await p.waitForTimeout(400);   // its layout (brought to the top of the view) runs once the view is still
  // A pen on page 2 (a trusted press: the mouse) makes it live and the stroke lands on page 2.
  await frame.evaluate(() => { const st = document.querySelector('.pan-stage'), sr = st.getBoundingClientRect(), li = document.querySelector('canvas.pans-pg[data-d="0"][data-i="0"]').getBoundingClientRect();
    st.scrollTop += li.bottom - (sr.top + sr.height * 0.6); });   // page 1 ends at 60% of the view; page 2 below it
  await p.waitForTimeout(400);
  const box = await p.locator('#fr').boundingBox();
  const pt = await frame.evaluate(() => { const sr = document.querySelector('.pan-stage').getBoundingClientRect(), r = document.querySelector('canvas.pans-pg[data-d="0"][data-i="1"]').getBoundingClientRect();
    return { x: r.left + 120, y: sr.top + sr.height * 0.8 }; });
  await p.mouse.move(box.x + pt.x, box.y + pt.y); await p.mouse.down();
  for (const dx of [30, 60, 90]) await p.mouse.move(box.x + pt.x + dx, box.y + pt.y, { steps: 3 });
  await p.mouse.up();
  assert.equal(await frame.evaluate(() => document.querySelector('.pan-lbl').dataset.page), '2 / 2', 'page 2 became live');
  await waitFor(() => { const n = onDiskNote('day3'); return n && n.pages[1].strokes.length === 1; }, 'the stroke saved to day 3 page 2', { timeoutMs: 10000 });
  assert.equal(onDiskNote('day3').pages[0].strokes.length, 1, 'page 1 keeps only its own stroke');

  // A note above losing its copy does not move the view: day 1's copy goes, the column keeps the two sheets it
  // measured for that day (it remembers every day's pages), the copy comes back, and the live page stays put each time.
  await p.waitForTimeout(400);
  const t0 = await liveTop(frame);   // "no jump" = within 1.5 px: scrollTop is a whole pixel, the place a fraction of one
  await frame.evaluate(() => { window.__d1 = VISITS.get('day1'); VISITS.drop('day1'); document.querySelector('.pan-stage').dispatchEvent(new Event('scroll')); });
  await p.waitForTimeout(600);   // longer than the settle wait (120 ms) plus one layout; nothing to wait on, the column must NOT change
  assert.equal(await frame.evaluate(() => document.querySelectorAll('canvas.pans-pg[data-d="-2"]').length), 2, 'the day without a copy keeps both its sheets');
  { const t1 = await liveTop(frame); assert.ok(Math.abs(t1 - t0) < 1.5, `copy gone above: no jump (${t0} -> ${t1}) ${await frame.evaluate(() => JSON.stringify([document.querySelector('.pan-stage').scrollTop, document.querySelector('.pan-pageInner').style.top, document.querySelector('.pans-col').style.zoom]))}`); }
  await frame.evaluate(() => { VISITS.put('day1', window.__d1); pad.warmPeek(window.__d1); });
  await frame.waitForFunction(() => document.querySelectorAll('canvas.pans-pg[data-d="-2"]').length === 2, null, { timeout: 5000 });
  { const t1 = await liveTop(frame); assert.ok(Math.abs(t1 - t0) < 1.5, `copy arrived above: no jump (${t0} -> ${t1}) ${await frame.evaluate(() => JSON.stringify([document.querySelector('.pan-stage').scrollTop, document.querySelector('.pan-pageInner').style.top, document.querySelector('.pan-lbl').dataset.page]))}`); }

  // Text and ink are drawn on every note's page-1 picture (day 3's own page 1 is a picture beside its live page 2).
  for (const n of [3, 2, 1]) { const d = await drawn(frame, pic(n, 0));
    assert.ok(d && d.text > 30 && d.ink > 200, `day ${n}: text and ink drawn (${JSON.stringify(d)})`); }
  // Settled at the top, the view runs on across the days: day 1 opens (one day per step), and day 3, now more than
  // two screens below, holds no pixels.
  await frame.evaluate(() => { document.querySelector('.pan-stage').scrollTop = 0; });
  await frame.waitForFunction(() => document.querySelector('.pan-textlayer').textContent.includes('DAY1'), null, { timeout: 20000 });
  await frame.waitForFunction(() => !document.querySelector('.pan-lock.on'), null, { timeout: 10000 });
  await waitFor(async () => frame.evaluate((s) => { const c = document.querySelector(s); return !!c && c.width === 0; }, pic(3, 0)), 'day 3 page 1 released', { timeoutMs: 5000 });
  assert.ok(await frame.evaluate(() => document.querySelectorAll('canvas.pans-pg[data-d="2"]').length === 2), 'day 3 is two notes below, both pages');

  if (process.env.PA_SCROLL_FRAMES) {   // the fling measurement (R17: under the largest page, real engine, while moving)
    const r = await frame.evaluate(async () => { const st = document.querySelector('.pan-stage'), t = []; let run = true;
      const tick = (ts) => { t.push(ts); if (run) requestAnimationFrame(tick); }; requestAnimationFrame(tick);
      for (let k = 0; k < 2; k++) for (const dir of [1, -1]) { const end = performance.now() + 1500;
        while (performance.now() < end) { st.scrollTop += dir * 60; await new Promise((res) => requestAnimationFrame(res)); } }
      run = false; const d = t.slice(1).map((x, i) => x - t[i]).sort((a, b) => a - b);
      return { n: d.length, p50: d[d.length >> 1], p95: d[Math.floor(d.length * 0.95)], max: d[d.length - 1], over33: d.filter((x) => x > 33.4).length }; });
    console.log('SCROLL_FRAMES', JSON.stringify(r));
  }
  await ctx.close();
});
