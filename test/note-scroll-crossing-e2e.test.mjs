// 上下滚动 · Scroll view at a PHONE (390 px), many one-page days, in a REAL browser on a throwaway root (helpers-note-link:
// never the live node). Two owner reports pinned here:
//  1. owner iPhone 2026-12-12: a TWO-FINGER scroll down past the last written page showed a fresh page, and the next
//     scroll snapped the view back. A scroll (one finger or two) must never open or add a page; only the list's ＋ does.
//  2. owner iPhone Pencil log 2026-12-11: at each day crossing the view moved 1091 -> 4302 -> 2140 (two layout passes).
//     While the finger scrolls up, what is on screen moves down by the finger's step each frame: never back (a reversal)
//     and never by a screen at once (a jump), across every crossing.
// PA_SCROLL_CROSS_LOG=1 prints the per-frame moves. PA_E2E_ENGINE=webkit runs it in Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

const Y = new Date().getFullYear(), at = (m, d, h) => new Date(Y, m - 1, d, h).getTime();
const DAYS = 8;
const tooEarly = Date.now() < at(1, DAYS + 1, 0) ? `needs ${DAYS} earlier days in this year` : false;
const ink = (n) => [{ t: 'pen', c: '#000', w: 0.004, p: [[0.1, 0.1 + n / 100, 0.5], [0.5, 0.2, 0.5], [0.9, 0.3, 0.5]] }];
const NOTES = Array.from({ length: DAYS }, (_, k) => ({ id: `cx${k + 1}`, created: at(1, k + 1, 8), updated: at(1, k + 1, 9),
  pages: [{ id: `cx${k + 1}a`, strokes: ink(k), images: [], pageHtml: `<div>CROSS-${k + 1}</div>` }] }));
before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '' })) })); });
after(teardown);

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 };
async function open() {
  const ctx = await newContext(PHONE); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame: no storage */ } });
  const f = await openJournal(p);
  await f.waitForFunction((n) => document.querySelector('.pans-col') && document.querySelector('.pan-textlayer').textContent.includes(`CROSS-${n}`), DAYS, { timeout: 20000 });
  return { ctx, p, f };
}
const liveText = (f) => f.evaluate(() => document.querySelector('.pan-textlayer').textContent);

test('phone 390: a two-finger scroll past the last page opens no page and adds none; the view does not snap back', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const { ctx, p, f } = await open();
  try {
    // Two touch pointers on the live page move up together (the content scrolls down), well past the end, several times.
    // A two-finger pan is the BROWSER's own scroll: script-made pointer events move nothing (measured 2026-12-12: scrollTop
    // stayed 2019 of 2524 and the test passed without scrolling, nightly review). So each step also moves the stage by the
    // fingers' step, as the browser does, and the test asserts the view really went down to the end of the column.
    const r = await f.evaluate(async () => { const host = document.querySelector('.pan-pageInner'), st = document.querySelector('.pan-stage'), b = host.getBoundingClientRect();
      const ev = (type, id, x, y, primary) => host.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: primary, clientX: x, clientY: y, bubbles: true, cancelable: true }));
      const tops = [], start = st.scrollTop; const x1 = b.left + 120, x2 = b.left + 220; let y = Math.min(b.bottom, innerHeight) - 60;
      for (let round = 0; round < 3; round++) {
        ev('pointerdown', 11, x1, y, true); ev('pointerdown', 12, x2, y, false);
        for (let k = 0; k < 20; k++) { y -= 20; ev('pointermove', 11, x1, y, true); ev('pointermove', 12, x2, y, false); st.scrollTop += 20;
          await new Promise((res) => requestAnimationFrame(res)); tops.push(st.scrollTop); }
        ev('pointerup', 12, x2, y, false); ev('pointerup', 11, x1, y, true); y += 400;
        await new Promise((res) => setTimeout(res, 600)); tops.push(st.scrollTop); }
      return { tops, start, end: st.scrollTop, max: st.scrollHeight - st.clientHeight, pages: pad.inkBoxes().pages };   // eslint-disable-line no-undef -- the Journal's pad
    });
    await p.waitForTimeout(1500);   // several settles (follow): a day would open here if a scroll could open one
    assert.ok(r.end > r.start + 100, `CONTROL (R14): the view really scrolled down (${r.start} -> ${r.end})`);
    assert.ok(r.max - r.end <= 2, `CONTROL (R14): and reached the end of the column, past the last page (${r.end} of ${r.max})`);
    assert.match(await liveText(f), new RegExp(`CROSS-${DAYS}`), 'still the last written day: no blank page opened');
    assert.equal(r.pages, 1, 'the open note still has one page: none added');
    assert.equal(await f.evaluate(() => document.querySelectorAll('canvas.pans-pg[data-key^="blank:"]').length), 0, "no blank day in the column (today's page opens only from the list)");
    assert.equal(fs.readdirSync(notesDir()).filter((n) => /^entry-.*\.json$/.test(n)).length, DAYS, 'no note file created');
    if (process.env.PA_SCROLL_CROSS_LOG) console.log('TWOFINGER', JSON.stringify(r));
    const back = r.tops.slice(1).map((t, i) => t - r.tops[i]).filter((d) => d < -1);
    assert.deepEqual(back, [], `scrolling down never moved the view back up (${JSON.stringify(r.tops)})`);
  } finally { await ctx.close(); }
});

test('phone 390: scrolling up, then down, across day crossings moves the view one step per frame: no reversal, no jump', { skip: skip || tooEarly, timeout: 180000 }, async () => {
  const { ctx, p, f } = await open();
  try {
    const PX = 40, FRAMES = 160;
    // Each frame: scroll up PX, then where each page stands on screen (pictures by key, the live page by its day text).
    const run = (dir) => f.evaluate(async ({ px, n }) => { const st = document.querySelector('.pan-stage'), out = [];
      const where = () => { const m = new Map();
        for (const cv of document.querySelectorAll('canvas.pans-pg')) m.set(cv.dataset.key, cv.getBoundingClientRect().top);
        const tl = document.querySelector('.pan-textlayer'); m.set('live:' + tl.textContent.trim(), document.querySelector('.pan-pageInner').getBoundingClientRect().top); return m; };
      let prev = where();
      for (let k = 0; k < n; k++) { st.scrollTop += px; await new Promise((res) => requestAnimationFrame(res)); await new Promise((res) => requestAnimationFrame(res));
        const now = where(), ds = []; for (const [key, top] of now) if (prev.has(key)) ds.push(top - prev.get(key));
        if (ds.length) { ds.sort((a, b) => a - b); out.push({ k, d: ds[Math.floor(ds.length / 2)], text: document.querySelector('.pan-textlayer').textContent.trim() }); }
        prev = now; if (k % 20 === 19) await new Promise((res) => setTimeout(res, 300)); }   // pauses, so the days open as they do under a reading finger
      return out; }, { px: dir * PX, n: FRAMES });
    // Up: the scroll goes up, so the pages on screen move DOWN (+PX); down: they move up (-PX). 0 = at an end.
    for (const dir of [-1, 1]) { const moves = (await run(dir)).map((m) => ({ ...m, d: -dir * m.d }));
      if (process.env.PA_SCROLL_CROSS_LOG) console.log('CROSS', dir, JSON.stringify(moves));
      const opened = new Set(moves.map((m) => m.text));
      assert.ok(opened.size >= 3, `CONTROL (R14): the scroll (${dir}) really crossed days (${[...opened].join(' | ')})`);
      const bad = moves.filter((m) => m.d < -1 || m.d > PX * 2 + 2);
      assert.deepEqual(bad, [], `scroll ${dir}: every frame moves the pages on screen by about ${PX} px the swipe's way: no reversal, no jump`); }
  } finally { await ctx.close(); }
});

// drawPens (one path per width and colour run) paints what one drawStroke per stroke paints: the batching of a heavy
// page's stroke() calls (owner log 2026-12-11) changes no ink. Counted on the same canvas size in this engine.
test('batched pen strokes paint the same pixels as one stroke at a time', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const { ctx, f } = await open();
  try {
    const r = await f.evaluate(() => { const ink = PANote.ink, cols = ['#000000', '#123a80', '#000000'];   // eslint-disable-line no-undef -- the page's PANote
      const strokes = Array.from({ length: 90 }, (_, s) => ({ t: 'pen', c: cols[s % 3], w: 2 + (s % 4),
        p: Array.from({ length: s % 7 === 0 ? 1 : 25 }, (_, i) => ({ x: 20 + i * 14, y: 20 + s * 6 + Math.sin(i / 2 + s) * 9, p: ((i * 7 + s) % 10) / 10 })) }));
      const mk = () => { const c = document.createElement('canvas'); c.width = 420; c.height = 600; const x = c.getContext('2d'); x.lineCap = 'round'; x.lineJoin = 'round'; return [c, x]; };
      const [, a] = mk(), [, b] = mk();
      for (const s of strokes) ink.drawStroke(a, s.p, s.c, s.w, s.t);
      ink.drawPens(b, strokes, (s) => s.p, (s) => s.w);
      const da = a.getImageData(0, 0, 420, 600).data, db = b.getImageData(0, 0, 420, 600).data; let inked = 0, off = 0;
      for (let i = 3; i < da.length; i += 4) { if (da[i] > 0) inked++; if (Math.abs(da[i] - db[i]) > 64 || Math.abs(da[i - 3] - db[i - 3]) > 64) off++; }
      return { inked, off }; });
    assert.ok(r.inked > 5000, `CONTROL (R14): the strokes drew ink (${r.inked} px)`);
    assert.ok(r.off <= r.inked * 0.01, `at most 1% of the inked pixels differ visibly (${JSON.stringify(r)})`);
  } finally { await ctx.close(); }
});
