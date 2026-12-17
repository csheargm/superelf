// v5.58.2 iPad check fixes (2026-12-10), the rules and the wiring read from source. The real flows (WebKit, iPad-like):
// test/note-v5582-e2e.test.mjs. A: zoomed note text is never inflated (text-size-adjust:none on the zoomed layers) and a
// tap on the spread's picture places the caret; B+C: a demo visitor's unedited built-in apps follow the image, and
// 这篇笔记 prints on its own tap; D: the float ⋯ Settings row finds the page's one ⚙ wherever the host put it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { updateVisitorApps, sha256, VERSIONS_FILE, MEMBER_TEMPLATE } from '../lib/builtin-app-update.mjs';

const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const UI = read('web', 'note-ui.inline.html'), SPREAD = read('web', 'note-spread.inline.html'), SCROLL = read('web', 'note-scroll.inline.html');
const PRINT = read('web', 'print-ui.inline.html'), FLOAT = read('web', 'note-float.inline.html');
const NONE = /-webkit-text-size-adjust:none;text-size-adjust:none/;
const rule = (src, sel) => { const m = new RegExp('(^|\\n)' + sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\{[^}]*\\}').exec(src.replace(/\/\*[\s\S]*?\*\//g, '')); assert.ok(m, sel); return m[0]; };

test('A: every CSS-zoomed note layer pins text-size-adjust:none (iPad WebKit inflated zoomed text by 1/zoom)', () => {
  assert.match(rule(UI, '.pan-pageInner,.pan-flip'), NONE);
  assert.match(rule(UI, '.pan-textlayer'), NONE);
  assert.match(rule(SCROLL, '.pans-col'), NONE);
  // Every element note code zooms is one of these (a new zoomed layer must join the list).
  const zoomed = [...(UI + SCROLL).matchAll(/(\w+)\.style\.zoom=|Object\.assign\((\w+)\.style,\{zoom:/g)].map((m) => m[1] || m[2]);
  for (const z of zoomed) assert.ok(['el', 'col'].includes(z), `a zoomed element outside the pinned layers: ${z}`);
  assert.match(UI, /for\(const el of \[pageInner,flip\]\)\{[^}]*el\.style\.zoom=k/, 'el = pageInner / flip');
});
test('A: a tap on the spread picture in the T tool places the caret where it fell (touch, pen and mouse)', () => {
  // One path for a finger tap (tap=true) and a pen or mouse down: web/note-spread-press take() (owner PC 2026-12-17).
  const PRESS = read('web', 'note-spread-press.inline.html');
  assert.match(SPREAD, /if\(Math\.hypot\(dx,dy\)<TAP_PX&&dt<TAP_MS&&picKind\) take\(e,true\);/);
  assert.match(SPREAD, /e\.preventDefault\(\); e\.stopPropagation\(\); take\(e,false\);/);
  assert.match(PRESS, /c\.goPage\(i\);[^\n]*\n\s*if\(c\.info\(\)\.typing&&c\.tapText\)\{ c\.tapText\(e\.clientX,e\.clientY\); return; \}/);
  assert.match(UI, /tapText:\(x,y\)=>tapTextAt\(x,y\)/);
  assert.match(UI, /function tapTextAt\(x,y\)\{[\s\S]{0,1400}tapToLine\(\{target:textLayer,detail:1,clientX:x,clientY:y\}\)/);
});
test('B: 这篇笔记 prints on its own tap', () => {
  assert.match(PRINT, /b\.onclick=\(\)=>\{ onlyNote=b\.dataset\.q==='note'; set\(pick\(b\.dataset\.q\)\); if\(onlyNote&&!dlg\._busy\) go\.onclick\(\); \};/);
});
test('D: the float ⋯ Settings row finds the page\'s ⚙ in the pad or anywhere on the page (the Bible\'s #nav)', () => {
  assert.match(FLOAT, /const gear=\(\)=>q\('\.pag-gear'\)\|\|document\.querySelector\('\.pag-gear'\);/);
  assert.match(FLOAT, /\{k:'settings',[^\n]*run:\(\)=>\{ const g=gear\(\); if\(g\) g\.click\(\); \},when:\(\)=>!!gear\(\)\}/);
  assert.doesNotMatch(FLOAT, /press\('\.pag-gear'\)/, 'no second, pad-only lookup');
  assert.match(read('workspace', 'apps', 'bible', 'index.html'), /PASettings\.attach\(\{\s*host:document\.getElementById\('nav'\)/, 'the Bible has its ⚙ outside the pad');
});
test('B/C: a demo visit brings the visitor\'s unedited built-in apps up to the image (an edited one is left alone)', () => {
  assert.match(read('lib', 'demo-routes.mjs'), /function offerStarters\(user\) \{[\s\S]{0,1500}updateVisitorApps\(d\.root, user\.workspace\)/);
  assert.ok(Array.isArray(JSON.parse(fs.readFileSync(VERSIONS_FILE, 'utf8')).notes), 'the shipped list knows the Journal\'s versions');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'v5582-'));
  try {
    const tpl = path.join(d, MEMBER_TEMPLATE), ws = path.join(d, 'ws');
    for (const slug of ['notes', 'bible']) { fs.mkdirSync(path.join(tpl, slug), { recursive: true }); fs.writeFileSync(path.join(tpl, slug, 'index.html'), `NEW ${slug}`); }
    fs.mkdirSync(path.join(ws, 'apps', 'notes', 'data'), { recursive: true }); fs.writeFileSync(path.join(ws, 'apps', 'notes', 'index.html'), 'OLD notes');
    fs.writeFileSync(path.join(ws, 'apps', 'notes', 'data', 'x.json'), '{}');
    fs.mkdirSync(path.join(ws, 'apps', 'bible'), { recursive: true }); fs.writeFileSync(path.join(ws, 'apps', 'bible', 'index.html'), 'MY OWN bible');
    const r = updateVisitorApps(d, ws, { notes: [sha256('OLD notes')], bible: [sha256('OLD bible')] });
    assert.deepEqual(r.updated, ['notes']); assert.deepEqual(r.edited, ['bible']);
    assert.equal(fs.readFileSync(path.join(ws, 'apps', 'notes', 'index.html'), 'utf8'), 'NEW notes');
    assert.equal(fs.readFileSync(path.join(ws, 'apps', 'bible', 'index.html'), 'utf8'), 'MY OWN bible', 'the visitor\'s edit wins');
    assert.ok(fs.existsSync(path.join(ws, 'apps', 'notes', 'data', 'x.json')), 'data/ untouched');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
