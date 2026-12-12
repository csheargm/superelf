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
const day = (n) => ({ id: `day${n}`, created: at(Y, 1, n, 8), updated: at(Y, 1, n, 9),
  pages: [{ id: `p${n}a`, strokes: [], images: [], pageHtml: `<div>DAY${n}-A</div>` }, { id: `p${n}b`, strokes: [], images: [], pageHtml: `<div>DAY${n}-B</div>` }] });
const NOTES = [day(1), day(2), day(3)];
before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '' })) })); });
after(teardown);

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
const state = (f) => f.evaluate(() => ({ st: document.querySelector('.pan-stage').scrollTop, lbl: document.querySelector('.pan-lbl').dataset.page }));

async function open(p) {
  await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame: no storage */ } });
  const f = await openJournal(p);
  await f.waitForFunction(() => document.querySelector('.pan').classList.contains('pans-on') && document.querySelector('.pans-col'), null, { timeout: 15000 });
  // Day 3 (the latest seeded day, above today's page) opened by scrolling its first page to the middle.
  const pic = `canvas.pans-pg[data-key="${NOTES[2].created}:0"]`;
  await f.waitForSelector(pic, { state: 'attached', timeout: 15000 });
  await f.evaluate((s) => { const st = document.querySelector('.pan-stage'), r = document.querySelector(s).getBoundingClientRect(), sr = st.getBoundingClientRect();
    st.scrollTop += (r.top + r.height / 2) - (sr.top + sr.height / 2); }, pic);
  await f.waitForFunction(() => document.querySelector('.pan-lbl').dataset.page === '1 / 2' && /DAY3-A/.test(document.querySelector('.pan-textlayer').textContent), null, { timeout: 10000 });
  return f;
}
// The border between page 1 (live) and page 2 (a picture) just above the middle of the view: a pause with no finger would make page 2 live.
const borderAboveMiddle = (f) => f.evaluate(() => { const st = document.querySelector('.pan-stage'), sr = st.getBoundingClientRect(), li = document.querySelector('.pan-pageInner').getBoundingClientRect();
  st.scrollTop += li.bottom - (sr.top + sr.height * 0.45); return st.scrollTop; });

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
  assert.equal(s2.lbl, '2 / 2', 'CONTROL (R14): after the lift the page under the middle becomes live, as designed');
  assert.ok(Math.abs(s2.st - s1.st) <= 1, `making it live did not move the view: ${s1.st} -> ${s2.st}`);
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
  assert.ok(Math.abs(s.st - before.st) <= 1, `the follow after the lift did not move the view: ${before.st} -> ${s.st}`);
  await ctx.close();
});
