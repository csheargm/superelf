// 双页按下 · A press on the landscape spread's picture, run on the real web/note-spread-press.inline.html in a small fake
// page (owner rule 2026-12-17: the carried press failed two review rounds, so a press on the next day's page only opens it).
// The real flow in both engines, on disk: test/note-spread-facing-edit-e2e.test.mjs and its -more / -open siblings.
// INVARIANTS: a press on a neighbour day's page (next day's first, day before's last) opens that day once and hands no
// pointer event on (no page goes live here, no caret, no key held); the caret leaves the old page at once; in Draw the
// press's own stroke is kept: recorded to its lift and added ONCE onto that day's painted page after it opened, or dropped
// with a word when the day did not open (R5); this note's other page and the empty sheet take the same press; the sheet is
// made a page only when the press can go on there; the Text-only hint waits for the press to end AND that day to be open.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SRC = fs.readFileSync(new URL('../web/note-spread-press.inline.html', import.meta.url), 'utf8');
const JS = SRC.slice(SRC.indexOf('<script>') + 8, SRC.lastIndexOf('</script>'));

function page({ kind = 'day', typing = false, painted = 1, n = 1, sheetOk = true, pen = null, open = true } = {}) {
  const caps = {}, log = [], tips = [], timers = [], kept = [];
  const el = (name) => ({ name, dispatchEvent: (ev) => { log.push(`${name}:${ev.type}`); return true; }, blur: () => log.push(`${name}:blur`) });
  const pic = Object.assign(el('pic'), { style: { left: '600px', top: '0px', width: '400px', height: '520px' },
    getBoundingClientRect: () => ({ left: 600, top: 100, width: 400, height: 520 }), setPointerCapture: (id) => log.push(`capture:${id}`) });
  const ink = el('ink'), txt = el('textlayer');
  const S = { id: 'd0', cur: 0, n, typing, W: 800 };
  const canvas = () => ({ style: {}, width: 0, height: 0, removed: false, remove() { this.removed = true; log.push('overlay:removed'); },
    getContext: () => ({ scale() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {} }) });
  const doc = { activeElement: typing ? txt : null, elementFromPoint: () => ink, createElement: canvas };
  class PointerEvent { constructor(type, init) { Object.assign(this, init, { type }); } }
  const ctx = vm.createContext({ PointerEvent, document: doc, Promise,
    setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; }, clearTimeout: (i) => { if (timers[i - 1]) timers[i - 1].f = null; } });
  ctx.window = ctx;
  ctx.addEventListener = (t, f, o) => { (caps[t] ||= []).push({ f, o }); };
  ctx.removeEventListener = (t, f) => { caps[t] = (caps[t] || []).filter((x) => x.f !== f); };
  ctx.PATips = { register: (t) => tips.push(t), check: () => log.push('tips:check') };
  vm.runInContext(JS, ctx);
  const c = { stage: { querySelector: () => ink }, pageInner: { contains: (e) => e === txt },
    info: () => ({ ...S }), goPage: (i) => { log.push(`goPage:${i}`); S.cur = i; },
    tapText: (x, y) => log.push(`caret@${x},${y}`), takeSheet: () => { log.push('takeSheet'); if (sheetOk) S.n++; return sheetOk; },
    stage: { querySelector: () => ink, appendChild: () => log.push('overlay') },
    openDay: (d) => { log.push(`openDay:${d}`); return open === null ? null : new Promise((r) => { S.resolve = () => { if (open) S.id = d > 0 ? 'd1' : 'dz'; r(open); }; }); },
    pen: () => pen, flash: (m) => log.push(`flash:${m.slice(0, 8)}`),
    strokeOn: (pts, t) => { kept.push(JSON.parse(JSON.stringify({ pts: pts.map((q) => [q.x, q.y]), t }))); return S.id === t.day; } };
  c.stage = Object.assign(c.stage, {});
  const P = { pic: () => pic, kind: () => kind, page: () => (kind === 'page' ? 1 : -1), painted: () => painted,
    day: () => (kind === 'day' ? 'd1' : kind === 'prev' ? 'dz' : null), pg: () => (kind === 'day' ? 'd1p0' : kind === 'prev' ? 'dzp2' : null) };
  const { take } = ctx.PANoteSpreadPress.attach(c, P);
  const fire = (t, x, y, id = 1) => (caps[t] || []).slice().forEach((h) => h.f({ type: t, pointerId: id, clientX: x, clientY: y, pressure: 0.5, preventDefault() {}, stopPropagation() {} }));
  return { take, log, caps, tips, S, kept, timers, fire, press: { clientX: 700, clientY: 300, pointerId: 1, pointerType: 'mouse', pressure: 0.5 } };
}
const settle = () => new Promise((r) => setImmediate(r));

test('the next day\'s page: the press only opens it, once; nothing goes live, no caret, nothing handed on, nothing held', () => {
  for (const typing of [false, true]) for (const tap of [false, true]) {
    const A = page({ typing }); A.take(A.press, tap);
    assert.deepEqual(A.log, [...(typing ? ['textlayer:blur'] : []), 'openDay:1'], `typing=${typing} tap=${tap}: blur the old caret (T), then open`);
    assert.deepEqual(Object.keys(A.caps).filter((t) => t !== 'pointerup'), [], 'no key or move listener: nothing is held or replayed');
    assert.equal((A.caps.pointerup || []).length, typing && !tap ? 1 : 0, 'only a Text press waits for its own lift (for the hint)');
    if (typing && !tap) assert.deepEqual({ ...A.caps.pointerup[0].o }, { once: true, capture: true });
  }
  const B = page({ kind: 'prev' }); B.take(B.press, false); assert.deepEqual(B.log, ['openDay:-1'], 'the day before\'s page: the same, mirrored');
});

test('Draw: the press\'s stroke is kept, ONCE, on that day\'s painted page, at the point pressed, after the day opened', async () => {
  const pen = { tool: 'pen', color: '#123456', width: 3, alpha: 1 };
  for (const kind of ['day', 'prev']) for (const liftFirst of [true, false]) {
    const A = page({ kind, pen }); A.take(A.press, false);
    assert.ok(A.log.includes('overlay') && A.log.includes('capture:1'), 'drawn on a layer above the picture, the pointer captured');
    A.fire('pointermove', 740, 340); A.fire('pointermove', 780, 380, 2);   // another pointer's move is not this stroke
    if (liftFirst) A.fire('pointerup', 800, 400);
    A.S.resolve(); await settle(); await settle();
    assert.equal(A.kept.length, liftFirst ? 1 : 0, `${kind}: a stroke still down waits for its lift`);
    if (!liftFirst) { A.fire('pointerup', 800, 400); assert.equal(A.kept.length, 1); }
    const k = A.kept[0]; assert.deepEqual(k.pts, [[200, 400], [280, 480]], 'page points: (screen - picture rect) / scale (400 / 800)');
    assert.deepEqual(k.t, { day: kind === 'day' ? 'd1' : 'dz', pg: kind === 'day' ? 'd1p0' : 'dzp2', i: kind === 'day' ? 0 : -1, tool: 'pen' });
    assert.ok(A.log.includes('overlay:removed') && !A.log.some((l) => l.startsWith('flash')), 'the layer goes, no word');
    A.fire('pointermove', 900, 500); A.fire('pointerup', 900, 500); assert.equal(A.kept.length, 1, 'later events add nothing');
    assert.ok(!A.log.some((l) => /:pointerdown/.test(l)), 'no pointer event is replayed');
  }
});

test('Draw: a day that does not open (or no open started, or it never answers) drops the stroke with a word', async () => {
  const pen = { tool: 'marker', color: '#000', width: 6 };
  let A = page({ pen, open: false }); A.take(A.press, false); A.fire('pointerup', 701, 301); A.S.resolve(); await settle(); await settle();
  assert.equal(A.kept.length, 0); assert.ok(A.log.includes('overlay:removed') && A.log.some((l) => l.startsWith('flash:这一笔没有记下')));
  A = page({ pen, open: null }); A.take(A.press, false); A.fire('pointerup', 701, 301); await settle(); await settle();
  assert.equal(A.kept.length, 0); assert.ok(A.log.some((l) => l.startsWith('flash:')), 'no open started: told at once');
  A = page({ pen }); A.take(A.press, false); A.fire('pointerup', 701, 301); await settle();
  const t = A.timers.find((x) => x.f && x.ms >= 10000); assert.ok(t, 'a lifted stroke waits a bounded time (R19)'); t.f();
  assert.ok(A.log.some((l) => l.startsWith('flash:')) && A.log.includes('overlay:removed'));
  A.S.resolve(); await settle(); await settle(); assert.equal(A.kept.length, 0, 'an open that comes after the backstop adds nothing');
  A = page({ pen }); A.take(A.press, false); A.take(A.press, false); assert.equal(A.log.filter((l) => l.startsWith('openDay')).length, 1, 'one kept stroke at a time');
});

test('the hint: one bilingual tip, Chinese first, shown only after the press ended and the day painted is the one open', () => {
  const A = page(); assert.equal(A.tips.length, 1); const t = A.tips[0];
  assert.equal(t.id, 'note-spread-day-open'); assert.equal(t.dismissOnUse, true);
  assert.match(t.text, /^[一-鿿][^·]*文字模式[^·]*再按一下[^·]* · [A-Z][^一-鿿]*in Text mode, press again/, 'it says it is for Text mode');
  assert.equal(t.when(), false, 'no press yet');
  const D = page(); D.take(D.press, false); D.S.id = 'd1'; assert.equal(D.tips[0].when(), false, 'a Draw press: no hint (its stroke is kept)');
  A.S.typing = true; A.take(A.press, false); assert.equal(t.when(), false, 'pressed, still down, still on d0');
  A.caps.pointerup[0].f(); assert.ok(A.log.includes('tips:check')); assert.equal(t.when(), false, 'lifted, d1 not open yet');
  A.S.id = 'd2'; assert.equal(t.when(), false, 'another day opened: not this hint');
  A.S.id = 'd1'; assert.equal(t.when(), true, 'lifted and d1 open');
  const B = page({ typing: true }); B.take(B.press, true); B.S.id = 'd1'; assert.equal(B.tips[0].when(), true, 'a finger tap is lifted already');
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
