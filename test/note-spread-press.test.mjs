// 双页按下 · A press on the landscape spread's picture, run on the real web/note-spread-press.inline.html in a small fake
// page (owner rule 2026-12-17: the carried press failed two review rounds, so a press on the next day's page only opens it).
// The real flow in both engines, on disk: test/note-spread-facing-edit-e2e.test.mjs and its -more / -open siblings.
// INVARIANTS: a press on a neighbour day's page (next day's first, day before's last) opens that day once and hands no
// pointer event on (no page goes live here, no caret, no key held); the caret leaves the old page at once; in Draw each
// stroke on that picture is kept AS DATA (docs/adr/0066 step 2): made a stroke at its lift and handed at once to the host's
// held ink for that day's page (c.dayInk), then, once that day is open, put on its page in memory ONCE, all strokes in
// order (c.joinInk); a stroke that could not be held (no stored page id, no store) is NOT kept, said at its lift, and the
// day still opens (docs/adr/0066, the one rule); a day that does not open, or a join refused (a failed load), drops only
// the layers with the true "kept on this device" word; a second finger or a cancelled finger keeps no ink; a finger under a pen stroke is the palm;
// this note's other page and the empty sheet take the same press; the sheet is made a page only when the press can go on
// there; the Text-only hint waits for the press to end AND that day to be open.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SRC = fs.readFileSync(new URL('../web/note-spread-press.inline.html', import.meta.url), 'utf8');
const JS = SRC.slice(SRC.indexOf('<script>') + 8, SRC.lastIndexOf('</script>'));
// The pad's REAL lift-point rule (web/note-ui liftTail and its UP_TAIL_PX), so this fake hands the press what the page does.
const UI = fs.readFileSync(new URL('../web/note-ui.inline.html', import.meta.url), 'utf8');
const TAIL = ['const UP_TAIL_PX=', 'function liftTail('].map((h) => UI.slice(UI.indexOf(h), UI.indexOf('\n', UI.indexOf(h)))).join('\n');
const liftTail = vm.runInNewContext(`${TAIL}\nliftTail`);

// noId: the picture names no notebook id (an entry saved before ids, or today's blank page): the open mints one ('n1').
// legacy: both neighbour days were stored without a notebook id, so the picture's day() is undefined on EITHER side (dayPic
// returns raw.id), yet each has its own entry and stored page id (the GPT review's wrong-day repro, 2026-12-18).
function page({ kind = 'day', typing = false, painted = 1, n = 1, sheetOk = true, pen = null, open = true, held = true, noId = false, loaded = true, legacy = false } = {}) {
  const caps = {}, fixed = {}, log = [], tips = [], timers = [], kept = [], joined = [], pens = [], docCaps = {};
  let attached = false;   // listeners the module adds when attached (its finger tracking) are kept apart from a press's own
  const el = (name) => ({ name, dispatchEvent: (ev) => { log.push(`${name}:${ev.type}`); return true; }, blur: () => log.push(`${name}:blur`) });
  const pic = Object.assign(el('pic'), { style: { left: '600px', top: '0px', width: '400px', height: '520px' },
    getBoundingClientRect: () => ({ left: 600, top: 100, width: 400, height: 520 }), setPointerCapture: (id) => log.push(`capture:${id}`) });
  const ink = el('ink'), txt = el('textlayer');
  const S = { id: 'd0', cur: 0, n, typing, W: 800 };
  const canvas = () => ({ style: {}, width: 0, height: 0, removed: false, remove() { this.removed = true; log.push('overlay:removed'); },
    getContext: () => ({ scale() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {} }) });
  const doc = { activeElement: typing ? txt : null, elementFromPoint: () => ink, createElement: canvas, visibilityState: 'visible',
    addEventListener: (t, f) => { (docCaps[t] ||= []).push(f); }, removeEventListener: (t, f) => { docCaps[t] = (docCaps[t] || []).filter((x) => x !== f); } };
  class PointerEvent { constructor(type, init) { Object.assign(this, init, { type }); } }
  const ctx = vm.createContext({ PointerEvent, document: doc, Promise,
    setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; }, clearTimeout: (i) => { if (timers[i - 1]) timers[i - 1].f = null; } });
  ctx.window = ctx;
  ctx.addEventListener = (t, f, o) => { ((attached ? caps : fixed)[t] ||= []).push({ f, o }); };
  ctx.removeEventListener = (t, f) => { caps[t] = (caps[t] || []).filter((x) => x.f !== f); };
  ctx.PATips = { register: (t) => tips.push(t), check: () => log.push('tips:check') };
  vm.runInContext(JS, ctx);
  const c = { stage: { querySelector: () => ink }, pageInner: { contains: (e) => e === txt },
    info: () => ({ ...S }), goPage: (i) => { log.push(`goPage:${i}`); S.cur = i; },
    tapText: (x, y) => log.push(`caret@${x},${y}`), takeSheet: () => { log.push('takeSheet'); if (sheetOk) S.n++; return sheetOk; },
    stage: { querySelector: () => ink, appendChild: () => log.push('overlay') },
    openDay: (d) => { log.push(`openDay:${d}`); return open === null ? null : new Promise((r) => { S.resolve = () => { if (open) S.id = noId ? 'n1' : d > 0 ? 'd1' : 'dz'; r(open); }; }); },
    penDown: (id) => { pens.push(id); log.push(`penDown:${id}`); },
    pen: (e) => (pen && !(e && e.pointerType === 'touch' && !pen.finger) ? pen : null), flash: (m) => log.push(`flash:${m.slice(0, 8)}`),
    dayInk: (pts, t) => { const s = { id: `s${kept.length}`, pts: pts.map((q) => [q.x, q.y]) }; kept.push(JSON.parse(JSON.stringify({ ...s, t }))); log.push(`dayInk:${s.id}`); return { s, held }; },
    liftTail: (pts, q) => liftTail(pts, q),
    joinInk: (t, list) => { joined.push(JSON.parse(JSON.stringify({ t, ids: list.map((x) => x.id) }))); log.push(`join:${list.map((x) => x.id)}`); return loaded && S.id === t.day; } };
  c.stage = Object.assign(c.stage, {});
  const L = { day: ['eB', 'B_p0'], prev: ['eA', 'A_p2'] };
  const P = legacy ? { pic: () => pic, kind: () => kind, page: () => -1, painted: () => painted, day: () => undefined, pg: () => L[kind][1], entry: () => L[kind][0] } : { pic: () => pic, kind: () => kind, page: () => (kind === 'page' ? 1 : -1), painted: () => painted,
    day: () => (noId ? (kind === 'day' ? null : undefined) : kind === 'day' ? 'd1' : kind === 'prev' ? 'dz' : null), pg: () => (noId ? null : kind === 'day' ? 'd1p0' : kind === 'prev' ? 'dzp2' : null),
    entry: () => (noId ? null : kind === 'day' ? 'e1' : kind === 'prev' ? 'ez' : null) };
  const { take } = ctx.PANoteSpreadPress.attach(c, P); attached = true;
  // Every window capture listener, the module's own first (added at attach, as on the page), then a press's.
  const fire = (t, x, y, id = 1, pointerType = 'mouse', more = {}) => [...(fixed[t] || []), ...(caps[t] || [])].forEach((h) => h.f({ type: t, pointerId: id, pointerType, clientX: x, clientY: y, pressure: 0.5, ...more, preventDefault() {}, stopPropagation() {} }));
  const hide = () => { doc.visibilityState = 'hidden'; (docCaps.visibilitychange || []).slice().forEach((f) => f({ type: 'visibilitychange' })); };
  return { take, log, caps, fixed, tips, S, kept, joined, pens, timers, fire, hide, docCaps, setKind: (k) => { kind = k; }, press: { clientX: 700, clientY: 300, pointerId: 1, pointerType: 'mouse', pressure: 0.5 } };
}
const settle = () => new Promise((r) => setImmediate(r));

test('the next day\'s page: the press only opens it, once; nothing goes live, no caret, nothing handed on, nothing held', () => {
  for (const typing of [false, true]) for (const tap of [false, true]) {
    const A = page({ typing }); A.take(A.press, tap);
    assert.deepEqual(A.log, [...(typing ? ['textlayer:blur'] : []), 'openDay:1'], `typing=${typing} tap=${tap}: blur the old caret (T), then open`);
    assert.deepEqual(Object.keys(A.caps).filter((t) => t !== 'pointerup'), [], 'no key or move listener: nothing is held or replayed');
    assert.deepEqual(Object.keys(A.fixed).sort(), ['pointercancel', 'pointerdown', 'pointerup'], 'the module itself only counts the fingers down');
    assert.equal((A.caps.pointerup || []).length, typing && !tap ? 1 : 0, 'only a Text press waits for its own lift (for the hint)');
    if (typing && !tap) assert.deepEqual({ ...A.caps.pointerup[0].o }, { once: true, capture: true });
  }
  const B = page({ kind: 'prev' }); B.take(B.press, false); assert.deepEqual(B.log, ['openDay:-1'], 'the day before\'s page: the same, mirrored');
});

test('Draw: the stroke is DATA at its lift (handed to that day\'s held ink), then put on that day\'s page ONCE after it opened', async () => {
  const pen = { tool: 'pen', color: '#123456', width: 3, alpha: 1 };
  for (const kind of ['day', 'prev']) for (const liftFirst of [true, false]) {
    const A = page({ kind, pen }); A.take(A.press, false);
    assert.ok(A.log.includes('overlay') && A.log.includes('capture:1'), 'drawn on a layer above the picture, the pointer captured');
    A.fire('pointermove', 740, 340); A.fire('pointermove', 780, 380, 2);   // another pointer's move is not this stroke
    if (liftFirst) { A.fire('pointerup', 800, 400); assert.equal(A.kept.length, 1, 'handed to the held ink AT the lift, before the day opened'); }
    A.S.resolve(); await settle(); await settle();
    assert.equal(A.joined.length, liftFirst ? 1 : 0, `${kind}: a stroke still down waits for its lift`);
    if (!liftFirst) { A.fire('pointerup', 800, 400); assert.equal(A.joined.length, 1); }
    const k = A.kept[0]; assert.deepEqual(k.pts, [[200, 400], [280, 480], [400, 600]], 'page points: (screen - picture rect) / scale (400 / 800); the stroke ends at its lift point');
    assert.deepEqual(k.t, { day: kind === 'day' ? 'd1' : 'dz', entry: kind === 'day' ? 'e1' : 'ez', pg: kind === 'day' ? 'd1p0' : 'dzp2', i: kind === 'day' ? 0 : -1, tool: 'pen' });
    assert.deepEqual(A.joined, [{ t: { day: kind === 'day' ? 'd1' : 'dz', pg: kind === 'day' ? 'd1p0' : 'dzp2' }, ids: ['s0'] }], 'joined once, on that day and its stored page id (never a place)');
    assert.ok(A.log.includes('overlay:removed') && !A.log.some((l) => l.startsWith('flash')), 'the layer goes, no word');
    A.fire('pointermove', 900, 500); A.fire('pointerup', 900, 500); assert.equal(A.kept.length + A.joined.length, 2, 'later events add nothing');
    assert.ok(!A.log.some((l) => /:pointerdown/.test(l)), 'no pointer event is replayed');
  }
});

test('Draw: a quick flick (no move between down and up) keeps its lift point: a line, not a dot; a lift on the last move adds none', () => {
  const pen = { tool: 'pen', color: '#000', width: 3 };
  let A = page({ pen }); A.take(A.press, false); A.fire('pointerup', 760, 340);
  assert.deepEqual(A.kept[0].pts, [[200, 400], [320, 480]], 'down (700,300) and lift (760,340): two points');
  A = page({ pen }); A.take(A.press, false); A.fire('pointermove', 740, 340); A.fire('pointerup', 740, 340);
  assert.deepEqual(A.kept[0].pts, [[200, 400], [280, 480]], 'a lift where the last move was: no repeated point');
});

test('Draw: strokes begun while the day opens are kept too, in order, joined in one go; the day opens once', async () => {
  const A = page({ pen: { tool: 'marker', color: '#000', width: 6 } });
  A.take(A.press, false); A.fire('pointermove', 720, 320); A.fire('pointerup', 720, 320);
  A.take({ ...A.press, pointerId: 2, clientX: 760 }, false); A.fire('pointermove', 780, 330, 2); A.fire('pointerup', 780, 330, 2);
  A.take({ ...A.press, pointerId: 3, clientX: 790 }, false);   // a third, still down when the day opens
  assert.equal(A.log.filter((l) => l.startsWith('openDay')).length, 1, 'one open');
  assert.deepEqual(A.kept.map((k) => k.id), ['s0', 's1'], 'each handed on at its own lift, in order');
  A.S.resolve(); await settle(); await settle();
  assert.deepEqual(A.joined.map((j) => j.ids), [['s0', 's1']], 'the lifted two, in order, at once');
  A.fire('pointerup', 795, 340, 3); assert.deepEqual(A.joined.map((j) => j.ids), [['s0', 's1'], ['s2']], 'the third at its lift');
  assert.equal(A.log.filter((l) => l === 'overlay:removed').length, 3); assert.ok(!A.log.some((l) => l.startsWith('flash')));
});

test('Draw: a day that does not open (or it never answers) drops the layers with a TRUE word; no open started: nothing kept, said', async () => {
  const pen = { tool: 'marker', color: '#000', width: 6 };
  for (const held of [true, false]) {
    const A = page({ pen, open: false, held }); A.take(A.press, false); A.fire('pointerup', 701, 301); A.S.resolve(); await settle(); await settle();
    assert.equal(A.kept.length, 1, 'handed on at the lift'); assert.equal(A.joined.length, 0, 'not opened: nothing joined here');
    assert.ok(A.log.includes('overlay:removed') && A.log.some((l) => l.startsWith(held ? 'flash:那一天还没有打开' : 'flash:这一笔没有记下')), `held=${held}: the word says what happened`);
  }
  let A = page({ pen, open: null }); A.take(A.press, false); A.fire('pointerup', 701, 301); await settle(); await settle();
  assert.equal(A.kept.length, 0); assert.ok(A.log.some((l) => l.startsWith('flash:这一笔没有记下')), 'no open started: told at once');
  A = page({ pen }); A.take(A.press, false); A.fire('pointerup', 701, 301); await settle();
  const t = A.timers.find((x) => x.f && x.ms >= 10000); assert.ok(t, 'a lifted stroke waits a bounded time (R19)'); t.f();
  assert.ok(A.log.some((l) => l.startsWith('flash:那一天还没有打开')) && A.log.includes('overlay:removed'), 'held: kept on the device, said so');
  A.S.resolve(); await settle(); await settle(); assert.equal(A.joined.length, 0, 'an open after the backstop joins nothing here (the read of that day brings its held ink)');
  const B = page({ kind: 'day', pen }); B.take(B.press, false); B.S.id = 'x'; const P2 = { ...B.press, pointerId: 5 };
  assert.equal(B.log.filter((l) => l.startsWith('openDay')).length, 1);
  B.take(P2, false); assert.equal(B.log.filter((l) => l === 'overlay').length, 2, 'a second press on the same day while it opens: kept as well');
});

test('Draw with a finger: only where Draw lets a finger draw; a pinch, a cancelled finger or a palm under a pen keep no ink', async () => {
  const touch = (id, x = 700) => ({ clientX: x, clientY: 300, pointerId: id, pointerType: 'touch', pressure: 0.5 });
  let A = page({ pen: { tool: 'pen', color: '#000', width: 3 } }); A.take(touch(7), false);
  assert.ok(!A.log.includes('overlay'), 'finger drawing off: a finger only opens the day'); assert.ok(A.log.includes('openDay:1'));
  const pen = { tool: 'pen', color: '#000', width: 3, finger: true };
  A = page({ pen }); A.take(touch(7), false); A.fire('pointermove', 720, 320, 7, 'touch'); A.fire('pointerup', 720, 320, 7, 'touch');
  assert.equal(A.kept.length, 1, 'finger drawing on: a finger stroke is kept');
  A = page({ pen }); A.take(touch(7), false); A.fire('pointerdown', 760, 320, 8, 'touch');
  assert.equal(A.kept.length, 0, 'a second finger (a pinch): no ink'); assert.ok(A.log.includes('overlay:removed'));
  A = page({ pen }); A.take(touch(7), false); A.fire('pointercancel', 720, 320, 7, 'touch'); assert.equal(A.kept.length, 0, 'a cancelled finger: no ink');
  A = page({ pen }); A.take(A.press, false); A.fire('pointercancel', 720, 320, 1, 'pen'); assert.equal(A.kept.length, 1, 'a cancelled pen or mouse keeps its stroke');
  A = page({ pen }); A.take({ ...A.press, pointerType: 'pen' }, false); A.take(touch(9), false);
  assert.equal(A.log.filter((l) => l === 'overlay').length, 1, 'a finger under a pen stroke is the palm: no layer, no ink');
  A.fire('pointerup', 720, 320, 1, 'pen'); assert.deepEqual(A.kept.map((k) => k.id), ['s0']);
});

test('the hint: one bilingual tip, Chinese first, shown only after the press ended and the day it opened is the one open', async () => {
  const A = page(); assert.equal(A.tips.length, 1); const t = A.tips[0];
  assert.equal(t.id, 'note-spread-day-open'); assert.equal(t.dismissOnUse, true);
  assert.match(t.text, /^[一-鿿][^·]*文字模式[^·]*再按一下[^·]* · [A-Z][^一-鿿]*in Text mode, press again/, 'it says it is for Text mode');
  assert.equal(t.when(), false, 'no press yet');
  const D = page({ pen: { tool: 'pen', color: '#000', width: 3 } }); D.take(D.press, false); D.S.id = 'd1'; assert.equal(D.tips[0].when(), false, 'a Draw press: no hint (its stroke is kept)');
  A.S.typing = true; A.take(A.press, false); assert.equal(t.when(), false, 'pressed, still down, still on d0');
  A.caps.pointerup[0].f(); assert.ok(A.log.includes('tips:check')); assert.equal(t.when(), false, 'lifted, d1 not open yet');
  A.S.id = 'd1'; assert.equal(t.when(), false, 'd1 on the pad, but its open has not answered: not yet');
  A.S.resolve(); await settle(); await settle(); assert.equal(t.when(), true, 'lifted and the day it opened is open');
  A.S.id = 'd2'; assert.equal(t.when(), false, 'another day open now: not this hint');
  const B = page({ typing: true }); B.take(B.press, true); B.S.resolve(); await settle(); await settle(); assert.equal(B.tips[0].when(), true, 'a finger tap is lifted already');
  // A day with no notebook id on its picture (saved before ids; today's blank page): the hint names the day the open made live.
  const C = page({ typing: true, noId: true }); C.take(C.press, true); C.S.resolve(); await settle(); await settle();
  assert.equal(C.tips[0].when(), true, 'no id painted: still shown once that day is open');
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

// Review round 2 (2026-12-18): B1, a pinch's second finger reaches the picture's own handler too (take), after the window
// listener dropped the first finger's stroke; B2, a day whose picture names no notebook id; B3, the pen owns the pad.
test('Draw with a finger: a pinch keeps no ink from EITHER finger, the second one routed through the picture (take) as on the page', async () => {
  const pen = { tool: 'pen', color: '#000', width: 3, finger: true };
  const touch = (id, x = 700, more = {}) => ({ clientX: x, clientY: 300, pointerId: id, pointerType: 'touch', pressure: 0.5, ...more });
  const down = (A, e) => { A.fire('pointerdown', e.clientX, e.clientY, e.pointerId, 'touch', { isPrimary: !!e.isPrimary }); A.take(e, false); };
  let A = page({ pen }); down(A, touch(7, 700, { isPrimary: true })); down(A, touch(8, 760));
  A.fire('pointermove', 780, 340, 8, 'touch'); A.fire('pointermove', 720, 320, 7, 'touch');
  A.fire('pointerup', 780, 340, 8, 'touch'); A.fire('pointerup', 720, 320, 7, 'touch');
  A.S.resolve(); await settle(); await settle();
  assert.equal(A.kept.length, 0, 'no stroke from either finger'); assert.equal(A.joined.length, 0);
  // The reviewer's break test as written: the first finger's own down never passes the window listener here.
  A = page({ pen }); A.take(touch(7), false); A.fire('pointerdown', 760, 320, 8, 'touch'); A.take(touch(8, 760), false);
  A.fire('pointermove', 780, 340, 8, 'touch'); A.fire('pointerup', 780, 340, 8, 'touch');
  assert.equal(A.kept.length, 0, 'the second finger is not a new stroke');
  // Control: once both are lifted, the next finger alone draws again (a primary touch clears any lift never seen).
  down(A, touch(9, 700, { isPrimary: true })); A.fire('pointermove', 730, 330, 9, 'touch'); A.fire('pointerup', 730, 330, 9, 'touch');
  assert.equal(A.kept.length, 1, 'a lone finger afterwards is kept');
});

test('the one rule: a stroke that cannot be held (no stored page id; no store) is not kept, said at its lift; the day still opens', async () => {
  const pen = { tool: 'pen', color: '#000', width: 3 };
  for (const noId of [true, false]) for (const liftFirst of [true, false]) {
    // held false: the real dayInk holds nothing without a page id; with one, the store threw.
    const A = page({ pen, noId, held: false }); A.take(A.press, false); A.fire('pointermove', 740, 340);
    if (liftFirst) A.fire('pointerup', 800, 400);
    A.S.resolve(); await settle(); await settle();
    if (!liftFirst) A.fire('pointerup', 800, 400);
    assert.equal(A.log.filter((l) => l.startsWith('openDay')).length, 1, 'the day still opens');
    assert.deepEqual(A.joined, [], `noId=${noId}: never joined (no place by position)`);
    assert.deepEqual(A.log.filter((l) => l.startsWith('flash')), ['flash:这一笔没有记下，'], 'the "not kept" word, once');
    assert.ok(A.log.includes('overlay:removed'), 'its layer goes at the lift');
  }
});

test('a held stroke whose join is refused (that day\'s load failed: guard locked) is kept on the device, and the reader is told so', async () => {
  const A = page({ pen: { tool: 'pen', color: '#000', width: 3 }, loaded: false }); A.take(A.press, false); A.fire('pointerup', 760, 340);
  A.S.resolve(); await settle(); await settle();
  assert.equal(A.kept.length, 1, 'held at the lift'); assert.equal(A.joined.length, 1, 'the join was tried once');
  assert.deepEqual(A.log.filter((l) => l.startsWith('flash')), ['flash:那一天还没有打开'], 'not silent: kept on this device, said');
});

test('a pen stroke on the picture is the pad\'s pen until its lift (its palm rule); a mouse or a finger is not', () => {
  const pen = { tool: 'pen', color: '#000', width: 3, finger: true };
  let A = page({ pen }); A.take({ ...A.press, pointerId: 4, pointerType: 'pen' }, false);
  assert.deepEqual(A.pens, [4], 'the pen is down for the pad');
  A = page({ pen }); A.take(A.press, false); assert.deepEqual(A.pens, [], 'a mouse: no pen');
  A = page({ pen }); A.take({ clientX: 700, clientY: 300, pointerId: 7, pointerType: 'touch', pressure: 0.5 }, false); assert.deepEqual(A.pens, [], 'a finger: no pen');
});

// GPT review of the continuous-pages release (2026-12-18). F1: two days stored without a notebook id both paint day()
// undefined, so "another day is opening" never matched and a press on the OTHER day's picture reused the pending open:
// its stroke was kept with that open's entry and page id (the wrong day).
test('a press on the other neighbour day while one opens does nothing, even when neither day has a notebook id', async () => {
  const pen = { tool: 'pen', color: '#000', width: 3 };
  const A = page({ pen, legacy: true });
  A.take(A.press, false); A.fire('pointermove', 720, 320); A.fire('pointerup', 720, 320);   // B (the next day) opens in place
  A.setKind('prev'); A.take({ ...A.press, clientX: 300 }, false); A.fire('pointermove', 320, 320); A.fire('pointerup', 320, 320);
  assert.deepEqual(A.kept.map((k) => [k.t.entry, k.t.pg]), [['eB', 'B_p0']], 'only the stroke on B is kept, and on B');
  assert.equal(A.log.filter((l) => l.startsWith('openDay')).length, 1, 'no second open while B opens');
  A.S.resolve(); await settle(); await settle();
  assert.deepEqual(A.joined.map((j) => j.ids), [['s0']], 'B gets its own stroke only');
  // The same day pressed again while it opens is still kept (the control).
  const C = page({ pen, legacy: true }); C.take(C.press, false); C.fire('pointerup', 720, 320);
  C.take({ ...C.press, pointerId: 2 }, false); C.fire('pointerup', 740, 330, 2);
  assert.deepEqual(C.kept.map((k) => k.t.entry), ['eB', 'eB'], 'a second press on B while B opens: kept on B');
});

// F2: the stroke's window listeners ended only at its own lift. A lost lift (a mouse released outside the window, the
// page hidden, Scribble taking the Pencil's lift) left them on: the next contact's moves were swallowed and appended to the
// old stroke (kept on the NEIGHBOUR day), or the stroke was never kept and its layer stayed with no word.
test('a lost lift: the stroke ends at the first sign the contact is over, keeps its own points only, and lets go', async () => {
  const pen = { tool: 'pen', color: '#000', width: 3 };
  const live = (A, id, type) => { A.fire('pointerdown', 40, 140, id, type, { buttons: 1 }); A.fire('pointermove', 80, 180, id, type, { buttons: 1 }); };
  // A mouse (pointerId always 1): its button came up unseen; it hovers back, then presses on the live page.
  let A = page({ pen }); A.take(A.press, false); A.fire('pointermove', 720, 320, 1, 'mouse', { buttons: 1 });
  A.fire('pointermove', 100, 140, 1, 'mouse', { buttons: 0 }); live(A, 1, 'mouse');
  assert.deepEqual(A.kept.map((k) => k.pts), [[[200, 400], [240, 440]]], 'mouse: only its own points, ended at the hover');
  assert.deepEqual(Object.values(A.caps).flat().length, 0, 'no listener left to swallow the live page\'s moves');
  // The same mouse pressing again with no hover between: the new down ends the old stroke first.
  A = page({ pen }); A.take(A.press, false); A.fire('pointermove', 720, 320, 1, 'mouse', { buttons: 1 }); live(A, 1, 'mouse');
  assert.deepEqual(A.kept.map((k) => k.pts), [[[200, 400], [240, 440]]], 'a new down of the same mouse: the old stroke ends first');
  // A Pencil (a new pointerId each contact): Scribble took the lift; the next contact ends the old stroke, kept.
  A = page({ pen }); A.take({ ...A.press, pointerType: 'pen', pointerId: 4 }, false); A.fire('pointermove', 720, 320, 4, 'pen', { buttons: 1 });
  live(A, 5, 'pen');
  assert.deepEqual(A.kept.map((k) => k.pts), [[[200, 400], [240, 440]]], 'pen: the next contact (another id) ends it, kept');
  assert.equal(A.log.filter((l) => l.startsWith('flash')).length, 0, 'held: no word');
  // A palm (a touch) under a pen stroke does NOT end it.
  A = page({ pen }); A.take({ ...A.press, pointerType: 'pen', pointerId: 4 }, false); A.fire('pointerdown', 40, 140, 9, 'touch');
  assert.equal(A.kept.length, 0, 'a palm is not the end of the pen stroke');
  // One stray hover sample inside a Pencil contact ends nothing and adds no point; two in a row end it.
  A = page({ pen }); A.take({ ...A.press, pointerType: 'pen', pointerId: 4 }, false);
  A.fire('pointermove', 710, 310, 4, 'pen', { buttons: 0 }); A.fire('pointermove', 720, 320, 4, 'pen', { buttons: 1 });
  assert.equal(A.kept.length, 0, 'one stray hover sample: still down');
  A.fire('pointermove', 730, 330, 4, 'pen', { buttons: 0 }); A.fire('pointermove', 740, 340, 4, 'pen', { buttons: 0 });
  assert.deepEqual(A.kept.map((k) => k.pts), [[[200, 400], [240, 440]]], 'two hover samples in a row: ended; no hover point is ink');
  // The page hidden mid-stroke: no lift will come, so the stroke is kept there, and its layer goes once the day opens.
  A = page({ pen }); A.take({ ...A.press, pointerType: 'pen', pointerId: 4 }, false); A.fire('pointermove', 720, 320, 4, 'pen', { buttons: 1 });
  A.hide(); assert.deepEqual(A.kept.map((k) => k.pts), [[[200, 400], [240, 440]]], 'hidden: kept');
  assert.deepEqual(Object.values(A.docCaps).flat().length + Object.values(A.caps).flat().length, 0, 'every listener gone');
  A.S.resolve(); await settle(); await settle();
  assert.deepEqual(A.joined.map((j) => j.ids), [['s0']]); assert.ok(A.log.includes('overlay:removed'), 'its layer goes');
});
