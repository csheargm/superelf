// PANoteVisits — the Journal's copies of recently opened notes (web/note-visits.inline.html, run in a vm with no DOM).
// Pins the two caps (count AND bytes), least-recently-used order, and drop on delete. The real flip: note-visits-e2e.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT } from './helpers-app.mjs';

const SRC = fs.readFileSync(path.join(ROOT, 'web', 'note-visits.inline.html'), 'utf8');
const JS = /<script[^>]*>([\s\S]*?)<\/script>/.exec(SRC)[1];
const win = {}; vm.runInNewContext(JS, { window: win, Map, String, Array });
const V = win.PANoteVisits;
const nb = (k) => ({ pages: [{ strokes: [], pageHtml: '', k }] });
const sized = (o) => V.create({ sizeOf: (x) => x.n, ...o });

test('the count cap drops the least recently used note, and get() counts as a use', () => {
  const c = V.create({ maxNotes: 3 });
  c.put('a', nb(1)); c.put('b', nb(2)); c.put('c', nb(3));
  assert.ok(c.get('a'), 'a read');               // a is now the most recent
  c.put('d', nb(4));
  assert.deepEqual([...c.ids()], ['c', 'a', 'd'], 'b, the least recently used, went');
  assert.ok([...c.ids()].length <= 3);
});

test('the byte cap drops old notes until the total fits; a note over the cap alone is not kept', () => {
  const c = sized({ maxNotes: 10, maxBytes: 100 });
  c.put('a', { n: 40 }); c.put('b', { n: 40 }); c.put('c', { n: 40 });
  assert.deepEqual([...c.ids()], ['b', 'c']); assert.ok(c.bytes() <= 100);
  assert.equal(c.put('huge', { n: 101 }), false); assert.equal(c.has('huge'), false);
  c.put('b', { n: 101 });
  assert.equal(c.has('b'), false, 'an older copy is dropped when its update no longer fits');
  assert.equal(c.bytes(), 40);
});

test('put replaces a note\'s copy without double counting; drop and clear free the bytes', () => {
  const c = sized({ maxBytes: 1000 });
  c.put('a', { n: 10, v: 1 }); c.put('a', { n: 30, v: 2 });
  assert.equal(c.get('a').v, 2); assert.equal(c.bytes(), 30);
  assert.equal(c.drop('a'), true); assert.equal(c.get('a'), null); assert.equal(c.bytes(), 0);
  c.put('x', { n: 5 }); c.clear(); assert.equal(c.bytes(), 0); assert.deepEqual([...c.ids()], []);
});

test('the default caps are both set, and sizeOf grows with the ink', () => {
  assert.ok(V.MAX_NOTES >= 3 && V.MAX_BYTES >= 3 * 1024 * 1024, 'room for the note left, its two neighbours and a 3 MB note');
  const small = V.sizeOf({ pages: [{ strokes: [{ p: [[1, 2, 0.5]] }], pageHtml: '' }] });
  const big = V.sizeOf({ pages: [{ strokes: [{ p: Array.from({ length: 1000 }, () => [1, 2, 0.5]) }], pageHtml: '' }] });
  assert.ok(big - small >= 999 * 10, `${big} vs ${small}`);
  assert.ok(V.sizeOf(null) > 0);
});

// The scroll view walks every day in reach at each relayout, nearest first. Counted as uses, that made the day next to
// the open one the oldest, so a full cache dropped it first (owner 2026-12-13: the page jumped when a scroll settled).
test('peek() reads a copy and does not count as a use', () => {
  const c = V.create({ maxNotes: 3 });
  c.put('a', nb(1)); c.put('b', nb(2)); c.put('c', nb(3));
  assert.deepEqual(c.peek('a'), nb(1)); assert.equal(c.peek('zz'), null);
  c.put('d', nb(4));
  assert.deepEqual([...c.ids()], ['b', 'c', 'd'], 'a was only looked at: it is still the least recently used, and went');
});
test('put(id, nb, true) takes free room only: when another copy would have to go it stores nothing and says so', () => {
  const c = sized({ maxBytes: 100 });
  assert.equal(c.put('a', { n: 40 }, true), true); assert.equal(c.put('b', { n: 40 }, true), true);
  assert.equal(c.put('c', { n: 40 }, true), false, 'no room without dropping a copy');
  assert.deepEqual([...c.ids()], ['a', 'b'], 'nothing was dropped'); assert.equal(c.bytes(), 80);
  assert.equal(c.room(20), true); assert.equal(c.room(21), false, 'room() answers before a read is spent');
  assert.equal(c.put('c', { n: 40 }), true, 'CONTROL: a plain put does drop the oldest'); assert.deepEqual([...c.ids()], ['b', 'c']);
  const n = V.create({ maxNotes: 2 }); n.put('a', nb(1)); n.put('b', nb(2));
  assert.equal(n.put('c', nb(3), true), false, 'the note cap counts too'); assert.equal(n.room(1), false, 'and room() knows it'); assert.deepEqual([...n.ids()], ['a', 'b']);
  assert.equal(n.put('a', nb(9), true), true, 'a spare put for a note already held replaces that copy'); assert.deepEqual(n.peek('a'), nb(9)); assert.equal(n.ids().length, 2);
});

// Nightly review 2026-12-14: a spare put for a note ALREADY held skipped the room check, so a larger copy of it went in
// and the least recently used notes were pushed out: the one thing a spare put promises never to do.
test('a spare put of a larger copy of a held note pushes nothing out: it is refused and the held copy stays', () => {
  const c = sized({ maxNotes: 10, maxBytes: 100 });
  c.put('a', { n: 40 }); c.put('b', { n: 40 });
  assert.equal(c.put('b', { n: 70 }, true), false, 'a would have to go for it');
  assert.deepEqual([...c.ids()], ['a', 'b']); assert.deepEqual(c.peek('b'), { n: 40 }, 'the held copy is as it was'); assert.equal(c.bytes(), 80);
  assert.equal(c.put('b', { n: 60 }, true), true, 'a copy that fits in its place replaces it'); assert.equal(c.bytes(), 100); assert.deepEqual([...c.ids()], ['a', 'b']);
  assert.equal(c.max, 100, 'the byte cap is readable (the idle fill passes over a note larger than it)');
  assert.equal(c.put('b', { n: 70 }), true, 'CONTROL: a put that is not spare still makes room'); assert.deepEqual([...c.ids()], ['b']);
});
