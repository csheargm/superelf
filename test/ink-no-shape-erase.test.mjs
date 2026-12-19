// 不再有涂抹擦除 · No stroke erases by its SHAPE, on any ink surface (owner decision 2026-12-19, ADR 0028 point 4).
// The scrub-to-erase gesture (verse ink, PAInkFrame.isScrub / scrubHits) is removed: on the real iPad fast joined handwriting
// was read as a scrub and erased ink, and hatching or shading in a drawing is the same motion. Erasing is the eraser TOOL
// and undo. This file covers the other surfaces and the scan; the verse ink's own cases are in ink-anchor-lost-lift (OVER INK).
//   · PANote (the Journal pad, the Bible note panel and fullscreen, the notes app): its routing (extracted verbatim by
//     test/helpers-panote-routing.mjs) and its endStroke (extracted verbatim below) keep a back-and-forth pen stroke and
//     erase nothing; only the eraser tool reaches eraseAt. PANote never had a shape eraser: these cases guard it.
//   · SCAN: the known patterns of a shape eraser (the removed helpers by name, an eraser call outside the eraser tool's
//     branch) are absent from web/, shared-apps/ and workspace.example/. Known limit: a regex finds these spellings only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, ENGINE, recorderSource, runPad } from './helpers-panote-routing.mjs';
import { scopeProxy } from './helpers-app.mjs';
import { word, overInk } from './helpers-handwriting.mjs';

const PEN = { id: 5, pt: 'pen' };
// The four motions, as client px on the harness page (unscaled, 800 px wide): over ink at (100, 200), 120 x 14 px.
const BOX = { x0: 100, y0: 200, w: 120, h: 14 };
const MOTIONS = () => ({ ...overInk(BOX), word: word('missing', { x0: 102, y0: 202, h: 14, slant: 0.18 }).strokes[0] });
const playPad = (pad, pts, who = PEN) => {
  pad.down(pad.ink, { ...who, x: pts[0][0], y: pts[0][1] });
  for (const [x, y] of pts.slice(1)) { pad.at(4); pad.move(pad.ink, { ...who, x, y }); }
  const z = pts[pts.length - 1]; pad.up(pad.ink, { ...who, x: z[0], y: z[1] }); pad.at(60);
};

test('PANote routing: hatching, shading, a back-and-forth strike and a joined word with the pen are strokes, never an erase', () => {
  for (const [name, pts] of Object.entries(MOTIONS())) {
    const pad = runPad();
    playPad(pad, [[BOX.x0, BOX.y0 + 6], [BOX.x0 + 60, BOX.y0 + 6]]); pad.at(2000);   // older ink, then a pause
    playPad(pad, pts);
    assert.equal(pad.calls.erase, 0, `${name}: the pen never reaches eraseAt`);
    assert.equal(pad.calls.committed, 2, `${name}: both strokes are kept`);
    assert.equal(pad.calls.lostStrokes, 0);
  }
});
test('PANote routing: a finger in finger-draw mode with the pen draws the same motions; it erases nothing', () => {
  for (const [name, pts] of Object.entries(MOTIONS())) {
    const pad = runPad({ fingerDraw: true });
    playPad(pad, pts, { id: 9, pt: 'touch' });
    assert.equal(pad.calls.erase, 0, `${name}: a finger with the pen tool erases nothing`);
    assert.equal(pad.calls.committed, 1, `${name}: the finger drew one stroke (the touch reached the ink)`);
  }
});
test('CONTROL PANote routing: with the eraser tool the same hatch erases (eraseAt runs on the contact)', () => {
  const pad = runPad({ tool: 'erase' });
  playPad(pad, MOTIONS().hatch);
  assert.ok(pad.calls.erase > 10, `the eraser tool erases along its path: ${pad.calls.erase}`);
  assert.equal(pad.calls.startStroke, 0, 'and draws no ink');
});

// endStroke and strokeOf, extracted verbatim from the engine and run with the canvas and save work stubbed: the stroke's
// SHAPE is all they see, so a shape rule hidden there would show as a lost older stroke or a dropped new one.
const FINISH = (() => { const a = ENGINE.indexOf('function strokeOf(pts,t){'), b = ENGINE.indexOf('// ── Eraser (whole-stroke', a);
  assert.ok(a > 0 && b > a, 'the engine still carries strokeOf and endStroke together'); return ENGINE.slice(a, b); })();
function finish(pts, tool, mutate = null) {
  const older = [{ id: 'old1', c: '#111', w: 0.003, p: [[0.13, 0.26, 0.5], [0.2, 0.26, 0.5]] }, { id: 'old2', c: '#111', w: 0.003, p: [[0.14, 0.255, 0.5], [0.25, 0.258, 0.5]] }];
  const pg = { id: 'p0', strokes: older.map((s) => ({ ...s })) }, S = { W: 800, drawing: true, rafId: 0, curTool: tool, previewing: false, pvHeld: null,
    opts: {}, committedCtx: null, inkCtx: null, HILITE_ALPHA: 0.3, curPts: pts.map(([x, y]) => ({ x, y, p: 0.5 })), undo: 0, saved: 0 };
  Object.assign(S, { page: () => pg, mint: (s) => ({ ...s, id: 'new' }), colorFor: () => '#222', baseFor: () => 2, round4: (v) => Math.round(v * 1e4) / 1e4,
    round2: (v) => Math.round(v * 100) / 100, renderLive() {}, cancelAnimationFrame() {}, pushUndo() { S.undo++; }, rebuildCommitted() {}, redrawPage() {},
    drawStroke() {}, denorm: (p) => p, touchPage() {}, scheduleSave() { S.saved++; } });
  const src = mutate ? mutate(FINISH) : FINISH; if (mutate) assert.notEqual(src, FINISH, 'the mutation matched');
  // eslint-disable-next-line no-new-func
  new Function('__scope', `with(__scope){${src}\nendStroke();}`)(scopeProxy(S));
  return { pg, older, S };
}
test('PANote endStroke keeps a back-and-forth stroke (pen and highlighter) and leaves every older stroke as it was', () => {
  for (const tool of ['pen', 'highlighter']) for (const [name, pts] of Object.entries(MOTIONS())) {
    const { pg, older, S } = finish(pts, tool);
    assert.deepEqual(pg.strokes.slice(0, 2), older, `${tool} ${name}: the older ink is untouched`);
    assert.equal(pg.strokes.length, 3, `${tool} ${name}: the new stroke is kept`);
    assert.equal(pg.strokes[2].p.length, pts.length, `${tool} ${name}: every point`);
    assert.deepEqual([S.undo, S.saved, S.drawing], [1, 1, false], 'one undo step, one save');
  }
});
test('CONTROL the endStroke check sees a lost older stroke (R14: a shape rule that erased would turn it red)', () => {
  const eraseOlder = (s) => s.replace('page().strokes.push(mint(s));', 'page().strokes.length=0; page().strokes.push(mint(s));');
  const { pg } = finish(MOTIONS().hatch, 'pen', eraseOlder);
  assert.equal(pg.strokes.length, 1, 'the mutated finish lost the older ink, and the count shows it');
});

test('RECORD the on-device record no longer takes a "scrub:<n>" decision; "erase:<n>" (the eraser tool) stays', () => {
  const w = {}; new Function('window', recorderSource())(w);   // eslint-disable-line no-new-func
  w.PAPencilLog.vink(null, 'scrub:2'); w.PAPencilLog.vink(null, 'erase:1');
  assert.deepEqual(w.PAPencilLog.vinkLog().map((o) => o.d), ['erase:1']);
  assert.doesNotMatch(JSON.stringify(w.PAPencilLog.VINK_KEYS), /scrub/, 'the record legend names no scrub');
});

// ── SCAN (known patterns only) ───────────────────────────────────────────────────────────────
const SOURCES = (() => { const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules' && !e.name.startsWith('.')) walk(f); continue; }
    if (/\.(html|js|mjs)$/.test(e.name)) out.push([path.relative(ROOT, f), fs.readFileSync(f, 'utf8')]); } };
  for (const d of ['web', 'shared-apps', 'workspace.example']) if (fs.existsSync(path.join(ROOT, d))) walk(path.join(ROOT, d));
  return out; })();
test('SCAN no source carries the removed shape-eraser helpers (isScrub, scrubHits, passesOf, SCRUB)', () => {
  assert.ok(SOURCES.length > 50 && SOURCES.some(([f]) => f === 'web/ink-anchor.inline.html'), 'the walk found the sources');
  const bad = SOURCES.filter(([, s]) => /\b(isScrub|scrubHits|passesOf)\b|\bSCRUB\b/.test(s)).map(([f]) => f);
  assert.deepEqual(bad, [], 'a stroke-shape eraser misread joined handwriting and hatching (owner decision 2026-12-19)');
});
test('SCAN every eraser call sits in the eraser tool\'s branch: eraseAt (PANote), hitGroups and a group removal (verse ink)', () => {
  const bad = [];
  for (const [f, s] of SOURCES) s.split('\n').forEach((l, i) => {
    const at = `${f}:${i + 1}`;
    if (/(?<!function )\beraseAt\(/.test(l) && !/tool===['"]erase['"]/.test(l)) bad.push(`${at} eraseAt outside tool==='erase'`);
    if (/(?<!function )\bhitGroups\(/.test(l) && !/pen\.t===['"]erase['"]/.test(l)) bad.push(`${at} hitGroups outside pen.t==='erase'`);
    if (/commit\(groups\.filter\(/.test(l) && !/pen\.t===['"]erase['"]/.test(l)) bad.push(`${at} a group removal outside the eraser tool`);
  });
  assert.deepEqual(bad, []);
});
