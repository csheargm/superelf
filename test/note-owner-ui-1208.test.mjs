// 主人 2026-12-08 的四个界面改动 · The owner's four Journal UI changes (v5.52.x), pinned in the source:
// ⚙ is its own ⋯ row; page settings has no Transcript row; no Marker tool (saved marker ink still draws);
// the Journal opens on the page, not the list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const ui = fs.readFileSync(new URL('../web/note-ui.inline.html', import.meta.url), 'utf8');
const fl = fs.readFileSync(new URL('../web/note-float.inline.html', import.meta.url), 'utf8');
const paste = fs.readFileSync(new URL('../web/note-paste.inline.html', import.meta.url), 'utf8');   // the page menu's handlers (PANotePaste)
const app = fs.readFileSync(new URL('../workspace/apps/notes/index.html', import.meta.url), 'utf8');

test('the ⋯ menu has its own Settings row that presses the app\'s ⚙, and a Transcript row through the pad API', () => {
  assert.match(fl, /\{k:'settings',[^\n]*run:\(\)=>\{ const g=gear\(\); if\(g\) g\.click\(\); \}/);   // the page's ⚙, in the pad or the host's header (v5.58.2)
  assert.match(fl, /\{k:'transcript',[^\n]*run:\(\)=>pad\.transcript\(\)/);
  assert.match(ui, /transcript:\(\)=>textPanel\?textPanel\.open\(\)/, 'CONTROL: the pad still exposes transcript()');
});

test('page settings has a Transcript row only on a pad with no float toolbar (the Bible pad; GPT review r1)', () => {
  const pop = ui.slice(ui.indexOf("'<div class=\"pan-pop pan-paperpop\">'"), ui.indexOf("'<div class=\"pan-customlbl\">模板 · Template</div>'"));
  assert.ok(pop.length > 0, 'CONTROL: found the page-settings markup');
  assert.match(pop, /\(FLOAT\?'':'<button class="pan-photoopt pan-pgtext" data-pg="text">/, 'the float pad (Journal) has none; others keep it');
  assert.match(paste, /else if\(a==='text'\)\{ if\(N\.textPanel\) N\.textPanel\.open\(\); else flash\(N\.NO_TEXT_PANEL\); \}/, 'and the row opens the panel');
});

test('no Marker tool in the row or the menu; saved marker strokes still draw thicker', () => {
  const tools = /const TOOLS=\[([^;]*)\];/.exec(ui)[1];
  assert.match(tools, /\['pen'/, 'CONTROL: the tool list was read');
  assert.doesNotMatch(tools, /'marker'/);
  assert.doesNotMatch(fl, /k:'marker'/);
  assert.match(ui, /t==='marker'\?penSize\*MARKER_MULT/, 'old marker ink keeps its width');
});

test('the Journal opens on the page: boot never opens the list', () => {
  const boot = app.slice(app.indexOf('async function boot('), app.indexOf('(async()=>{ try{ await boot(); }'));
  assert.ok(boot.includes('await pad.open()'), 'CONTROL: the boot body was read');
  assert.doesNotMatch(boot, /drawer\.open\(\)/);
});

// Second round (owner 2026-12-08, after the test build).
const shell = fs.readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');

test('the ⋯ menu opens right-aligned to the ⋯ button, not centred on the bar', () => {
  assert.match(fl, /near\(menu,moreBtn\)/);
  assert.match(fl, /want=ar\?ar\.right-hr\.left-w:/);
});

test('a tap in the system UI band (the minimized keyboard bar) never places the caret', () => {
  const fn = ui.slice(ui.indexOf('function tapToLine(e){'), ui.indexOf('function tapToLine(e){') + 400);
  assert.match(fn, /if\(inSystemBand\(e\.clientY\)\) return;/);
  assert.match(ui, /inSystemBand=\(y\)=>\{ const c=window\.PAKeyboard\?PAKeyboard\.cover\(\):0;/);
  assert.match(shell, /postMessage\(\{pa:'kb',inset,cover\}/, 'the shell reports the band even below the open gate');
});

test('opening the panel from the dot has no motion', () => {
  assert.match(fl, /\.panf\.panf-instant \*\{transition:none!important/);
  assert.match(fl, /const minimise=\(on\)=>\{ el\.classList\.add\('panf-instant'\)/);
});

test('the ⋯ menu has a Home row that presses the app bar\'s own ← Home', () => {
  assert.match(fl, /\{k:'home',[^\n]*run:press\('\.paab-home'\)/);
});

// Third round (owner 2026-12-08): no motion on expand; no jump while typing.
test('expand from the dot places the full bar from the left edge, twice in the same frame', () => {
  assert.match(fl, /if\(!st\.min\)\{ el\.style\.left='0px'; el\.style\.top='0px'; \}\s*sync\(\); pl\.place\(\); pl\.place\(\);/);
});
test('revealCaret: a calm zone, and a spacer in use is never zeroed (that clamped the scroll on every key)', () => {
  const fn = ui.slice(ui.indexOf('function revealCaret(){'), ui.indexOf('const onKeyboard='));
  assert.match(fn, /if\(r\.bottom<=limit\) return;/);
  assert.match(fn, /KB_CALM_PX/);
  assert.doesNotMatch(fn, /kbSpacer\.style\.height='0px'; kbSpacer\.style\.top=stage\.scrollHeight/);
});

// GPT review r1 of v5.53.0 (2026-12-08): two input guards, pinned where they must sit.
test('GPT r1: a Text-mode photo double-tap ignores taps on the keyboard band', () => {
  assert.match(ui, /textLayer\.addEventListener\('pointerdown',e=>\{ if\(!txtEdit\|\|e\.pointerType==='mouse'\) return;\n\s+if\(inSystemBand\(e\.clientY\)\) return;/);
});
test('GPT r1: an IME word opened after finger-down still stops the flip from beginning', () => {
  const i = ui.indexOf("if(imeOpen()){ flipTouch=null; pdec('flip-refused-ime',e); return; }"), b = ui.indexOf('const h=spreadView.drag(dir,');   // the first place a flip begins (the spread's live turn)
  assert.ok(i > 0 && b > i && ui.slice(i, b).split('\n').length < 14, 'the check sits inside fingerFlipMove, just before the flip begins');
});
test('GPT r2: a read-ahead answer fills or drops its slot only if it is still the read in flight', () => {
  assert.match(app, /const tok=\{\}, mine=\(\)=>AHEAD_REQ\.get\(id\)===tok; AHEAD_REQ\.set\(id,tok\);/);
  assert.match(app, /\.then\(m=>\{ if\(!mine\(\)\) return;/, 'a late answer changes nothing');
  assert.match(app, /if\(paAway\(\)\)\{ AHEAD_REQ\.delete\(id\); return; \}/, 'an answer after a leave or hide is dropped, and its slot freed so a return reads ahead again');
  assert.match(app, /\.catch\(\(\)=>\{ if\(mine\(\)\) AHEAD_REQ\.delete\(id\);/, 'a late failure drops nothing');
  assert.match(app, /\{ AHEAD_REQ\.clear\(\); return; \}/, 'turning the book off forgets the reads in flight');
  assert.match(app, /if\(d&&!VISITS\.has\(id\)&&entryById\(id\)&&VISITS\.put\(id,d\)/, 'a read-ahead never replaces a newer copy the note\'s own read or save kept');
  assert.match(app, /d=decodeEntry\(m\);\n[^\n]*\n\s*AHEAD_REQ\.delete\(id\);/, 'the token is released only after the answer is handled, so a bad reply never leaves the slot claimed (GPT r3)');
  assert.match(app, /function decodeEntry\(m\)\{ try\{[\s\S]{0,260}catch\(_\)\{ return null;/, 'a reply that will not convert is a miss (null), never a throw that skips the release');
});
