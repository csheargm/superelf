// 同一本内跨页拖动不留副本 · A selection dropped on the note's OTHER page leaves no copy on the source. The lift gives the
// items new ids (retireSel); a save between the lift and the drop stores them on the source under those ids, and the
// drop removed them there with no tombstone, so the merge with that stored copy kept them on both pages (nightly review
// 2026-12-18). The real drop() of web/note-xmove.inline.html over a small fake pad, then the real page merge.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { imApplyAdds, imTombstone, imMergePage } from '../lib/page-store.mjs';

const XM = fs.readFileSync(new URL('../web/note-xmove.inline.html', import.meta.url), 'utf8');
const plain = (o) => JSON.parse(JSON.stringify(o));
const stroke = (id) => ({ id, c: '#222', w: 0.002, p: [[0.2, 0.1, 0.5], [0.3, 0.12, 0.5]] });

function drag({ tomb = imTombstone } = {}) {
  const el = () => ({ style: {}, remove() {}, className: '' });
  const win = {}; vm.runInNewContext(XM.match(/<script>([\s\S]*?)<\/script>/)[1], { window: win, Date, imApplyAdds, setTimeout, clearTimeout, Promise, IM_DEL: 'del', document: { createElement: el } });   // IM_DEL: web/ink-merge.js's global, inlined beside it in the page
  const src = { id: 'p0', strokes: [stroke('old'), stroke('stay')], images: [], pageHtml: '' }, tgt = { id: 'p1', strokes: [], images: [], pageHtml: '' };
  const NB = { id: 'n', pages: [src, tgt] }, undo = [], redo = [], saves = [];
  const N = { NB, spread: { on: () => true, turning: () => false, slotAt: () => ({ kind: 'page', i: 1, shift: 1, ph: 1.4 }) }, stage: { ownerDocument: { querySelector: () => null } },
    page: () => NB.pages[N.cur], cur: 0, cloneStroke: (s) => plain(s), curUndo: () => undo, curRedo: () => redo, imTombstone: tomb, guard: { allowShrink() {} },
    goLive: (i) => { N.cur = i; }, updateUndo() {}, scheduleSave: () => saves.push(1), freshPage: () => ({ id: 'px', strokes: [], images: [], pageHtml: '' }) };
  const S = { dragLayer: null, sel: [], takeLayer() { S.dragLayer = null; }, clampDrop: () => ({ dx: 0, dy: 0 }), moveItems() {} };
  const X = win.PANoteXMove.attach(N, S);
  // The lift, as PANoteSelect does it: X.lift(), pushUndo(), retireSel() (old id tombstoned, the item lives on under a new id).
  X.lift(); undo.push({ s: src.strokes.map(plain), t: '', i: [] });
  imTombstone(src, 'old'); const moved = { ...plain(src.strokes[0]), id: 'minted' }; src.strokes[0] = moved;
  S.dragLayer = { ghost: {}, items: [moved], b: { x: 0.2, y: 0.1, w: 0.1, h: 0.02 }, dx: 0.6, dy: 0 };
  const stored = plain(src);   // a save that ran between the lift and the drop: the node holds 'minted' on the source
  const took = X.drop({ type: 'pointerup', clientX: 900 });
  return { took, src, tgt, stored, saves, undo };
}

test('the drop moves the items to the other page and tombstones the lift\'s ids on the source', () => {
  const d = drag();
  assert.equal(d.took, true, 'CONTROL: the cross-page drop ran');
  assert.deepEqual(d.src.strokes.map((s) => s.id), ['stay']); assert.deepEqual(d.tgt.strokes.map((s) => s.id), ['minted']);
  assert.deepEqual(Object.keys(d.src.del).sort(), ['minted', 'old'], 'both the old place and the lift\'s id are tombstoned on the source');
  assert.equal(d.tgt.del, undefined, 'tombstones are per page: the target keeps the items');
  assert.equal(d.saves.length, 1); assert.ok(d.undo[0].xmove, 'one undo entry for the move');
});

test('the flow: a save between the lift and the drop leaves no copy on the source after the merge', () => {
  const d = drag();
  assert.deepEqual(d.stored.strokes.map((s) => s.id), ['minted', 'stay'], 'CONTROL: the node\'s copy of the source holds the lifted items');
  assert.deepEqual(imMergePage(d.stored, plain(d.src)).strokes.map((s) => s.id), ['stay'], 'the source no longer has them');
  assert.deepEqual(imMergePage({ id: 'p1', strokes: [], images: [] }, plain(d.tgt)).strokes.map((s) => s.id), ['minted'], 'the target has them once');
  // R14 control: the same flow without the drop's tombstone (the old code) keeps the copy, so this test can fail.
  const old = drag({ tomb: () => {} });
  assert.deepEqual(imMergePage(old.stored, plain(old.src)).strokes.map((s) => s.id).sort(), ['minted', 'stay'], 'CONTROL: without the tombstone the duplicate is back');
});
