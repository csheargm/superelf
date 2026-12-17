// 双页按下下一天 · A press on the next day's page while that day opens (review 2026-12-17, B1 B2 B3 B5), run on the real
// web/note-spread-press.inline.html in a small fake page: window capture listeners, a picture, the live page's ink and the
// note's state (c.info) the test moves from "opening" to "open". The real flow in both engines, on disk:
// test/note-spread-facing-edit-open-e2e.test.mjs.
// INVARIANTS: every stroke pressed on the next day's picture during the open lands on THAT day's first page, at the same
// page point; nothing pressed elsewhere is replayed, and a drop is said (R5); the press goes on only in the day painted,
// at its first page; keys typed in T during the open are typed at the caret, in order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SRC = fs.readFileSync(new URL('../web/note-spread-press.inline.html', import.meta.url), 'utf8');
const JS = SRC.slice(SRC.indexOf('<script>') + 8, SRC.lastIndexOf('</script>'));
const POLL_WAIT_MS = 120;   // a few of the part's 30 ms polls

function page({ typing = false } = {}) {
  const caps = {}, log = [], flashes = [], typed = [];
  const el = (name, rect) => ({ name, getBoundingClientRect: () => rect, dispatchEvent: (ev) => { log.push(`${name}:${ev.type}@${ev.clientX},${ev.clientY}`); return true; } });
  const pic = el('pic', { left: 600, top: 0, right: 1100, bottom: 700, width: 500, height: 700 });   // the next day's picture, right
  const left = el('left', { left: 0, top: 0, right: 500, bottom: 700, width: 500, height: 700 });    // the live page, left
  const ink = el('ink', { left: 0, top: 0, right: 500, bottom: 700, width: 500, height: 700 });      // once open: that day's page, left
  const S = { id: 'd0', cur: 0, n: 1, busy: false, flipping: false, tool: typing ? 'text' : 'pen', typing };
  const win = {
    addEventListener: (t, f, cap) => { if (cap) (caps[t] ||= new Set()).add(f); },
    removeEventListener: (t, f, cap) => { if (cap && caps[t]) caps[t].delete(f); } };
  const doc = { activeElement: null, elementFromPoint: (x) => (x < 550 ? ink : pic),
    execCommand: (cmd, _ui, arg) => { typed.push(arg === undefined ? cmd : `${cmd}:${arg}`); return true; } };
  class PointerEvent { constructor(type, init) { Object.assign(this, init, { type, isTrusted: false }); } }
  const ctx = vm.createContext({ setTimeout, Date, Promise, Map, Set, PointerEvent, document: doc });
  ctx.window = ctx; Object.assign(ctx, win);
  vm.runInContext(JS, ctx);
  const c = { stage: { contains: (t) => t === pic || t === left || t === ink }, pageInner: { contains: () => false, querySelector: () => ink },
    info: () => ({ ...S }), flipTo: () => { S.busy = true; }, useTool: () => Promise.resolve(), goPage: () => {},
    tapText: (x, y) => { log.push(`caret@${x},${y}`); return true; }, flash: (m) => flashes.push(m) };
  const P = { pic: () => pic, kind: () => 'day', page: () => -1, painted: () => 1, day: () => 'd1', turning: () => false, laidOut: () => true };
  const { take } = ctx.PANoteSpreadPress.attach(c, P);
  // A trusted event: the window's capture listeners first; reached = no listener stopped it (the target would get it).
  const fire = (type, target, x, y, extra = {}) => { const ev = { type, target, clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', isPrimary: true,
    button: 0, buttons: type === 'pointerup' ? 0 : 1, pressure: 0.5, isTrusted: true, cancelable: true, stopped: false, ...extra,
    stopPropagation() { this.stopped = true; }, preventDefault() {} };
    for (const f of [...(caps[type] || [])]) f(ev);
    if (!ev.stopped && type === 'pointerdown' && target === pic) take(ev, false);   // the picture's own handler (note-spread wirePicture)
    return !ev.stopped; };
  const stroke = (target, x, y) => { fire('pointerdown', target, x, y); fire('pointermove', target, x + 10, y); fire('pointerup', target, x + 20, y); };
  const key = (k) => fire('keydown', null, 0, 0, { key: k });
  const open = (id = 'd1', cur = 0) => { Object.assign(S, { id, cur, n: 2, busy: false }); return new Promise((r) => setTimeout(r, POLL_WAIT_MS)); };
  return { S, log, flashes, typed, pic, left, ink, fire, stroke, key, open, TXT: ctx.PANoteSpreadPress.TXT };
}

test('B1: two quick mouse strokes on the next day\'s page both land on that day\'s first page, at the same page points', async () => {
  const p = page();
  p.stroke(p.pic, 700, 100);                       // opens d1
  assert.equal(p.fire('pointerdown', p.pic, 800, 200), false, 'the second press is held, it never reaches the picture (which may show d1#2 by now)');
  p.fire('pointermove', p.pic, 810, 200); p.fire('pointerup', p.pic, 820, 200);
  await p.open();
  // The picture's page point (x-600) lies at the same x on the opened page (left, x from 0): shift -600.
  assert.deepEqual(p.log, ['ink:pointerdown@100,100', 'ink:pointermove@110,100', 'ink:pointerup@120,100',
    'ink:pointerdown@200,200', 'ink:pointermove@210,200', 'ink:pointerup@220,200'], 'both strokes, in order, on d1#1');
  assert.deepEqual(p.flashes, [], 'nothing lost, nothing to say');
  assert.equal(p.fire('pointermove', p.ink, 5, 5), true, 'the hold is gone once both lifts were replayed');
});

test('B2: a stroke on the left page during the open is not swallowed silently: it is dropped with a word', async () => {
  const p = page();
  p.stroke(p.pic, 700, 100);
  p.stroke(p.left, 100, 300);                      // the live left page (d0), while d1 opens
  await p.open();
  assert.deepEqual(p.log, ['ink:pointerdown@100,100', 'ink:pointermove@110,100', 'ink:pointerup@120,100'], 'only the next-day stroke is replayed, on d1#1');
  assert.deepEqual(p.flashes, [p.TXT.lost], 'the dropped stroke is said (R5)');
});

test('B1/B2: a stroke still down when the day opens goes on live, shifted, until its lift; then the hold ends', async () => {
  const p = page();
  p.fire('pointerdown', p.pic, 700, 100); p.fire('pointermove', p.pic, 710, 100);
  await p.open();
  assert.equal(p.fire('pointermove', p.pic, 720, 100), false); assert.equal(p.fire('pointerup', p.pic, 730, 100), false);
  assert.deepEqual(p.log.slice(-2), ['ink:pointermove@120,100', 'ink:pointerup@130,100']);
  assert.equal(p.fire('pointerdown', p.left, 50, 50), true, 'after the lift a new press is the page\'s own');
});

test('B3: the press is never replayed into another note or another page of the painted day', async () => {
  for (const [id, cur] of [['d7', 0], ['d1', 1]]) {   // a list open of another day that won; a turn to d1's page 2 meanwhile
    const p = page();
    p.stroke(p.pic, 700, 100); p.stroke(p.pic, 800, 200);
    await p.open(id, cur);
    assert.deepEqual(p.log, [], `${id}#${cur + 1}: nothing replayed`);
    assert.equal(p.flashes[0], p.TXT.other, `${id}#${cur + 1}: said`);
    assert.ok(p.flashes.includes(p.TXT.lost), `${id}#${cur + 1}: the second stroke's loss is said too`);
  }
});

test('B5: in T, keys typed right after the click are held and typed at the caret on the opened day, in order', async () => {
  const p = page({ typing: true });
  p.fire('pointerdown', p.pic, 700, 100); p.fire('pointerup', p.pic, 700, 100);
  for (const k of ['Q', 'z', 'Shift', 'E', 'Enter', 'x', 'Backspace', 'y']) assert.equal(p.key(k), k === 'Shift', `${k}: held (a lone modifier passes)`);
  await p.open();
  assert.deepEqual(p.log, ['caret@100,100'], 'the caret at the same page point');
  assert.deepEqual(p.typed, ['insertText:QzE', 'insertParagraph', 'insertText:x', 'delete', 'insertText:y'], 'the held keys, typed in order');
  assert.deepEqual(p.flashes, []);
  assert.equal(p.key('w'), true, 'after the open, keys are the page\'s own');
});
