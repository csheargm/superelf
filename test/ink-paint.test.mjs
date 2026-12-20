// PAInkPaint (web/ink-paint.inline.html): a pen lift on the verses repaints only the box that changed.
// SCAR (owner, 2026-12-13, iPad + Apple Pencil, John 4): "Pencil writing strokes on Bible verses is slow
// and delayed". Each pen lift re-allocated, cleared and redrew the whole chapter-tall canvas, and the
// Bible host rewrote every verse's number; on a long chapter that stalled the main thread once per stroke.
// These tests pin the invariants on the shipped code in the fake layout DOM (test/helpers-ink-dom.mjs);
// the real browser is test/ink-paint-e2e.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, ENG_INK } from './helpers-app.mjs';
import { makeDom, VERSES, penStroke, PAINT, COMPONENT } from './helpers-ink-dom.mjs';

// A renderer that records which strokes were drawn (by their first point), with the real one's surface.
// liftTail is the shipped one: the lift point changes what is stored, so a fake would be a more lenient mock (R14).
function recorder() { const drawn = []; return { drawn, ink: { MAX_CANVAS_PX: 16e6, drawStroke: (ctx, pts) => drawn.push(pts[0]), segTo() {}, guardInk() {}, liftTail: ENG_INK.liftTail } }; }
function mount() {
  const dom = makeDom({ width: 400 }), rec = recorder();
  for (const v of VERSES) dom.addVerse(...v);
  const I = dom.PAInkAnchor.attach({ container: dom.container, ink: rec.ink });
  const canvas = dom.container.children.find((c) => c.className === 'pia-ink');
  let w = canvas.width, sets = 0;   // every assignment of canvas.width re-allocates and clears the backing store
  Object.defineProperty(canvas, 'width', { get: () => w, set: (v) => { w = v; sets++; } });
  return { dom, I, rec, canvas, sets: () => sets };
}
const area = (b) => Math.max(0, b.r - b.l) * Math.max(0, b.b - b.t);

test('a pen lift repaints only the box round the new stroke: the backing store is kept and other ink is not redrawn', () => {
  const { dom, I, rec, canvas, sets } = mount();
  assert.equal(I.painted().full, true, 'the first paint is the whole canvas');
  penStroke(dom, dom.verses[0].en, 0, 3);
  const first = I.painted(), whole = parseFloat(canvas.style.width) * parseFloat(canvas.style.height);
  assert.equal(first.full, false, 'a pen lift is not a whole-canvas repaint');
  assert.equal(sets(), 0, 'the backing store was not re-allocated');
  assert.ok(area(first.box) > 0 && area(first.box) < whole / 4, `only a part of the canvas: ${JSON.stringify(first.box)} of ${whole}`);
  const at = I.placements()[0].at;
  assert.ok(first.box.l <= at.ox && first.box.t <= at.oy && first.box.r > at.ox && first.box.b > at.oy, 'the box holds the new stroke');
  rec.drawn.length = 0;
  penStroke(dom, dom.verses[1].zh, 0, 3, 8);
  assert.equal(I.groups().length, 2);
  assert.equal(I.painted().full, false);
  assert.equal(rec.drawn.length, 1, 'the stroke on the other verse is outside the box and is not drawn again');
  assert.equal(sets(), 0);
});

test('undo, redo and clear repaint a box too; a layout change repaints the whole canvas', () => {
  const { dom, I, sets } = mount();
  penStroke(dom, dom.verses[0].en, 0, 3); penStroke(dom, dom.verses[1].zh, 0, 3, 8);
  const b2 = I.painted().box;
  assert.equal(I.undo(), true); assert.equal(I.painted().full, false); assert.deepEqual(I.painted().box, b2, 'undo clears the box the stroke was in');
  assert.equal(I.redo(), true); assert.equal(I.painted().full, false);
  I.clear(); assert.equal(I.painted().full, false); assert.ok(area(I.painted().box) > area(b2), 'clear covers both strokes');
  assert.equal(sets(), 0);
  I.undo(); dom.L.width = 300;   // the list got narrower: the lines wrap, the content is taller
  I.render();
  assert.equal(I.painted().full, true, 'the host said the layout changed: everything is redone');
  assert.ok(sets() > 0, 'and the backing store follows the new size');
  dom.fire('w:resize', {}); dom.flush();
  assert.equal(I.painted().full, true, 'a window resize redoes the whole canvas');
});

test('a content size that changes without a word from the host is still caught: whole repaint', () => {
  const { dom, I } = mount();
  penStroke(dom, dom.verses[0].en, 0, 3);
  dom.addVerse(18, 'Whoever believes in Him is not condemned', '信他的人不被定罪');   // taller content, no render()
  penStroke(dom, dom.verses[1].zh, 0, 3, 8);
  assert.equal(I.painted().full, true);
});

test('a cancelled stroke clears only its live ink box and keeps the ink that was there', () => {
  const { dom, I, rec } = mount();
  penStroke(dom, dom.verses[0].en, 0, 3); rec.drawn.length = 0;
  dom.fire('w:pointercancel', { pointerId: 99 });   // not this component's pointer
  dom.fire('pointerdown:capture', dom.ev('pointerdown', { pointerType: 'pen', pointerId: 5, clientX: 40, clientY: 40, pressure: 0.5 }));
  dom.fire('w:pointercancel', { pointerId: 5 });    // a cancelled stroke: its live ink box is cleared, the old ink there redrawn
  assert.equal(I.painted().full, false);
  assert.equal(I.groups().length, 1);
});

test('PAInkPaint.changed and snap: moved, new and gone groups make the box; whole device pixels', () => {
  const win = {}; new Function('window', PAINT.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1])(win);   // eslint-disable-line no-new-func
  const P = win.PAInkPaint, g = (x) => ({ strokes: [{ p: [[0, 0], [x, 10]], w: 2 }] });
  const a = g(10), b = g(20), c = g(30), shown = new Map(), next = new Map();
  assert.equal(P.changed(new Map(), [], new Map()), null, 'nothing shown, nothing placed');
  const d0 = P.changed(shown, [{ g: a, at: { ox: 100, oy: 100, s: 1 } }, { g: b, at: { ox: 300, oy: 100, s: 1 } }], next);
  assert.deepEqual(d0, { l: 100 - 2 - P.EDGE, t: 100 - 2 - P.EDGE, r: 320 + 2 + P.EDGE, b: 110 + 2 + P.EDGE }, 'two new groups: both boxes, widened by the line width and EDGE');
  const n2 = new Map();
  const d1 = P.changed(next, [{ g: a, at: { ox: 100 + P.SAME / 2, oy: 100, s: 1 } }, { g: c, at: { ox: 500, oy: 500, s: 2 } }], n2);
  assert.equal(n2.get(a), next.get(a), 'a group that did not move keeps its old record (float noise never adds up)');
  assert.equal(d1.l, 300 - 2 - P.EDGE, 'the gone group b is in the box');
  assert.equal(d1.r, 500 + 30 * 2 + 2 * 2 + P.EDGE, 'the new group c at scale 2 is in the box');
  assert.equal(P.changed(n2, [{ g: a, at: { ox: 100, oy: 100, s: 1 } }, { g: c, at: null }], new Map()).t, 500 - 4 - P.EDGE, 'a group with no place any more: its old box');
  assert.deepEqual(P.snap({ l: 10.3, t: -5, r: 20.2, b: 9000 }, 1000, 800, 1.5), { l: Math.floor(10.3 * 1.5) / 1.5, t: 0, r: Math.ceil(20.2 * 1.5) / 1.5, b: 800 });
});

// The same faulty pattern, scanned for (known limits: these exact spellings, in these files).
test('no whole-canvas work at a pen lift, in the source: the component has no size() of its own; the host writes only a changed verse dot', () => {
  assert.doesNotMatch(COMPONENT, /canvas\.(width|height)\s*=/, 'PAInkAnchor never sizes the backing store itself (PAInkPaint does, only when the size changed)');
  assert.doesNotMatch(COMPONENT, /clearRect\(/, 'PAInkAnchor never clears the canvas itself');
  assert.equal(PAINT.split('canvas.width=').length, 2, 'ONE place assigns the backing store');
  for (const app of ['workspace', 'workspace.example', 'shared-apps'].map((d) => path.join(ROOT, d, d === 'shared-apps' ? '' : 'apps', 'bible', 'index.html'))) {
    let s; try { s = fs.readFileSync(app, 'utf8'); } catch { continue; }   // workspace/ may be absent on a fresh clone
    assert.doesNotMatch(s, /if\(vnum\) vnum\.innerHTML=/, `${app}: renderDots rewrote every verse number at each stroke`);
    assert.match(s, /if\(vnum&&vnum\.innerHTML!==h\) vnum\.innerHTML=h;/, `${app}: only a changed dot is written`);
  }
});

// Owner iPad 2026-12-13: verse ink lost a little at every lift. A new backing store starts with butt caps and back() set
// only the transform, so the repaint after the lift drew every stroke with flat ends (a 丶 dot fell to ~20% of its live
// size); the live stroke (drawLive) and the pad (setupCanvases) use round ends. The real pixels: test/ink-verse-pieces-e2e.
test('the verse ink canvas draws with round caps and joins after every re-allocation (the live stroke\'s shape)', () => {
  const { dom, I } = mount();
  assert.deepEqual([I.canvas.ctx.lineCap, I.canvas.ctx.lineJoin], ['round', 'round'], 'the first backing store');
  I.canvas.ctx.lineCap = 'butt'; dom.L.width = 300; I.reflow();   // a narrower list: a new backing store (assigning width resets a real context)
  assert.equal(I.painted().full, true, 'precondition: a whole repaint on a new size');
  assert.deepEqual([I.canvas.ctx.lineCap, I.canvas.ctx.lineJoin], ['round', 'round'], 'set again on the new one');
});

// 首次滚动 (owner iPad 2026-12-20): a chapter's ink arriving while the reader scrolls was drawn in ONE task the scroll waited
// behind, on a canvas re-allocated at the same size. Now a load draws the view's band at once and the rest in bands, one rAF
// at a time, and a same-size whole repaint keeps the backing store. The real browser: test/bible-ink-firstpass-e2e.test.mjs.
test('a load draws only the band round the view at once, the rest in later frames; a same-size whole repaint keeps the store', () => {
  const dom = makeDom({ width: 400 }), rec = recorder();
  for (let i = 1; i <= 30; i++) dom.addVerse(i, 'For God so loved the world ' + i, '神爱世人' + i);   // ~2,500 px: far past the 600 px view
  const I = dom.PAInkAnchor.attach({ container: dom.container, ink: rec.ink });
  const canvas = dom.container.children.find((c) => c.className === 'pia-ink');
  let w = canvas.width, sets = 0; Object.defineProperty(canvas, 'width', { get: () => w, set: (v) => { w = v; sets++; } });
  const groups = dom.verses.map((v) => ({ verse: +v.dataset.n, lang: 'en', charStart: 0, charEnd: 3, quote: 'For', dx: 0, dy: 20, w: 30, strokes: [{ p: [[0, 0], [28, 0]], c: '#000', w: 2, t: 'pen' }] }));
  rec.drawn.length = 0; I.load(groups);
  const view = 600 + dom.window.PAInkPaint.CFG.NEAR_PX;
  assert.ok(I.pending() > 0, 'bands are left for later frames');
  assert.ok(rec.drawn.length > 0 && rec.drawn.length < groups.length / 2, `the load drew ${rec.drawn.length} of ${groups.length} groups`);
  assert.ok(rec.drawn.every((p) => p.y < view + 30), 'only the ink round the view');
  assert.equal(sets, 0, 'the same-size store was kept, not re-allocated');
  dom.flush();
  assert.equal(I.pending(), 0, 'every band drawn');
  const ys = new Set(rec.drawn.map((p) => Math.round(p.y))), want = new Set(I.placements().map((p) => Math.round(p.at.oy)));
  assert.deepEqual([...want].filter((y) => !ys.has(y)), [], 'every group was drawn by some band');
  rec.drawn.length = 0; I.render();
  assert.equal(I.pending(), 0, 'render() (a layout change) is one whole repaint, not sliced');
  assert.equal(rec.drawn.length, groups.length);
  assert.equal(sets, 0, 'still the same store');
});
