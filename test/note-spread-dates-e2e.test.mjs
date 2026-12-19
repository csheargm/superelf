// 双页日期 · The date label on BOTH pages of the landscape spread, end to end (owner 2026-12-18: "I prefer the date label
// always show regardless"; "on the right page, date label should be shown on the top right side"). The rule: test/note-spread-dates.test.mjs.
// The generated days d0, d1, d2 (Jan 1-3) of 1, 2 and 3 pages: the notebook (d0#1|d1#1), (d1#2|d2#1), (d2#2|d2#3)
// (test/helpers-spread-days.mjs). Engines: Chromium (default) and WebKit (PA_E2E_ENGINE=webkit). Throwaway root, generated
// data, never a live node. PA_SHOTS=<dir>: screenshots of the spread at each width there.
// INVARIANTS: in the two-page view each page shows exactly one date label, its OWN day's (PAYearBook.dateLine, the device's
// language side as PALang shows it), the left
// page's near its top-left, the right page's near its top-right; inside the viewport, not cut off, over no control (the
// page is what is under it: elementFromPoint), the two never overlapping; after ‹ ›, swipes both ways, an in-place open of
// the day beside, a zoom to one page and back, and a resize. Zoomed to one page: one label, top-left, as before. A pen
// stroke that starts on a label writes on that page.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { skip, setup, teardown, newContext, textMode, drawMode } from './helpers-note-link.mjs';
import { ENGINE, tooEarly, seed, open, diskWait, WAIT_MS } from './helpers-spread-days.mjs';

before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);

const Y = new Date().getFullYear(), CREATED = [0, 1, 2].map((i) => new Date(Y, 0, 1 + i, 9).getTime());   // as seed() writes them

// In the page: every date label on screen (under it 'page': the live page, the picture, or the live page's invisible
// edge-swipe strip of the T tool, .pan-gutter, which a label with no pointer events never takes a touch from) with its rect, whether it is cut off, what is under it, and which controls it overlaps.
const INSTALL_LABELS = () => { window.__labels = () => { const vis = (el) => { const r = el.getBoundingClientRect(), cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0; };
  const ctl = [...document.querySelectorAll('button, input, select, .pan-lbl, [role=button]')].filter(vis).map((el) => ({ el, r: el.getBoundingClientRect() }));
  return [...document.querySelectorAll('.payb-date')].filter(vis).map((el) => { const r = el.getBoundingClientRect();
    const pts = [[r.left + 1, r.top + 1], [r.right - 1, r.top + 1], [r.left + 1, r.bottom - 1], [r.right - 1, r.bottom - 1], [(r.left + r.right) / 2, (r.top + r.bottom) / 2]];
    const under = pts.map(([x, y]) => { const e = document.elementFromPoint(x, y); return e && e.closest('.pan-pageInner, .pnsp-pic, .pan-gutter') ? 'page' : e ? (e.className || e.tagName) : 'none'; });
    const hit = ctl.filter((c) => c.r.left < r.right && c.r.right > r.left && c.r.top < r.bottom && c.r.bottom > r.top).map((c) => c.el.className || c.el.tagName);
    return { t: el.textContent, live: !!el.closest('.pan-pageInner'), r: { x: r.left, y: r.top, w: r.width, h: r.height }, cut: el.scrollWidth > el.clientWidth + 1, under, hit, vw: innerWidth, vh: innerHeight }; })
    .sort((a, b) => a.r.x - b.r.x); }; };

async function labels(A) { await A.frame.evaluate(INSTALL_LABELS); return A.frame.evaluate(() => window.__labels()); }
// Both pages labelled with their days' dates [dl, dr] (indexes into CREATED), placed on their own pages' top corners.
async function both(A, dl, dr, what) {
  const want = await A.frame.evaluate((ts) => ts.map((t) => PALang.t(PAYearBook.dateLine(t))), [CREATED[dl], CREATED[dr]]);
  await A.frame.evaluate(INSTALL_LABELS);
  await A.frame.waitForFunction((want) => { const ls = window.__labels(); return ls.length === 2 && ls[0].t === want[0] && ls[1].t === want[1]; },
    want, { timeout: WAIT_MS, polling: 100 }).catch(() => { /* asserted below */ });
  await A.quiet();
  const [ls, s] = [await labels(A), await A.sides()];
  assert.deepEqual(ls.map((l) => l.t), want, `${what}: each page's own date (${JSON.stringify(ls)})`);
  assert.equal(s.length, 2, `${what}: two pages`);
  const [L, R] = [s[0].r, s[1].r], k = L.w / 816;   // 816: the page's width in page px (Letter at 96 dpi), as the label's inset scales with it
  for (const [l, P, side] of [[ls[0], L, 'left'], [ls[1], R, 'right']]) {
    assert.ok(l.r.x >= P.x - 0.5 && l.r.x + l.r.w <= P.x + P.w + 0.5 && l.r.y >= P.y - 0.5 && l.r.y + l.r.h <= P.y + P.h * 0.08, `${what}: the ${side} label on the ${side} page's top (${JSON.stringify([l.r, P])})`);
    assert.ok(Math.abs(l.r.y - (P.y + 6 * k)) <= 2, `${what}: the ${side} label at the page's top inset (${l.r.y} vs ${P.y + 6 * k})`);
    assert.ok(l.r.x >= 0 && l.r.y >= 0 && l.r.x + l.r.w <= l.vw && l.r.y + l.r.h <= l.vh, `${what}: the ${side} label inside the viewport`);
    assert.ok(!l.cut, `${what}: the ${side} label is not cut off`);
    assert.deepEqual(l.under, ['page', 'page', 'page', 'page', 'page'], `${what}: only the page under the ${side} label, no control`);
    assert.deepEqual(l.hit, [], `${what}: the ${side} label overlaps no control`);
  }
  assert.ok(Math.abs(ls[0].r.x - (L.x + 12 * k)) <= 2, `${what}: the left label at the left page's top-LEFT (${ls[0].r.x} vs ${L.x + 12 * k})`);
  assert.ok(Math.abs(ls[1].r.x + ls[1].r.w - (R.x + R.w - 12 * k)) <= 2, `${what}: the right label at the right page's top-RIGHT (${ls[1].r.x + ls[1].r.w} vs ${R.x + R.w - 12 * k})`);
  assert.ok(ls[0].r.x + ls[0].r.w < ls[1].r.x, `${what}: the two labels do not overlap`);
  return { ls, s };
}
const shot = async (A, name) => { if (process.env.PA_SHOTS) await A.page.screenshot({ path: path.join(process.env.PA_SHOTS, `dates-${ENGINE}-${name}.png`) }); };
// A finger double-tap at (x, y) in the frame (the spread's zoom to one page and back).
const dtap = (A, x, y) => A.frame.evaluate(async ([x, y]) => { const tgt = document.elementFromPoint(x, y);
  const ev = (ty, id) => new PointerEvent(ty, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: id, isPrimary: true, clientX: x, clientY: y, width: 20, height: 20, pressure: ty === 'pointerup' ? 0 : 0.5, buttons: ty === 'pointerup' ? 0 : 1 });
  for (const id of [71, 72]) { tgt.dispatchEvent(ev('pointerdown', id)); await new Promise((r) => setTimeout(r, 40)); tgt.dispatchEvent(ev('pointerup', id)); await new Promise((r) => setTimeout(r, 80)); } }, [x, y]);

for (const vp of [{ width: 1180, height: 820, touch: true }, { width: 1280, height: 800, touch: false }]) {
  test(`${ENGINE} ${vp.width}x${vp.height}: every page of the spread shows its own day's date, left page top-left, right page top-right, through turns, opens, zoom and resize`, { skip: skip || tooEarly, timeout: 300000 }, async () => {
    seed(); const ctx = await newContext({ viewport: { width: vp.width, height: vp.height }, hasTouch: vp.touch });
    try {
      const A = await open(ctx);
      await A.openDay('d0'); await A.tool('pen');
      await A.shows(0, 1, 'd0 1 / 1', 'start'); await both(A, 0, 1, '(d0#1|d1#1), d0 live left');
      await shot(A, `${vp.width}-s1`);
      await A.btn(1); await A.shows(2, 3, 'd1 2 / 2', '›'); await both(A, 1, 2, '› (d1#2|d2#1), d1 live left');
      await A.btn(1); await A.shows(4, 5, 'd2 2–3 / 3', '› again'); await both(A, 2, 2, '› (d2#2|d2#3), one day on both');
      await shot(A, `${vp.width}-s3`);
      const back = (d) => (vp.touch ? A.swipe(d) : A.btn(d));   // a mouse desktop has no swipe: ‹ › turn there
      await back(-1); await A.shows(2, 3, 'd2 1 / 3', 'swipe back'); await both(A, 1, 2, 'back (d1#2|d2#1), d2 live RIGHT');
      await back(-1); await A.shows(0, 1, 'd1 1 / 2', 'swipe back'); await both(A, 0, 1, 'back (d0#1|d1#1), d1 live RIGHT');
      await back(1); await A.shows(2, 3, 'd1 2 / 2', 'swipe forward'); await both(A, 1, 2, 'forward (d1#2|d2#1)');
      await A.btn(-1); await A.shows(0, 1, 'd1 1 / 2', '‹'); await both(A, 0, 1, '‹ (d0#1|d1#1)');
      // In-place open of the day beside (Text mode: a click on its picture opens it, writes nothing), both ways.
      await textMode(A.frame);
      let s = await A.sides(); await A.page.mouse.click(A.toScreen(s[0].r, 0.5, 0.8).x, A.toScreen(s[0].r, 0.5, 0.8).y);
      await A.frame.waitForFunction(() => curId === 'd0', null, { timeout: WAIT_MS }); await A.shows(0, 1, 'd0 1 / 1', 'd0 opened in place');
      await both(A, 0, 1, 'd0 opened in place from the left picture');
      s = await A.sides(); await A.page.mouse.click(A.toScreen(s[1].r, 0.5, 0.8).x, A.toScreen(s[1].r, 0.5, 0.8).y);
      await A.frame.waitForFunction(() => curId === 'd1', null, { timeout: WAIT_MS }); await A.shows(0, 1, 'd1 1 / 2', 'd1 opened in place');
      await both(A, 0, 1, 'd1 opened in place from the right picture');
      // Zoom to one page (a finger double-tap, out of Text mode: not while typing): one label, top-left, as the single page has
      // it; back to two pages: both again.
      await drawMode(A.frame); await A.tool('pen');
      if (vp.touch) {
        s = await A.sides(); await dtap(A, s[1].r.x + s[1].r.w * 0.5, s[1].r.y + s[1].r.h * 0.5);
        await A.frame.waitForFunction(() => !document.querySelector('.pnsp-pic') || document.querySelector('.pnsp-pic').style.display === 'none', null, { timeout: WAIT_MS });
        await A.quiet(); const one = await labels(A), ink = await A.frame.evaluate(() => { const r = document.querySelector('.pan-ink').getBoundingClientRect(); return { x: r.left, w: r.width }; });
        assert.equal(one.length, 1, `zoomed: one label (${JSON.stringify(one)})`);
        assert.ok(Math.abs(one[0].r.x - (ink.x + 12 * ink.w / 816)) <= 2, 'zoomed: the label at the page\'s top-LEFT, as a single page');
        assert.equal(await A.frame.evaluate(() => document.querySelector('.pan-pageInner').dataset.dside), undefined, 'zoomed: no side mark');
        await A.frame.evaluate(() => document.querySelector('.pnsp-pill').click());
        await both(A, 0, 1, 'back to two pages');
      }
      // A resize (a wider window): the labels follow the pages.
      await A.page.setViewportSize({ width: 1920, height: 1080 }); await A.page.waitForTimeout(400);
      await both(A, 0, 1, 'resized to 1920x1080'); await shot(A, '1920');
      await A.page.setViewportSize({ width: vp.width, height: vp.height }); await A.page.waitForTimeout(400);
      const { ls } = await both(A, 0, 1, 'resized back');
      // A pen stroke that starts on the live (right) page's label writes on that page.
      const fr = await A.page.locator('#fr').boundingBox(), l = ls[1].live ? ls[1] : ls[0];
      assert.ok(l.live, 'the live page carries a label');
      const p0 = { x: fr.x + l.r.x + l.r.w / 2, y: fr.y + l.r.y + l.r.h / 2 };
      await A.stroke(p0, { x: p0.x - 60, y: p0.y + 40 });
      await A.frame.evaluate(() => pad.flush());
      await diskWait(A.page, (d) => d[1][0].length === 4, 'the stroke from the label reaches d1#1');
      assert.deepEqual(A.errs, [], 'no page error');
    } finally { await ctx.close(); }
  });
}
