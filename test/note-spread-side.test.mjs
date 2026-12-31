// 连续的页 · Continuous pages (owner 2026-12-18; docs/adr/0066): in the landscape spread a day's first page takes the side its
// place in the notebook gives it, so the Journal reads as ONE notebook. The rule, run from the real files:
// web/note-spread-side.inline.html (PANoteSpreadSide) and web/note-yearbook.inline.html (PAYearBook.pagesBefore).
// The real flow, both engines, on disk: test/note-spread-continuous-e2e.test.mjs.
// INVARIANTS: page i of a day sits on side (pages before the day + i) % 2; a row with no page count counts one page; a day
// turned to from the day beside it carries that day's side across the seam (forward and back) whatever the index says; the
// side of the open day never moves while it is open (a page added here, an index changed on another device); with no book
// the pairing is the old 1+2, 3+4.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const SIDE = read('web/note-spread-side.inline.html'), YB = read('web/note-yearbook.inline.html');
const win = {}; vm.runInNewContext(SIDE.match(/<script id="pnss-script">([\s\S]*?)<\/script>/)[1], { window: win });
vm.runInNewContext(YB.match(/<script id="payb-script">([\s\S]*?)<\/script>/)[1], { window: win, document: {}, Date });
const S = win.PANoteSpreadSide, YBK = win.PAYearBook;
const plain = (o) => JSON.parse(JSON.stringify(o));

// The notebook laid out from day page counts: for each day, the side of each page, read through the rule.
const layout = (pcs) => pcs.map((n, d) => Array.from({ length: n }, (_, i) => S.sideOf(i, S.offsetOf(pcs.slice(0, d)))));

test('table: day page counts → the side of each page (0 left, 1 right), the notebook alternating without a gap', () => {
  const T = [
    [[1, 1, 1], [[0], [1], [0]]],
    [[1, 2, 3], [[0], [1, 0], [1, 0, 1]]],
    [[2, 1, 1, 3], [[0, 1], [0], [1], [0, 1, 0]]],
    [[3, 3], [[0, 1, 0], [1, 0, 1]]],
  ];
  for (const [pcs, want] of T) {
    assert.deepEqual(layout(pcs), want, `days of ${pcs.join(', ')} pages`);
    assert.deepEqual(layout(pcs).flat(), layout(pcs).flat().map((_, i) => i % 2), 'the whole notebook alternates left, right');
    let before = 0; pcs.forEach((n, d) => { assert.equal(S.offsetOf(pcs.slice(0, d)), before % 2, `offsetOf before day ${d}`); before += n; });
    assert.deepEqual(layout(pcs).map((s) => s[0]), want.map((s) => s[0]), 'each day\'s first page: its place in the notebook');
  }
});

test('offsetOf: a missing, zero or broken page count counts ONE page; no days before: 0', () => {
  assert.equal(S.offsetOf([]), 0); assert.equal(S.offsetOf(undefined), 0);
  assert.equal(S.offsetOf([undefined]), 1); assert.equal(S.offsetOf([0]), 1); assert.equal(S.offsetOf([null, 'x', -2]), 1);
  assert.equal(S.offsetOf([2, undefined]), 1); assert.equal(S.offsetOf([2, 2]), 0); assert.equal(S.offsetOf([1.5]), 1);
});

test('pairing with an offset: the spread a page sits in, the counter, and ‹ › targets; off 0 is the old 1+2, 3+4', () => {
  assert.deepEqual([0, 1, 2, 3].map((i) => S.pairOf(i)), [0, 0, 2, 2], 'no offset: as before');
  assert.deepEqual([0, 1, 2, 3].map((i) => S.pairOf(i, 1)), [-1, 1, 1, 3], 'a day starting on the right: page 1 is the left of the next spread');
  assert.equal(S.stepOf(0, 1), 2); assert.equal(S.stepOf(1, -1), -2, 'off 0: before the first spread is the edge');
  assert.equal(S.stepOf(0, 1, 1), 1, 'off 1: from page 1 (right) forward to page 2 (left)');
  assert.equal(S.stepOf(1, -1, 1), 0, 'off 1: back from page 2 to the spread of page 1, live on its right');
  assert.equal(S.stepOf(0, -1, 1), -3, 'off 1: back from the first page: the edge (the day before)');
  assert.equal(S.stepOf(2, 1, 1), 3);
  assert.equal(S.labelOf(0, 3), '1–2 / 3'); assert.equal(S.labelOf(2, 3), '3 / 3');
  assert.equal(S.labelOf(0, 1, 1), '1 / 1', 'the day before\'s page beside it is not counted');
  assert.equal(S.labelOf(0, 3, 1), '1 / 3'); assert.equal(S.labelOf(1, 3, 1), '2–3 / 3'); assert.equal(S.labelOf(2, 3, 1), '2–3 / 3');
});

test('slotOf with an offset: the previous day accepts moves only when painted', () => {
  assert.deepEqual(plain(S.slotOf(0, 0, 1, 'prev', 1)), { side: 0, kind: 'day', i: -1 });
  assert.deepEqual(plain(S.slotOf(1, 0, 1, 'day', 1)), { side: 1, kind: 'live', i: 0 });
  assert.equal(S.slotOf(0, 0, 1, 'day', 1), null, 'the day before\'s last page: no target');
  assert.deepEqual(plain(S.slotOf(1, 1, 2, 'day', 1)), { side: 1, kind: 'day', i: 2 });
  assert.deepEqual(plain(S.slotOf(0, 2, 3, 'page', 1)), { side: 0, kind: 'page', i: 1 });
});

test('carry across the seam: forward by the pages of the day left, back by the pages of the day arrived at', () => {
  for (let off = 0; off < 2; off++) for (let n = 1; n <= 4; n++) {
    const fwd = S.carry(off, 1, n);
    assert.equal(S.sideOf(n - 1, off) === 1 ? 0 : 1, S.sideOf(0, fwd), `the next day's first page faces this day's last (off ${off}, ${n} pages)`);
    const back = S.carry(off, -1, n);
    assert.notEqual(S.sideOf(n - 1, back), S.sideOf(0, off), `the day before's last page faces this day's first (off ${off}, ${n} pages)`);
  }
  assert.equal(S.carry(0, 1, undefined), 1, 'no count: one page');
});

// The tracker: the offset fixed per notebook id; carried on a turn to the day turned to; fresh otherwise.
function pad(index) {
  const st = { id: 'a', n: 1, cur: 'a' }, h = { place: () => ({ id: st.cur, before: index[st.cur] }), target: (d) => (d > 0 ? 'b' : 'z') };
  const t = S.track({ info: () => ({ id: st.id, n: st.n }), place: () => h.place(), target: (d) => h.target(d) });
  return { st, h, t, open: (id, n) => { st.id = id; st.cur = id; st.n = n; } };
}
test('tracker: fresh from the index on an open; fixed while the day is open whatever the index or the page count does', () => {
  const index = { a: 3, b: 4 }; const P = pad(index);
  assert.equal(P.t.off(), 1, 'three pages before a: it starts on the right');
  index.a = 2; P.st.n = 2; assert.equal(P.t.off(), 1, 'an earlier day lost a page elsewhere, a page added here: no flip under the user');
  P.open('b', 1); assert.equal(P.t.off(), 0, 'a list open: counted afresh');
});
test('tracker: a turn carries the seam (forward, back), even against the index; another open meanwhile is fresh', () => {
  let P = pad({ a: 3, b: 3 }); P.st.n = 1;   // a: 3 before (off 1), 1 page; the index says 3 before b too (stale: a lacks its count)
  assert.equal(P.t.off(), 1); P.t.leaving(1); P.open('b', 2); assert.equal(P.t.off(), 0, 'forward: 1 + 1 page = even, b starts left (the index said odd)');
  P = pad({ a: 3, z: 0 }); assert.equal(P.t.off(), 1); P.t.leaving(-1); P.open('z', 2); assert.equal(P.t.off(), 1, 'back: z of 2 pages ends left of a\'s first (right) page');
  assert.equal(S.sideOf(1, P.t.off()), 0);
  P = pad({ a: 3, q: 1 }); P.t.off(); P.t.leaving(1); P.open('q', 1); assert.equal(P.t.off(), 1, 'a list open won the turn: q is counted afresh (carried would be 0)');
  P = pad({ a: 3, b: 1 }); P.t.off(); P.t.leaving(1); P.t.done(); P.open('b', 1); assert.equal(P.t.off(), 1, 'a turn that ended without moving carries nothing (carried would be 0)');
});
test('tracker: no book (no place, a broken hook, a summary) is the old pairing', () => {
  const t = S.track({ info: () => ({ id: 'x', n: 2 }) }); assert.equal(t.off(), 0);
  const u = S.track({ info: () => ({ id: 'x', n: 2 }), place: () => { throw new Error('broken'); } }); assert.equal(u.off(), 0);
  const v = S.track({ info: () => ({ id: 'x', n: 2 }), place: () => ({ id: 'x', before: null }) }); assert.equal(v.off(), 0);
});

// Nightly review 2026-12-19: the Continuous book turned on or off with the same day open kept the other setting's offset.
test('tracker: the Continuous book turned on or off while a day stays open counts that day again; the index alone still moves nothing', () => {
  const index = { a: 3 }; const P = pad(index); let on = false; const place = P.h.place; P.h.place = () => (on ? place() : null);
  assert.equal(P.t.off(), 0, 'the book off: the old pairing');
  on = true; assert.equal(P.t.off(), 1, 'turned on, the same day open: three pages before it, it starts on the right');
  index.a = 4; assert.equal(P.t.off(), 1, 'the book still on: an index change moves nothing under the user');
  on = false; assert.equal(P.t.off(), 0, 'turned off: back to 1+2, 3+4');
  on = true; assert.equal(P.t.off(), 0, 'turned on again: counted afresh from the index (four pages before)');
});
test('PAYearBook.pagesBefore: this year\'s earlier days by page count (missing → 1); today\'s blank page after all; none for a summary', () => {
  const Y = 2026, t = (m, d) => new Date(Y, m, d, 9).getTime(), now = t(11, 18);
  const E = [{ id: 'c', created: t(0, 3), pc: 3 }, { id: 'a', created: t(0, 1), pc: 2 }, { id: 'b', created: t(0, 2) },
    { id: 's', created: t(0, 2), summary: true, pc: 9 }, { id: 'old', created: new Date(Y - 1, 5, 1).getTime(), pc: 5 }];
  assert.equal(YBK.pagesBefore(E, 'a', now), 0, 'the year\'s first day');
  assert.equal(YBK.pagesBefore(E, 'b', now), 2);
  assert.equal(YBK.pagesBefore(E, 'c', now), 3, 'b has no count: one page');
  assert.equal(YBK.pagesBefore(E, null, now), 6, 'today\'s blank page');
  assert.equal(YBK.pagesBefore(E, 'old', now), 0, 'last year: its own book');
  assert.equal(YBK.pagesBefore(E, 's', now), null, 'a summary is not a book page');
  assert.equal(YBK.pagesBefore(E, 'nope', now), null);
});

test('one copy of the parity rule (R3): every user goes through PANoteSpreadSide; wired in the host, the spread and note-ui', () => {
  const SP = read('web/note-spread.inline.html'), UI = read('web/note-ui.inline.html'), XM = read('web/note-xmove.inline.html'), WEB = read('web.mjs');
  const NOTES = read('workspace/apps/notes/index.html');
  for (const [f, src] of [['note-spread', SP], ['note-ui', UI], ['note-xmove', XM], ['note-spread-press', read('web/note-spread-press.inline.html')]])
    assert.doesNotMatch(src, /(cur|\bi|\bn|\bj)\s*%\s*2\b|-\(\w+%2\)/, `${f}: no page parity of its own`);
  assert.match(SP, /<!--PA_NOTE_SPREAD_SIDE_UI-->\n<style id="pnsp-style">/, 'the spread carries the marker before its script (loaded first)');
  assert.match(WEB, /\{ marker: '<!--PA_NOTE_SPREAD_SIDE_UI-->', file: 'note-spread-side\.inline\.html' \},\n  \/\/[^\n]*\n  \{ marker: '<!--PA_PDF-->', file: 'pdf-ui\.inline\.html' \},\n  \/\/[^\n]*\n  \{ marker: '<!--PA_PDF_IMPORT_UI-->', file: 'pdf-import\.inline\.html' \},\n  \/\/[^\n]*\n  \{ marker: '<!--PA_BOOKSHELF_UI-->', file: 'bookshelf\.inline\.html' \},\n  \/\/[^\n]*\n  \{ marker: '<!--PA_JOURNAL_BOOKS_UI-->', file: 'journal-books\.inline\.html' \},\n  \/\/[^\n]*\n  \{ marker: '<!--PA_STUDY_UI-->', file: 'study\.inline\.html' \},\n  \/\/[^\n]*\n  \{ marker: '<!--PA_STUDY_READER_UI-->', file: 'study-reader\.inline\.html' \},\n  \/\/[^\n]*\n  \{ marker: '<!--PA_STUDY_REVIEW_UI-->', file: 'study-review\.inline\.html' \},\n  \/\/[^\n]*\n  \{ marker: '<!--PA_JOURNAL_DESIGN_UI-->', file: 'journal-design\.inline\.html' \},\n  \/\/[^\n]*\n  \{ marker: '<!--PA_BIBLE_DESIGN_UI-->', file: 'bible-design\.inline\.html' \},\n  \/\/[^\n]*\n  \{ marker: '<!--PA_BIBLE_PAGES_UI-->', file: 'bible-pages\.inline\.html' \},\n  \/\/[^\n]*\n  \{ marker: '<!--PA_NOTE_WRITING_UI-->', file: 'note-writing\.inline\.html' \},\n  \/\/[^\n]*\n  \{ marker: '<!--PA_STUDY_GUIDES_UI-->', file: 'study-guides\.inline\.html' \},\n  \/\/[^\n]*\n  \{ marker: '<!--PA_NOTE_PHOTO_STYLE_UI-->', file: 'note-photo-style\.inline\.html' \},\n  \/\/[^\n]*\n  \{ marker: '<!--PA_NOTE_TOOLBAR_UI-->', file: 'note-toolbar\.inline\.html' \},\n  \/\/[^\n]*\n  \{ marker: '<!--PA_JOURNAL_COVERS_UI-->', file: 'journal-covers\.inline\.html' \},\n  \/\/[^\n]*\n  \{ marker: '<!--PA_JOURNAL_INLINE_UI-->', file: 'journal-inline\.inline\.html' \},\n  \/\/[^\n]*\n  \{ marker: '<!--PA_NOTE_FORMAT-->', file: 'note-format\.inline\.html' \},\n  \/\/[^\n]*\n  \{ marker: '<!--PA_NOTE_FORMAT_ART-->', file: 'note-format-art\.inline\.html' \},\n\];/, 'registered, appended last');
  assert.match(SP, /const side=SS\.track\(/); assert.match(UI, /spreadView\.label\(\)/); assert.match(UI, /spreadView\.side\(n-1\)===0/);
  assert.match(NOTES, /place:\(\)=>book&&book\.on\(\)&&window\.PAYearBook\?\{id:curId,before:PAYearBook\.pagesBefore\(bookRows\(\),curId,Date\.now\(\)\)\}:null,/);
  assert.match(UI, /edgeBusy=true; if\(spreadView\) spreadView\.leaving\(dir\);/, 'every day turn tells the tracker first');
  for (const f of ['note-spread', 'note-spread-side', 'note-spread-press', 'note-yearbook']) assert.ok(read(`web/${f}.inline.html`).split('\n').length <= 300, `${f} within the 300-line budget`);
});
