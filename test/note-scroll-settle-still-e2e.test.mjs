// 上下滚动停下时页面不动 · Scroll view on an iPad: a settle that opens another day moves no page (owner iPad video
// 2026-12-13, v5.66.6). Days on stationery: print floors a stationery page at a full sheet, so the column sized the
// pictures 48 page px taller than the same page live, and every page below the newly opened one moved up at the settle.
// Every page's box is compared across the settle; the pixels in WebKit, the iPad's engine (Chromium draws the snapped
// rules up to 2 device px apart low on a page: docs/TODO.md). Throwaway root, never the live node. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

const Y = new Date().getFullYear(), at = (m, d) => new Date(Y, m - 1, d, 8).getTime();
const tooEarly = Date.now() < at(1, 5) ? 'needs four earlier days in this year (runs from Jan 5)' : false;
const ink = (y) => [{ t: 'pen', c: '#b00', w: 0.006, p: [[0.1, y, 0.6], [0.5, y + 0.05, 0.6], [0.9, y, 0.6]] }];
const NOTES = [1, 2, 3, 4].map((n) => ({ id: 'still' + n, created: at(1, n), updated: at(1, n) + 1,
  pages: [{ id: 'ss' + n, strokes: ink(0.1 + n * 0.1), images: [], pageHtml: `<div>DAY${n}-TEXT</div>` }] }));
const SETTLE_MS = 2500;          // > DAY_IDLE_MS (400) + IDLE_MS (120) + one day open (~600 ms measured)
const PIXEL_DIFF = 64;           // a channel difference a person sees; live-vs-picture anti-aliasing measured <= 56
const MAX_CHANGED = 0.002;       // a page moving 48 px changes several % of the view

before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ template: 'plain', stationery: { id: 'cream-letter', source: 'bundled' }, pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '' })) })); });
after(teardown);

const changedShare = (f, a, b) => f.evaluate(async ([a, b, lim]) => {
  const img = async (s) => { const bm = await createImageBitmap(new Blob([Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0))], { type: 'image/png' }));
    const c = document.createElement('canvas'); c.width = bm.width; c.height = bm.height; const x = c.getContext('2d'); x.drawImage(bm, 0, 0); return x.getImageData(0, 0, c.width, c.height).data; };
  const A = await img(a), B = await img(b); let n = 0;
  for (let i = 0; i < A.length; i += 4) if (Math.max(Math.abs(A[i] - B[i]), Math.abs(A[i + 1] - B[i + 1]), Math.abs(A[i + 2] - B[i + 2])) > lim) n++;
  return n / (A.length / 4); }, [a.toString('base64'), b.toString('base64'), PIXEL_DIFF]);
// Every page's box on screen (key -> top/height), the live page's box, and the open day's text.
const boxes = (f) => f.evaluate(() => { const o = {}; for (const c of document.querySelectorAll('canvas.pans-pg')) { const r = c.getBoundingClientRect(); o[c.dataset.key] = `${r.top.toFixed(1)}/${r.height.toFixed(1)}`; }
  return { o, text: document.querySelector('.pan-textlayer').textContent, top: document.querySelector('.pan-stage').scrollTop }; });

test('iPad, stationery days: a settle that opens another day moves no page and changes no pixel', { skip: skip || tooEarly, timeout: 180000 }, async () => {
  const ctx = await newContext({ viewport: { width: 1032, height: 1376 }, hasTouch: true, deviceScaleFactor: 2 }); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame: no storage */ } });
  const f = await openJournal(p);
  await f.waitForFunction(() => document.querySelector('.pans-col') && /DAY4-TEXT/.test(document.querySelector('.pan-textlayer').textContent), null, { timeout: 15000 });
  assert.ok(await f.evaluate(() => !!window.PAStationery), 'CONTROL: the Journal carries stationery');
  const clip = await f.evaluate(() => { const r = document.querySelector('.pan-stage').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: Math.min(r.height, innerHeight - 140) }; });
  for (let k = 0; k < 2; k++) {
    // A fling up, then the border between two days a third of the way down the view.
    await f.evaluate(() => new Promise((res) => { const st = document.querySelector('.pan-stage'); let n = 0;
      const step = () => { st.scrollTop -= 45; if (++n < 25) requestAnimationFrame(step); else res(); }; requestAnimationFrame(step); }));
    await f.evaluate(() => { const st = document.querySelector('.pan-stage'), sr = st.getBoundingClientRect(), y = sr.top + sr.height / 2;
      const pg = [...document.querySelectorAll('canvas.pans-pg')].find((c) => { const r = c.getBoundingClientRect(); return r.top <= y && r.bottom > y; });
      st.scrollTop += pg.getBoundingClientRect().bottom - (sr.top + sr.height * 0.7); });
    await p.waitForTimeout(250);   // < DAY_IDLE_MS: the day has not opened yet
    const b0 = await boxes(f), shot0 = await p.screenshot({ clip });
    await p.waitForTimeout(SETTLE_MS);
    const b1 = await boxes(f), shot1 = await p.screenshot({ clip });
    assert.notEqual(b1.text, b0.text, `settle ${k + 1}, CONTROL (R14): the settle really opened another day`);
    assert.equal(b1.top, b0.top, `settle ${k + 1}: the view did not move`);
    assert.deepEqual(b1.o, b0.o, `settle ${k + 1}: no page moved or changed height`);
    if (process.env.PA_E2E_ENGINE !== 'webkit') continue;
    const share = await changedShare(f, shot0, shot1); if (process.env.SETTLE_SHOTS) { fs.writeFileSync(`${process.env.SETTLE_SHOTS}.${k}.a.png`, shot0); fs.writeFileSync(`${process.env.SETTLE_SHOTS}.${k}.b.png`, shot1); }
    assert.ok(share < MAX_CHANGED, `settle ${k + 1}: the view looks the same (${(share * 100).toFixed(3)}% changed)`);
  }
  await ctx.close();
});
