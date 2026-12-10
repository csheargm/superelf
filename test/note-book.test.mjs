// web/note-book.inline.html — the Journal as a book: the year's page count, the scrubber's position →
// page mapping, bookmarks as page data, and the pins that wire it (marker, registration, sanitize, index row).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const BOOK = read('web/note-book.inline.html'), ENGINE = read('web/note-ui.inline.html'), WEB = read('web.mjs'), NOTES = read('shared-apps/notes/index.html');
const TAG = '<script id="pnb-script">';
const src = BOOK.slice(BOOK.indexOf(TAG) + TAG.length, BOOK.indexOf('</script>', BOOK.indexOf(TAG)));
const window = {};
// eslint-disable-next-line no-new-func
new Function('window', 'document', src)(window, {});
const { yearBook, locate, marksOf, cleanMark } = window.PANoteBook;   // groupTicks: its own test below

const T = (y, m, d) => new Date(y, m, d).getTime();
const entries = [
  { id: 'a', created: T(2026, 0, 3), pc: 3, bms: [{ p: 1, at: 5, th: '' }] },
  { id: 'old', created: T(2025, 11, 30), pc: 9 },            // another year: not counted
  { id: 'b', created: T(2026, 1, 1) },                       // an older row with no pc counts one page
  { id: 'c', created: T(2026, 2, 1), pc: 4, bms: [{ p: 7 }] }, // a mark past the note's end is dropped
];

test('the year book counts every page of the year, oldest note first, with the open note live', () => {
  const b = yearBook(entries, { id: 'c', created: T(2026, 2, 1), pages: 5, page: 2, bms: [{ p: 0, at: 9 }] });
  assert.equal(b.year, 2026);
  assert.equal(b.total, 3 + 1 + 5, 'live page count wins over the stale index row');
  assert.equal(b.pos, 3 + 1 + 3);
  assert.deepEqual(b.ticks.map((t) => t.n), [2, 5]);
  assert.deepEqual(locate(b.list, 1), { id: 'a', page: 0 });
  assert.deepEqual(locate(b.list, 4), { id: 'b', page: 0 });
  assert.deepEqual(locate(b.list, b.total), { id: 'c', page: 4 });
  assert.equal(locate(b.list, 0), null); assert.equal(locate(b.list, b.total + 1), null);
});

test('a blank page not yet in the index still counts, at the end of its year', () => {
  const b = yearBook(entries, { id: 'blank-page', created: T(2026, 11, 9), pages: 1, page: 0 });
  assert.equal(b.pos, b.total);
});

test('bookmarks are page data: marksOf lists them, load keeps only the written shape', () => {
  assert.deepEqual(marksOf({ pages: [{}, { bm: { at: 3, th: 'data:image/jpeg;base64,x' } }] }), [{ p: 1, at: 3, th: 'data:image/jpeg;base64,x' }]);
  assert.equal(cleanMark(null), null);
  assert.equal(cleanMark({ at: 1, th: 'javascript:alert(1)' }).th, '', 'a non-image thumbnail is dropped');
  assert.equal(cleanMark({ at: 1, th: 'data:image/png;' + 'x'.repeat(20000) }).th, '', 'an oversize thumbnail is dropped');
});

test('wiring: note-ui carries the marker, web.mjs inlines it, sanitize keeps bm, the Journal writes pc + bms and passes book', () => {
  assert.ok(ENGINE.includes('<!--PA_NOTE_BOOK_UI-->'));
  assert.match(WEB, /marker: '<!--PA_NOTE_BOOK_UI-->', file: 'note-book\.inline\.html'/);
  assert.match(ENGINE, /PANoteBook\.cleanMark\(bm\)/);
  assert.match(NOTES, /e\.pc=nb\.pages\.length; e\.bms=/);
  assert.match(NOTES, /book:\{ entries:\(\)=>S\.entries/);
  assert.equal((ENGINE.match(/translateX\('\+\(-dir\*100\*p\)/g) || []).length, 1, 'ONE slide pose: every turn goes through pose()');
});

test('bookmark markers: ticks closer than 44 px share one marker, far ones stand alone, every tick stays reachable', () => {
  const { groupTicks, TICK_GAP_PX } = window.PANoteBook;
  const ticks = [30, 29, 31, 33, 32, 2].map((n) => ({ n, at: n }));   // five within a few pages, one far away
  const g = groupTicks(ticks, 51, 600, TICK_GAP_PX);
  assert.equal(g.length, 2, JSON.stringify(g));
  assert.deepEqual(g[1].items.map((t) => t.n), [29, 30, 31, 32, 33], 'the five near ones are one marker, in order');
  assert.equal(g.flatMap((x) => x.items).length, ticks.length, 'none dropped');
  assert.equal(groupTicks([{ n: 1 }, { n: 51 }], 51, 600, TICK_GAP_PX).length, 2, 'the two ends stay apart');
});
