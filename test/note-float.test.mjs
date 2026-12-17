// PANoteFloat — 浮动工具栏 · the Journal's floating toolbar: the stored spot (pure, over the REAL component in a vm)
// and the wiring every copy needs. The toolbar itself, the overlay title bar and ⚙ in a real browser:
// test/note-float-e2e.test.mjs (Chromium and WebKit).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT } from './helpers-app.mjs';

const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const SRC = read('web', 'note-float.inline.html');
const JS = /<script[^>]*>([\s\S]*?)<\/script>/.exec(SRC)[1];
const win = {}; vm.runInNewContext(JS, { window: win, Math, String, Number, Error, setTimeout });
const F = win.PANoteFloat;

test('the stored spot: "x,y,min[,more]" in thousandths, clamped; anything else is no spot', () => {
  assert.deepEqual({ ...F.parsePos('500,1000,0') }, { x: 500, y: 1000, min: false, all: false });
  assert.deepEqual({ ...F.parsePos('0,0,1') }, { x: 0, y: 0, min: true, all: false });
  assert.equal(F.parsePos('9999,10,0').x, F.POS_MAX, 'past the room is clamped to its edge');
  for (const bad of ['', null, '1,2', '1,2,3', 'a,b,0', '-1,2,0', '1,2,0;x', '12345,1,0']) assert.equal(F.parsePos(bad), null, String(bad));
  assert.equal(F.formatPos({ x: 499.6, y: 0.2 }, true), '500,0,1,0');
  assert.equal(F.parsePos('1,2,0').all, false, 'a spot stored before More formatting was kept reads Fewer');
  assert.deepEqual({ ...F.parsePos(F.formatPos({ x: 1, y: 2 }, false, true)) }, { x: 1, y: 2, min: false, all: true }, 'More formatting round trip');
  assert.deepEqual({ ...F.parsePos(F.formatPos({ x: 250, y: 750 }, false)) }, { x: 250, y: 750, min: false, all: false }, 'round trip');
});

test('the shell stores only what the component can read back (one shape, both ends)', () => {
  const shell = read('web', 'index.html');
  const m = /m\.floatBar==='string'&&(\/[^/]+\/)\.test\(m\.floatBar\)/.exec(shell);
  assert.ok(m, 'the shell validates floatBar before storing it');
  const shellRe = new Function(`return ${m[1]}`)();
  for (const s of ['500,1000,0', '0,0,1', '1000,999,1', '1,2,0,1', '1,2,1,0', '1,2,0,2', '1,2,0,1,1', 'x', '1,2', '1,2,2', '12345,1,0']) assert.equal(shellRe.test(s), F.POS_RE.test(s), s);
  assert.match(shell, /floatBar:localStorage\.getItem\('pa_floatbar'\)/, 'and sends it back with the prefs');
});

test('wiring: registered, carried by note-ui, and the Journal (both copies) asks for it', () => {
  assert.match(read('web.mjs'), /marker: '<!--PA_NOTE_FLOAT_UI-->', file: 'note-float\.inline\.html'/);
  assert.match(read('web', 'note-ui.inline.html'), /<!--PA_NOTE_FLOAT_UI-->/);
  for (const copy of ['workspace', 'workspace.example']) {
    const j = read(copy, 'apps', 'notes', 'index.html');
    assert.match(j, /float:true,/, `${copy}: the pad is a float pad`);
    assert.match(j, /PANoteFloat\.attach\(\{pad,onPrint:openPrintRange\|\|undefined,onToday:/, `${copy}: and attaches the toolbar (⋯ → Print = the date range)`);
  }
});

test('the toolbar order is the owner\'s (Draw and Text), pinned from the CSS that decides it', () => {
  const order = (sel) => { const m = new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\{order:(\\d+)\\}`).exec(SRC); return m ? +m[1] : NaN; };
  // Owner 2026-12-08: mode, Pen, Highlighter, Eraser, Select, then the colour dot, Undo, Redo, ⋯ (grip first, pages before ⋯).
  const draw = ['.panf-grip', '.panf-mode', '.panf [data-tool=pen]', '.panf [data-tool=highlighter]', '.panf [data-tool=erase]', '.panf [data-tool=select]', '.panf .pan-inkbtn', '.panf .pan-undo', '.panf .pan-redo', '.panf-scroll', '.panf>.pan-pages>.pan-delpage', '.panf-more'].map(order);
  assert.ok(draw.every((v, i) => i === 0 || v > draw[i - 1]), `Draw: grip, mode, pen, highlighter, eraser, select, colour, undo, redo, scroll/flip, trash, ⋯ (${draw})`);
  const text = ['.panf-mode', '.panf .pan-fmt>[data-cmd=bold]', '.panf .pan-fmt>[data-cmd=italic]', '.panf .pan-fmt>[data-cmd=underline]',
    '.panf .pan-fmt>[data-cmd=strikeThrough]', '.panf .pan-fmt>.pan-flink', '.panf .pan-fmt>.pan-fstyle', '.panf .pan-fmt>.pan-fmtundo', '.panf .pan-fmt>.pan-fmtredo', '.panf-more'].map(order);
  assert.ok(text.every((v, i) => i === 0 || v > text[i - 1]), `Text: mode, B, I, U, S, link, Aa, undo, redo, ⋯ (${text})`);
});

test('⋯ 今天 · Today: right under Home, only when the host passes onToday; the Journal routes it through the book\'s open path', () => {
  assert.equal(F.TXT.today, '今天 · Today');
  assert.ok(SRC.indexOf("{k:'today'") > SRC.indexOf("{k:'home'") && SRC.indexOf("{k:'today'") < SRC.indexOf("{k:'paper'"), 'the row after Home, before the rest');
  assert.match(SRC, /\{k:'today',[^\n]*when:\(\)=>!!x\.onToday\}/);
  for (const copy of ['workspace', 'workspace.example']) assert.match(read(copy, 'apps', 'notes', 'index.html'), /onToday:\(\)=>\{ if\(book\) book\.today\(\)\.catch\([^\n]*\}\}\); else paNotice\('浮动工具栏未载入/, 'book.today (flush, then the open path); the missing-toolbar notice still runs');
});

test('the Today row carries its one-time tip, 中文 first, beside the row while ⋯ is open', () => {
  assert.match(F.TXT.todayTip, /^新功能：[^·]+ · New: /);
  assert.match(SRC, /register\(\{id:'note-today',anchor:\(\)=>menu\.classList\.contains\('on'\)\?menu\.querySelector\('\[data-panf=today\]'\):null,text:TXT\.todayTip,beside:true\}\)/);
});

// TWO_TAP_ROW (owner iPhone 2026-12-13: "Delete page does not work"). A ⋯ row presses a pad control ONCE and used to
// close the menu; a control that waits for a second tap was then armed out of sight. Scan: every pad control whose
// handler arms a "tap again" look, and that a ⋯ row presses, has a row that declares `armed` (it stays open and is the
// confirm). Known limits: it finds a confirm only by the `<name>.classList.add('pan-…confirm')` shape and a control
// only by its `<name>=q('<selector>')` declaration in web/note-ui; note-delpage-e2e proves the real taps.
test('a ⋯ row whose pad control asks for a second tap stays open and is the confirm', () => {
  const UI = read('web', 'note-ui.inline.html');
  const vars = [...new Set([...UI.matchAll(/(\w+)\.classList\.add\('pan-\w*confirm'\)/g)].map((m) => m[1]))];
  assert.ok(vars.includes('delBtn'), 'the scan finds the trash (else it proves nothing)');
  const cls = /const ARMED_CLS='([\w-]+)'/.exec(JS)[1];
  assert.ok(UI.includes(`.${cls}{`) && UI.includes(`classList.add('${cls}')`), 'the row wears the class the pad arms and styles');
  for (const v of vars) {
    const sel = (new RegExp(`\\b${v}=q\\('([^']+)'\\)`).exec(UI) || [])[1];
    assert.ok(sel, `${v}: its selector is declared as ${v}=q('…')`);
    const rows = JS.split('\n').filter((l) => /\{k:'/.test(l) && l.includes(`press('${sel}')`));
    for (const l of rows) assert.match(l, /armed:armed\('/, `the ⋯ row pressing ${sel} declares armed: ${l.trim().slice(0, 60)}`);
  }
  assert.doesNotMatch(UI, /Tap ✕/, 'no message names a ✕ the pad does not show');
});

// A PC (a mouse) has ‹ n/m › in the panel and no ‹ › rows in ⋯ (owner 2026-12-17); touch keeps the rows. ONE rule says
// "a PC" in CSS and in the rows (the same media query, read at use time); the bar shows the pad's OWN buttons (R3).
// The real browser, both engines: test/note-pc-pages-e2e.test.mjs.
test('a PC: the pad\'s own ‹ › show in the panel, the ⋯ page rows go, the same media query both places', () => {
  const mq = /const PC_MQ='([^']+)'/.exec(JS)[1];
  assert.equal(mq, '(hover: hover) and (pointer: fine)');
  const css = /<style[^>]*>([\s\S]*?)<\/style>/.exec(SRC)[1];
  assert.ok(css.includes(`@media${mq.replace(/: /g, ':')} and (min-width:601px){.panf>.pan-pages>.pan-prev,.panf>.pan-pages>.pan-lbl,.panf>.pan-pages>.pan-next{display:inline-flex!important`), 'the CSS shows the pad\'s ‹ n/m › on a PC wider than a phone');
  assert.match(JS, /pagesRows=\(\)=>!!x\.pages&&\(narrow\(\)\|\|!window\.matchMedia\(PC_MQ\)\.matches\)/, 'the rows: a phone or touch only, read when ⋯ opens');
  for (const k of ['prev', 'next']) assert.match(JS, new RegExp(`\\{k:'${k}',[^\\n]*run:press\\('\\.pan-${k}'\\),when:pagesRows,off:off\\('\\.pan-${k}'\\)\\}`), `${k}: the row presses the same pad button`);
  assert.doesNotMatch(JS, /pan-prev'\)\.addEventListener|pan-next'\)\.addEventListener/, 'no second handler: the bar shows the pad\'s button itself');
  assert.match(F.TXT.pageTip, /^新功能：[^·]+ · New: /, 'the tip: 中文 first');
  assert.match(JS, /register\(\{id:'note-page-btns',anchor:[^\n]*when:\(\)=>!host\.querySelector\('\.pan-pop\.on'\),text:TXT\.pageTip,beside:true\}\)/, 'it waits while ⋯ or a popover is open');
});
