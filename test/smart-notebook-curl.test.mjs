// Smart Notebook turns pages with the Journal's paper curl (owner 2026-12-19: "Turn on curl"), through PANote's opt-in
// `curl: true` and NO `book:` option: the curl turn alone, with no ribbon, page count, scrubber, bookmarks or two-page
// spread. Apps that pass neither option are unchanged. Reduced motion means Slide, as in the Journal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const BOOK = read('web/note-book.inline.html'), UI = read('web/note-ui.inline.html');
const SN = read('workspace.example/apps/smart-notebook/index.html');
const TAG = '<script id="pnb-script">';
const src = BOOK.slice(BOOK.indexOf(TAG) + TAG.length, BOOK.indexOf('</script>', BOOK.indexOf(TAG)));

// PANoteBook.attach on a host that records every node it is given. reduce: the prefers-reduced-motion answer.
// stored: the app's stored prefs (PAAppPrefs, as the shell answers them); patches records every write. device: a
// PANoteDevice already on the page (PANoteFloat's, the Journal). tips: every PATips.register call.
function attachCurlOnly(reduce, { stored = {}, device } = {}) {
  const added = [], patches = [], tips = [];
  const el = (tag) => { const on = {}; return { tag, style: {}, className: '', checked: false, classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, appendChild() {}, append(...k) { this.kids = k; }, addEventListener(t, f) { (on[t] = on[t] || []).push(f); },
    dispatchEvent(e) { for (const f of on[e.type] || []) f(e); }, querySelector: () => null, querySelectorAll: () => [] }; };
  const host = { appendChild: (n) => added.push(n), append: (...n) => added.push(...n), querySelector: () => null, querySelectorAll: () => [] };
  const prefs = { ...stored };
  const window = { matchMedia: (q) => ({ matches: reduce && /prefers-reduced-motion: reduce/.test(q) }),
    PAAppPrefs: { get: () => ({ ...prefs }), patch: (p) => { patches.push(p); Object.assign(prefs, p); return Promise.resolve({ ok: true }); } },
    PATips: { register: (t) => tips.push(t) } };
  if (device) window.PANoteDevice = device;
  const document = { createElement: el, createTextNode: (t) => ({ text: t }), addEventListener() {} };
  // eslint-disable-next-line no-new-func
  new Function('window', 'document', 'matchMedia', 'Event', src)(window, document, window.matchMedia, class { constructor(t) { this.type = t; } });
  const b = window.PANoteBook.attach({ host, stage: el(), pageInner: el(), flip: el(), bg: el(), ink: el(), nb: () => ({ pages: [{}] }), cur: () => 0, book: null });
  return { b, added, patches, tips, window };
}

test('Smart Notebook passes curl:true and no book option', () => {
  const i = SN.indexOf('PANote.fullscreen({'), opts = SN.slice(i, SN.indexOf('\n});', i));
  assert.ok(i >= 0, 'the pad is made by PANote.fullscreen');
  assert.match(opts, /\bcurl:true\b/, 'the curl opt-in');
  assert.doesNotMatch(opts, /\n\s*book\s*:/, 'no Journal book data');
  assert.ok(SN.replace(/\n$/, '').split('\n').length <= 300, 'the app file stays within 300 lines (counted as wc -l: a final newline ends the last line)');
});

test('note-ui: the curl is opt-in (opts.curl===true), and the spread still needs the Journal book', () => {
  assert.match(UI, /book=\(PAGES&&\(opts\.book\|\|opts\.curl===true\)&&window\.PANoteBook\)\?/);
  assert.match(UI, /book:opts\.book\|\|null\}\)/, 'a curl-only host hands PANoteBook no book');
  assert.match(UI, /spreadView=\(book&&opts\.book&&window\.PANoteSpread\)\?/, 'no two-page spread without the book');
});

test('curl only: the turn functions and the hidden turn choice, and no ribbon, count, sheet or bookmarks', () => {
  const { b, added } = attachCurlOnly(false);
  assert.deepEqual(added.map((n) => n.className), ['pnb-turnrow'], 'only the (hidden) turn row is added to the host');
  assert.equal(added[0].style.display, 'none');
  for (const k of ['curl', 'pose', 'ease', 'unpose', 'refresh', 'viewAt']) assert.equal(typeof b[k], 'function', k);
  assert.equal(b.curl(), true, 'Curl by default');
  assert.equal(b.ease(300), 'none', 'the curl draws its own frames, no CSS slide');
});

test('curl only respects reduced motion as the Journal does: Slide', () => {
  const { b } = attachCurlOnly(true);
  assert.equal(b.curl(), false);
  assert.match(b.ease(300), /^transform 300ms/);
});

// The turn the pad runs: the stored pick (Settings row) wins; with none, reduced motion means Slide, else Curl.
// [stored pageTurn, reduced motion, expected curl()]. Owner iPad v5.86.0: "No curl paging" with Reduce Motion on.
const MODES = [[undefined, false, true], [undefined, true, false], ['curl', true, true], ['curl', false, true],
  ['slide', false, false], ['slide', true, false], ['wobble', false, true], ['wobble', true, false]];
test('curl only: the effective turn, by stored pick and reduced motion', () => {
  for (const [pick, reduce, want] of MODES) {
    const { b } = attachCurlOnly(reduce, { stored: pick === undefined ? {} : { pageTurn: pick } });
    assert.equal(b.curl(), want, `pick ${pick}, reduced ${reduce}`);
  }
});

// The Journal's choice, in ⚙ Settings: Smart Notebook has no floating toolbar (float:false), so nothing else names
// the Settings row's host; curl-only names it, with the Journal's wording and the same stored pref (pageTurn).
test('curl only: the Settings row host (PANoteDevice.pageTurn) is offered, worded as the Journal', () => {
  const { window: w, b, patches } = attachCurlOnly(true);
  const h = w.PANoteDevice && w.PANoteDevice.pageTurn;
  assert.ok(h && typeof h.get === 'function' && typeof h.set === 'function', 'a device host for the pageTurn row');
  assert.equal(h.label, w.PANoteBook.TXT.turn, "the Journal's wording");
  assert.equal(h.get(), false, 'reduced motion, no pick: the row shows Slide (unticked)');
  h.set(true);
  assert.deepEqual(patches, [{ pageTurn: 'curl' }], 'a tick stores Curl in the app prefs');
  assert.equal(b.curl(), true, 'and the next turn curls, reduced motion or not');
  assert.equal(h.get(), true);
  h.set(true); assert.equal(patches.length, 1, 'the same value again writes nothing');
  h.set(false);
  assert.deepEqual(patches.at(-1), { pageTurn: 'slide' }, 'an untick stores Slide');
  assert.equal(b.curl(), false);
});
test('curl only: a host already on the page (PANoteFloat) is kept, not replaced', () => {
  const mine = { get: () => true, set() {}, label: 'x' };
  const { window: w } = attachCurlOnly(false, { device: { pageTurn: mine, spread: mine } });
  assert.equal(w.PANoteDevice.pageTurn, mine);
});

// The one-time tip, only while the turn slides BECAUSE of reduced motion (no pick), English first (meta.json langFirst en).
test('curl only: a one-time tip says where to switch to the curl, only when reduced motion makes it slide', () => {
  const { tips, window: w } = attachCurlOnly(true);
  const t = tips.find((x) => x.id === 'note-curl-reduced');
  assert.ok(t, 'registered');
  const [en, zh] = t.text.split(' · ');
  assert.match(en, /^[A-Z].*Settings.*Curl/, 'English first, names Settings and Curl');
  assert.match(zh, /[\u4e00-\u9fff]/, '中文 second');
  assert.equal(t.when(), true, 'reduced motion, no pick: shown');
  w.PANoteDevice.pageTurn.set(true);
  assert.equal(t.when(), false, 'a pick made: not shown');
  assert.equal(attachCurlOnly(false).tips.find((x) => x.id === 'note-curl-reduced').when(), false, 'no reduced motion: not shown');
});

// A PHONE's finger turns the curl page like the Journal's (iPhone probe 2026-12-20: with curl:true and no book a new
// phone user's swipe drew ink). The fingerDefaulted rule, evaluated as written in note-ui: who inks with the finger.
const RULE = UI.match(/fingerDefaulted=(m\.fingerDrawSet===false[^;]*);/);
const inksByDefault = (opts, m = { fingerDraw: false, fingerDrawSet: false }, penSeen = false, phone = true) =>
  new Function('m', 'penSeen', 'phoneOn', 'opts', `return !!(${RULE[1]});`)(m, penSeen, () => phone, opts);   // eslint-disable-line no-new-func
test('phone default: a host with the curl (or the book) keeps the finger for turning; any other host inks with it', () => {
  assert.ok(RULE, 'the fingerDefaulted rule is in note-ui');
  assert.equal(inksByDefault({ curl: true }), false, 'Smart Notebook (curl:true, no book): the finger turns');
  assert.equal(inksByDefault({ book: {} }), false, 'the Journal (book): unchanged, the finger turns');
  assert.equal(inksByDefault({}), true, 'a plain note inks');
  assert.equal(inksByDefault({ curl: true, fingerDrawDefault: true }), true, 'Bible notes keep finger drawing on phones');
  assert.equal(inksByDefault({ curl: 'yes' }), true, 'only curl===true opts in');
  assert.equal(inksByDefault({ curl: true }, { fingerDraw: false, fingerDrawSet: true }), false, 'a stored choice is never overridden');
  assert.equal(inksByDefault({}, { fingerDraw: false, fingerDrawSet: false }, false, false), false, 'never off a phone');
});

// The swipe turn is told once, beside the page bar (ADR 0030 first-use tips), in the app's language order (English first).
test('Smart Notebook registers a one-time swipe-turn tip on the page bar, English first, not while the finger draws', () => {
  const m = SN.match(/PATips\.register\(\{id:'sn-swipe-turn',anchor:'\.pan-pages',text:'([^']+)',when:\(\)=>!document\.querySelector\('\.pan-fingerbtn\.on'\)\}\)/);
  assert.ok(m, 'the sn-swipe-turn tip is registered on .pan-pages, held back while finger drawing is on');
  const [en, zh] = m[1].split(' · ');
  assert.match(en, /^Swipe .*turn/, 'English first (meta.json langFirst en)');
  assert.match(zh, /[\u4e00-\u9fff]/, '中文 second');
  assert.ok(SN.indexOf("id:'sn-swipe-turn'") < SN.indexOf('PANote.fullscreen({'), "registered before the pad's own tips, so it is the first tip on the open pad");
});
