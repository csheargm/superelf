// 双页按下 · A press on the landscape spread's picture, run on the real web/note-spread-press.inline.html in a small fake
// page (owner rule 2026-12-17: the carried press failed two review rounds, so a press on the next day's page only opens it).
// The real flow in both engines, on disk: test/note-spread-facing-edit-e2e.test.mjs and its -more / -open siblings.
// INVARIANTS: a press on the next day's page opens that day once and does nothing else (no page goes live, no caret, no
// pointer event handed on, no key or pointer held); the caret leaves the old page at once; this note's other page and the
// empty sheet take the same press; the sheet is made a page only when the press can go on there; the hint waits for the
// press to end AND the day painted to be open.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SRC = fs.readFileSync(new URL('../web/note-spread-press.inline.html', import.meta.url), 'utf8');
const JS = SRC.slice(SRC.indexOf('<script>') + 8, SRC.lastIndexOf('</script>'));

function page({ kind = 'day', typing = false, painted = 1, n = 1, sheetOk = true } = {}) {
  const caps = {}, log = [], tips = [];
  const el = (name) => ({ name, dispatchEvent: (ev) => { log.push(`${name}:${ev.type}`); return true; }, blur: () => log.push(`${name}:blur`) });
  const pic = el('pic'), ink = el('ink'), txt = el('textlayer');
  const S = { id: 'd0', cur: 0, n, typing };
  const doc = { activeElement: typing ? txt : null, elementFromPoint: () => ink };
  class PointerEvent { constructor(type, init) { Object.assign(this, init, { type }); } }
  const ctx = vm.createContext({ PointerEvent, document: doc });
  ctx.window = ctx;
  ctx.addEventListener = (t, f, o) => { (caps[t] ||= []).push({ f, o }); };
  ctx.PATips = { register: (t) => tips.push(t), check: () => log.push('tips:check') };
  vm.runInContext(JS, ctx);
  const c = { stage: { querySelector: () => ink }, pageInner: { contains: (e) => e === txt },
    info: () => ({ ...S }), goPage: (i) => { log.push(`goPage:${i}`); S.cur = i; },
    tapText: (x, y) => log.push(`caret@${x},${y}`), takeSheet: () => { log.push('takeSheet'); if (sheetOk) S.n++; return sheetOk; },
    openNext: () => { log.push('openNext'); return true; } };
  const P = { pic: () => pic, kind: () => kind, page: () => (kind === 'page' ? 1 : -1), painted: () => painted, day: () => (kind === 'day' ? 'd1' : null) };
  const { take } = ctx.PANoteSpreadPress.attach(c, P);
  return { take, log, caps, tips, S, press: { clientX: 700, clientY: 300, pointerId: 1, pointerType: 'mouse' } };
}

test('the next day\'s page: the press only opens it, once; nothing goes live, no caret, nothing handed on, nothing held', () => {
  for (const typing of [false, true]) for (const tap of [false, true]) {
    const A = page({ typing }); A.take(A.press, tap);
    assert.deepEqual(A.log, [...(typing ? ['textlayer:blur'] : []), 'openNext'], `typing=${typing} tap=${tap}: blur the old caret (T), then open`);
    assert.deepEqual(Object.keys(A.caps).filter((t) => t !== 'pointerup'), [], 'no key or move listener: nothing is held or replayed');
    assert.equal((A.caps.pointerup || []).length, tap ? 0 : 1, 'a mouse or pen press waits for its own lift (a finger tap is already lifted)');
    if (!tap) assert.deepEqual({ ...A.caps.pointerup[0].o }, { once: true, capture: true });
  }
});

test('the hint: one bilingual tip, Chinese first, shown only after the press ended and the day painted is the one open', () => {
  const A = page(); assert.equal(A.tips.length, 1); const t = A.tips[0];
  assert.equal(t.id, 'note-spread-day-open'); assert.equal(t.dismissOnUse, true);
  assert.match(t.text, /^[一-鿿][^·]*再点一下[^·]* · [A-Z][^一-鿿]*press again/);
  assert.equal(t.when(), false, 'no press yet');
  A.take(A.press, false); assert.equal(t.when(), false, 'pressed, still down, still on d0');
  A.caps.pointerup[0].f(); assert.ok(A.log.includes('tips:check')); assert.equal(t.when(), false, 'lifted, d1 not open yet');
  A.S.id = 'd2'; assert.equal(t.when(), false, 'another day opened: not this hint');
  A.S.id = 'd1'; assert.equal(t.when(), true, 'lifted and d1 open');
  const B = page(); B.take(B.press, true); B.S.id = 'd1'; assert.equal(B.tips[0].when(), true, 'a finger tap is lifted already');
});

test('this note\'s other page: live in place, the same press goes on (a stroke or a box); in T the caret; a finger tap only goes live', () => {
  let A = page({ kind: 'page', n: 2 }); A.take(A.press, false); assert.deepEqual(A.log, ['goPage:1', 'ink:pointerdown']);
  A = page({ kind: 'page', n: 2, typing: true }); A.take(A.press, false); assert.deepEqual(A.log, ['goPage:1', 'caret@700,300']);
  A = page({ kind: 'page', n: 2 }); A.take(A.press, true); assert.deepEqual(A.log, ['goPage:1']);
});

test('the empty sheet: it becomes the next page and the same press goes on there; refused or stale, nothing happens', () => {
  let A = page({ kind: 'sheet', painted: 1, n: 1 }); A.take(A.press, false); assert.deepEqual(A.log, ['takeSheet', 'goPage:1', 'ink:pointerdown']);
  A = page({ kind: 'sheet', painted: 1, n: 1, typing: true }); A.take(A.press, false); assert.deepEqual(A.log, ['takeSheet', 'goPage:1', 'caret@700,300']);
  A = page({ kind: 'sheet', painted: 1, n: 1, sheetOk: false }); A.take(A.press, false); assert.deepEqual(A.log, ['takeSheet'], 'a read-only copy: no page, no press');
  A = page({ kind: 'sheet', painted: 3, n: 1 }); A.take(A.press, false); assert.deepEqual(A.log, [], 'a sheet painted for another layout: nothing');
  A = page({ kind: '' }); A.take(A.press, false); assert.deepEqual(A.log, [], 'nothing painted: nothing');
});
