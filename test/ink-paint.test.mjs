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
import { makeDom, VERSES, penStroke, PAINT, FRAME, COMPONENT, RH } from './helpers-ink-dom.mjs';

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

// 首次滚动 (owner iPad 2026-12-20, review the same day): a chapter's ink arriving while the reader scrolls was measured AND drawn in
// ONE task the scroll waited behind (WebKit: the load task was nearly all placements()). Now a load is PROGRESSIVE: verse units are
// placed and drawn a few per frame, nearest the view first. The real browser: test/bible-ink-firstpass-e2e.test.mjs.
const pen = (dom, pts, id) => {
  dom.fire('pointerdown:capture', dom.ev('pointerdown', { pointerType: 'pen', pointerId: id, clientX: pts[0][0], clientY: pts[0][1], pressure: 0.5 }));
  for (const [x, y] of pts.slice(1)) dom.fire('w:pointermove', dom.ev('pointermove', { pointerId: id, clientX: x, clientY: y, pressure: 0.5 }));
  dom.fire('w:pointerup', dom.ev('pointerup', { pointerId: id, clientX: pts.at(-1)[0], clientY: pts.at(-1)[1] }));
};
const TXT = (i) => ['For God so loved the world that he gave his one and only Son ' + i, '神爱世人甚至将他的独生子赐给他们叫一切信他的不至灭亡反得永生因为神差他的儿子降世 ' + i];
// Every kind of record whose place depends on others: handwriting on a line (one scale per line), letter pieces next to a
// whole-line piece (handwriting(): neighbours by LIST index, interleaved with another verse's), a word written across two
// verses (a bid cluster, moved on another width), a circle round words with writing beside it (an enclosure and its
// followers), word-pinned underlines, an orphan (its quote is gone) and an unanchored record (verse null). Written at 1024 px.
function heavyInk() {
  const dom = makeDom({ width: 1024 }), rec = recorder();
  for (let i = 1; i <= 30; i++) dom.addVerse(i, ...TXT(i));
  const I = dom.PAInkAnchor.attach({ container: dom.container, ink: rec.ink });
  const letter = (x, y, id) => pen(dom, [[x, y], [x + 5, y + 10], [x + 10, y]], id);
  let id = 1;
  for (const v of dom.verses) {
    const n = +v.dataset.n;
    for (let k = 0; k < 4; k++) letter(12 + 300 + k * 12, v.en.top + 4, id++);                    // a burst of handwriting on the en line
    penStroke(dom, v.zh, 2, 6, id++);                                                               // an underline pinned to words
    if (n % 7 === 3) { const cx = 12 + 140, cy = v.en.top + 12, pts = [];                          // a circle round words + a note beside it
      for (let a = 0; a <= 24; a++) pts.push([cx + 70 * Math.cos(a / 24 * 2.05 * Math.PI), cy + 14 * Math.sin(a / 24 * 2.05 * Math.PI)]); pen(dom, pts, id++);
      letter(cx + 80, cy - 4, id++); }
    if (n % 6 === 4) { letter(12 + 790, v.en.top + 6, id++); letter(12 + 802, v.en.top + 6, id++); letter(12 + 804, v.zh.top + 1, id++); letter(12 + 816, v.zh.top + 1, id++); }   // a word across lines
    const nx = dom.verses[n];   // a word across two VERSES: under this verse's last line, then on the next verse's first (one bid, two units' verses)
    if (n % 6 === 1 && nx) { const zb = v.zh.top + RH; letter(12 + 600, zb + 4, id++); letter(12 + 612, zb + 4, id++); letter(12 + 614, nx.en.top - 6, id++); letter(12 + 626, nx.en.top - 6, id++); }
  }
  const gs = I.groups(), piece = { p: [[0, 0, 0.5], [5, 10, 0.5], [10, 0, 0.5]], c: '#2f6fed', w: 2.2, t: 'pen' }, t5 = TXT(5)[0];
  const whole5 = { verse: 5, lang: 'en', charStart: 0, charEnd: t5.length, quote: t5, dx: 400, dy: 0, w: 300, strokes: [piece] };   // written on a 300 px column: its line wrapped there
  const nine = (c) => ({ verse: 9, lang: 'zh', charStart: c, charEnd: c + 1, quote: TXT(9)[1][c], dx: 0, dy: 0, w: 16, strokes: [piece] });
  // A letter piece THREE places after a whole-line piece of its line (NEIGHBOR is 2: not writing), two verse-9 records between: a
  // slice that dropped the other verses' records before handwriting() would make them neighbours, and writing.
  const old = [whole5, nine(1), nine(2), { verse: 5, lang: 'en', charStart: 40, charEnd: 41, quote: t5[40], dx: 0, dy: 2, w: 10, strokes: [piece] }];
  const loose = [{ verse: 12, lang: 'en', charStart: 0, charEnd: 5, quote: 'GONE!', dx: 0, dy: 0, w: 50, strokes: [piece] }, { verse: null, lang: null, charStart: 0, charEnd: 0, quote: '', dx: 30, dy: 40, w: 0, strokes: [piece] }];
  const all = gs.slice(0, 10).concat(old, gs.slice(10), loose);
  const bidVerses = new Map(); for (const g of all) if (g.bid != null) bidVerses.set(g.bid, new Set([...(bidVerses.get(g.bid) || []), g.verse]));
  assert.ok([...bidVerses.values()].some((vs) => vs.size > 1), 'CONTROL (R14): a cluster spans two verses');
  assert.ok(all.some((g) => g.rel) && all.some((g) => g.frame === 'line') && all.some((g) => dom.window.PAInkFrame.isEnclosure(g)), 'CONTROL (R14): clusters, line frames and enclosures are in the fixture');
  return all;
}
// A list of the shipped component on `width`, its paint surface's progress() watched: what each place() call measured.
function progressive(width, srcs = {}) {
  const dom = makeDom({ width, ...srcs }), rec = recorder(), placed = [];
  for (let i = 1; i <= 30; i++) dom.addVerse(i, ...TXT(i));
  const P = dom.window.PAInkPaint, S = P.surface;
  P.CFG.SLICE_MS = 0;   // one unit a slice: the counts below do not hang on this machine's speed (the time box is wall clock)
  P.surface = (o) => { const s = S(o), go = s.progress; s.progress = (p) => go(Object.assign({}, p, { place: (keep) => { const r = p.place(keep); placed.push(...r); return r; } })); return s; };
  let ranges = 0; const cr = dom.document.createRange; dom.document.createRange = () => { ranges++; return cr(); };
  const I = dom.PAInkAnchor.attach({ container: dom.container, ink: rec.ink });
  return { dom, I, rec, placed, ranges: () => ranges };
}
const strokesIn = (gs) => gs.reduce((a, g) => a + g.strokes.length, 0);
const json = (pl) => JSON.stringify(pl.map((p) => [p.g.verse, p.g.lang, p.at, p.orphan]));

test('a load measures and draws only a slice in its own task; the rest, unit by unit, gives placements identical to one whole pass', () => {
  const ink = heavyInk();
  for (const width of [1024, 400]) {   // the written width, and a narrow one (lines wrap: clusters and enclosures move there)
    const o = progressive(width), total = strokesIn(ink);
    o.dom.L.scrollTop = 900;   // mid-chapter: the view's units first, then outwards
    o.rec.drawn.length = 0; const r0 = o.ranges(); o.I.load(ink);
    const loadRanges = o.ranges() - r0, loadDrawn = o.rec.drawn.length, loadPlaced = o.placed.length;
    assert.ok(o.I.pending() > 0, `${width}: units are left for later frames`);
    assert.ok(loadPlaced > 0 && loadPlaced < ink.length / 3, `${width}: the load placed ${loadPlaced} of ${ink.length} groups in its own task`);
    assert.ok(loadDrawn > 0 && loadDrawn < total / 3, `${width}: the load drew ${loadDrawn} of ${total} strokes in its own task`);
    o.dom.flush();
    assert.equal(o.I.pending(), 0, `${width}: every unit placed`);
    const byG = new Map(o.placed.map((p) => [p.g, p]));
    assert.equal(byG.size, ink.length, `${width}: every group placed exactly once`);
    assert.equal(o.placed.length, ink.length, `${width}: no group measured twice`);
    const whole = o.I.placements();
    assert.equal(json(ink.map((g) => byG.get(g))), json(whole), `${width}: the progressive placements are the whole pass's, byte for byte`);
    assert.ok(whole.some((p) => p.orphan && p.at) && whole.filter((p) => p.orphan).length === 2, `${width}: CONTROL: the two orphans are in the bucket`);
    const seen = new Set(o.rec.drawn.map((q) => q.x + ',' + q.y));
    const miss = whole.filter((p) => p.at && !seen.has((p.at.ox + p.g.strokes[0].p[0][0] * p.at.s) + ',' + (p.at.oy + p.g.strokes[0].p[0][1] * p.at.s)));
    assert.deepEqual(miss.map((p) => p.g.verse), [], `${width}: every group was drawn where it is placed`);
    // THE SPEED PIN (counts, not wall time): reverting the sliced measuring makes the load measure all (ranges), reverting the
    // banded drawing makes it draw all (strokes); either fails here.
    o.rec.drawn.length = 0; const r1 = o.ranges(); o.I.render();
    assert.equal(o.rec.drawn.length, total, `${width}: CONTROL: render() (a layout change) is one whole repaint`);
    assert.ok(loadRanges * 3 < o.ranges() - r1, `${width}: the load measured ${loadRanges} ranges, a whole pass ${o.ranges() - r1}`);
  }
});

// R14: the identity above is not vacuous. Each dependency a slice must keep, broken in a copy of the shipped code, changes a placement.
const sliced = (width, srcs) => { const ink = heavyInk(), o = progressive(width, srcs); o.dom.L.scrollTop = 900; o.I.load(ink); o.dom.flush();
  const byG = new Map(o.placed.map((p) => [p.g, p])); return json(ink.map((g) => byG.get(g))) === json(o.I.placements()); };
const HAND_SLICED = FRAME.replace('const hand=handwriting(groups,', 'if(keep) groups=groups.filter(keep); const hand=handwriting(groups,');
const NO_BID_UNITS = PAINT.replace('else up.set(top(k),top(o));', 'else void o;');
test('mutation controls: handwriting() on the slice alone, or units not joined by a cluster, break the identity', () => {
  assert.notEqual(HAND_SLICED, FRAME); assert.notEqual(NO_BID_UNITS, PAINT);
  assert.ok([1024, 400].every((w) => sliced(w, {})), 'shipped: identical at both widths');
  assert.ok(![1024, 400].every((w) => sliced(w, { frame: HAND_SLICED })), 'handwriting() of the slice only: some placement differs');
  assert.ok(![1024, 400].every((w) => sliced(w, { paint: NO_BID_UNITS })), 'a cluster split over two units: some placement differs');
});

test('while a load is in progress: a pen stroke, the eraser, undo, a resize and a new chapter each finish or drop it whole, and nothing is lost', () => {
  const ink = heavyInk();
  const o = progressive(1024); o.I.load(ink);
  assert.ok(o.I.pending() > 0, 'CONTROL: pending');
  penStroke(o.dom, o.dom.verses[0].en, 0, 3, 901);   // the reader writes before the rest arrived
  assert.equal(o.I.pending(), 0, 'a pen lift repaints whole: nothing is left pending');
  assert.equal(o.I.painted().full, true);
  assert.equal(o.I.groups().length, ink.length + 1, 'the stroke is kept beside the loaded ink');
  assert.ok(o.I.placements().every((p) => p.at), 'every group is placed');
  o.I.load(ink); assert.ok(o.I.pending() > 0);
  assert.equal(o.I.undo(), false, 'a load resets the history'); assert.ok(o.I.pending() > 0, 'a refused undo touches nothing: the load goes on');
  o.dom.flush(); o.I.load(ink); o.I.setPen({ t: 'erase' });
  const v = o.dom.verses[0].en, y = v.top + 10; pen(o.dom, Array.from({ length: 100 }, (_, i) => [12 + i * 4, y]), 902);
  assert.equal(o.I.pending(), 0, 'an erase repaints whole'); assert.ok(o.I.groups().length < ink.length, 'the eraser took what it crossed');
  o.I.undo(); assert.equal(o.I.groups().length, ink.length, 'undo brings it back');
  o.I.setPen({ t: 'pen' }); o.I.load(ink); assert.ok(o.I.pending() > 0);
  o.dom.L.width = 400; o.dom.fire('w:resize', {}); o.dom.flush();
  assert.equal(o.I.pending(), 0); assert.equal(o.I.painted().full, true, 'a resize mid-load is one whole repaint at the new size');
  o.I.load(ink); o.I.load([]); o.dom.flush();
  assert.equal(o.I.pending(), 0); assert.equal(o.I.groups().length, 0, 'a new chapter (empty) drops the old load');
  // INK.placements() is read as "where each group IS drawn" (ink-fidelity-e2e checks the pixels at once): it finishes the load first
  o.rec.drawn.length = 0; o.I.load(ink); assert.ok(o.I.pending() > 0, 'CONTROL: pending');
  const pl = o.I.placements(); assert.equal(o.I.pending(), 0, 'placements() finished the load in its own task');
  const seen = new Set(o.rec.drawn.map((q) => q.x + ',' + q.y));
  assert.deepEqual(pl.filter((p) => p.at && !seen.has((p.at.ox + p.g.strokes[0].p[0][0] * p.at.s) + ',' + (p.at.oy + p.g.strokes[0].p[0][1] * p.at.s))).map((p) => p.g.verse), [], 'and every group it returns is drawn there');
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

