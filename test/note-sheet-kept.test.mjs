// 新页有内容或有过内容就要保存 · The spread's press-made sheet is left out of a save only while NOTHING is or ever was on
// it. A bookmark on it was lost; a sheet already stored and then emptied was left out with its tombstones, so a merge
// brought the deleted items back (nightly review 2026-12-18). The rule and the save's filter are run from the source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { imMergePage, imTombstone } from '../lib/page-store.mjs';

const UI = fs.readFileSync(new URL('../web/note-ui.inline.html', import.meta.url), 'utf8');
const rule = /const sheetEmpty=(p=>[^;]*);/.exec(UI), ser = /serialize:\(\)=>\{ commitPageHtml\(\); return ([^;]*); \},/.exec(UI);
const sheetEmpty = new Function('pageHasText', `return ${rule[1]};`)((p) => !!(p && p.pageHtml));
const serialize = (NB, sheetPg) => new Function('NB', 'sheetPg', 'sheetEmpty', `return ${ser[1]};`)(NB, sheetPg, sheetEmpty);
const fresh = (id) => ({ id, strokes: [], images: [], pageHtml: '' });
const stroke = (id) => ({ id, p: [[0.1, 0.1, 0.5]] });

test('the sheet is left out only when blank and never written on', () => {
  assert.ok(rule && ser, 'the rule and the save filter are each one expression');
  const first = { ...fresh('p0'), strokes: [stroke('s0')] };
  const pages = (sheet) => serialize({ pages: [first, sheet] }, sheet).pages.map((p) => p.id);
  assert.deepEqual(pages(fresh('sh')), ['p0'], 'CONTROL: a blank sheet a press made is not stored');
  assert.deepEqual(pages({ ...fresh('sh'), bm: { at: 1, th: '' } }), ['p0', 'sh'], 'a bookmarked sheet is stored (the bookmark was lost)');
  const erased = fresh('sh'); imTombstone(erased, 's9');
  assert.deepEqual(pages(erased), ['p0', 'sh'], 'a sheet whose ink was deleted is stored with its tombstones');
  assert.deepEqual(pages({ ...fresh('sh'), hv: 'v2', hh: ['v1'] }), ['p0', 'sh'], 'a sheet whose text was deleted is stored with its text version');
  assert.deepEqual(pages({ ...fresh('sh'), del: {} }), ['p0'], 'CONTROL: an empty tombstone map is still blank');
});

test('the flow: a sheet saved with a stroke, then erased, keeps the stroke gone after the merge with the stored copy', () => {
  const stored = { ...fresh('sh'), strokes: [stroke('s9')] };            // what the first save wrote
  const mine = fresh('sh'); imTombstone(mine, 's9');                     // the pad after the erase
  const sent = serialize({ pages: [fresh('p0'), mine] }, mine).pages.find((p) => p.id === 'sh');
  assert.ok(sent, 'the erased sheet is in the save');
  assert.deepEqual(imMergePage(stored, sent).strokes, [], 'the erased stroke does not come back');
  assert.equal(imMergePage(stored, fresh('sh')).strokes.length, 1, 'CONTROL: without the tombstone the merge keeps it');
});
