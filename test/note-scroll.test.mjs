// web/note-scroll.inline.html — 上下滚动 · Scroll view (ADR 0054): the pure parts and the wiring, read from source.
// The real flow (Chromium + WebKit) is test/note-scroll-e2e.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const SRC = read('web/note-scroll.inline.html'), UI = read('web/note-ui.inline.html'), WEB = read('web.mjs');
const script = SRC.match(/<script id="pans-script">([\s\S]*?)<\/script>/)[1];
const win = {}; vm.runInNewContext(script, { window: win, Date });
const S = win.PANoteScroll;

test('day label is the full date, "Wed · 2026-12-09"', () => {
  assert.equal(S.dayLabel(new Date(2026, 11, 9, 10).getTime()), 'Wed · 2026-12-09');
  assert.equal(S.dayLabel(NaN), '');
});
test('a page is at least one sheet, else its ink plus the tail (the live page\'s own rule)', () => {
  const info = { W: 816, sheet: 1056, tail: 48 };
  assert.equal(S.heightOf(0, info), 1056);
  assert.equal(S.heightOf(2, info), 816 * 2 + 48);
});
test('the switch and its tip are bilingual, 中文 first, and ⚙ shows the row', () => {
  assert.match(S.TXT.label, /^[^A-Za-z]+ · [A-Z]/); assert.match(S.TXT.tip, /^新功能：[^A-Za-z]+ · New: /);
  assert.match(read('web/settings-rows.inline.html'), /padRow\('noteScroll',\(\)=>window\.PANoteScroll&&window\.PANoteScroll\.TXT\.tip\)/);
  assert.match(read('web/note-float.inline.html'), /noteScroll:cbHost\('\.pans-cb'\)/);
  assert.match(read('web/index.html'), /noteScroll:localStorage\.getItem\('pa_notescroll'\)==='1'/, 'the shell sends the device pref, default off');
});
test('mounted like the other note parts: note-ui carries the marker, web.mjs registers it after note-float', () => {
  assert.ok(UI.includes('<!--PA_NOTE_SCROLL_UI-->'));
  assert.ok(WEB.indexOf("file: 'note-scroll.inline.html'") > WEB.indexOf("file: 'note-float.inline.html'"));
});
test('in scroll view note-ui neither starts a finger flip nor runs the slide', () => {
  assert.match(UI, /const canFlip=!scrollView&&PAGES&&/, 'a finger is still armed, but only to scroll');
  assert.match(UI, /async function flipTo\(target\)\{\n\s+if\(scrollView\)\{ commitPageHtml\(\); await flushSave\(\); return scrollView\?scrollView\.goTo\(target\):false; \}/);
  assert.match(UI, /if\(NB!==nb0\|\|page\(\)\.id!==want\)\{ flash\(/, 'delete removes only the page its first tap armed');
});
test('days come through the book\'s edge and the host\'s read-ahead, not a copy of either', () => {
  assert.doesNotMatch(SRC, /paLoad|DATA\.read|pad\.flush\(/, 'no read or save of its own');
  assert.match(SRC, /S\.edgeGo\(d\)/);
  assert.match(read('workspace/apps/notes/index.html'), /nb:e\?\(AHEAD\.get\(t\.id\)\|\|null\):null/);
});
test('a day that cannot open is said (R5), and a pen on a picture is handed on to the live page', () => {
  assert.match(SRC, /function openDay\(d\)\{ return crossDay\(d\)\.catch\(e=>\{ S\.flash\(/);
  assert.doesNotMatch(SRC.replace(/function openDay[^\n]*/, '').replace(/async function crossDay/, ''), /[^.\w]crossDay\(/, 'every caller goes through openDay');
  assert.match(SRC, /under\.dispatchEvent\(new PointerEvent\('pointerdown',e\)\)/);
  assert.match(UI, /edgeGo:\(d\)=>opts\.edge\.go\(d\), flash \}/);
});
test('a malformed point on any page cannot stop the column being measured', () => {
  assert.match(UI, /for\(const pt of s\.p\|\|\[\]\) if\(pt&&pt\[1\]>m\) m=pt\[1\];/);
});
test('a malformed point cannot stop a page picture being painted', () => {
  assert.equal((UI.match(/drawStroke\(ctx,s\.p\.filter\(Boolean\)\.map\(denorm\)/g) || []).length, 2);
});

test('a refused day switch keeps the view where it is (GPT post-release v5.55.0)', () => {
  const src = fs.readFileSync(new URL('../web/note-scroll.inline.html', import.meta.url), 'utf8');
  assert.match(src, /moved=await S\.edgeGo\(d\); if\(moved!==true\) anchor=null; layout\(\);/, 'no anchor (no jump to the other end) unless the day really opened');
  assert.match(src, /else if\(ob\) stage\.scrollTop=\(liveY\+was\.top-ob\.y\)\*I\.k;/, 'same day: the same page keeps its place across a zoom or a neighbour height change');
});

test('one date per day: the date at the left of a day\'s first page, the page number at the right of every page', () => {
  const src = read('web/note-scroll.inline.html');
  assert.match(src, /t\.textContent=\(b\.i\+1\)\+' \/ '\+b\.n;/, 'the right label is always n / m');
  assert.match(src, /if\(dayTop\)\{ const d=document\.createElement\('span'\); d\.className='pans-date'/);
  assert.match(src, /\.pans-on \.payb-date\.on\{display:none\}/, 'the live page\'s date line hides in scroll view');
});

test('only the shell sets the scroll view through prefs: another window\'s message is ignored (nightly 2026-12-09)', () => {
  assert.match(SRC, /if\(e\.source===parent&&m&&m\.pa==='prefs'&&typeof m\[PREF_KEY\]==='boolean'/);
  assert.doesNotMatch(SRC, /\n\s*if\(m&&m\.pa==='prefs'/, 'no prefs branch without the source check');
});
test('double tap on a photo: the Draw / Text tabs follow the tool to Select (nightly 2026-12-09)', () => {
  const body = /function selectImageAt\(e\)\{([\s\S]*?)\n    \}/.exec(UI);
  assert.ok(body, 'selectImageAt is locatable');
  assert.match(body[1], /tool='select'; syncMode\(\);/, 'the same sync setTool runs');
});
