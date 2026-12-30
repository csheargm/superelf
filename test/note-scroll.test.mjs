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
  assert.match(UI, /async function flipTo\(target\)\{\n\s+if\(scrollView\)\{ await strokeDone\(\); commitPageHtml\(\); await flushSave\(\); return scrollView\?scrollView\.goTo\(target\):false; \}/);
  assert.match(UI, /if\(NB!==nb0\|\|NB!==want\.nb\|\|page\(\)\.id!==want\.id\|\|delMode\(\)!==want\.mode\)\{ flash\(DEL_TXT\.changed\)/, 'delete acts only on the page (and in the way) its first tap armed');
});
test('days come through the book\'s edge and the host\'s read-ahead, not a copy of either', () => {
  assert.doesNotMatch(SRC, /paLoad|DATA\.read|pad\.flush\(/, 'no read or save of its own');
  assert.match(SRC, /S\.edgeGo\(d\)/);
  assert.match(read('workspace/apps/notes/index.html'), /nb:e\?held\(t\.id\):null/);
});
test('a day that cannot open is said (R5); a pen goes to the page under it through the router, never a handed-on press', () => {
  assert.match(SRC, /function openDay\(d,asked\)\{ return crossDay\(d,asked\)\.catch\(e=>\{ S\.flash\(/);
  assert.doesNotMatch(SRC.replace(/function openDay[^\n]*/, '').replace(/async function crossDay/, ''), /[^.\w]crossDay\(/, 'every caller goes through openDay');
  assert.doesNotMatch(SRC, /dispatchEvent/, 'no press is re-sent: a resting touch beside it made the hand-on fail (owner iPad 2026-12-12)');
  assert.match(SRC, /\.pans-pg\{[^}]*pointer-events:none/, 'pictures take no press');
  assert.match(SRC, /function route\(e\)\{[^\n]*e\.pointerType==='touch'\) return;/, 'a finger is never routed (a T-tool click is)');
  assert.match(UI, /press:\(e\)=>\{ if\(tool==='text'\|\|txtEdit\) return tapTextAt\(e\.clientX,e\.clientY\); onDown\(e\); return true; \}/, 'the one start path (R3)');
  assert.doesNotMatch(SRC.slice(SRC.indexOf('function follow(')), /^\s*if\(b\.kind==='page'\) live1/m, 'a settle never makes another page live');
  assert.match(UI, /edgeGo:\(d\)=>opts\.edge\.go\(d\), flash,/);
});
test('a malformed point on any page cannot stop the column being measured', () => {
  assert.match(UI, /for\(const pt of s\.p\|\|\[\]\) if\(pt&&pt\[1\]>m\) m=pt\[1\];/);
});
test('a malformed point cannot stop a page picture being painted', () => {
  assert.match(UI, /drawStroke\(ctx,s\.p\.filter\(Boolean\)\.map\(denorm\)/, 'highlighters');
  assert.match(UI, /drawPens\(ctx,pg\.strokes,s=>s\.p\.filter\(Boolean\)\.map\(denorm\)/, 'pens (batched, one path per colour run)');
});

test('the column: notes above (farthest first), the open note, notes below; a note not read yet is one sheet', () => {
  const info = { W: 816, sheet: 1056, tail: 48, n: 2, cur: 1, H: 1200, created: 300, extent: () => 0 };
  const near = (d) => ({ '-2': { created: 100, pages: [{ extent: 0 }] }, '-1': { created: 200, pages: null }, 1: { created: 400, pages: [{ extent: 0 }, { extent: 2 }] } })[d] || null;
  const b = S.order(near, info);
  assert.deepEqual([...b.map((x) => x.key)], ['100:0', '200:0', '300:0', '300:1', '400:0', '400:1']);
  assert.deepEqual([...b.map((x) => x.kind)], ['prev', 'prev', 'page', 'live', 'next', 'next']);
  assert.equal(b[1].h, 1056, 'a placeholder is one sheet high');
  assert.equal(b[3].h, 1200, 'the live page is its own height');
  assert.ok(b.every((x, i) => i === 0 || x.y === b[i - 1].y + b[i - 1].h), 'no gap');
  assert.equal(S.order(() => null, info).length, 2, 'no neighbours: the open note alone');
});
test('the place is kept by key on every relayout; a layout waits for the pen lift; far pictures are released', () => {
  assert.match(SRC, /if\(penDown\)\{ held=true; return; \}/);
  assert.match(SRC, /else if\(!\(was&&\(kept=restore\(was\)\)\)\)/);
  assert.match(SRC, /if\(!near\)\{ if\(cv\.width\)\{ cv\.width=0; cv\.height=0; \}/);
  assert.equal(S.KEEP_SCREENS, 1);   // iPad canvas memory (owner 2026-12-12)
  assert.doesNotMatch(SRC, /applyAnchor|boundaryY|col\.textContent=''/, 'the old special cases and the rebuild-every-layout are gone');
});
test('native finger scroll in scroll view: the stage class, the guards let a finger (not a stylus) through, no manual scroll', () => {
  assert.match(UI, /\.pan-stage\.pan-guarded\.pan-native\{touch-action:pan-y\}/);
  // Select owns the finger (owner iPad video 2026-12-14): never a native scroll in Select, so a drag moves the selection only.
  assert.match(UI, /stage\.classList\.toggle\(NATIVE_CLS, panOn&&!!scrollView&&tool!=='select'\)/);
  assert.match(UI, /tool=t; closePops\(\); syncPan\(\);/, 'a tool change re-decides the native scroll at once');
  assert.match(UI, /t\.touchType==='stylus'/);
  assert.match(UI, /if\(v==='scroll'&&stage\.classList\.contains\(NATIVE_CLS\)\)\{ flipTouch=null;/);
  assert.match(UI, /if\(e\.pointerType!=='pen'\|\|inkBlocked\(\)\) return; penPress=true; stage\.classList\.remove\(NATIVE_CLS\);/, 'a pen down takes the native scroll away before anything else');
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

test('GPT r1: a pen press keeps native scroll off for the whole contact and stops a palm-started fling; a picture press moves the live page under the nib; a replaced copy repaints', () => {
  assert.match(UI, /panOn=!fingerDraw && !penNear\(\) && !penPress;/);
  assert.match(UI, /if\(scrollView\) stage\.classList\.add\('pan-penhold'\)/);
  assert.match(UI, /\.pan-stage\.pan-penhold\{overflow:hidden\}/);
  assert.match(UI, /function noteArrived\(raw\)\{ whenPenQuiet\(\(\)=>\{ if\(!scrollView\) warmPeek\(raw\);/, 'no flip previews while the column paints');
  assert.match(SRC, /const k0=L\.I\.k, pd=penDown; penDown=false; try\{ live1\(b\.i\); \} finally\{ penDown=pd; \}/);
  assert.match(SRC, /s\.push\(n\.created\+':'\+\(n\.nb\?idOf\(n\.nb\):0\)\)/);
});

test('GPT r2: a palm-sized touch never pans natively; a hidden page drops the pen hold; the blank page has its own key', () => {
  assert.match(UI, /t\.touchType==='stylus'\|\|Math\.max\(\+t\.radiusX\|\|0,\+t\.radiusY\|\|0\)\*2>PALM_CONTACT_PX/);
  assert.match(UI, /penPress=false; stage\.classList\.remove\('pan-penhold'\);   \/\/ no lift arrives on a hidden page/);
  assert.match(SRC, /const onHide=\(\)=>\{ if\(document\.visibilityState!=='hidden'\) return; pull=null; downs\.clear\(\); pointerDown=0; fingers=0; penDown=false; if\(held\) layout\(\); \};/);
  const info = { W: 816, sheet: 1056, tail: 48, n: 1, cur: 0, H: 1056, created: 5, extent: () => 0 };
  const keys = [...S.order((d) => (d === 1 ? { created: 5, blank: true, pages: null } : null), info).map((b) => b.key)];
  assert.deepEqual(keys, ['5:0', 'blank:5:0'], 'a blank page with the same time as the note keeps its own key');
});

test('GPT review r1 (router): delete acts on the page in view; a stale column or an off-page refit starts nothing; typing keeps its day', () => {
  // Delete arms the page IN VIEW: another day's page in the middle opens first (showView), never an off-screen page (TODO 13).
  assert.match(UI, /const shown=scrollView&&scrollView\.showView\?await scrollView\.showView\(\):true;\n\s*if\(shown!==true\)\{ flash\([^\n]*\n\s*const mode=delMode\(\);\n\s*delArmed=\{id:page\(\)\.id,nb:NB,mode\};/);
  assert.match(SRC, /async function showView\(\)\{[^]*?if\(!await openDay\(Math\.sign\(b\.d\)\)\) return 'opening';/);
  // The second tap confirms only while the armed page is still the page in view (GPT review r1: a scroll between the taps).
  assert.match(UI, /if\(scrollView&&scrollView\.liveInView&&!scrollView\.liveInView\(\)\)\{ flash\(DEL_TXT\.changed\); return; \}\n\s*await delPage\(delArmed\);/);
  assert.match(SRC, /function midIn\(\)\{[^\n]*\n[^\n]*mid>=b\.y&&mid<b\.y\+b\.h\?b:null; \}/, 'the blank room below the last page is no page');
  assert.match(SRC, /function liveView\(\)\{ if\(!L\|\|crossing\) return false;/);
  assert.match(SRC, /const r=live\.getBoundingClientRect\(\); if\(e\.clientY<r\.top/);
  assert.match(SRC.slice(SRC.indexOf('function follow(')), /pan-textlayer\.pan-txted'\)&&lb\.y<v1/);
});
test('GPT review r2 (router): a refused press stops there; a zoom refit starts nothing; a page count change repaints the open note', () => {
  assert.match(SRC, /if\(L\.I\.created!==c\.created\(\)\|\|L\.I\.n!==S\.info\(\)\.n\)\{ e\.preventDefault\(\); e\.stopPropagation\(\); return; \}/);
  assert.match(SRC, /if\(L\.I\.k!==k0\)\{ e\.stopPropagation\(\); return; \}/);
  assert.match(SRC, /\+'\|'\+\(b\.d===0\?I\.n:''\)/);
});

// ── The reader's place (owner 2026-12-13: "the page and the page number jump several pages when a scroll settles") ──
// A heuristic source scan with KNOWN LIMITS: it counts the writes it can see by text (`stage.scrollTop =`, `+=`, `-=`);
// a write through another name or a scrollTo() call is not seen. What each write is for is listed here, so a new one
// has to be looked at (does it keep the place?) before this count is changed. The real flows: note-scroll-evict-e2e.
const WRITE = /stage\.scrollTop\s*[-+]?=(?!=)/g;
test('every scrollTop write is a known one: the column has six, the pad seven', () => {
  // The column: (1) a day opened from the list / boot goes to its live page, (2) the kept page's day left the column,
  // (3) restore(): the kept place, (4) goTo(): the ‹ › buttons, (5) and (6) the switch on / off keeps the place in the page.
  assert.equal((script.match(WRITE) || []).length, 6, 'web/note-scroll.inline.html');
  // The pad: the keyboard lift and its two undos (typing), the flip view's own finger scroll, the pinch zoom (two: the
  // live one and its commit) and the two-finger pan. A zoom or a keyboard lift then relays the column out from the place it reads.
  assert.equal((UI.match(WRITE) || []).length, 7, 'web/note-ui.inline.html');
});
test('a relayout keeps the place by the page at the top of the view, and a page that is gone falls back to its own day', () => {
  assert.match(script, /function restore\(a\)\{ let b=L\.blocks\.find\(x=>x\.key===a\.key\), off=a\.off;\s*\n\s*if\(!b\)\{ const day=L\.blocks\.filter\(x=>x\.created===a\.created\)/);
  assert.match(script, /if\(\(deferred\|\|held\)&&moved===true\) dayKey=c\.created\(\)\+':'\+S\.info\(\)\.cur;/, 'a day opened by scrolling stays "by scrolling" when its relayout waited');
});
test('a scroll whose event is still to come counts as moving: a copy landing then waits, so the scroll is not taken for the column\'s own write', () => {
  // Without unseen() here, that relayout wrote the new place as its own, the scroll event counted as no scroll, and the
  // day under the middle never opened (CI run 49156801933, WebKit). The real flow: note-scroll-evict-e2e "swallow".
  assert.match(script, /const moving=\(\)=>fingers>0\|\|performance\.now\(\)-scrollAt<IDLE_MS\|\|unseen\(\);/);
  assert.match(script, /function onScroll\(\)\{ sawTop=stage\.scrollTop;/, 'each scroll event records the place it saw');
});
test('a day keeps the pages it was last seen with when its copy leaves memory; a day never read stands as its page count', () => {
  assert.match(script, /if\(pf\) remember\(n\.created,pages\);/, 'every day drawn from a copy is remembered');
  assert.match(script, /:known\.get\(n\.created\)\|\|sheetsOf\(n\.pc\);/);
  // order(): the remembered pages lay out exactly as the copy did; a row's page count gives that many plain sheets.
  const info = { W: 816, sheet: 1056, tail: 48, n: 1, cur: 0, H: 1056, created: 5, extent: () => 0 };
  const withCopy = S.order((d) => (d === -1 ? { created: 4, pf: {}, pages: [{ extent: 2 }, { extent: 0 }, { extent: 1.5 }] } : null), info);
  const copyGone = S.order((d) => (d === -1 ? { created: 4, pf: null, pages: [{ extent: 2 }, { extent: 0 }, { extent: 1.5 }] } : null), info);
  const at = (bs) => JSON.stringify(bs.map((b) => [b.key, b.y, b.h]));   // by text: the blocks come from the vm's own realm
  assert.equal(at(copyGone), at(withCopy), 'the same pages at the same places'); assert.equal(copyGone.length, 4, 'CONTROL: three pages and the open one');
  const counted = S.order((d) => (d === -1 ? { created: 4, pages: [null, null, null] } : null), info);
  assert.equal(JSON.stringify(counted.map((b) => [b.key, b.h])), JSON.stringify([['4:0', 1056], ['4:1', 1056], ['4:2', 1056], ['5:0', 1056]]));
});
test('GPT review 2026-12-13: a bad page count in the index never throws or floods the column', () => {
  for (const bad of [4294967296, 1e12, Infinity, NaN, -3, 2.5, '7', null, undefined, 0, 1]) {
    let got; assert.doesNotThrow(() => { got = S.sheetsOf(bad); }, String(bad));
    assert.ok(got === null || got.length <= S.PC_MAX, String(bad));
  }
  assert.equal(S.sheetsOf(4294967296).length, S.PC_MAX, 'a huge count is cut, not thrown on');
  assert.equal(S.sheetsOf(2.5), null); assert.equal(S.sheetsOf('7'), null);
  assert.equal(S.sheetsOf(3).length, 3, 'CONTROL: a real count gives that many sheets');
});
// Add page in scroll view (owner 2026-12-14): goTo lays the column out NOW (never deferred while the view moves, never
// held under a pen) and makes the page asked for live, so a page just added is in the column, in view and takes ink.
// The real flow, mid-scroll, in WebKit and Chromium: test/note-scroll-add-e2e.test.mjs.
test('goTo lays out at once and makes its page live (Add page while the column still moves)', () => {
  const body = script.slice(script.indexOf('async function goTo(i){'), script.indexOf('async function goTo(i){') + 1600);
  assert.match(body, /const pd=penDown; penDown=false; selfMove=true; try\{ layoutNow\(\); if\(i>=0&&i<L\.I\.n\) live1\(i\); \} finally\{ selfMove=false; penDown=pd; \}/);
  assert.doesNotMatch(body.split('\n').slice(0, 10).join('\n'), /[^w]layout\(\)/, 'not the deferring layout()');
  assert.ok(body.indexOf('S.afterStroke(') >= 0 && body.indexOf('S.afterStroke(') < body.indexOf('layoutNow()'), 'a stroke under the nib is waited out before any layout or goPage (the pen race: test/note-scroll-add-e2e)');
});
