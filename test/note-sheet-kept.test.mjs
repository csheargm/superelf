// 新页有内容或有过内容就要保存 · The spread's press-made sheet is left out of a save only while NOTHING is or ever was on
// it. A bookmark on it was lost; a sheet already stored and then emptied was left out with its tombstones, so a merge
// brought the deleted items back (nightly review 2026-12-18). The rule and the save's filter are run from the source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { imMergePage, imTombstone } from '../lib/page-store.mjs';

const UI = fs.readFileSync(new URL('../web/note-ui.inline.html', import.meta.url), 'utf8');
const rule = /const sheetEmpty=(p=>[^;]*);/.exec(UI), ser = /serialize:\(\)=>\{ commitPageHtml\(\); (.*?:NB;) \},/.exec(UI);
const sheetEmpty = new Function('pageHasText', `return ${rule[1]};`)((p) => !!(p && p.pageHtml));
// The pad's save, as the guard calls it time after time: sheetPg is the pad's own variable, so one pad keeps it between saves.
const padOf = (NB, sheet) => new Function('NB', 'sheetPg', 'sheetEmpty', `return () => { ${ser[1]} };`)(NB, sheet, sheetEmpty);
const serialize = (NB, sheetPg) => padOf(NB, sheetPg)();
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

// GPT review of this fix: the sheet was judged afresh at every save, so one stored with a bookmark and then un-bookmarked
// was left out again and the save guard refused the write (pages 2→1), blocking every later save of the note.
test('once the sheet has gone into a save it is a page like any other: emptied again, it stays in the next save', () => {
  const first = { ...fresh('p0'), strokes: [stroke('s0')] }, sheet = { ...fresh('sh'), bm: { at: 1, th: '' } };
  const save = padOf({ pages: [first, sheet] }, sheet);
  assert.equal(save().pages.length, 2, 'CONTROL: the bookmarked sheet is saved');
  delete sheet.bm;
  assert.equal(save().pages.length, 2, 'the bookmark removed: the page count does not shrink under the guard');
  const never = fresh('sh2'), save2 = padOf({ pages: [first, never] }, never);
  assert.equal(save2().pages.length, 1); assert.equal(save2().pages.length, 1, 'CONTROL: a sheet never written on stays out, save after save');
});
