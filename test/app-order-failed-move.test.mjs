// 失败的移动不得撤销之后成功的移动 · A failed ▲/▼ move must not free its opens to undo a NEWER move the node took
// (web/app-order.js makeAppOpened, nightly review 2026-12-20). Before: move 1 carried the kept open and failed, which made
// the open pending again; move 2 (made meanwhile, without that open) succeeded; the next send or boot then sent the open
// AFTER move 2 and the app jumped back on top.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeAppOpened, nextAppOrder, APP_OPENED_KEY } from '../lib/app-order.mjs';

const START = ['redflags', 'school', 'technews', 'notes', 'bible'];
const tick = async () => { for (let k = 0; k < 10; k++) await Promise.resolve(); await new Promise((r) => setImmediate(r)); };
// The node's rules (lib/app-order.mjs nextAppOrder). Each PUT waits for the test: answer(i, ok) applies it (ok) or answers 500.
function fakeNode() {
  const n = { order: [...START], calls: [], waiting: [] };
  n.put = (body, signal) => {
    assert.ok(signal instanceof AbortSignal, 'every PUT has a time limit (R19)');
    n.calls.push(body);
    return new Promise((res) => n.waiting.push((ok) => {
      if (!ok) return res({ ok: false, status: 500, json: async () => ({}) });
      n.order = nextAppOrder(n.order, { opened: body.appOpened, move: body.appMove || null, fresh: body.appFresh || [] }, START).order;
      res({ ok: true, json: async () => ({ ok: true, appOrder: [...n.order] }) });
    }));
  };
  n.answer = async (i, ok) => { assert.ok(n.waiting[i], `PUT ${i} is out`); n.waiting[i](ok); await tick(); };
  return n;
}
function tab(node, store) {
  const t = { me: { appOrder: [...node.order] } };
  t.o = makeAppOpened({ uid: () => 'owner', recall: (k) => (store.has(k) ? JSON.parse(store.get(k)) : null),
    remember: (k, v) => store.set(k, JSON.stringify(v)), put: (b, s) => node.put(b, s),
    order: () => t.me.appOrder, setOrder: (l) => { t.me.appOrder = l; }, render: () => {} });
  return t;
}
// The tab's list after ▼ on slug, as moveApp builds it: [list, the app now above, the app now below].
function down(list, slug) { const l = [...list], i = l.indexOf(slug); [l[i], l[i + 1]] = [l[i + 1], l[i]]; return [l, l[i], l[i + 1]]; }
const keptIn = (store) => (store.has(APP_OPENED_KEY) ? JSON.parse(store.get(APP_OPENED_KEY)).owner || [] : []);
// An open the node did not confirm, then two ▼ moves of that app, both queued before any answer.
async function openThenTwoMoves() {
  const node = fakeNode(), store = new Map(), t = tab(node, store);
  const opened = t.o.opened('bible'); await tick();
  await node.answer(0, false);
  assert.equal(await opened, false);
  assert.deepEqual(t.o.pending(), ['bible'], 'precondition: the open is kept, not confirmed');
  const [l1, a1, b1] = down(t.o.order(), 'bible'); const m1 = t.o.moved(a1, b1, l1);
  const [l2, a2, b2] = down(l1, 'bible'); const m2 = t.o.moved(a2, b2, l2);
  await tick();
  assert.deepEqual(node.calls[1].appOpened, ['bible'], 'move 1 carries the kept open');
  return { node, store, t, m1, m2, l2 };
}

test('move 1 fails, move 2 succeeds: the open move 1 carried does not come back over move 2, now or after a reload', async () => {
  const { node, store, t, m1, m2 } = await openThenTwoMoves();
  await node.answer(1, false);
  assert.equal(await m1, false);
  assert.deepEqual(t.o.pending(), [], 'the failed move\'s open is not pending again while a newer move is on its way');
  assert.deepEqual(node.calls[2].appOpened, [], 'move 2 was made without that open');
  await node.answer(2, true);
  assert.equal(await m2, true);
  const after = [...node.order];
  assert.notEqual(after[0], 'bible');
  assert.deepEqual(t.o.pending(), []);
  assert.deepEqual(t.o.order(), after, 'the tab shows the node\'s order after move 2');
  assert.equal(await t.o.send(), false, 'nothing left to send from this tab');
  assert.deepEqual(keptIn(store), [], 'the older open left the device store with the newer move\'s answer');
  const reloaded = tab(node, store);   // the next boot on this device
  assert.equal(await reloaded.o.send(), false);
  assert.equal(node.calls.length, 3, 'no later PUT carries the old open');
  assert.deepEqual(node.order, after, 'move 2 stands');
});

test('both moves fail: no move reached the node, so the open is pending again and the next send delivers it', async () => {
  const { node, store, t, m1, m2 } = await openThenTwoMoves();
  await node.answer(1, false); await node.answer(2, false);
  assert.deepEqual([await m1, await m2], [false, false]);
  assert.deepEqual(t.o.pending(), ['bible']);
  assert.equal(keptIn(store).length, 1, 'still in the device store');
  const sent = t.o.send(); await tick(); await node.answer(3, true);
  assert.equal(await sent, true);
  assert.deepEqual(node.calls[3], { appOpened: ['bible'] });
  assert.equal(node.order[0], 'bible');
  assert.deepEqual(keptIn(store), []);
});
