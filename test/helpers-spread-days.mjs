// 连续的页的测试日子 · The generated days and the page helpers of the continuous-pages e2e suites (docs/adr/0066):
// test/note-spread-continuous-e2e.test.mjs, test/note-spread-firststroke-e2e.test.mjs and test/note-spread-today-e2e.test.mjs
// (ONE copy, R3).
// Days d0, d1, d2 (Jan 1-3 of this year) of 1, 2 and 3 pages; every page inked in its own colour, so what each side of the
// spread shows is read from pixels. The notebook: (d0#1 | d1#1), (d1#2 | d2#1), (d2#2 | d2#3). Throwaway root only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { openJournal, notesDir } from './helpers-note-link.mjs';
import { readNoteJson } from '../lib/page-store.mjs';

export const ENGINE = process.env.PA_E2E_ENGINE || 'chromium';
const Y = new Date().getFullYear();
export const tooEarly = Date.now() < new Date(Y, 0, 5).getTime() ? 'needs three earlier days in this year (runs from Jan 5)' : false;
export const PCS = [1, 2, 3], ids = PCS.map((_, i) => `d${i}`);
export const COLS = [[208, 16, 16], [16, 160, 16], [16, 48, 208], [208, 160, 0], [160, 16, 160], [0, 160, 160], [96, 96, 96]];   // one per notebook page, in order
const hex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
export const WAIT_MS = 15000;   // a day's open, a save, a read-ahead under load: as the other spread suites (guessed margin)
// pcs: the days' page counts (d0, d1, …), at most COLS.length pages in all; default PCS.
export function seed(pcs = PCS) {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const f of fs.readdirSync(d)) if (/^entry-.*\.json$/.test(f)) fs.unlinkSync(path.join(d, f));   // throwaway root only
  let k = 0;
  const rows = pcs.map((n, i) => { const id = `d${i}`, created = new Date(Y, 0, 1 + i, 9).getTime();
    const pages = Array.from({ length: n }, (_, j) => { const c = hex(COLS[k++]);
      return { id: `${id}p${j}`, created, updated: created, images: [], pageHtml: `<p>Day ${i + 1}, page ${j + 1}.</p>`,
        strokes: [0.3, 0.45, 0.6].map((y, s) => ({ id: `${id}p${j}s${s}`, c, w: 0.02, p: [[0.1, y, 0.5], [0.5, y + 0.01, 0.5], [0.9, y, 0.5]] })) }; });
    fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created, updated: created, pages }));
    return { id, title: '', created, updated: created, preview: '', pc: n }; });
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: rows }));
}
export const disk = (id) => readNoteJson(path.join(notesDir(), `entry-${id}.json`)).pages.map((p) => p.strokes || []);
// The typed text of each page of a day, as saved (a check that nothing was written reads this beside the strokes).
export const diskText = (id) => readNoteJson(path.join(notesDir(), `entry-${id}.json`)).pages.map((p) => p.pageHtml);
export async function diskWait(page, pred, what, days = ids) { let last = null;
  for (const t0 = Date.now(); Date.now() - t0 < WAIT_MS;) { try { last = days.map(disk); if (pred(last)) return last; } catch { /* a half-written file */ } await page.waitForTimeout(200); }
  assert.fail(`${what}: ${JSON.stringify(last && last.map((d) => d.map((p) => p.length)))}`); }

// In the page: window.__sides(cols) → for the left and right slot, which element shows there ('pic' or 'ink'), its screen
// rect, and the notebook page (colour index) it shows (-1: no colour there).
export const INSTALL = () => { window.__sides = (cols) => {
  const pic = document.querySelector('.pnsp-pic'), ink = document.querySelector('.pan-ink');
  const els = [ink, pic && pic.style.display === 'block' ? pic : null].filter(Boolean)
    .map((el) => ({ el, r: el.getBoundingClientRect() })).sort((a, b) => a.r.left - b.r.left);
  const colourOf = (cv) => { const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data, hits = cols.map(() => 0);
    for (let i = 0; i < d.length; i += 4 * 7) cols.forEach((c, k) => { if (d[i + 3] > 0 && Math.abs(d[i] - c[0]) + Math.abs(d[i + 1] - c[1]) + Math.abs(d[i + 2] - c[2]) < 60) hits[k]++; });
    const m = Math.max(...hits); return m > 150 ? hits.indexOf(m) : -1; };
  window.__colourOf = colourOf;
  return els.map(({ el, r }) => ({ what: el === ink ? 'ink' : 'pic', col: colourOf(el), r: { x: r.left, y: r.top, w: r.width, h: r.height } }));
}; };

export async function open(ctx) {
  const page = await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(String(e && e.message || e)));
  await page.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* the app's sandboxed frame has no storage */ } });
  const frame = await openJournal(page);
  await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) })).catch(() => { /* no tips module */ });
  await frame.evaluate(INSTALL);
  const fr = await page.locator('#fr').boundingBox();
  const quiet = () => frame.waitForFunction(() => !document.querySelector('.pnsp-leaf') && !pad.turning() && !document.querySelector('.pan-lock.on'), null, { timeout: WAIT_MS, polling: 30 });
  const sides = () => frame.evaluate((c) => window.__sides(c), COLS);
  const label = () => frame.evaluate(() => curId + ' ' + document.querySelector('.pan-lbl').textContent);
  // Wait until both sides show the notebook pages [a, b] (and the live day / counter), then assert it.
  async function shows(a, b, lbl, what) {
    await frame.waitForFunction(([c, a, b, lbl]) => { const s = window.__sides(c);
      return s.length === 2 && s[0].col === a && s[1].col === b && (curId + ' ' + document.querySelector('.pan-lbl').textContent) === lbl; }, [COLS, a, b, lbl], { timeout: WAIT_MS, polling: 100 }).catch(() => { /* asserted below */ });
    await quiet(); const s = await sides();
    assert.deepEqual([s.map((x) => x.col), await label()], [[a, b], lbl], `${what}: (${JSON.stringify(s.map((x) => [x.what, x.col]))})`);
    return s; }
  const tool = (t) => frame.evaluate((t) => document.querySelector(`.pan-tool[data-tool=${t}]`).click(), t);
  const toScreen = (r, fx, fy) => ({ x: fr.x + r.x + r.w * fx, y: fr.y + r.y + r.h * fy });
  const stroke = async (p0, p1) => { await page.mouse.move(p0.x, p0.y); await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(p0.x + (p1.x - p0.x) * i / 10, p0.y + (p1.y - p0.y) * i / 10);
    await page.mouse.up(); };
  // No slide while a day opens in place: the live page's box never moves (a transform), the flip layer never shows, and no
  // turning leaf (a curl: web/note-curl's .pnc-back, the spread's .pnsp-leaf) is on the page in any frame. why: what moved.
  const watch = () => frame.evaluate(() => { const w = window.__moved = { n: 0, why: {} }; const pi = document.querySelector('.pan-pageInner'), fl = document.querySelector('.pan-flip');
    const hit = (k) => { w.n++; w.why[k] = (w.why[k] || 0) + 1; };
    const tick = () => { if (w.stop) return; const t = pi.style.transform;
      if (t && t !== 'none' && !/translateX\(0(px|%)?\)/.test(t)) hit('transform');
      if (fl && getComputedStyle(fl).display !== 'none') hit('flip');
      if (document.querySelector('.pnc-back,.pnsp-leaf')) hit('leaf');
      requestAnimationFrame(tick); }; tick();
    // Every style change too (frame-independent: a headless engine may paint few frames while a day opens).
    w.mo = new MutationObserver(() => { const t = pi.style.transform; if (t && t !== 'none' && !/translateX\(0(px|%)?\)/.test(t)) hit('transform*');
      if (fl && fl.style.display === 'block') hit('flip*'); if (document.querySelector('.pnc-back,.pnsp-leaf')) hit('leaf*'); });
    w.mo.observe(document.body, { attributes: true, attributeFilter: ['style'], childList: true, subtree: true }); });
  const moved = () => frame.evaluate(() => { const w = window.__moved; w.stop = true; w.mo.disconnect(); if (w.n) console.log('moved: ' + JSON.stringify(w.why)); return w.n; });
  const swipe = (dir, cancel = false, sample = false) => frame.evaluate(async ([d, cancel, sample]) => { const st = document.querySelector('.pan-stage').getBoundingClientRect();
    const x0 = d > 0 ? st.left + st.width * 0.85 : st.left + st.width * 0.15, y0 = st.top + st.height * 0.5, tgt = document.elementFromPoint(x0, y0);
    const ev = (ty, x) => new PointerEvent(ty, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 93, isPrimary: true, clientX: x, clientY: y0, width: 40, height: 40, pressure: ty === 'pointerup' ? 0 : 0.5, buttons: ty === 'pointerup' ? 0 : 1 });
    tgt.dispatchEvent(ev('pointerdown', x0)); const N = 14, len = st.width * 0.5;   // ~14 frames over half the stage: a deliberate swipe
    let frames = 0, exposed = -1;
    for (let i = 1; i <= N; i++) {
      await new Promise((r) => requestAnimationFrame(r));
      tgt.dispatchEvent(ev('pointermove', x0 - d * len * i / N));
      if (document.querySelector('.pnsp-leaf [data-fold]')) frames++;
      if (i === N && sample) {
        const under = document.querySelector('.pnsp-under');
        if (under) exposed = window.__colourOf(under);
      }
    }
    tgt.dispatchEvent(ev(cancel ? 'pointercancel' : 'pointerup', x0 - d * len)); return sample ? { frames, exposed } : frames; }, [dir, cancel, sample]);
  const btn = (dir) => frame.evaluate((d) => document.querySelector(d > 0 ? '.pan-next' : '.pan-prev').click(), dir);
  const openDay = async (id) => { await frame.evaluate((id) => openEntry(id), id); await frame.waitForFunction((id) => curId === id, id, { timeout: WAIT_MS }); await quiet(); };
  return { page, frame, errs, quiet, sides, shows, tool, toScreen, stroke, watch, moved, swipe, btn, openDay };
}
export const near = (a, b, what) => { for (const k of ['x', 'y', 'w']) assert.ok(Math.abs(a[k] - b[k]) <= 1.5, `${what}: ${k} ${a[k]} vs ${b[k]}`); };
