// 失败的移动不会撤销更新的移动 · A failed move must not release opens that then undo a newer successful move.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeAppOpened } from '../lib/app-order.mjs';

test('first move fails, second succeeds: the held open stays held and does not come back on top', async () => {
  const store = new Map(); let me = ['a', 'b', 'c', 'd'], n = 0;
  const outs = [];
  const o = makeAppOpened({ uid: () => 'u', recall: (k) => (store.has(k) ? JSON.parse(store.get(k)) : null),
    remember: (k, v) => store.set(k, JSON.stringify(v)), order: () => me, setOrder: (l) => { me = l; }, render: () => {},
    put: () => new Promise((res) => outs.push(res)) });
  // an open whose PUT is stuck is not what we test: keep it in the store only
  store.set('pa_app_opened', JSON.stringify({ u: [{ s: 'd', q: 1 }] }));
  const m1 = o.moved('b', 'a', ['b', 'a', 'c', 'd']);
  const m2 = o.moved('c', 'b', ['c', 'b', 'a', 'd']);
  outs[0]({ ok: false, status: 500, json: async () => ({}) });
  assert.equal(await m1, false);
  while (outs.length < 2 && n++ < 50) await new Promise((r) => setImmediate(r));
  outs[1]({ ok: true, json: async () => ({ appOrder: ['c', 'b', 'a', 'd'] }) });
  assert.equal(await m2, true);
  assert.deepEqual(o.pending(), [], 'the open the failed move held is not shown on top again');
  assert.deepEqual(o.order(), ['c', 'b', 'a', 'd']);
});
