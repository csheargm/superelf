// v5.58.1 iPad check fixes (2026-12-10), the pure rules and the wiring read from source. The real flows (WebKit, iPad):
// test/note-v5581-e2e.test.mjs. A: the spread counter names both pages and ‹ › follow the spread step; B: 这篇笔记
// prints the open pad (blank pages too), never a date-range message; C: paper re-renders every page on screen; D: the Bible Note floats first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT } from './helpers-app.mjs';

const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const SPREAD = read('web', 'note-spread.inline.html'), UI = read('web', 'note-ui.inline.html'), PRINT = read('web', 'print-ui.inline.html');
const sw = {}; vm.runInNewContext(read('web', 'note-spread-side.inline.html').match(/<script id="pnss-script">([\s\S]*?)<\/script>/)[1], { window: sw });
const S = sw.PANoteSpreadSide;   // the pairing (continuous pages: web/note-spread-side; with no offset, the pairing below)
const PJS = [...PRINT.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('window.PAPrintRange='));
const pw = {}; vm.runInNewContext(PJS, { window: pw, Date, Math, String, Number, Error, setTimeout });
const R = pw.PAPrintRange;

test('A: the spread counter names both pages of the spread, or the lone last page of an odd note', () => {
  assert.equal(S.labelOf(0, 3), '1–2 / 3'); assert.equal(S.labelOf(1, 3), '1–2 / 3', 'the right page live: the same spread');
  assert.equal(S.labelOf(2, 3), '3 / 3'); assert.equal(S.labelOf(3, 4), '3–4 / 4'); assert.equal(S.labelOf(4, 5), '5 / 5');
  assert.equal(S.labelOf(0, 1), '1 / 1');
  for (const n of [3, 4, 5]) for (let c = 0; c < n; c++) {
    const f = S.stepOf(c, 1); if (f < n) assert.equal(S.sideOf(f), 0, 'a turn lands on a spread\'s left page');
    assert.equal(S.pairOf(f) - S.pairOf(c), 2, 'forward by a whole spread'); }
});
test('A: note-ui relabels from the spread (after every spread layout, a rotation too) and ‹ › follow the spread step', () => {
  assert.match(UI, /function relabel\(\)\{[\s\S]*?spreadView\.label\(\)[\s\S]*?prevBtn\.disabled=back<0&&!edgeCan\(-1\); nextBtn\.disabled=fwd>=n&&!edgeCan\(1\)/);
  assert.match(UI, /relabel:\(\)=>relabel\(\)/, 'the spread is handed the relabel');
  assert.match(SPREAD, /lastOn=!!on;[\s\S]{0,200}if\(c\.relabel\) c\.relabel\(\);/, 'relabel runs after the mode is known');
});
test('B: 这篇笔记 prints the open pad (blank pages too) and never says the date-range message', () => {
  assert.match(PRINT, /if\(open\)\{ const pages=open\.printInfo\(\)\.pages\|\|\[\];\s*if\(!pages\.length\)\{ say\(TXT\.empty\); return; \}/, 'only a note with no pages at all is "empty"');
  assert.match(PRINT, /const apis=open\?\[open\]:\[\];/, 'the open pad itself is the job');
  assert.equal(R.TXT.empty, '这篇笔记还是空白的 · This note is empty');
  assert.match(PRINT, /const open=only&&c\.openNote\?c\.openNote\(\):null;/);
  assert.match(PRINT, /say\(only\?TXT\.empty:list\?TXT\.none:TXT\.bad\)/);
  assert.match(PRINT, /say\(only\?TXT\.empty:TXT\.none\)/);
  for (const w of ['workspace', 'workspace.example']) assert.match(read(w, 'apps', 'notes', 'index.html'), /openNote:\(\)=>\(\{printInfo:pad\.printInfo,printPrime:pad\.printPrime,printPage:pad\.printPage\}\)/);
});
test('C: every paper change re-renders the whole note on screen (no bare drawPaper() in a paper setter)', () => {
  assert.match(UI, /function paperChanged\(\)\{ dropPeeks\(\); drawPaper\(\); if\(spreadView\) spreadView\.repaint\(\); if\(scrollView\) scrollView\.layout\(\); \}/);
  for (const re of [/function setTemplate\([^)]*\)\{[^\n]*\}/, /function setStationery\([^)]*\)\{[^\n]*\}/, /function setBg\([^)]*\)\{[^\n]*\}/]) {
    const line = UI.match(re)[0]; assert.match(line, /changePaper\(/, line); assert.doesNotMatch(line, /drawPaper\(\)/, line); }
  assert.doesNotMatch(UI, /NB\.template=validTemplate\(src\);[\s\S]{0,200}drawPaper\(\); applyTextMetrics/, 'the neighbour paper too');
});
test('D: a window opens floating on the device classes its floatOn names; the Bible Note names the tablet (the flow: e2e)', () => {
  const SRC = read('web', 'panel-window.inline.html'), JS = /<script id="paw-script">([\s\S]*?)<\/script>/.exec(SRC)[1];
  assert.match(SRC, /if\(Array\.isArray\(o\.floatOn\)&&o\.floatOn\.includes\(cls\(\)\)\)\{ s\.mode='float'; const v=vp\(\), r=firstFloatRect\(v\.w,v\.h\);/);
  assert.ok(SRC.indexOf("s.mode='float'") < SRC.indexOf('wins.push(w); apply(w);'), 'a remembered layout (apply) wins');
  assert.match(read('web', 'split-ui.inline.html'), /floatOn:sl\.floatOn,/);
  for (const app of ['shared-apps', 'workspace/apps', 'workspace.example/apps']) assert.match(read(app, 'bible', 'index.html'), /key:'note', title:'笔记 · Note', zone:'bottom', min:200, collapsed:true, floatOn:\['tablet'\]/);
});
test('D: a first float leaves a page to write on: ~45% x 70% of the viewport, never under the floors, never off screen', () => {
  const JS = /<script id="paw-script">([\s\S]*?)<\/script>/.exec(read('web', 'panel-window.inline.html'))[1];
  const w = { innerWidth: 1210, innerHeight: 834, addEventListener() {} }; new Function('window', 'document', JS)(w, { documentElement: {} });
  const G = w.PAWin.geo;
  for (const [vw, vh] of [[1210, 834], [834, 1210], [1366, 1024], [1024, 768]]) {
    const r = G.firstFloatRect(vw, vh);
    assert.ok(r.w >= Math.min(vw, G.FIRST_MIN_W) && r.w >= Math.round(0.45 * vw) - 1, `${vw}x${vh} width ${r.w}`);
    assert.ok(r.h >= Math.min(vh, G.FIRST_MIN_H) && r.h >= Math.round(0.7 * vh) - 1, `${vw}x${vh} height ${r.h}`);
    assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= vw && r.y + r.h <= vh, `${vw}x${vh} inside the viewport ${JSON.stringify(r)}`);
  }
  const small = G.firstFloatRect(600, 400); assert.ok(small.w <= 600 && small.h <= 400, 'a small viewport: clamped, never past it');
});
