// 手指停在页缝 · A finger resting on the border between two pages in the Scroll view (owner iPad 2026-12-12: "page jumps,
// especially when pinky finger rest on border between pages"; iPhone: scrolling up and down jumps). When a resting finger's
// jitter starts a native pan, the browser cancels its POINTER (pointercancel) but the finger stays down. Counted by pointers
// alone, the view made another page live and rewrote scrollTop under the finger. The view may move only by the finger's own
// motion while any finger is on the glass. Throwaway root (helpers-note-link). PA_E2E_ENGINE=webkit runs it in Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, drawMode } from './helpers-note-link.mjs';

const Y = new Date().getFullYear(), at = (y, m, d, h) => new Date(y, m - 1, d, h).getTime();
const tooEarly = Date.now() < at(Y, 1, 4, 0) ? 'needs three earlier days in this year (runs from Jan 4)' : false;
// A wave of ink across each page, from its top to its bottom, so a page shown blank or half-drawn for a frame is seen in pixels.
const wave = (k) => Array.from({ length: 8 }, (_, j) => ({ c: '#000', w: 3, t: 'pen', p: Array.from({ length: 30 }, (_, q) => [0.05 + q * 0.03, 0.06 + j * 0.12 + 0.02 * Math.sin(q / 2 + k), 0.5]) }));
const day = (n) => ({ id: `day${n}`, created: at(Y, 1, n, 8), updated: at(Y, 1, n, 9),
  pages: [{ id: `p${n}a`, strokes: wave(n), images: [], pageHtml: `<div>DAY${n}-A</div>` }, { id: `p${n}b`, strokes: wave(n + 1), images: [], pageHtml: `<div>DAY${n}-B</div>` }] });
const NOTES = [day(1), day(2), day(3)];
before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '' })) })); });
after(teardown);

const LIFT_PX = 3;   // after the lift (no finger), the new live page may settle by zoom rounding: CI WebKit moved 2 px (run 49006874854); a jump is hundreds
const OPEN_WAIT_MS = 30000;   // CI macOS WebKit took over 10 s to open day 3 (run 49024906061)
const IDLE_WAIT_MS = 600;   // 5x the scroll view's IDLE_MS (120): long enough for a follow() to have run if it was going to
// The finger as iOS delivers it: touchstart + a touch pointerdown on the target, then, once its jitter starts a native pan,
// a pointercancel while the TOUCH stays down. The pan itself is modelled by moving scrollTop by the finger's own travel.
const FINGER = ({ x, y, phase }) => { const el = document.elementFromPoint(x, y) || document.body, id = 41;
  const pe = (t) => el.dispatchEvent(new PointerEvent(t, { pointerId: id, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, clientX: x, clientY: y, width: 20, height: 20, buttons: t === 'pointerdown' ? 1 : 0 }));
  const te = (t) => { let tc = null; try { tc = new Touch({ identifier: id, target: el, clientX: x, clientY: y, radiusX: 10, radiusY: 10 }); } catch { /* no Touch constructor: a plain event below */ }
    const list = t === 'touchstart' && tc ? [tc] : [];
    try { el.dispatchEvent(new TouchEvent(t, { touches: list, targetTouches: list, changedTouches: tc ? [tc] : [], bubbles: true, cancelable: true })); }
    catch { const ev = new Event(t, { bubbles: true }); Object.defineProperty(ev, 'touches', { value: t === 'touchstart' ? [{ identifier: id }] : [] }); el.dispatchEvent(ev); } };
  if (phase === 'down') { te('touchstart'); pe('pointerdown'); pe('pointercancel'); } else te('touchend'); };
// A Pencil stroke on the live page at the same time (the hand writing while the pinky rests).
const PEN = async ({ y }) => { const li = document.querySelector('.pan-ink'), r = li.getBoundingClientRect(), x0 = r.left + 100;
  const pe = (t, x) => li.dispatchEvent(new PointerEvent(t, { pointerId: 9, pointerType: 'pen', isPrimary: true, bubbles: true, cancelable: true, clientX: x, clientY: y, buttons: t === 'pointerup' ? 0 : 1, pressure: 0.5 }));
  pe('pointerdown', x0); for (let dx = 10; dx <= 80; dx += 10) { await new Promise((res) => requestAnimationFrame(res)); pe('pointermove', x0 + dx); } pe('pointerup', x0 + 80); };
// lbl: the LIVE page (the one written on); shown: what the counter names, the page under the middle of the view.
const state = (f) => f.evaluate(() => ({ st: document.querySelector('.pan-stage').scrollTop, lbl: document.querySelector('.pan-lbl').dataset.page, shown: document.querySelector('.pan-lbl').textContent }));

async function open(p) {
  await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame: no storage */ } });
  const f = await openJournal(p);
  await f.waitForFunction(() => document.querySelector('.pan').classList.contains('pans-on') && document.querySelector('.pans-col'), null, { timeout: OPEN_WAIT_MS });
  // Day 3 (the latest seeded day, above today's page) opened by scrolling its first page to the middle.
  const pic = `canvas.pans-pg[data-key="${NOTES[2].created}:0"]`;
  await f.waitForSelector(pic, { state: 'attached', timeout: OPEN_WAIT_MS });
  await f.evaluate((s) => { const st = document.querySelector('.pan-stage'), r = document.querySelector(s).getBoundingClientRect(), sr = st.getBoundingClientRect();
    st.scrollTop += (r.top + r.height / 2) - (sr.top + sr.height / 2); }, pic);
  await f.waitForFunction(() => document.querySelector('.pan-lbl').textContent === '1 / 2' && document.querySelector('canvas.pans-pg[data-d="0"][data-i="1"]'), null, { timeout: OPEN_WAIT_MS });
  await f.evaluate(() => pad.goPage(0));   // page 1 live (the day may open on its last page): the tests below start from it
  await new Promise((r) => setTimeout(r, 400));   // its layout (brought to the top of the view) runs once the view is still
  await f.waitForFunction(() => document.querySelector('.pan-lbl').dataset.page === '1 / 2' && /DAY3-A/.test(document.querySelector('.pan-textlayer').textContent), null, { timeout: OPEN_WAIT_MS });
  return f;
}
// The border between page 1 (live) and page 2 (a picture) a fifth of the view above the middle: past the scroll view's hold
// so page 2 is under the middle: the counter names it, and no pause makes it live (only a pen on it does).
const BORDER_AT = 0.3;
const borderAboveMiddle = (f) => f.evaluate((at) => { const st = document.querySelector('.pan-stage'), sr = st.getBoundingClientRect(), li = document.querySelector('.pan-pageInner').getBoundingClientRect();
  st.scrollTop += li.bottom - (sr.top + sr.height * at); return st.scrollTop; }, BORDER_AT);

test('scroll view, iPad: a pinky resting on the page border while the Pencil writes: no page switch, no jump', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 1032, height: 1376 }, hasTouch: true }); const p = await ctx.newPage();
  const f = await open(p);
  await drawMode(f); await f.evaluate(() => document.querySelector('.pan-tool[data-tool="pen"]').click());
  const at0 = await borderAboveMiddle(f);
  const gap = await f.evaluate(() => { const sr = document.querySelector('.pan-stage').getBoundingClientRect(); return { x: sr.left + sr.width * 0.8, y: sr.top + sr.height * 0.45 }; });
  await f.evaluate(FINGER, { ...gap, phase: 'down' });
  const s0 = await state(f);
  assert.equal(s0.lbl, '1 / 2', `CONTROL (R14): page 1 is live before the rest (${JSON.stringify(at0)})`);
  // Jitter: the pinky's own travel, 2 px down and back, as a native pan would move the view.
  for (const dy of [2, -1, -1]) await f.evaluate((d) => { document.querySelector('.pan-stage').scrollTop += d; }, dy);
  const y = await f.evaluate(() => { const sr = document.querySelector('.pan-stage').getBoundingClientRect(); return sr.top + sr.height * 0.25; });
  await f.evaluate(PEN, { y });
  await p.waitForTimeout(IDLE_WAIT_MS);
  const s1 = await state(f);
  assert.equal(s1.lbl, '1 / 2', 'no page became live under the resting finger');
  assert.ok(Math.abs(s1.st - s0.st) <= 1, `the view moved only by the finger's own travel (net 0): ${s0.st} -> ${s1.st}`);
  await f.evaluate(FINGER, { ...gap, phase: 'up' });
  await p.waitForTimeout(IDLE_WAIT_MS);
  const s2 = await state(f);
  assert.equal(s2.shown, '2 / 2', 'CONTROL (R14): page 2 is under the middle; the counter names it');
  assert.equal(s2.lbl, '1 / 2', 'the settle after the lift swaps no layer: the live page stays (owner plan 2026-12-12)');
  assert.ok(Math.abs(s2.st - s1.st) <= 1, `the settle did not move the view: ${s1.st} -> ${s2.st}`);
  await ctx.close();
});

test('scroll view, phone: one finger scrolls up and down across a page border with pauses: no switch, no jump while held', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }); const p = await ctx.newPage();
  const f = await open(p);
  await borderAboveMiddle(f);
  const pt = await f.evaluate(() => { const sr = document.querySelector('.pan-stage').getBoundingClientRect(); return { x: sr.left + sr.width / 2, y: sr.top + sr.height / 2 }; });
  await f.evaluate(FINGER, { ...pt, phase: 'down' });
  let last = await state(f);
  for (const dy of [120, -240, 200, -80]) {   // down past the border, back up past it, down, up: a pause after each
    await f.evaluate((d) => { document.querySelector('.pan-stage').scrollTop += d; }, dy);
    const moved = await state(f);
    await p.waitForTimeout(IDLE_WAIT_MS);
    const s = await state(f);
    assert.equal(s.lbl, last.lbl, `no page switch while the finger is down (after ${dy})`);
    assert.ok(Math.abs(s.st - moved.st) <= 1, `no jump while held (after ${dy}): ${moved.st} -> ${s.st}`);
    last = s;
  }
  await f.evaluate(FINGER, { ...pt, phase: 'up' });
  const before = await state(f);
  await p.waitForTimeout(IDLE_WAIT_MS);
  const s = await state(f);
  assert.ok(Math.abs(s.st - before.st) <= LIFT_PX, `the follow after the lift did not move the view: ${before.st} -> ${s.st}`);
  await ctx.close();
});

// 甩动跨天 · A fling across a day boundary (owner iPad video 2026-12-12: the view stuck for seconds, then jumped). A day opens
// when scrolling pauses; when the reader flicks again while it is still opening, the relayout at its end rewrote scrollTop
// mid-fling, which on iOS stops the fling dead (the stall) or throws it back (the jump). Nothing but the fling may move the
// view until it stops; the held relayout runs once the view is still.
const FLING_MS = 1200, FLING_STEP_PX = 14, FLICK_MS = 150;   // guessed: ~840 px/s at 60 Hz, a medium flick; its finger down ~150 ms
// In the page: the moment the day starts opening (the pans-busy class), a finger lands and flicks, then the momentum runs.
// Started from the class change itself, so the day is certainly still opening when the flick begins (no timing luck).
const ARM = ({ ms, px, lift, pt, FINGER }) => { const st = document.querySelector('.pan-stage'), pan = document.querySelector('.pan'),
  d = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop'), finger = eval(FINGER), w = [], busy = [];   // the same helper, in the page
  // Every scrollTop write the PAGE makes while the fling runs is counted; the fling writes through the prototype, past the count.
  let fl = false; Object.defineProperty(st, 'scrollTop', { configurable: true, get() { return d.get.call(this); },
    set(v) { if (fl) w.push([Math.round(d.get.call(this)), Math.round(v)]); d.set.call(this, v); } });
  window.__fling = new Promise((done) => { const mo = new MutationObserver(async () => { const on = pan.classList.contains('pans-busy'); busy.push([on, performance.now()]);
    if (!on || fl || busy.length > 1) return;
    fl = true; finger({ ...pt, phase: 'down' }); let want = d.get.call(st), bad = 0, up = false; const t0 = performance.now();
    while (performance.now() - t0 < ms) { if (!up && performance.now() - t0 > lift) { finger({ ...pt, phase: 'up' }); up = true; }
      want -= px; d.set.call(st, want); await new Promise((res) => requestAnimationFrame(res)); if (Math.abs(d.get.call(st) - want) > 1) { bad++; want = d.get.call(st); } }
    fl = false; mo.disconnect(); done({ writes: w, bad, t0, busy }); });
    mo.observe(pan, { attributes: true, attributeFilter: ['class'] }); }); };
test('scroll view: a fling started while a day opens is never written over (no stall, no jump)', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 1032, height: 1376 }, hasTouch: true }); const p = await ctx.newPage();
  const f = await open(p);
  const pic = `canvas.pans-pg[data-key="${NOTES[1].created}:1"]`;   // day 2's last page
  await f.waitForSelector(pic, { state: 'attached', timeout: OPEN_WAIT_MS });
  const pt = await f.evaluate(() => { const sr = document.querySelector('.pan-stage').getBoundingClientRect(); return { x: sr.left + sr.width / 2, y: sr.top + sr.height / 2 }; });
  await f.evaluate(ARM, { ms: FLING_MS, px: FLING_STEP_PX, lift: FLICK_MS, pt, FINGER: '(' + FINGER.toString() + ')' });
  // Day 2's last page to the middle, then a pause: the view opens day 2, and the armed flick starts with it.
  await f.evaluate((s) => { const st = document.querySelector('.pan-stage'), r = document.querySelector(s).getBoundingClientRect(), sr = st.getBoundingClientRect();
    st.scrollTop += (r.top + r.height / 2) - (sr.top + sr.height / 2); }, pic);
  const r = await f.evaluate(() => window.__fling);
  assert.ok(r.busy.some(([on, t]) => !on && t > r.t0), `CONTROL (R14): the day finished opening during the fling, so its relayout came mid-fling: ${JSON.stringify(r.busy)} t0 ${r.t0}`);
  assert.deepEqual(r.writes, [], `the page wrote scrollTop during the fling: ${JSON.stringify(r.writes)}`);
  assert.equal(r.bad, 0, 'the view followed the fling every frame (nothing moved it but the fling)');
  // CONTROL (R14): once still, the held relayout runs and the view settles (no day left half open).
  await f.waitForFunction(() => !document.querySelector('.pan').classList.contains('pans-busy'), null, { timeout: 10000 });
  await ctx.close();
});

// 换页不闪 · The page number changes and nothing else does (owner iPad video 2026-12-12, v5.64.4: "a flick whenever the page
// numbers changes"). Since the per-page router (owner plan 2026-12-12) the number is a label and no layer swaps. Every frame from the lift
// until the switch settles must match, in pixels, the frame before it (the toolbar and its label are left out).
const FRAMES = 12, MAX_FRAMES = 80;   // 12 frames after the switch: past its paint; 80 bounds the wait for the switch itself
test('scroll view: when the page number changes, the pages in view do not redraw (no flicker)', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 1032, height: 1376 }, hasTouch: true }); const p = await ctx.newPage();
  const f = await open(p);
  await borderAboveMiddle(f);
  const gap = await f.evaluate(() => { const sr = document.querySelector('.pan-stage').getBoundingClientRect(); return { x: sr.left + sr.width * 0.8, y: sr.top + sr.height * 0.45 }; });
  await f.evaluate(FINGER, { ...gap, phase: 'down' });
  await p.waitForTimeout(IDLE_WAIT_MS);   // everything near is painted
  const box = await f.evaluate(() => { const r = document.querySelector('.pan-stage').getBoundingClientRect(), t = document.querySelector('.pan-toolbar, .pan-tools');
    const bottom = t ? Math.min(r.bottom, t.getBoundingClientRect().top) : r.bottom; return { x: r.left, y: r.top, width: r.width, height: Math.max(1, bottom - r.top - 4) }; });
  const off = await (await f.frameElement()).boundingBox();
  const clip = { x: off.x + box.x, y: off.y + box.y, width: box.width, height: box.height };
  const before = await p.screenshot({ clip });
  // Where the view is: scrollTop and the on-screen y of every page border in view (owner: the screen also SHIFTS at settle).
  const where = () => f.evaluate(() => { const st = document.querySelector('.pan-stage'), sr = st.getBoundingClientRect();
    return { st: st.scrollTop, borders: [...document.querySelectorAll('.pans-sep')].map((e) => e.getBoundingClientRect().top).filter((y) => y > sr.top && y < sr.bottom) }; });
  const w0 = await where();
  assert.equal((await state(f)).lbl, '1 / 2', 'CONTROL (R14): page 1 is live before the lift');
  await f.evaluate(FINGER, { ...gap, phase: 'up' });
  let changed = 0;
  // Frames until the page number changes, then FRAMES more (the switch's own paint), at most MAX_FRAMES in all.
  let after = 0, n = 0;
  while (after < FRAMES && n++ < MAX_FRAMES) { const shot = await p.screenshot({ clip }); if (!shot.equals(before)) changed++;
    if (after || (await state(f)).shown !== '1 / 2') after++; }
  assert.equal((await state(f)).shown, '2 / 2', 'CONTROL (R14): the page number did change');
  assert.equal((await state(f)).lbl, '1 / 2', 'no layer swap: the live page stays the one written on');
  const w1 = await where();
  assert.ok(w0.borders.length > 0, 'CONTROL (R14): a page border is in view');
  assert.deepEqual(w1, w0, 'the settle moved nothing: scrollTop and every border in view stay exactly where they were');
  assert.equal(changed, 0, `the pages in view redrew while the page number changed (${changed} of ${FRAMES} frames differ)`);
  await ctx.close();
});

// 两页各半 · The view resting half on each page (owner iPad video 2026-12-12): the live page holds, nothing redraws for 2 s.
const HOLD_SHOTS = 20, HOLD_GAP_MS = 100;   // 20 frames 100 ms apart: the owner's 2 s
test('scroll view: resting 50/50 between two pages, the page number holds and nothing redraws for 2 s', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 1032, height: 1376 }, hasTouch: true }); const p = await ctx.newPage();
  const f = await open(p);
  await f.evaluate(() => { const st = document.querySelector('.pan-stage'), sr = st.getBoundingClientRect(), li = document.querySelector('.pan-pageInner').getBoundingClientRect();
    st.scrollTop += li.bottom - (sr.top + sr.height * 0.5); });
  await p.waitForTimeout(IDLE_WAIT_MS);
  const lbl = (await state(f)).lbl;
  const box = await f.evaluate(() => { const r = document.querySelector('.pan-stage').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height * 0.7 }; });
  const off = await (await f.frameElement()).boundingBox(), clip = { x: off.x + box.x, y: off.y + box.y, width: box.width, height: box.height };
  const first = await p.screenshot({ clip }); let changed = 0;
  for (let i = 0; i < HOLD_SHOTS; i++) { await p.waitForTimeout(HOLD_GAP_MS); if (!(await p.screenshot({ clip })).equals(first)) changed++; }
  assert.equal((await state(f)).lbl, lbl, 'the page number held');
  assert.equal(changed, 0, `the pages redrew while resting (${changed} of ${HOLD_SHOTS} frames differ)`);
  await ctx.close();
});
