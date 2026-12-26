// web/note-spread.inline.html — 横屏双页 · Two pages in landscape: the pure geometry and the wiring, read from source.
// The real flow (WebKit, iPad landscape) is test/note-spread-e2e.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const SRC = read('web/note-spread.inline.html'), UI = read('web/note-ui.inline.html'), WEB = read('web.mjs');
const SIDE = read('web/note-spread-side.inline.html');
const win = {}; vm.runInNewContext(SIDE.match(/<script id="pnss-script">([\s\S]*?)<\/script>/)[1], { window: win });
vm.runInNewContext(SRC.match(/<script id="pnsp-script">([\s\S]*?)<\/script>/)[1], { window: win, Date });
const S = { ...win.PANoteSpreadSide, ...win.PANoteSpread };   // the pairing lives in note-spread-side (test/note-spread-side.test.mjs)

test('pages pair as 1+2, 3+4: a step moves by a whole spread, past either end is off the note', () => {
  assert.deepEqual([0, 1, 2, 3].map((i) => S.pairOf(i)), [0, 0, 2, 2]);
  assert.equal(S.stepOf(0, 1), 2); assert.equal(S.stepOf(1, 1), 2); assert.equal(S.stepOf(3, -1), 0);
  assert.equal(S.stepOf(1, -1), -2, 'before the first spread: the edge (the previous day)');
});
test('the scale fits two pages across AND one sheet down; the pages sit centred with a spine gap', () => {
  const k = S.fitK(1210, 834, 60, 816, 1056);
  assert.ok(k * 816 * 2 < 1210 && k * 1056 <= 834 - 60, `both fit (k=${k})`);
  assert.ok(k * 816 >= S.MIN_PAGE_PX, 'an 11" iPad landscape page is readable');
  assert.ok(S.fitK(844, 390, 50, 816, 1056) * 816 < S.MIN_PAGE_PX, 'a phone in landscape stays one page');
  const g = S.geom(1210, k, 816);
  assert.ok(g.xs[1] - g.xs[0] > g.pw, 'the right page starts past the left one');
  assert.ok(Math.abs(g.xs[0] - (1210 - (g.xs[1] + g.pw))) < 1, 'centred');
});
test('the switch and tip are bilingual; the pref is read at use time, default on', () => {
  assert.equal(S.TXT.label, '横屏双页 · Two pages in landscape');
  assert.match(S.TXT.tip, /[一-鿿].* · [A-Z]/);
  assert.match(SRC, /v!==false/, 'missing pref = on');
  assert.match(SRC, /PATips\.register\(\{id:'note-spread'/);
});
test('wired like the other note parts: marker, registration, and the note-ui hooks', () => {
  assert.ok(UI.includes('<!--PA_NOTE_SPREAD_UI-->'));
  assert.ok(WEB.indexOf("file: 'note-spread.inline.html'") > WEB.indexOf("file: 'note-book.inline.html'"));
  assert.match(UI, /spreadView=\(book&&opts\.book&&window\.PANoteSpread\)/, 'only beside the book (the Journal)');
  assert.match(UI, /const spr=!scrollView&&spreadView&&spreadView\.active\(r\)/, 'the scroll view wins over the spread');
  assert.match(UI, /return spreadView\.turn\(target\)/, 'flipTo hands a spread turn over');
  assert.match(UI, /if\(commit&&spreadView\) spreadTurn\(t\.dir\)/, 'a swipe moves by the spread, at release');
  assert.match(UI, /function spreadTurn\(dir\)\{[^\n]*\n[^\n]*return addPage\(\);\n\s*return flipTo\(to\); \}/, 'past the last spread with no next day the swipe adds the next sheet, else the usual turn');
  assert.match(UI, /nextSheet=\(\)=>\(\{extent:0,print:\(ctx,dpr,h\)=>printPg\(nextBlank\(\)/, 'the next sheet is the one page printer on an empty page (the note\'s own paper)');
});
test('one turn at a time: a turn while one runs is refused; the picture ignores presses mid-turn; a photo double-tap is never a zoom', () => {
  assert.match(SRC, /async function turn\(target\)\{\n\s*if\(turning\) return false;/, 'a second turn during the curl is refused');
  assert.match(SRC, /turning=true;\n\s*try\{ const t=prepare\(target,null\);[^\n]*\} finally\{ turning=false; \}/, 'the flag clears even if the curl throws');
  assert.match(SRC, /async end\(commit,now\)\{[^\n]*\n\s*try\{[^\n]*\} finally\{ cleanup\(t,go&&!now\); turning=false; \}/, 'a finger turn clears it too');
  assert.match(SRC, /async finish\(turned\)\{ try\{[^\n]*\} finally\{ cleanup\(t,false\); turning=false; \}/, 'a turn to another day clears it too, and never moves cur in this note');
  assert.match(SRC, /cv\.addEventListener\('pointerdown',\(e\)=>\{ if\(turning\)\{ e\.preventDefault\(\); e\.stopPropagation\(\); t=null; return; \}/, 'the picture is inert mid-turn');
  assert.match(SRC, /!\(pageAt\(e\.clientX\)===c\.info\(\)\.cur&&c\.photoAt&&c\.photoAt\(e\)\)/, 'the zoom double-tap skips a photo on the live page');
  assert.match(UI, /photoAt:\(e\)=>imageAt\(nX\(e\),nY\(e\)\)>=0/, 'note-ui lends its photo hit test');
});
test('leaving or entering the scroll view mid-swipe ends a live spread leaf, so turning() clears and the pen is not refused', () => {
  // GPT review 2026-12-15: scroll.set() used to drop flipTouch bare. The leaf went with the spread's layout (cleanup), but
  // `turning` is reset only in end()/finish(), so every later pen stroke and swipe was refused until a reload.
  assert.match(UI, /scroll:\{ set:\(v\)=>\{ settleFlipNow\(\); dropFlip\('flip-scroll-mode'\);/, 'scroll.set() drops the swipe through dropFlip');
  assert.doesNotMatch(UI.match(/scroll:\{ set:\(v\)=>\{[^\n]*/)[0], /flipTouch=null/, 'never a bare flipTouch=null there');
  assert.match(UI, /function dropFlip\(why,e\)\{[\s\S]{0,300}?if\(sp\)\{ sp\.end\(false,true\); return; \}/, 'dropFlip ends a spread handle at once (end() clears turning)');
});

// 跨页移动 · The cross-page move (web/note-xmove) asks the spread what it PAINTED under the release point (slotAt).
const plain = (o) => JSON.parse(JSON.stringify(o));   // out of the vm realm, so deepEqual compares values
test('slotOf: the live side, this note\'s other page, or what was painted past the note; nothing painted is no slot', () => {
  assert.deepEqual(plain(S.slotOf(0, 0, 2, 'page')), { side: 0, kind: 'live', i: 0 });
  assert.deepEqual(plain(S.slotOf(1, 0, 2, 'page')), { side: 1, kind: 'page', i: 1 }, 'left live: the right page');
  assert.deepEqual(plain(S.slotOf(0, 3, 4, 'page')), { side: 0, kind: 'page', i: 2 }, 'right live: the left page (always in the note)');
  assert.deepEqual(plain(S.slotOf(1, 2, 3, 'sheet')), { side: 1, kind: 'sheet', i: 3 }, 'the empty next sheet: the slot just past the note');
  assert.deepEqual(plain(S.slotOf(1, 0, 1, 'day')), { side: 1, kind: 'day', i: 1 }, 'the next day\'s first page');
  assert.equal(S.slotOf(1, 0, 1, ''), null, 'nothing painted there: no target');
});
test('shiftOf: one page plus the spine gap, in page widths, either way; zero on the same side', () => {
  for (const k of [0.3, 0.6, 0.75, 1]) {
    const W = 816, g = S.geom(1180, k, W), want = (g.xs[1] - g.xs[0]) / (W * k);
    assert.ok(Math.abs(S.shiftOf(0, 1, k, W) - want) < 1e-12, `left to right at k=${k}`);
    assert.ok(Math.abs(S.shiftOf(1, 0, k, W) + want) < 1e-12, `right to left at k=${k}`);
    assert.equal(S.shiftOf(1, 1, k, W), 0);
  }
});
test('the cross-page move is wired: slotAt reads what was painted, the part is registered and attached by the select', () => {
  assert.match(SRC, /if\(cv===pic\)\{ picKind=/, 'the kind is recorded where the picture is painted');
  // B4 (review 2026-12-17): with no 2D context (iOS canvas-memory pressure) a stale kind sent a press on d1's own page 2 to d2.
  assert.ok(SRC.indexOf('if(cv===pic){ picKind=') < SRC.indexOf("cv.style.background='#fff'; if(!ctx) return;"), 'the kind is set BEFORE the no-context return');
  assert.match(SRC, /function slotAt\(x\)\{ const I=c\.info\(\); if\(!lastOn\|\|turning\|\|picJ===null\|\|keyOf\(I\)!==lastKey\|\|I\.k!==lastK\) return null;/, 'a stale layout or a turn: no slot');
  assert.ok(UI.includes('<!--PA_NOTE_XMOVE_UI-->'));
  assert.match(WEB, /\{ marker: '<!--PA_NOTE_XMOVE_UI-->', file: 'note-xmove\.inline\.html' \}/);
  const SEL = read('web/note-select.inline.html'), XM = read('web/note-xmove.inline.html');
  assert.match(SEL, /X\.lift\(\); pushUndo\(\); retireSel\(\); liftLayer\(\); X\.lifted\(\);/);
  assert.match(SEL, /if\(X\.drop\(e\)\) return; dropSel\(\);/);
  // The selection box keeps its dashed blue style outside the ghost (a trailing comment once swallowed the style: a black box).
  assert.match(SEL, /\n\s*if\(sel\.length\)\{ const b=selBBox\(\); if\(!b\|\|\(dragLayer&&dragLayer\.ghost\)\) return; ctx\.save\(\); ctx\.setLineDash\(\[6,4\]\); ctx\.strokeStyle='#2f6fed';/);
  assert.match(XM, /PATips\.register\(\{id:'note-xmove'/);
  assert.match(XM, /tip:'拖过中缝可移到另一页 · Drag across/, 'the tip: Chinese first');
  assert.match(XM, /if\(t\.kind==='day'\) return dayDrop\(/, 'the next day\'s page: a move into that day (test/note-xmove-day.test.mjs)');
  assert.match(UI, /if\(st\[st\.length-1\]\.xmove\)\{ sx\.xmove\.swap\(st\.pop\(\),curRedo\(\)\); return; \}/, 'undo of a cross move: both pages');
  assert.match(UI, /if\(rt\[rt\.length-1\]\.xmove\)\{ sx\.xmove\.swap\(rt\.pop\(\),curUndo\(\)\); return; \}/, 'redo too');
  for (const f of ['note-xmove', 'note-select', 'note-spread']) assert.ok(read(`web/${f}.inline.html`).split('\n').length <= 300, `${f} within the 300-line budget`);
});

// 双页每页都能写 · Every page the spread shows takes the press (owner PC 2026-12-17: after turning back, only the left page
// edited). The flow itself (mouse in Chromium, finger in WebKit, on disk): test/note-spread-facing-edit-e2e.test.mjs.
test('a press on the facing picture: one path (take); the sheet becomes a page, unstored while blank; the next day only opens', () => {
  const PRESS = read('web/note-spread-press.inline.html');
  assert.ok(SRC.trimEnd().endsWith('<!--PA_NOTE_SPREAD_PRESS_UI-->'), 'note-spread carries the marker, after its own script');
  assert.match(WEB, /\{ marker: '<!--PA_NOTE_XMOVE_UI-->', file: 'note-xmove\.inline\.html' \},\n  \/\/[^\n]*\n  \{ marker: '<!--PA_NOTE_SPREAD_PRESS_UI-->', file: 'note-spread-press\.inline\.html' \},\n/, 'appended after the cross-page move (later components may follow)');
  assert.doesNotMatch(SRC, /picI<0&&e\.pointerType!=='touch'/, 'no press is dropped for a slot past the note');
  assert.match(SRC, /if\(!picKind&&e\.pointerType!=='touch'\) return;/, 'only a slot with nothing painted lets a mouse or pen press through');
  assert.equal((SRC.match(/take\(e,(true|false)\)/g) || []).length, 2, 'the pen/mouse down and the finger tap share take()');
  assert.match(PRESS, /if\(kind==='day'\|\|kind==='prev'\) return openDay\(e,tap,kind==='day'\?1:-1\);/);
  assert.match(PRESS, /if\(kind==='sheet'\)\{ if\(P\.painted\(\)!==I\.n\|\|!c\.takeSheet\|\|!c\.takeSheet\(\)\) return; i=I\.n; \}/);
  // The carried press is gone (owner rule after two failed review rounds): nothing held, nothing replayed, no key captured.
  assert.doesNotMatch(PRESS, /keydown|execCommand|OPEN_MS|new PointerEvent\(ev\.type/, 'no key hold, no replay');
  assert.equal((PRESS.match(/dispatchEvent/g) || []).length, 1, 'the one handed-on press is this note\'s own page (never a neighbour day)');
  // The next day opens as › does (note-ui flipTo past the end: edgeGo, this note saved first), the tool kept for that open only.
  assert.match(UI, /const openDay=\(dir\)=>\{ if\(edgeBusy\|\|flipping\|\|!PAGES\|\|!edgeCan\(dir\)\) return null; keepTool=NB\.id; return edgeGo\(dir,\{still:true\}\)\|\|\(keepTool=null\); \};\n\s*const openNext=\(\)=>openDay\(1\);/, 'an open that never starts keeps nothing (GPT #5); the day opens in place (still)');
  assert.match(UI, /nextDay,nextSheet,openNext,/, 'the spread gets that one openNext (so does N, for the move into the next day)');
  assert.match(UI, /const kept=edgeBusy&&keepTool===wasId, rule=NB\.id!==wasId&&!userPicked&&!kept; keepTool=null;/, 'only the open that press started keeps the tool');
  assert.match(UI, /const nf=rule\?applyOpenTool\(\):kept;/, 'and puts no caret on the opened day');
  assert.match(UI, /edgeBusy=false; keepTool=null;/, 'an open that never ran keeps nothing for a later one');
  // The sheet: a page in memory only; a save leaves it out while it is blank (review S6: a plain click left a stray page).
  assert.match(UI, /takeSheet:\(\)=>\{ if\(roRefuse\(\)\) return false; if\(drawing\) endStroke\(\); NB\.pages\.push\(sheetPg=nextBlank\(\)\); return true; \}/);
  assert.match(UI, /serialize:\(\)=>\{ commitPageHtml\(\); if\(sheetPg&&!sheetEmpty\(sheetPg\)\) sheetPg=null; return sheetPg&&NB\.pages\.length>1&&NB\.pages\.includes\(sheetPg\)\?Object\.assign\(\{\},NB,\{pages:NB\.pages\.filter\(p=>p!==sheetPg\)\}\):NB; \}/);
  // Blank for the sheet means NO stroke at all: a dot, a period or a short tick under STRAY_INK_SPAN is kept (review blocker).
  assert.match(UI, /const sheetEmpty=p=>!\(\(\(p&&p\.strokes\)\|\|\[\]\)\.length\|\|\(\(p&&p\.images\)\|\|\[\]\)\.length\|\|pageHasText\(p\)\|\|\(p&&\(p\.bm\|\|p\.paperAt\|\|p\.hv\|\|\(p\.del&&Object\.keys\(p\.del\)\.length\)\)\)\);/);
  for (const f of ['note-spread', 'note-spread-press']) assert.ok(read(`web/${f}.inline.html`).split('\n').length <= 300, `${f} within the 300-line budget`);
});
test('the Bible note host is unchanged: it passes no book, so no spread and no facing-page press attach there', () => {
  assert.match(UI, /spreadView=\(book&&opts\.book&&window\.PANoteSpread\)\?window\.PANoteSpread\.attach\(/, 'the spread rides with the book only');
  assert.match(UI, /book=\(PAGES&&\(opts\.book\|\|opts\.curl===true\)&&window\.PANoteBook\)\?/, 'the book (or the curl alone) only for a host passing opts.book or opts.curl');
  for (const f of ['workspace/apps/bible/index.html', 'shared-apps/bible/index.html']) {
    const B = read(f), i = B.indexOf('const NOTE_OPTS={'), opts = B.slice(i, B.indexOf('\n};', i));
    assert.ok(i >= 0 && opts.length > 50, `${f}: NOTE_OPTS found`);
    assert.doesNotMatch(opts, /\n\s*book\s*:/, `${f}: the Bible note passes no book`);
    assert.match(B, /drawPad=PANote\.fullscreen\(NOTE_OPTS\);/, `${f}: the note is made from NOTE_OPTS`); }
});
