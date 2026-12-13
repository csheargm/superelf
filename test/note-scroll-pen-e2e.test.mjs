// 下方页面用笔书写 · iPad Pencil on the lower page in the Scroll view (owner iPad 2026-12-12). Same seed as
// note-scroll-days-e2e, on a throwaway root (helpers-note-link). PA_E2E_ENGINE=webkit runs it in Safari's engine. [webkit-ci]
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

// The press iPad Safari sends for the Pencil on the LOWER page: a pen pointerdown, its moves and its lift all TARGETED AT
// THE ELEMENT IT BEGAN ON (WebKit captures a pen or touch pointer), with the stylus touch events beside them. Pictures take
// no press (pointer-events none), so that element is whatever is under the nib (owner 2026-12-12).
const IPAD_PEN = async ({ sel, y }) => { const r = document.querySelector(sel).getBoundingClientRect(), x0 = r.left + 120, id = 7, cv = document.elementFromPoint(x0, y);
  const pe = (t, x) => cv.dispatchEvent(new PointerEvent(t, { pointerId: id, pointerType: 'pen', isPrimary: true, bubbles: true, cancelable: true, composed: true,
    clientX: x, clientY: y, buttons: t === 'pointerup' ? 0 : 1, pressure: t === 'pointerup' ? 0 : 0.5 }));
  const te = (t, x) => { try { const tc = new Touch({ identifier: id, target: cv, clientX: x, clientY: y, touchType: 'stylus', force: 0.5 });
    cv.dispatchEvent(new TouchEvent(t, { touches: t === 'touchend' ? [] : [tc], targetTouches: t === 'touchend' ? [] : [tc], changedTouches: [tc], bubbles: true, cancelable: true })); } catch { /* no Touch constructor in this engine: the pointer path alone */ } };
  te('touchstart', x0); pe('pointerdown', x0);
  for (const dx of [10, 20, 30, 40, 50, 60, 70, 80, 90]) { await new Promise((res) => requestAnimationFrame(res)); te('touchmove', x0 + dx); pe('pointermove', x0 + dx); }
  pe('pointerup', x0 + 90); te('touchend', x0 + 90); };

test('scroll view, iPad Pencil on the LOWER page of two: the stroke lands there and that page becomes live', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext({ ...IPAD13, hasTouch: true }); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame: no storage */ } });
  const frame = await openJournal(p);
  await frame.waitForFunction(() => document.querySelector('.pan').classList.contains('pans-on') && document.querySelector('.pans-col'));
  await drawMode(frame); await frame.evaluate(() => document.querySelector('.pan-tool[data-tool="pen"]').click());
  // Page 1 of day 3 live, its divider at 60% of the view, page 2's picture below it.
  const pic = `canvas.pans-pg[data-key="${NOTES[2].created}:0"]`;
  await frame.evaluate((s) => { const st = document.querySelector('.pan-stage'), r = document.querySelector(s).getBoundingClientRect(), sr = st.getBoundingClientRect();
    st.scrollTop += (r.top + r.height / 2) - (sr.top + sr.height / 2); }, pic);
  await frame.waitForFunction(() => document.querySelector('.pan-lbl').textContent === '1 / 2' && document.querySelector('canvas.pans-pg[data-d="0"][data-i="0"]'), null, { timeout: 10000 });
  await frame.evaluate(() => { const st = document.querySelector('.pan-stage'), sr = st.getBoundingClientRect(), li = document.querySelector('canvas.pans-pg[data-d="0"][data-i="0"]').getBoundingClientRect();
    st.scrollTop += li.bottom - (sr.top + sr.height * 0.6); });
  await new Promise((r) => setTimeout(r, 400));
  const y = await frame.evaluate(() => { const sr = document.querySelector('.pan-stage').getBoundingClientRect(); return sr.top + sr.height * 0.8; });
  // The page ABOVE the nib must not change at all (owner iPad video 2026-12-13: a Pencil tap on the lower page showed
  // the lower page's content in the upper page's place). Its pixels and scrollTop are compared across the stroke.
  const clip = await frame.evaluate(() => { const sr = document.querySelector('.pan-stage').getBoundingClientRect(),
    li = document.querySelector('canvas.pans-pg[data-d="0"][data-i="1"]').getBoundingClientRect();
    return { x: sr.left, y: sr.top, width: sr.width, height: Math.floor(li.top - sr.top) - 2 }; });
  const top0 = await frame.evaluate(() => document.querySelector('.pan-stage').scrollTop), shot0 = await p.screenshot({ clip });
  await frame.evaluate(IPAD_PEN, { sel: 'canvas.pans-pg[data-d="0"][data-i="1"]', y });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await frame.evaluate(() => document.querySelector('.pan-stage').scrollTop), top0, 'the view did not move under the Pencil');
  assert.ok(shot0.equals(await p.screenshot({ clip })), 'the upper page shows exactly what it showed before the Pencil touched the lower page');
  assert.equal(await frame.evaluate(() => document.querySelector('.pan-lbl').dataset.page), '2 / 2', 'the lower page became live');
  await waitFor(() => { const n = onDiskNote('day3'); return n && n.pages[1].strokes.length === 1; }, 'the Pencil stroke saved to the LOWER page (day 3 page 2)', { timeoutMs: 10000 });
  assert.equal(onDiskNote('day3').pages[0].strokes.length, 1, 'the upper page keeps only its own stroke');
  assert.ok(onDiskNote('day3').pages[1].strokes[0].p.length > 3, 'the whole stroke, not only its first point (the moves reached the live page)');
  await ctx.close();
});

// 小指在哪一页 × 笔在哪一页 · A pinky resting on the upper or the lower page, crossed with the Pencil on the upper or the lower
// page (owner iPad 2026-12-12: pinky on the lower page + Pencil on the lower page failed; the other cases worked). The page
// under the Pencil gets the ink, always; a resting finger never picks the page and never changes the current page.
// The pen is aimed at whatever is under it (the live page or a picture), as the device does.
const OPEN_WAIT_MS = 30000;   // CI macOS WebKit took over 10 s to open day 3 in the third case of a file (run 49023630211)
const PEN_AT = async ({ x, y }) => { const el = document.elementFromPoint(x, y), id = 8;
  const pe = (t, dx) => el.dispatchEvent(new PointerEvent(t, { pointerId: id, pointerType: 'pen', isPrimary: true, bubbles: true, cancelable: true, composed: true,
    clientX: x + dx, clientY: y, buttons: t === 'pointerup' ? 0 : 1, pressure: t === 'pointerup' ? 0 : 0.5 }));
  pe('pointerdown', 0); for (const dx of [10, 20, 30, 40, 50, 60, 70, 80]) { await new Promise((res) => requestAnimationFrame(res)); pe('pointermove', dx); } pe('pointerup', 80); };
// The pinky as iOS delivers a resting finger: touchstart, a touch pointerdown, then pointercancel once its jitter starts a pan.
const PINKY = ({ x, y, phase }) => { const el = document.elementFromPoint(x, y) || document.body, id = 51;
  if (phase === 'up') { const ev = new Event('touchend', { bubbles: true }); Object.defineProperty(ev, 'touches', { value: [] }); el.dispatchEvent(ev); return; }
  const ev = new Event('touchstart', { bubbles: true }); Object.defineProperty(ev, 'touches', { value: [{ identifier: id }] }); el.dispatchEvent(ev);
  for (const t of ['pointerdown', 'pointercancel']) el.dispatchEvent(new PointerEvent(t, { pointerId: id, pointerType: 'touch', bubbles: true, cancelable: true, clientX: x, clientY: y, width: 30, height: 30, buttons: t === 'pointerdown' ? 1 : 0 })); };
for (const pinky of ['upper', 'lower']) for (const pen of ['upper', 'lower']) {
  test(`scroll view, iPad: pinky on the ${pinky} page, Pencil on the ${pen} page: the ink lands on the ${pen} page`, { skip: skip || tooEarly, timeout: 120000 }, async () => {
    const ctx = await newContext({ ...IPAD13, hasTouch: true }); const p = await ctx.newPage();
    await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame: no storage */ } });
    const frame = await openJournal(p);
    await frame.waitForFunction(() => document.querySelector('.pan').classList.contains('pans-on') && document.querySelector('.pans-col'));
    await drawMode(frame); await frame.evaluate(() => document.querySelector('.pan-tool[data-tool="pen"]').click());
    const pic = `canvas.pans-pg[data-key="${NOTES[2].created}:0"]`;
    await frame.evaluate((s) => { const st = document.querySelector('.pan-stage'), r = document.querySelector(s).getBoundingClientRect(), sr = st.getBoundingClientRect();
      st.scrollTop += (r.top + r.height / 2) - (sr.top + sr.height / 2); }, pic);
    await frame.waitForFunction(() => document.querySelector('.pan-lbl').textContent === '1 / 2' && document.querySelector('canvas.pans-pg[data-d="0"][data-i="0"]'), null, { timeout: OPEN_WAIT_MS });
    // Day 3 page 1 live, its bottom edge at the middle of the view: both pages about half in view.
    await frame.evaluate(() => { const st = document.querySelector('.pan-stage'), sr = st.getBoundingClientRect(), li = document.querySelector('canvas.pans-pg[data-d="0"][data-i="0"]').getBoundingClientRect();
      st.scrollTop += li.bottom - (sr.top + sr.height * 0.5); });
    await new Promise((r) => setTimeout(r, 400));
    const at = await frame.evaluate(() => { const sr = document.querySelector('.pan-stage').getBoundingClientRect();
      return { upper: { x: sr.left + sr.width * 0.3, y: sr.top + sr.height * 0.3 }, lower: { x: sr.left + sr.width * 0.3, y: sr.top + sr.height * 0.75 },
        pinkyUpper: { x: sr.left + sr.width * 0.8, y: sr.top + sr.height * 0.4 }, pinkyLower: { x: sr.left + sr.width * 0.8, y: sr.top + sr.height * 0.85 } }; });
    const n0 = onDiskNote('day3'), want = pen === 'upper' ? 0 : 1, c0 = n0.pages.map((pg) => pg.strokes.length);
    const pk = pinky === 'upper' ? at.pinkyUpper : at.pinkyLower;
    await frame.evaluate(PINKY, { ...pk, phase: 'down' });
    await frame.evaluate(PEN_AT, at[pen]);
    await waitFor(() => { const n = onDiskNote('day3'); return n && n.pages[want].strokes.length === c0[want] + 1; }, `the stroke saved to the ${pen} page (day 3 page ${want + 1})`, { timeoutMs: 10000 });
    const n1 = onDiskNote('day3');
    assert.equal(n1.pages[1 - want].strokes.length, c0[1 - want], `no stroke on the ${pen === 'upper' ? 'lower' : 'upper'} page`);
    await frame.evaluate(PINKY, { ...pk, phase: 'up' });
    await ctx.close();
  });
}
