// 手动移动之后的打开不会排到移动前 · An open made after a ▲/▼ move is never applied ahead of the move (web/app-order.js send()).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeAppOpened, nextAppOrder } from '../lib/app-order.mjs';

const START = ['redflags', 'school', 'technews', 'notes', 'bible'];
const tick = () => new Promise((r) => setImmediate(r));

test('open A, move B above A, open C while a PUT is out: the node gets A, then the move, then C', async () => {
  let order = [...START]; const calls = [], held = [], store = new Map(); let me = [...START];
  const put = (body) => {
    calls.push(body);
    order = nextAppOrder(order, { opened: body.appOpened, move: body.appMove || null, fresh: body.appFresh || [] }, START).order;
    const answer = { ok: true, json: async () => ({ ok: true, appOrder: [...order] }) };
    return new Promise((res) => held.push(() => res(answer)));
  };
  const o = makeAppOpened({ uid: () => 'owner', recall: (k) => (store.has(k) ? JSON.parse(store.get(k)) : null),
    remember: (k, v) => store.set(k, JSON.stringify(v)), put, order: () => me, setOrder: (l) => { me = l; }, render: () => {} });
  const first = o.opened('school'); await tick();   // a PUT is out
  const a = o.opened('notes');                      // queued behind it
  const mv = o.moved('technews', 'notes', ['school', 'technews', 'notes', 'redflags', 'bible']);
  const c = o.opened('bible');                      // opened after the move
  for (let i = 0; i < 3; i++) { await tick(); if (held[i]) held[i](); }
  await tick(); await tick();
  await Promise.all([first, a, mv, c]);
  assert.deepEqual(calls.map((b) => [b.appOpened, b.appMove || null]),
    [[['school'], null], [['notes'], ['technews', 'notes']], [['bible'], null]]);
  assert.deepEqual(order.slice(0, 3), ['bible', 'technews', 'notes'], 'the later open is first; the move is kept before notes');
  assert.ok(order.indexOf('technews') < order.indexOf('notes'));
});
