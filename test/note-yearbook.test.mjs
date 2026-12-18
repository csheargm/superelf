// PAYearBook — 连续翻页 · Continuous book: the year-book page order, over the REAL component's pure functions
// (web/note-yearbook.inline.html, run in a vm with no DOM). Day boundaries, today's blank page, the Jan 1 start,
// the year boundary, summaries left out; the toggle and flips in a real browser: note-yearbook-e2e.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT } from './helpers-app.mjs';
import { zh, en } from './helpers-lang.mjs';

const SRC = fs.readFileSync(path.join(ROOT, 'web', 'note-yearbook.inline.html'), 'utf8');
const JS = /<script[^>]*>([\s\S]*?)<\/script>/.exec(SRC)[1];
const win = {}; vm.runInNewContext(JS, { window: win, Date, Promise, setTimeout, Map, String, Number });
const YB = win.PAYearBook;
const at = (y, m, d, h = 9) => new Date(y, m - 1, d, h).getTime();
const E = (id, t, extra) => ({ id, created: t, ...(extra || {}) });

// Two days this year (written out of order), one note last year, one summary this year.
const NOW = at(2026, 12, 7, 15);
const ENTRIES = [
  E('dec5b', at(2026, 12, 5, 20)), E('jan1', at(2026, 1, 1, 8)), E('dec5a', at(2026, 12, 5, 7)),
  E('old', at(2025, 12, 31, 22)), E('sum', at(2026, 6, 1), { summary: '2026-05' }),
];

test('the book is one year, oldest first; summaries and other years are not in it', () => {
  assert.deepEqual(YB.bookOf(ENTRIES, 2026).map((e) => e.id), ['jan1', 'dec5a', 'dec5b']);
  assert.deepEqual(YB.bookOf(ENTRIES, 2025).map((e) => e.id), ['old']);
});

test('flip left past a note goes to the next note at its first page, across a day boundary', () => {
  assert.deepEqual({ ...YB.step(ENTRIES, 'jan1', 1, NOW) }, { id: 'dec5a', page: 0 });
  assert.deepEqual({ ...YB.step(ENTRIES, 'dec5a', 1, NOW) }, { id: 'dec5b', page: 0 });
});

test('flip right before a note goes back to the previous note at its LAST page', () => {
  assert.deepEqual({ ...YB.step(ENTRIES, 'dec5a', -1, NOW) }, { id: 'jan1', page: -1 });
});

test('Jan 1 is the start: nothing before the year\'s first note (last year stays in the list)', () => {
  assert.equal(YB.step(ENTRIES, 'jan1', -1, NOW), null);
});

test('past the last written page: today\'s blank page; past the blank page: nothing', () => {
  assert.deepEqual({ ...YB.step(ENTRIES, 'dec5b', 1, NOW) }, { blank: true });
  assert.equal(YB.step(ENTRIES, null, 1, NOW), null);
  assert.deepEqual({ ...YB.step(ENTRIES, null, -1, NOW) }, { id: 'dec5b', page: -1 });
});

test('today already has pages: past its last comes another blank page for today', () => {
  const withToday = ENTRIES.concat(E('today', at(2026, 12, 7, 9)));
  assert.deepEqual({ ...YB.step(withToday, 'today', 1, NOW) }, { blank: true });
  assert.deepEqual({ ...YB.step(withToday, 'dec5b', 1, NOW) }, { id: 'today', page: 0 });
});

test('year boundary: last year\'s book ends at Dec 31 (no blank page, no step into this year)', () => {
  assert.equal(YB.step(ENTRIES, 'old', 1, NOW), null);
  assert.equal(YB.step(ENTRIES, 'old', -1, NOW), null);
  // New Year's Day with nothing written yet: the book opens on today's blank page, and the blank page leads nowhere back.
  const jan1Now = at(2027, 1, 1, 10);
  assert.deepEqual({ ...YB.end(ENTRIES, jan1Now) }, { blank: true });
  assert.equal(YB.step(ENTRIES, null, -1, jan1Now), null);
});

test('the book opens at its end: this year\'s last note, its last page', () => {
  assert.deepEqual({ ...YB.end(ENTRIES, NOW) }, { id: 'dec5b', page: -1 });
});

test('a summary or an unknown note is not a book page: no step from it', () => {
  assert.equal(YB.step(ENTRIES, 'sum', 1, NOW), null);
  assert.equal(YB.step(ENTRIES, 'gone', 1, NOW), null);
});

test('the date line is the page\'s local date, each language side whole', () => {
  assert.equal(YB.dateLine(at(2026, 12, 7)), '周一 2026-12-07 · Mon · 2026-12-07');
  // Through the REAL language switch (web/lang.js): each device sees the full date, never the weekday alone.
  assert.equal(en(YB.dateLine(at(2026, 12, 8))), 'Tue · 2026-12-08');
  assert.equal(zh(YB.dateLine(at(2026, 12, 8))), '周二 2026-12-08');
  assert.equal(YB.dateLine(NaN), '');
});

test('an empty blank page is one with no ink, picture or typed text; a template or paper colour alone is still empty', () => {
  const pg = (o) => ({ strokes: [], images: [], pageHtml: '', ...o });
  assert.equal(YB.isEmpty({ pages: [pg({ template: 'lined', bg: '#fff8e0' })] }), true);
  assert.equal(YB.isEmpty({ pages: [pg(), pg({ pageHtml: '<div>&nbsp;<br></div>' })] }), true, 'an added blank page is still empty');
  assert.equal(YB.isEmpty({ pages: [pg({ strokes: [{}] })] }), false);
  assert.equal(YB.isEmpty({ pages: [pg(), pg({ images: [{}] })] }), false);
  assert.equal(YB.isEmpty({ pages: [pg({ pageHtml: '<div>hi</div>' })] }), false);
});

test('今天 · Today opens the newest written note on its last page, any year; no notes: today\'s blank page', () => {
  assert.deepEqual({ ...YB.latest(ENTRIES) }, { id: 'dec5b', page: -1 }, 'newest by written time; the summary is skipped');
  assert.deepEqual({ ...YB.latest([E('old', at(2025, 12, 31, 22))]) }, { id: 'old', page: -1 }, 'a past year still opens');
  assert.deepEqual({ ...YB.latest([]) }, { blank: true });
  assert.deepEqual({ ...YB.latest([E('sum', at(2026, 6, 1), { summary: '2026-05' })]) }, { blank: true });
});

test('book.today: a failed save stops it; the target is read after the save (a just-promoted page counts)', async () => {
  const el = { querySelector: () => null, appendChild() {}, append() {} };
  const mk = (ok) => { const opened = []; let entries = [E('a', at(2026, 12, 5))];
    const pad = { el, flush: async () => { entries = [...entries, E('b', at(2026, 12, 8))]; return { ok }; }, goPage() {} };
    return { opened, pad, c: { pad, entries: () => entries, curId: () => null, created: () => 0, open: async (id, page) => { opened.push([id, page]); }, blank: async () => opened.push(['blank']) } }; };
  const doc = { createElement: () => ({ classList: { add() {}, toggle() {} }, setAttribute() {}, append() {}, appendChild() {}, addEventListener() {}, style: {} }) };
  const run = async (ok) => { const m = mk(ok); const w = {}; vm.runInNewContext(JS, { window: Object.assign(w, { addEventListener() {} }), document: doc, parent: {}, Date, Promise, setTimeout, Map, String, Number });
    let b; try { b = w.PAYearBook.attach(m.c); } catch { return null; /* DOM stub too thin: reported below */ } await b.today(); return m.opened; };
  const ok = await run(true), bad = await run(false);
  assert.ok(ok, 'attach ran on the stub DOM');
  assert.deepEqual(ok.map((x) => [...x]), [['b', -1]], 'opens the note the save just added');
  assert.deepEqual(bad, [], 'a failed save opens nothing');
  assert.match(SRC, /if\(c\.curId\(\)!==from&&from!=null\) return;/, 'a list open during the save wins');
});

// Nightly review 2026-12-18 (GPT round): a blank day whose only mark is a bookmark was "empty", so the host wrote nothing and the bookmark was lost.
test('isEmpty: a bookmark alone is the reader\'s mark, so a bookmarked blank day is written', () => {
  const blank = { strokes: [], images: [], pageHtml: '' };
  assert.equal(YB.isEmpty({ pages: [blank, { ...blank, bm: { at: 1, th: '' } }] }), false);
  assert.equal(YB.isEmpty({ pages: [blank, blank] }), true, 'CONTROL: no bookmark, still empty');
});
