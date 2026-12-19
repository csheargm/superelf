// 未确认的打开与手动排序 · Unconfirmed opens and the ▲/▼ move (web/app-order.js makeAppOpened, run with a fake node).
// A fresh review found, on fix/home-top-order 2c319557: (1) after an open the node had not confirmed, a ▲/▼ move of that
// app was undone, because the kept open stayed on top and the boot resent it; (2) two opens while the first PUT was out
// left the second open kept forever although both PUTs succeeded. Each open now carries its own number (q), an answer
// drops exactly the opens it carried, a move clears the kept opens, and a move is sent as {appMove}, not a whole list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOpened, applyMove, makeAppOpened, nextAppOrder, APP_OPENED_MAX } from '../lib/app-order.mjs';

const START = ['redflags', 'school', 'technews', 'notes', 'bible'];
// The node's rules as web.mjs PUT /api/profile applies them (lib/app-order.mjs nextAppOrder, START as the own apps): opens
// first, then the move; it applies a PUT when the PUT arrives (in call order) and its answer is released by the test, in any order. fail: the next PUTs answer 500.
function fakeNode() {
  const n = { order: [...START], calls: [], held: [], fail: false };
  n.put = (body, signal) => {
    assert.ok(signal instanceof AbortSignal, 'every PUT has a time limit (R19)');
    n.calls.push(body);
    if (n.fail) return Promise.resolve({ ok: false, status: 500, json: async () => ({}) });
    assert.ok(body.appOpened.length <= APP_OPENED_MAX && (!body.appMove || body.appMove.length === 2), 'the node would answer 400');
    n.order = nextAppOrder(n.order, { opened: body.appOpened, move: body.appMove || null, fresh: body.appFresh || [] }, START).order;
    const answer = { ok: true, json: async () => ({ ok: true, appOrder: [...n.order] }) };
    return new Promise((res) => n.held.push(() => res(answer)));
  };
  n.release = async (i) => { n.held[i](); for (let k = 0; k < 10; k++) await Promise.resolve(); await new Promise((r) => setImmediate(r)); };
  return n;
}
// One tab: its own ME.appOrder; tabs of one device share the per-device store.
function tab(node, store = new Map()) {
  const t = { me: { appOrder: [...node.order] }, renders: 0, store };
  t.o = makeAppOpened({ uid: () => 'owner', recall: (k) => (store.has(k) ? JSON.parse(store.get(k)) : null),
    remember: (k, v) => store.set(k, JSON.stringify(v)), put: (b, s) => node.put(b, s),
    order: () => t.me.appOrder, setOrder: (l) => { t.me.appOrder = l; }, render: () => { t.renders++; } });
  return t;
}
const tick = () => new Promise((r) => setImmediate(r));
// The tab's list after a ▲/▼ swap, as moveApp builds it.
function swap(list, slug, dir) { const l = [...list], i = l.indexOf(slug), j = i + dir; [l[i], l[j]] = [l[j], l[i]]; return [l, l[Math.min(i, j)], l[Math.max(i, j)]]; }

test('two quick opens in one tab: both confirmed, nothing kept (blocker 2)', async () => {
  const node = fakeNode(), t = tab(node);
  const a = t.o.opened('notes'); const b = t.o.opened('bible'); await tick();
  assert.equal(node.held.length, 1, 'one PUT at a time from a tab');
  await node.release(0); await tick();
  assert.equal(node.held.length, 1, 'both opens went out in the first PUT; nothing left to send');
  assert.deepEqual(await Promise.all([a, b]), [true, false]);
  assert.deepEqual(t.o.pending(), [], 'no open stays kept after the node took it');
  assert.deepEqual(t.me.appOrder.slice(0, 2), ['bible', 'notes']);
});

test('an open made while a PUT is out goes with the next PUT and is then dropped', async () => {
  const node = fakeNode(), t = tab(node);
  const a = t.o.opened('notes'); await tick();
  const b = t.o.opened('bible'); await tick();
  assert.deepEqual(node.calls, [{ appOpened: ['notes'] }]);
  await node.release(0); await tick();
  assert.deepEqual(t.o.pending(), ['bible'], 'the second open is still kept: its PUT is not answered yet');
  assert.deepEqual(node.calls[1], { appOpened: ['bible'] }, 'the answer dropped exactly notes');
  await node.release(1);
  assert.deepEqual(await Promise.all([a, b]), [true, true]);
  assert.deepEqual(t.o.pending(), []);
  assert.deepEqual(node.order.slice(0, 2), ['bible', 'notes']);
});

for (const [name, seq] of [['in order', [0, 1]], ['out of order', [1, 0]]]) {
  test(`two tabs, overlapping opens, answers ${name}: nothing kept on the device`, async () => {
    const node = fakeNode(), store = new Map(), t1 = tab(node, store), t2 = tab(node, store);
    const a = t1.o.opened('notes'); await tick();
    const b = t2.o.opened('bible'); await tick();   // tab 2 sends both kept opens: [notes, bible]
    assert.deepEqual(node.calls, [{ appOpened: ['notes'] }, { appOpened: ['notes', 'bible'] }]);
    for (const i of seq) await node.release(i);
    assert.deepEqual(await Promise.all([a, b]), [true, true]);
    assert.deepEqual(t1.o.pending(), [], 'no open is kept forever (it would stay pinned on top)');
  });
}

test('three tabs, overlapping opens, answers in mixed order: nothing kept', async () => {
  const node = fakeNode(), store = new Map(), tabs = [tab(node, store), tab(node, store), tab(node, store)];
  const ps = [];
  for (const [i, s] of ['notes', 'bible', 'school'].entries()) { ps.push(tabs[i].o.opened(s)); await tick(); }
  for (const i of [2, 0, 1]) await node.release(i);
  assert.deepEqual(await Promise.all(ps), [true, true, true]);
  assert.deepEqual(tabs[0].o.pending(), []);
  assert.deepEqual(node.order.slice(0, 3), ['school', 'bible', 'notes']);
});

test('three quick opens in one tab: one PUT carries them, nothing kept', async () => {
  const node = fakeNode(), t = tab(node);
  const ps = ['notes', 'bible', 'school'].map((s) => t.o.opened(s)); await tick();
  await node.release(0);
  assert.deepEqual(await Promise.all(ps), [true, false, false]);
  assert.deepEqual(node.calls, [{ appOpened: ['notes', 'bible', 'school'] }]);
  assert.deepEqual(t.o.pending(), []);
  assert.deepEqual(t.o.order().slice(0, 3), ['school', 'bible', 'notes']);
});

test('a failed open is kept, then retried with the next open, and dropped once confirmed (R5)', async () => {
  const node = fakeNode(), t = tab(node);
  node.fail = true; assert.equal(await t.o.opened('notes'), false);
  assert.deepEqual(t.o.pending(), ['notes']);
  node.fail = false; const p = t.o.opened('bible'); await tick();
  assert.deepEqual(node.calls[1], { appOpened: ['notes', 'bible'] }, 'the failed open goes again');
  await node.release(0); assert.equal(await p, true);
  assert.deepEqual(t.o.pending(), []);
  assert.deepEqual(node.order.slice(0, 2), ['bible', 'notes']);
});

test('open, then move down, then reload and boot resend: the move stays (blocker 1)', async () => {
  const node = fakeNode(), t = tab(node);
  node.fail = true; await t.o.opened('notes'); node.fail = false;   // the node never confirmed the open
  const [shown, a, b] = swap(t.o.order(), 'notes', 1);
  assert.deepEqual(shown.slice(0, 2), ['redflags', 'notes']);
  const p = t.o.moved(a, b, shown);
  assert.deepEqual(t.o.pending(), [], 'a move clears the kept opens');
  assert.deepEqual(t.o.order(), shown, 'the move shows at once');
  await tick(); assert.deepEqual(node.calls[1], { appOpened: ['notes'], appMove: ['redflags', 'notes'] }, 'only which app went before which, never a list');
  await node.release(0); assert.equal(await p, true);
  const re = tab(node, t.store);   // reload: the node's order, the same device store
  assert.equal(await re.o.send(), false, 'the boot has nothing to resend');
  assert.deepEqual(re.o.order().slice(0, 2), ['redflags', 'notes'], 'the move is not undone');
});

test('two quick opens, then a move: the move wins after a reload', async () => {
  const node = fakeNode(), t = tab(node);
  t.o.opened('notes'); t.o.opened('bible'); await tick();   // their PUT is out, not answered
  const [shown, a, b] = swap(t.o.order(), 'bible', 1);
  const p = t.o.moved(a, b, shown); await tick();
  await node.release(0); await tick(); await node.release(1); assert.equal(await p, true);
  assert.deepEqual(node.order.slice(0, 2), ['notes', 'bible']);
  const re = tab(node, t.store);
  assert.equal(await re.o.send(), false);
  assert.deepEqual(re.o.order().slice(0, 2), ['notes', 'bible']);
});

test('a failed move keeps the opens it carried for the next send', async () => {
  const node = fakeNode(), t = tab(node);
  node.fail = true; await t.o.opened('notes');
  const [shown, a, b] = swap(t.o.order(), 'notes', 1);
  assert.equal(await t.o.moved(a, b, shown), false);
  assert.deepEqual(t.o.pending(), ['notes'], 'nothing the user did is dropped silently');
});

test('applyMove works on the node\'s list, so an older tab never writes its old order back', () => {
  // The node already has bible first (opened on another device); this tab still shows the older order.
  assert.deepEqual(applyMove(['bible', 'redflags', 'school', 'notes'], ['school', 'redflags']), ['bible', 'school', 'redflags', 'notes']);
  assert.deepEqual(applyMove(['a', 'b'], ['b', 'a']), ['b', 'a']);
  assert.deepEqual(applyMove(['bible'], ['tasks', 'bible']), ['bible'], 'an app not on the list: unchanged (the node appends first)');
  assert.deepEqual(applyMove(['a', 'b'], ['a', 'a']), ['a', 'b']);
  assert.deepEqual(applyMove(undefined, null), []);
});

test('nextAppOrder: an own app missing from the order is appended in listing order, then the move applies', () => {
  const own = ['bible', 'tasks', 'school'];
  assert.deepEqual(nextAppOrder(['bible'], { opened: [], move: ['tasks', 'school'] }, own), { order: ['bible', 'tasks', 'school'], changed: true });
  assert.deepEqual(nextAppOrder(['bible'], { opened: [], move: ['school', 'tasks'] }, own).order, ['bible', 'school', 'tasks']);
  assert.deepEqual(nextAppOrder(['bible', 'zz', 'bible'], { opened: ['zz'], move: null }, own), { order: ['bible'], changed: false },
    'a foreign open names no own app; the stored repeat and the foreign entry are dropped');
});

test('an open\'s answer that arrives after a move does not undo the shown move (put\'s m===movesMade guard)', async () => {
  const node = fakeNode(), t = tab(node);
  t.o.opened('bible'); await tick();   // the open's PUT is out; its answer will carry the order before the move
  const [shown, a, b] = swap(t.o.order(), 'bible', 1);
  const p = t.o.moved(a, b, shown);
  await node.release(0);   // the open's answer: the node has not seen the move yet (one PUT at a time)
  assert.notDeepEqual(applyOpened(START, ['bible']), shown, 'that answer really is older than the move (no vacuous pass)');
  assert.deepEqual(t.me.appOrder, shown, 'the move stays shown while its own PUT is out');
  await tick(); await node.release(1); assert.equal(await p, true);
  assert.deepEqual(t.me.appOrder, node.order, 'the move\'s own answer is taken');
});

test('moved() sends the fresh apps it was given with the move, and nothing extra without them', async () => {
  const node = fakeNode(), t = tab(node);
  const [shown, a, b] = swap(t.o.order(), 'school', -1);
  const p = t.o.moved(a, b, shown, ['notes']); await tick();
  assert.deepEqual(node.calls[0], { appOpened: [], appMove: ['school', 'redflags'], appFresh: ['notes'] });
  await node.release(0); assert.equal(await p, true);
  const q = t.o.moved('redflags', 'school', START); await tick();
  assert.deepEqual(node.calls[1], { appOpened: [], appMove: ['redflags', 'school'] }, 'no fresh apps: no appFresh field');
  await node.release(1); await q;
});

// Nightly review 2026-12-19, finding 5: the send queued for open B ran after the move was made, found open C (made after
// the move) in the store and sent C BEFORE the move, so the node put the moved apps over C.
test('open A, open B, move, open C while the first PUT is out: the node gets A, then A+B with the move, then C', async () => {
  const node = fakeNode(), t = tab(node);
  const first = t.o.opened('school'); await tick();   // its PUT is out
  const b = t.o.opened('notes');                      // queued behind it
  const mv = t.o.moved('technews', 'notes', ['technews', 'notes', 'school', 'redflags', 'bible']);
  const c = t.o.opened('bible');                      // opened after the move
  for (let i = 0; i < 3; i++) { await tick(); assert.ok(node.held[i], `PUT ${i + 1} went out`); await node.release(i); }
  assert.deepEqual(await Promise.all([first, b, mv, c]), [true, false, true, true]);
  // The move carries school again (its answer had not come when the move was made): a second time changes nothing.
  assert.deepEqual(node.calls, [{ appOpened: ['school'] }, { appOpened: ['school', 'notes'], appMove: ['technews', 'notes'] }, { appOpened: ['bible'] }]);
  assert.deepEqual(node.order, ['bible', 'technews', 'notes', 'school', 'redflags'], 'the open made last is first; the move stands under it');
  assert.deepEqual(t.me.appOrder, node.order); assert.deepEqual(t.o.pending(), []);
});

// Finding 6: moved() took the opens out of the device store before the node answered, so a tab closed (or a PUT lost)
// in between lost them for good.
test('a tab closed while a move is out loses no open: the store keeps it until the node answers', async () => {
  const node = fakeNode(), t = tab(node);
  node.fail = true; await t.o.opened('notes'); node.fail = false;   // an open the node never confirmed
  const [shown, a, b] = swap(t.o.order(), 'notes', 1);
  const p = t.o.moved(a, b, shown); await tick();                   // the move's PUT is out, not answered
  assert.deepEqual(t.o.pending(), [], 'this tab shows the move and does not resend the open');
  assert.deepEqual(t.o.order(), shown);
  const lost = fakeNode();   // the tab is closed and that PUT never reached a node: the next boot, same device store
  const re = tab(lost, t.store);
  assert.deepEqual(re.o.pending(), ['notes'], 'the open is still on the device');
  const s = re.o.send(); await tick(); await lost.release(0);
  assert.equal(await s, true); assert.equal(lost.order[0], 'notes', 'and the boot delivers it');
  // The first tab lives on instead: the node's answer to the move takes the open out of the store.
  const node2 = fakeNode(), t2 = tab(node2);
  node2.fail = true; await t2.o.opened('notes'); node2.fail = false;
  const q = t2.o.moved(a, b, shown); await tick(); await node2.release(0);
  assert.equal(await q, true); assert.deepEqual(tab(node2, t2.store).o.pending(), [], 'answered: nothing kept');
});
