// 选择后拖动不崩溃 · A finger moving a handwriting selection in the Journal's Scroll view (owner iPad video 2026-12-14:
// Select, a finger box around three lines, a finger drag on the selection; the ink vanished, a black canvas showed, then
// Safari's "A problem repeatedly occurred"). On a throwaway root (helpers-note-link: never the live node), iPad 13" in
// portrait at 2x with touch. PA_E2E_ENGINE=webkit runs it in Safari's engine. [webkit-ci]
// What it pins, the user's flow first:
//   1. In Select a finger is the selection's, never also the column's native scroll (no pan-y, its touches are held).
//   2. The moved ink is all there: on screen, on disk, and after a reload.
//   3. The canvases stay inside the pad's total budget (PANote.ink.TOTAL_CANVAS_PX); the hidden page-turn layer holds none.
//   4. A canvas iOS refuses (no pixels) shows a message, never a dead page, and the ink still saves.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, drawMode, flashText } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';
import { readNoteJson } from '../lib/page-store.mjs';   // a note saved by pages reads as written (ADR 0056)

const Y = new Date().getFullYear(), at = (y, m, d, h) => new Date(y, m - 1, d, h).getTime();
const tooEarly = Date.now() < at(Y, 1, 4, 0) ? 'needs three earlier days in this year (runs from Jan 4)' : false;
// Three written lines inside a drawn box, in the lower half of the page (as in the owner's video).
const line = (y) => ({ t: 'pen', c: '#2a7a3a', w: 0.004, p: [[0.25, y, 0.6], [0.4, y - 0.01, 0.6], [0.55, y + 0.01, 0.6], [0.7, y, 0.6]] });
const box = { t: 'pen', c: '#2a7a3a', w: 0.003, p: [[0.2, 0.74, 0.5], [0.8, 0.74, 0.5], [0.8, 0.98, 0.5], [0.2, 0.98, 0.5], [0.2, 0.74, 0.5]] };
const INK = [line(0.8), line(0.87), line(0.94), box].map((s, i) => ({ id: `s${i}`, ...s }));
const day = (n) => ({ id: `day${n}`, created: at(Y, 1, n, 8), updated: at(Y, 1, n, 9),
  pages: [{ id: `p${n}a`, strokes: INK.map((s) => ({ ...s, id: `${s.id}d${n}`, p: s.p.map((q) => [...q]) })), images: [], pageHtml: '' }] });
const NOTES = [day(1), day(2), day(3)];
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '' })) }));
}
const onDiskNote = (id) => { try { return readNoteJson(path.join(notesDir(), `entry-${id}.json`)); } catch { return null; /* mid-write: the next poll reads it */ } };
before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); seed(); });
after(teardown);

const IPAD13 = { viewport: { width: 1032, height: 1376 }, deviceScaleFactor: 2, hasTouch: true };   // iPad Air 13" portrait: the largest page a user sees
// Every canvas the app frame makes, detached ones too (the offscreen ink copy, the pictures' scratch), and uncaught errors.
const PROBE = () => {
  const all = []; const ce = Document.prototype.createElement;
  Document.prototype.createElement = function (t, o) { const e = ce.call(this, t, o); if (String(t).toLowerCase() === 'canvas') all.push(e); return e; };
  window.__canvasPx = () => { let n = 0; for (const c of new Set([...all, ...document.querySelectorAll('canvas')])) n += c.width * c.height; return n; };
  window.__errs = []; addEventListener('error', (e) => window.__errs.push(String(e.message)));
  // iOS past its canvas memory: a big canvas gets no context. Off until a test turns it on.
  const gc = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (...a) { return window.__refuse && this.width * this.height > 1e6 ? null : gc.apply(this, a); };
};
// A finger on the live ink layer, as iPad Safari sends it: pointer events (pointerType touch) aimed at the element it began on.
const FINGER = async ({ pts }) => { const ink = document.querySelector('.pan-ink'), id = 31;
  const pe = (t, [x, y]) => ink.dispatchEvent(new PointerEvent(t, { pointerId: id, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, composed: true,
    clientX: x, clientY: y, buttons: t === 'pointerup' ? 0 : 1, pressure: t === 'pointerup' ? 0 : 0.5, width: 20, height: 20 }));
  pe('pointerdown', pts[0]);
  for (const q of pts.slice(1)) { await new Promise((r) => requestAnimationFrame(r)); pe('pointermove', q); }
  pe('pointerup', pts[pts.length - 1]); };
// A page point (x, y normalised by the page WIDTH, as strokes are stored) in client px.
const client = (f, x, y) => f.evaluate(([x, y]) => { const r = document.querySelector('.pan-ink').getBoundingClientRect(); return [r.left + x * r.width, r.top + y * r.width]; }, [x, y]);
// Device pixels with ink on the live ink canvas inside the box (the page is not blank).
const inkedPx = (f) => f.evaluate(() => { const c = document.querySelector('.pan-ink'), x = c.getContext('2d'), d = x.getImageData(0, 0, c.width, c.height).data;
  let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++; return n; });
async function openScroll(ctx) {
  const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame: no storage */ } });
  const frame = await openJournal(p);
  await frame.waitForFunction(() => document.querySelector('.pan').classList.contains('pans-on') && document.querySelector('.pans-col'));
  await drawMode(frame);
  await frame.evaluate(() => { const st = document.querySelector('.pan-stage'), r = document.querySelector('.pan-pageInner').getBoundingClientRect(), sr = st.getBoundingClientRect();
    st.scrollTop += r.top - sr.top; });   // the live page (day 3) at the top of the view, its box in view
  await new Promise((r) => setTimeout(r, 600));   // the column settles (follow, pictures painted)
  return { p, frame };
}

test('scroll view, Select: a finger boxes the handwriting and drags it; the ink moves, stays on screen and on disk, no crash', { skip: skip || tooEarly, timeout: 180000 }, async () => {
  const ctx = await newContext(IPAD13); await ctx.addInitScript(PROBE);
  let { p, frame } = await openScroll(ctx);
  await frame.evaluate(() => document.querySelector('.pan-tool[data-tool="select"]').click());
  // 1. Select owns the finger: no native pan-y on the stage, and a finger's touchstart on the ink is held from the browser.
  assert.equal(await frame.evaluate(() => document.querySelector('.pan-stage').classList.contains('pan-native')), false, 'no native finger scroll in Select');
  const held = await frame.evaluate(() => { const e = new TouchEvent('touchstart', { bubbles: true, cancelable: true }); document.querySelector('.pan-ink').dispatchEvent(e); return e.defaultPrevented; });
  assert.equal(held, true, 'a finger on the ink in Select does not also start a native scroll');
  // The owner's flow: a finger box around the three lines and the drawn frame, then a finger drag on the selection, up and right.
  await frame.evaluate(FINGER, { pts: [await client(frame, 0.15, 0.7), await client(frame, 0.5, 0.85), await client(frame, 0.85, 1.0)] });
  const from = await client(frame, 0.5, 0.86), to = [from[0] + 60, from[1] - 60];
  await frame.evaluate(FINGER, { pts: [from, [from[0] + 15, from[1] - 15], [from[0] + 30, from[1] - 30], [from[0] + 45, from[1] - 45], to] });
  const dx = await frame.evaluate((d) => d / document.querySelector('.pan-ink').getBoundingClientRect().width, 60);
  // 2. All four strokes moved together, saved, none lost.
  await waitFor(() => { const n = onDiskNote('day3'); return n && n.pages[0].strokes.length === INK.length && Math.abs(n.pages[0].strokes[0].p[0][0] - (0.25 + dx)) < 0.005; },
    'the moved selection saved to day 3', { timeoutMs: 10000 });
  const saved = onDiskNote('day3').pages[0].strokes;
  for (let i = 0; i < INK.length; i++) assert.ok(Math.abs(saved[i].p[0][0] - (INK[i].p[0][0] + dx)) < 0.005 && Math.abs(saved[i].p[0][1] - (INK[i].p[0][1] - dx)) < 0.005, `stroke ${i} moved with the others`);
  assert.ok(await inkedPx(frame) > 1000, 'the ink is still on screen after the move (the page is not blank)');
  // 3. Inside the budget, and the hidden page-turn layer holds nothing in the scroll view.
  const mem = await frame.evaluate(() => ({ px: window.__canvasPx(), cap: window.PANote.ink.TOTAL_CANVAS_PX, flip: document.querySelector('.pan-flip').width * document.querySelector('.pan-flip').height }));
  assert.equal(mem.flip, 0, 'the scroll view never turns a page: its flip canvas holds no pixels');
  assert.ok(mem.cap > 0 && mem.px <= mem.cap, `all canvases together stay inside the budget (${mem.px} px of ${mem.cap})`);
  assert.deepEqual(await frame.evaluate(() => window.__errs), [], 'no uncaught error');
  // Reopened from the saved state: the same four strokes, drawn.
  await p.close(); ({ p, frame } = await openScroll(ctx));
  assert.ok(await inkedPx(frame) > 1000, 'the moved ink shows after a reload');
  assert.equal(onDiskNote('day3').pages[0].strokes.length, INK.length, 'still four strokes after the reload');
  assert.deepEqual(await frame.evaluate(() => window.__errs), [], 'no uncaught error after the reload');
  await ctx.close();
});

test('canvas memory refused (as iOS does past its limit): a message, a live page, and the ink still saves', { skip: skip || tooEarly, timeout: 180000 }, async () => {
  const ctx = await newContext(IPAD13); await ctx.addInitScript(PROBE);
  const { p, frame } = await openScroll(ctx);
  await frame.evaluate(() => { window.__refuse = true; });
  await p.setViewportSize({ width: 1000, height: 1376 });   // a relayout: every page canvas is backed again
  await waitFor(async () => /^内存不足：笔迹已保存/.test(await flashText(frame)), 'the user is told the ink cannot be drawn now (R5)', { timeoutMs: 5000 });
  assert.deepEqual(await frame.evaluate(() => window.__errs), [], 'no uncaught error: the page is alive');
  // A Pencil stroke on the page that cannot be drawn is still kept and saved.
  await frame.evaluate(() => document.querySelector('.pan-tool[data-tool="pen"]').click());
  await frame.evaluate(async ([x, y]) => { const ink = document.querySelector('.pan-ink'), id = 9;
    const pe = (t, dx) => ink.dispatchEvent(new PointerEvent(t, { pointerId: id, pointerType: 'pen', isPrimary: true, bubbles: true, cancelable: true, composed: true,
      clientX: x + dx, clientY: y, buttons: t === 'pointerup' ? 0 : 1, pressure: t === 'pointerup' ? 0 : 0.5 }));
    pe('pointerdown', 0); for (const dx of [10, 20, 30, 40, 50]) { await new Promise((r) => requestAnimationFrame(r)); pe('pointermove', dx); } pe('pointerup', 50); },
  await client(frame, 0.3, 0.3));
  await waitFor(() => { const n = onDiskNote('day3'); return n && n.pages[0].strokes.length === INK.length + 1; }, 'the new stroke saved though nothing could draw it', { timeoutMs: 10000 });
  assert.deepEqual(await frame.evaluate(() => window.__errs), [], 'still no uncaught error');
  await ctx.close();
});

// Reviewer finding (fix branch, iPad 13" landscape): the live page's own canvases left about 10.6M px of the budget, a
// full-resolution picture needs about 19.6M (it and its scratch), so the day above stayed an empty card in view and a
// false "Low memory" message showed. Short of room a picture is drawn at a lower resolution instead (never refused).
test('iPad 13" landscape: the neighbour page in view is drawn, inside the budget, with no low-memory message', { skip: skip || tooEarly, timeout: 180000 }, async () => {
  const ctx = await newContext({ ...IPAD13, viewport: { width: 1376, height: 1032 } }); await ctx.addInitScript(PROBE);
  const { frame } = await openScroll(ctx);
  await frame.evaluate(() => { window.__flashes = [];   // every message shown, however short (the flash element is made on first use)
    new MutationObserver(() => { const f = document.querySelector('.pan-flash.on'); if (f) window.__flashes.push(f.textContent); })
      .observe(document.querySelector('.pan'), { attributes: true, attributeFilter: ['class'], childList: true, characterData: true, subtree: true }); });
  // The top of the live page (day 3) at 40% of the view: day 2's last page fills the view above it, the middle stays on day 3.
  await frame.evaluate(() => { const st = document.querySelector('.pan-stage'), r = document.querySelector('.pan-pageInner').getBoundingClientRect(), sr = st.getBoundingClientRect();
    st.scrollTop += r.top - sr.top - st.clientHeight * 0.4; });
  const above = () => frame.evaluate(() => { const st = document.querySelector('.pan-stage').getBoundingClientRect();
    const c = [...document.querySelectorAll('.pans-pg')].find((x) => x.dataset.d === '-1' && x.getBoundingClientRect().bottom > st.top + 10);
    if (!c || !c.width) return { px: 0 };
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let ink = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 0 && d[i + 1] > d[i] + 40) ink++;   // the green ink, not the paper
    return { px: c.width * c.height, ink }; });
  await waitFor(async () => (await above()).ink > 100, 'the day above the live page is drawn with its ink while in view', { timeoutMs: 10000 });
  const mem = await frame.evaluate(() => ({ px: window.__canvasPx(), cap: window.PANote.ink.TOTAL_CANVAS_PX }));
  assert.ok(mem.px <= mem.cap, `all canvases together stay inside the budget (${mem.px} px of ${mem.cap})`);
  assert.deepEqual((await frame.evaluate(() => window.__flashes)).filter((t) => /内存/.test(t)), [], 'no low-memory message: the picture was drawn smaller instead');
  assert.deepEqual(await frame.evaluate(() => window.__errs), [], 'no uncaught error');
  await ctx.close();
});
