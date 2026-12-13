// 上下滚动 · Scroll view on a PHONE: a settle changes nothing on screen (owner iPhone v5.66.3, ADR 0054). At 390 px the
// column shows about three pages at once. A settle on another day opens it and its page becomes the live layer; before
// this fix that (1) re-zoomed the whole column when the new page had no ink (the phone's per-page fit), and (2) moved
// typed text and rules a few px, because the pictures were drawn on the unsnapped rule pitch while the live layer used
// the pitch snapped to the zoom. Pixels and layout are compared across the settle. Throwaway root, never the live node.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

const Y = new Date().getFullYear(), at = (m, d) => new Date(Y, m - 1, d, 8).getTime();
const tooEarly = Date.now() < at(1, 7) ? 'needs six earlier days in this year (runs from Jan 7)' : false;
const ink = [{ t: 'pen', c: '#000', w: 0.004, p: [[0.1, 0.1, 0.5], [0.5, 0.2, 0.5], [0.9, 0.3, 0.5]] }];
// Even days carry ink (the phone's wide fit), odd days are text only (its narrow fit): every crossing meets both.
const NOTES = [1, 2, 3, 4, 5, 6].map((d) => ({ id: 'ps' + d, created: at(1, d), updated: at(1, d) + 1,
  pages: [{ id: 'pg' + d, strokes: d % 2 ? [] : ink, images: [], pageHtml: `<div>DAY${d}-TEXT</div><div>second line</div>` }] }));
const SETTLE_MS = 2500;          // > DAY_IDLE_MS (400) + IDLE_MS (120) + one day open, measured ~600 ms in WebKit
const PIXEL_DIFF = 48;           // a channel difference that a person sees; anti-aliasing stays under it
const MAX_CHANGED = 0.003;       // measured 0.18% after the fix (WebKit, 390 px, DPR 3): sub-pixel line and ink edges; a re-zoom changes most of the page

before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '' })) })); });
after(teardown);

// Share of pixels that differ visibly between two PNG screenshots, decoded by the page itself (no PNG library).
const changedShare = (f, a, b) => f.evaluate(async ([a, b, lim]) => {
  const img = async (s) => { const bm = await createImageBitmap(new Blob([Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0))], { type: 'image/png' }));
    const c = document.createElement('canvas'); c.width = bm.width; c.height = bm.height; const x = c.getContext('2d'); x.drawImage(bm, 0, 0); return x.getImageData(0, 0, c.width, c.height).data; };
  const A = await img(a), B = await img(b); let n = 0;
  for (let i = 0; i < A.length; i += 4) if (Math.max(Math.abs(A[i] - B[i]), Math.abs(A[i + 1] - B[i + 1]), Math.abs(A[i + 2] - B[i + 2])) > lim) n++;
  return n / (A.length / 4); }, [a.toString('base64'), b.toString('base64'), PIXEL_DIFF]);

const state = (f) => f.evaluate(() => { const st = document.querySelector('.pan-stage'), sr = st.getBoundingClientRect();
  const inView = [...document.querySelectorAll('canvas.pans-pg')].filter((c) => { const r = c.getBoundingClientRect(); return r.bottom > sr.top && r.top < sr.bottom; });
  const live = document.querySelector('.pan-pageInner').getBoundingClientRect();
  return { top: st.scrollTop, zoom: getComputedStyle(document.querySelector('.pans-col')).zoom, text: document.querySelector('.pan-textlayer').textContent,
    // DISTINCT pages on screen: a picture hidden under the live page (or two boxes at one place) is one page, not two
    // (nightly review 2026-12-13: the plain count reached three with only two different pages in view).
    pages: new Set(inView.filter((c) => c.style.visibility !== 'hidden' && c.width).map((c) => Math.round(c.getBoundingClientRect().top))
      .concat(live.bottom > sr.top && live.top < sr.bottom ? [Math.round(live.top)] : [])).size,
    boxes: inView.map((c) => [Math.round(c.getBoundingClientRect().top), c.style.visibility, c.width, c.dataset.d, c.dataset.i].join('/')).concat(['live/' + Math.round(live.top)]), unpainted: inView.filter((c) => c.style.visibility !== 'hidden' && !c.width).length }; });

test('phone: a settle that opens another day changes no pixel and no layout, with three pages in view', { skip: skip || tooEarly, timeout: 180000 }, async () => {
  const ctx = await newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 }); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame: no storage */ } });
  const f = await openJournal(p);
  await f.waitForFunction(() => document.querySelector('.pans-col') && /DAY6-TEXT/.test(document.querySelector('.pan-textlayer').textContent), null, { timeout: 15000 });
  // The page area only: the counter below it names the page in view and is meant to change.
  const clip = await f.evaluate(() => { const r = document.querySelector('.pan-stage').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: Math.min(r.height, innerHeight - 120) }; });
  for (const dir of [-1, -1, 1]) {
    // A fling: 25 frames, then the hand lifts. Pictures are drawn and the view is still before the "before" frame.
    await f.evaluate((dir) => new Promise((res) => { const st = document.querySelector('.pan-stage'); let n = 0;
      const step = () => { st.scrollTop += dir * 40; if (++n < 25) requestAnimationFrame(step); else res(); }; requestAnimationFrame(step); }), dir);
    // The page under the middle is centred, so it shows whole with a part of the page above and below (three in view).
    await f.evaluate(() => { const st = document.querySelector('.pan-stage'), sr = st.getBoundingClientRect(), mid = sr.top + sr.height / 2;
      const pg = [...document.querySelectorAll('canvas.pans-pg')].find((c) => { const r = c.getBoundingClientRect(); return r.top <= mid && r.bottom > mid; });
      const r = pg.getBoundingClientRect(); st.scrollTop += (r.top + r.height / 2) - mid; });
    await p.waitForTimeout(250);   // < DAY_IDLE_MS: the day has not opened yet
    const s0 = await state(f), shot0 = await p.screenshot({ clip });
    await p.waitForTimeout(SETTLE_MS);
    const s1 = await state(f), shot1 = await p.screenshot({ clip });
    assert.ok(s0.pages >= 3, `CONTROL: three DIFFERENT pages in view on a phone (saw ${s0.pages}: ${s0.boxes})`);
    assert.notEqual(s1.text, s0.text, 'CONTROL (R14): the settle really opened another day');
    assert.equal(s1.zoom, s0.zoom, 'the column zoom did not change at the settle');
    assert.equal(s1.top, s0.top, 'the view did not move at the settle');
    assert.equal(s1.unpainted, 0, 'every page in view has its picture');
    // The pictures lay their typed text out on the live layer's own rule pitch (same top, line height and size), so
    // the text does not jump when a picture's page becomes live. Two layers: the live one and print's measurer.
    const metrics = await f.evaluate(() => [...document.querySelectorAll('.pan-textlayer')].map((e) => { const c = getComputedStyle(e); return [c.paddingTop, c.lineHeight, c.fontSize].join(' '); }));
    assert.equal(metrics.length, 2, 'CONTROL: the live text layer and the pictures\' measuring layer');
    assert.equal(metrics[1], metrics[0], 'a picture\'s typed text sits where the live page puts it');
    const share = await changedShare(f, shot0, shot1);
    if (process.env.SETTLE_SHOTS) { fs.writeFileSync(`${process.env.SETTLE_SHOTS}.${dir}.${s0.top}.a.png`, shot0); fs.writeFileSync(`${process.env.SETTLE_SHOTS}.${dir}.${s0.top}.b.png`, shot1); }
    assert.ok(share < MAX_CHANGED, `pixels stayed the same across the settle (${(share * 100).toFixed(2)}% changed)`);
  }
  await ctx.close();
});
