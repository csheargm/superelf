// PAInkPaint's progressive load (web/ink-paint.inline.html, progress): a chapter's ink, loaded into an EMPTY canvas (every chapter
// open: the host's load([]) runs first), is placed and drawn a slice a frame, nearest the view first. A load while ink is shown
// (the host's re-read: a note deleted in the drawer, annReread) is ONE whole repaint, as before the progressive load (review
// round 3, 2026-12-20: the sliced path there blanked the ink in view for a frame or two). Moved here from ink-paint.test.mjs
// (R4). The fake layout DOM: test/helpers-ink-dom.mjs; the real browser: test/bible-ink-firstpass-e2e.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeDom, penStroke, PAINT, FRAME, COMPONENT, RH, recorder } from './helpers-ink-dom.mjs';

// A chapter open as the host does it (shared-apps/bible/index.html loadChapter): the last chapter's ink goes, then this one's comes.
const open = (I, ink) => { I.load([]); I.load(ink); };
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
  const dom = makeDom({ width, ...srcs }), rec = recorder(), placed = [], place = { wrap: (go) => go() };   // wrap: a test's hook round each place()
  for (let i = 1; i <= 30; i++) dom.addVerse(i, ...TXT(i));
  const P = dom.window.PAInkPaint, S = P.surface;
  P.CFG.SLICE_MS = 0;   // one unit a slice: the counts below do not hang on this machine's speed (the time box is wall clock)
  P.surface = (o) => { const s = S(o), go = s.progress; s.progress = (p) => go(Object.assign({}, p, { place: (keep) => { const r = place.wrap(() => p.place(keep)); placed.push(...r); return r; } })); return s; };
  let ranges = 0; const cr = dom.document.createRange; dom.document.createRange = () => { ranges++; return cr(); };
  const I = dom.PAInkAnchor.attach({ container: dom.container, ink: rec.ink });
  return { dom, I, rec, placed, place, ranges: () => ranges };
}
const strokesIn = (gs) => gs.reduce((a, g) => a + g.strokes.length, 0);
const json = (pl) => JSON.stringify(pl.map((p) => [p.g.verse, p.g.lang, p.at, p.orphan]));

test('separate verses use the blank canvas directly and reuse the chapter line index', () => {
  const { dom, I } = progressive(1024), ops = I.canvas.ctx.ops;
  const groups = [1, 2, 3].map(verse => ({ verse, lang: 'en', frame: 'line', fx: 10, fy: 1, fw: 1000,
    strokes: [{ p: [[0, 0, 0.5], [10, 5, 0.5]], w: 2, c: '#222' }] }));
  I.load({});
  ops.length = 0;
  I.load(groups);
  assert.ok(I.pending() > 0);
  let reads = 0;
  const query = dom.container.querySelectorAll;
  dom.container.querySelectorAll = sel => { if (sel === '.verse') reads++; return query(sel); };
  dom.flush();
  assert.equal(reads, 0);
  assert.equal(ops.includes('clear'), false);
  assert.equal(ops.includes('clip'), false);
  // Make the second verse overlap the first. Replaying both layers is now necessary.
  groups[1] = { ...groups[1], fy: 1 + dom.verses[0].en.top - dom.verses[1].en.top };
  open(I, groups);
  dom.flush();
  assert.ok(ops.includes('clip'));
});

test('the first frame presents the initial ink before more work, and a stale task cannot advance a replacement load', () => {
  const o = progressive(1024), ink = heavyInk(), { raf, timers } = o.dom.L;
  o.dom.flush();
  open(o.I, ink);
  const pending = o.I.pending(), draws = o.rec.drawn.length;
  assert.ok(pending > 1 && draws > 0);
  while (raf.length) raf.shift()();
  assert.equal(o.I.pending(), pending);
  assert.equal(o.rec.drawn.length, draws);
  assert.ok(timers.length > 0);
  open(o.I, ink);
  const replacement = o.I.pending();
  while (timers.length) timers.shift()();
  assert.equal(o.I.pending(), replacement);
  raf.shift()();
  timers.shift()();
  assert.equal(o.I.pending(), replacement - 1);
  o.dom.flush();
  assert.equal(o.I.pending(), 0);
});

test('a load measures and draws only a slice in its own task; the rest, unit by unit, gives placements identical to one whole pass', () => {
  const ink = heavyInk();
  for (const width of [1024, 400]) {   // the written width, and a narrow one (lines wrap: clusters and enclosures move there)
    const o = progressive(width), total = strokesIn(ink);
    o.dom.L.scrollTop = 900;   // mid-chapter: the view's units first, then outwards
    o.rec.drawn.length = 0; const r0 = o.ranges(); open(o.I, ink);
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
const sliced = (width, srcs) => { const ink = heavyInk(), o = progressive(width, srcs); o.dom.L.scrollTop = 900; open(o.I, ink); o.dom.flush();
  const byG = new Map(o.placed.map((p) => [p.g, p])); return json(ink.map((g) => byG.get(g))) === json(o.I.placements()); };
const HAND_SLICED = FRAME.replace('const hand=load?.hand||handwriting(groups,', 'if(keep) groups=groups.filter(keep); const hand=load?.hand||handwriting(groups,');
const NO_BID_UNITS = PAINT.replace('else up.set(top(k),top(o));', 'else void o;');
test('mutation controls: handwriting() on the slice alone, or units not joined by a cluster, break the identity', () => {
  assert.notEqual(HAND_SLICED, FRAME); assert.notEqual(NO_BID_UNITS, PAINT);
  assert.ok([1024, 400].every((w) => sliced(w, {})), 'shipped: identical at both widths');
  assert.ok(![1024, 400].every((w) => sliced(w, { frame: HAND_SLICED })), 'handwriting() of the slice only: some placement differs');
  assert.ok(![1024, 400].every((w) => sliced(w, { paint: NO_BID_UNITS })), 'a cluster split over two units: some placement differs');
});

test('while a load is in progress: a pen stroke, the eraser, undo, a resize and a new chapter each finish or drop it whole, and nothing is lost', () => {
  const ink = heavyInk();
  const o = progressive(1024); open(o.I, ink);
  assert.ok(o.I.pending() > 0, 'CONTROL: pending');
  penStroke(o.dom, o.dom.verses[0].en, 0, 3, 901);   // the reader writes before the rest arrived
  assert.equal(o.I.pending(), 0, 'a pen lift repaints whole: nothing is left pending');
  assert.equal(o.I.painted().full, true);
  assert.equal(o.I.groups().length, ink.length + 1, 'the stroke is kept beside the loaded ink');
  assert.ok(o.I.placements().every((p) => p.at), 'every group is placed');
  open(o.I, ink); assert.ok(o.I.pending() > 0);
  assert.equal(o.I.undo(), false, 'a load resets the history'); assert.ok(o.I.pending() > 0, 'a refused undo touches nothing: the load goes on');
  o.dom.flush(); open(o.I, ink); o.I.setPen({ t: 'erase' });
  const v = o.dom.verses[0].en, y = v.top + 10; pen(o.dom, Array.from({ length: 100 }, (_, i) => [12 + i * 4, y]), 902);
  assert.equal(o.I.pending(), 0, 'an erase repaints whole'); assert.ok(o.I.groups().length < ink.length, 'the eraser took what it crossed');
  o.I.undo(); assert.equal(o.I.groups().length, ink.length, 'undo brings it back');
  o.I.setPen({ t: 'pen' }); open(o.I, ink); assert.ok(o.I.pending() > 0);
  o.dom.L.width = 400; o.dom.fire('w:resize', {}); o.dom.flush();
  assert.equal(o.I.pending(), 0); assert.equal(o.I.painted().full, true, 'a resize mid-load is one whole repaint at the new size');
  open(o.I, ink); o.I.load([]); o.dom.flush();
  assert.equal(o.I.pending(), 0); assert.equal(o.I.groups().length, 0, 'a new chapter (empty) drops the old load');
  // INK.placements() is read as "where each group IS drawn" (ink-fidelity-e2e checks the pixels at once): it finishes the load first
  o.I.load([]); o.rec.drawn.length = 0; o.I.load(ink); assert.ok(o.I.pending() > 0, 'CONTROL: pending');
  const pl = o.I.placements(); assert.equal(o.I.pending(), 0, 'placements() finished the load in its own task');
  const seen = new Set(o.rec.drawn.map((q) => q.x + ',' + q.y));
  assert.deepEqual(pl.filter((p) => p.at && !seen.has((p.at.ox + p.g.strokes[0].p[0][0] * p.at.s) + ',' + (p.at.oy + p.g.strokes[0].p[0][1] * p.at.s))).map((p) => p.g.verse), [], 'and every group it returns is drawn there');
});

// Review round 3 (2026-12-20): the host loads the SAME chapter's ink again while it is on screen (a note deleted in the drawer,
// deleteChapterNote; the network back, annReread). The progressive path cleared the whole canvas and drew one slice: 100-136 of
// ~205 strokes in view blinked off for 1-2 frames. A load while ink is shown is the old whole repaint, in the load's own task.
test('a re-load of the ink on screen is one whole repaint in its own task: every stroke drawn, nothing pending', () => {
  const ink = heavyInk();
  for (const width of [1024, 400]) {
    const o = progressive(width); o.dom.L.scrollTop = 900; open(o.I, ink);
    assert.ok(o.I.pending() > 0, `${width}: CONTROL: a chapter open is progressive`);
    o.dom.flush(); assert.equal(o.I.pending(), 0, `${width}: CONTROL: all of it drawn`);
    o.rec.drawn.length = 0; o.I.load(ink.slice());   // the host passes a fresh object (ANN.ink re-read), the same records
    assert.equal(o.I.pending(), 0, `${width}: nothing is left for later frames`);
    assert.equal(o.I.painted().full, true, `${width}: one whole repaint`);
    assert.equal(o.rec.drawn.length, strokesIn(ink), `${width}: every stroke drawn inside the load`);
  }
});

// The placements' memo (ink-anchor: within one measuring scope, the lines by verse|lang and each line's measurer). Reverting it made
// every lookup query all verses and every measuring re-read a line's text nodes: a slice cost far more than its own verses.
// Counts per place() call, not time: verse queries at most one per scope, text-node walks at most one per line element.
const NO_LINE_MEMO = COMPONENT.replace('const lineEl=(n,lang)=>{ if(memo) return memo.lines.get(n+\'|\'+lang)||null;', 'const lineEl=(n,lang)=>{');
const NO_MEASURER_MEMO = COMPONENT.replace('const mz=el=>{ if(!memo) return measurer(el);', 'const mz=el=>{ return measurer(el);');
function lookups(src) {
  const o = progressive(1024, { src }), ink = heavyInk(), calls = [];
  let queries = 0, walks = new Map(); const qa = o.dom.container.querySelectorAll;
  o.dom.container.querySelectorAll = (sel) => { if (sel === '.verse') queries++; return qa(sel); };
  for (const v of o.dom.verses) for (const ln of [v.en, v.zh]) { const kids = ln.childNodes;   // the measurer's own read (textNodes), not the fake Range's
    Object.defineProperty(ln, 'childNodes', { get() { if (/\btextNodes\b/.test(new Error().stack)) walks.set(ln, (walks.get(ln) || 0) + 1); return kids; } }); }
  o.place.wrap = (go) => { const q0 = queries; walks = new Map(); const r = go(); calls.push({ q: queries - q0, w: Math.max(0, ...walks.values()), lines: walks.size, n: r.length }); return r; };
  open(o.I, ink); o.dom.flush();
  return calls;
}
test('the placements memo: a slice queries the verses at most once and measures each line at most once (count pin, with its mutation controls)', () => {
  const ok = (calls) => calls.length > 5 && calls.every((c) => c.q <= 1 && c.w <= 1);
  const shipped = lookups(COMPONENT);
  assert.ok(shipped.some((c) => c.n > 0) && shipped.filter((c) => c.lines > 0).length > 10, 'CONTROL: the slices placed groups and measured lines');
  assert.ok(ok(shipped), `shipped: ${JSON.stringify(shipped.slice(0, 4))}`);
  assert.notEqual(NO_LINE_MEMO, COMPONENT); assert.notEqual(NO_MEASURER_MEMO, COMPONENT);
  assert.ok(!ok(lookups(NO_LINE_MEMO)), 'no line memo: a slice queries the verses per lookup');
  assert.ok(!ok(lookups(NO_MEASURER_MEMO)), 'no measurer memo: a slice re-measures a line per group');
});

test('handwriting classification measures only unclassified word marks, keeping original neighbours', () => {
  const { handwriting } = makeDom({ width: 820 }).window.PAInkFrame;
  const word = { verse: 1, lang: 'en', strokes: [{}] };
  const line = { ...word, frame: 'line' };
  const highlight = { ...word, strokes: [{ t: 'highlighter' }] };
  const other = { ...word };
  const measured = [];
  const hand = handwriting([word, line, highlight, other, { ...word, verse: null }], g => g === word,
    g => { measured.push(g); return { w: 2, h: 2 }; });
  assert.deepEqual([...hand], [true, true, false, false, false]);
  assert.deepEqual(measured, [word, other]);
});

test('slices share one classification per chapter load and discard it on the next load', () => {
  const { dom, I } = progressive(820);
  const frame = dom.window.PAInkFrame, places = frame.places, classifications = [];
  frame.places = (groups, env, keep, load) => {
    const result = places(groups, env, keep, load);
    if (keep) classifications.push(load.hand);
    return result;
  };
  const ink = heavyInk();
  open(I, ink); dom.flush();
  assert.ok(classifications.length > 5);
  assert.ok(classifications[0].length === ink.length);
  assert.equal(new Set(classifications).size, 1);
  open(I, ink); dom.flush();
  assert.equal(new Set(classifications).size, 2);
});
