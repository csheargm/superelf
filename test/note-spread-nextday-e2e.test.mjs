// 双页右侧是下一天 · In the landscape spread, the page beside a day's last page is the NEXT day's first page, not white paper.
// Owner iPad 2026-12-16 (v5.74.x, landscape Journal, pen tool): "after flipping, the right side page is often blank". The
// spread paired pages only inside one note, and most Journal days have ONE page, so the slot past a day's last page was
// plain paper on most spreads although the book's next page (the next day) was already read ahead. Measured on the mini
// before the fix (WebKit 1180x820, 110 generated days, 72 turns by ›, fast and slow swipes): 51 of 63 right-hand pictures
// blank, every one beside a day's last page; after: 0 of 63.
// INVARIANT on every landing: the right-hand picture shows the next page of the book, told by colour (each day's ink has
// its own), never the open day's colour and never blank; the year's last written day (next: today's unsaved blank page)
// shows no ink there, only its own empty paper (control; note-spread-lastsheet-e2e pins that paper). Both engines: Chromium (default) and WebKit (PA_E2E_ENGINE=webkit). The finger is in-page
// PointerEvents from rAF, as the other spread swipe suites send on WebKit. Throwaway root, generated data, never a live node.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

const ENGINE = process.env.PA_E2E_ENGINE || 'chromium';
const Y = new Date().getFullYear();
const tooEarly = Date.now() < new Date(Y, 0, 8).getTime() ? 'needs six earlier days in this year (runs from Jan 8)' : false;
// Day i: PCS[i] pages, every page inked in COLS[i] (three thick lines), plus a typed line.
const PCS = [1, 1, 2, 1, 3, 1];
const COLS = [[208, 16, 16], [16, 160, 16], [16, 48, 208], [208, 160, 0], [160, 16, 160], [0, 160, 160]];
const ids = PCS.map((_, i) => `n${i}`);
const hex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
const SHOW_MS = 15000;   // a read-ahead copy arrives and is painted: 15 s, as the other first-show waits under two suites at once (guessed margin)
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  const rows = PCS.map((n, i) => {
    const id = ids[i], created = new Date(Y, 0, 1 + i, 9).getTime();
    const pages = Array.from({ length: n }, (_, j) => ({ id: `${id}p${j}`, created, updated: created, images: [],
      pageHtml: `<p>Day ${i + 1}, page ${j + 1}: a typed line.</p>`,
      strokes: [0.3, 0.45, 0.6].map((y, s) => ({ id: `${id}p${j}s${s}`, t: 'pen', c: hex(COLS[i]), w: 0.02, p: [[0.1, y, 0.5], [0.5, y + 0.01, 0.5], [0.9, y, 0.5]] })) }));
    fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created, updated: created, pages }));
    return { id, title: '', created, updated: created, preview: '', pc: n };
  });
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: rows }));
}
before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);

// In the page: window.__right(cols) → the right-hand page now: whether it is the picture, and how many of its pixels carry
// each day's colour.
const INSTALL = () => { window.__right = (cols) => {
  const pic = document.querySelector('.pnsp-pic'), ink = document.querySelector('.pan-ink').getBoundingClientRect();
  if (!pic || pic.style.display !== 'block') return { pic: false };
  if (pic.getBoundingClientRect().left < ink.left) return { pic: false, live: true };   // the live page is on the right
  const d = pic.getContext('2d').getImageData(0, 0, pic.width, pic.height).data, hits = cols.map(() => 0);
  for (let i = 0; i < d.length; i += 4 * 5) cols.forEach((c, k) => { if (Math.abs(d[i] - c[0]) + Math.abs(d[i + 1] - c[1]) + Math.abs(d[i + 2] - c[2]) < 60) hits[k]++; });
  return { pic: true, hits, at: curId + ' ' + document.querySelector('.pan-lbl').dataset.page };
}; };

for (const [W, H] of [[1180, 820], [1366, 1024]]) {
  test(`[webkit-ci] ${ENGINE} spread ${W}x${H}: beside a day's last page the next day's first page shows, after every turn`, { skip: skip || tooEarly, timeout: 180000 }, async () => {
    seed();
    const ctx = await newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, hasTouch: true });
    try {
      const page = await ctx.newPage();
      await page.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* the app's sandboxed frame has no storage */ } });
      const frame = await openJournal(page, { touch: true });
      await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) })).catch(() => { /* no tips module */ });
      await frame.evaluate(() => document.querySelector('.pan-tool[data-tool=pen]').click());   // an iPad opens on the pen (the owner's report)
      await frame.waitForFunction(() => { const p = document.querySelector('.pnsp-pic'); return p && p.style.display === 'block'; }, null, { timeout: SHOW_MS });
      const quiet = () => frame.waitForFunction(() => !document.querySelector('.pnsp-leaf') && !pad.turning() && !document.querySelector('.pan-lock.on'), null, { timeout: SHOW_MS, polling: 20 });
      const where = () => frame.evaluate(() => curId + ' ' + document.querySelector('.pan-lbl').dataset.page);
      // The right-hand picture shows colour k (the next page of the book), and no pixel of the open day's colour `own`.
      async function expectRight(k, own, what) {
        let r = null;
        try { await frame.waitForFunction(([cols, k]) => { const r = window.__right(cols); return r.pic && r.hits[k] > 200; }, [COLS, k], { timeout: SHOW_MS, polling: 100 }); }
        catch { /* asserted below with the numbers */ }
        r = await frame.evaluate(([cols]) => window.__right(cols), [COLS]);
        assert.ok(r.pic, `${what}: the right-hand page is a picture (${JSON.stringify(r)})`);
        assert.ok(r.hits[k] > 200, `${what}: the right-hand page shows ${ids[k]}'s ink, not plain paper (${JSON.stringify(r)})`);
        if (own !== k) assert.equal(r.hits[own], 0, `${what}: the right-hand page is not the open day again (${JSON.stringify(r)})`);
      }
      await frame.evaluate(INSTALL);
      const swipe = (dir) => frame.evaluate(async (d) => { const st = document.querySelector('.pan-stage').getBoundingClientRect();
        const x0 = d > 0 ? st.left + st.width * 0.85 : st.left + st.width * 0.15, y0 = st.top + st.height * 0.5, tgt = document.elementFromPoint(x0, y0);
        const ev = (ty, x) => new PointerEvent(ty, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 93, isPrimary: true, clientX: x, clientY: y0, width: 40, height: 40, pressure: ty === 'pointerup' ? 0 : 0.5, buttons: ty === 'pointerup' ? 0 : 1 });
        tgt.dispatchEvent(ev('pointerdown', x0)); const N = 14, len = st.width * 0.5;   // ~14 frames over half the stage: ~1.5 px/ms, a deliberate swipe
        for (let i = 1; i <= N; i++) { await new Promise((r) => requestAnimationFrame(r)); tgt.dispatchEvent(ev('pointermove', x0 - d * len * i / N)); }
        tgt.dispatchEvent(ev('pointerup', x0 - d * len)); }, dir);
      const btn = (dir) => frame.evaluate((d) => document.querySelector(d > 0 ? '.pan-next' : '.pan-prev').click(), dir);
      async function turn(how, dir, to) {
        await (how === 'swipe' ? swipe(dir) : btn(dir));
        await frame.waitForFunction((to) => (curId + ' ' + document.querySelector('.pan-lbl').dataset.page).startsWith(to), to, { timeout: SHOW_MS }).catch(() => { /* asserted below */ });
        await quiet();
        assert.ok((await where()).startsWith(to), `${how} ${dir > 0 ? 'forward' : 'back'} lands on ${to} (${await where()})`);
      }

      await frame.evaluate(async () => { await openEntry('n0'); await pad.goPage(0); });
      await quiet();
      await expectRight(1, 0, 'n0 opened (one page)');
      await turn('button', 1, 'n1 1 /');   await expectRight(2, 1, 'n1 after ›');
      await turn('swipe', 1, 'n2 1 /');    await expectRight(2, 2, 'n2 after a swipe (two pages: its own page 2)');
      await turn('swipe', 1, 'n3 1 /');    await expectRight(4, 3, 'n3 after a swipe');
      await turn('button', 1, 'n4 1 /');   await expectRight(4, 4, 'n4 after › (three pages: its own page 2)');
      await turn('swipe', 1, 'n4 3 /');    await expectRight(5, 4, 'n4 page 3 after a swipe (the lone last page)');
      await turn('swipe', -1, 'n4 1 /');   await expectRight(4, 4, 'n4 back to its first spread');
      await turn('button', -1, 'n3 1 /');  await expectRight(4, 3, 'n3 after ‹');
      await turn('swipe', -1, 'n2 2 /');   // back onto a two-page day: it opens on its last page, the live page is on the right
      await turn('swipe', -1, 'n1 1 /');   await expectRight(2, 1, 'n1 after a swipe back');
      // Control: the year's last written day. The page past it is today's blank page (unsaved): empty paper, no day's ink.
      await frame.evaluate(async () => { await openEntry('n5'); await pad.goPage(0); });
      await quiet(); await page.waitForTimeout(1500);   // the read-ahead has had its time: what shows now is what stays
      const last = await frame.evaluate(([cols]) => window.__right(cols), [COLS]);
      assert.ok(last.pic && last.hits.every((h) => h === 0), `the last written day has empty paper beside it (${JSON.stringify(last)})`);
    } finally { await ctx.close(); }
  });
}
