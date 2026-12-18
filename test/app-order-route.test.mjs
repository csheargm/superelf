// 应用顺序接口的校验 · PUT /api/profile {appOrder, appOpened, appMove} on the real web.mjs (a throwaway node, empty data).
// A review of fix/home-top-order 6902af52 found the route took these fields unchecked: a string or an object answered 200
// and did nothing, a foreign slug went to the head of appOrder, 5000 made-up slugs put 20 at the head, a 'shown' list of
// 5000 was accepted, and repeated requests pushed real apps off the 200-entry list. The third review (c81c6837) found a
// move's client 'shown' list stored with its repeats (200 copies of one app), and the size backstop JSON.stringify
// throwing RangeError on a deeply nested body (500). Now the node never stores a client list: appMove is [a, b] on the
// node's own order, cheap shape checks answer 400 (never 500), and one step (nextAppOrder) keeps every write unique and
// own apps only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, api } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { seeded } from './helpers-seeded.mjs';
import { APP_OPENED_MAX, APP_ORDER_MAX, APP_ORDER_NO_OWN_APP, APP_FRESH_MAX } from '../lib/app-order.mjs';

const OWN = ['redflags', 'school', 'notes', 'bible', 'tasks'];
let port, root, web;

before(async () => {
  port = await freePort(); root = mkWebRoot({ port });
  for (const s of OWN) {
    fs.mkdirSync(path.join(root, 'workspace', 'apps', s), { recursive: true });
    fs.writeFileSync(path.join(root, 'workspace', 'apps', s, 'index.html'), `<!doctype html><title>${s}</title>`);
  }
  web = startWeb(root); await waitReady(port);
});
after(async () => { if (web) await stopWeb(web); if (root) rmTemp(root); });

const putRaw = (text) => api(port, '/api/profile', { method: 'PUT', body: text });
const put = (body) => putRaw(JSON.stringify(body));
const nodeOrder = async () => (await (await api(port, '/api/profile')).json()).appOrder;
async function reset() { assert.equal((await put({ appOrder: OWN })).status, 200); assert.deepEqual(await nodeOrder(), OWN); }
const fake = (n, p = 'x') => Array.from({ length: n }, (_, i) => `${p}${i}`);

async function refused(body, code) {
  await reset();
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  const r = await putRaw(text), j = await r.json();
  assert.equal(r.status, 400, `${text.slice(0, 80)} is refused`);
  assert.equal(j.code, code);
  assert.ok(typeof j.error === 'string' && j.error, 'a readable error too');
  assert.deepEqual(await nodeOrder(), OWN, 'nothing changed');
}

test('no token: 401, nothing changed', async () => {
  await reset();
  const r = await fetch(`http://127.0.0.1:${port}/api/profile`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ appOpened: ['tasks'] }) });
  assert.equal(r.status, 401);
  assert.deepEqual(await nodeOrder(), OWN);
});

test('malformed appOpened and appMove answer 400 with a code', async () => {
  await refused({ appOpened: 'notes' }, 'app_opened_not_slugs');
  await refused({ appOpened: { a: 1 } }, 'app_opened_not_slugs');
  await refused({ appOpened: ['notes', 7] }, 'app_opened_not_slugs');
  await refused({ appOpened: ['Not A Slug'] }, 'app_opened_not_slugs');
  await refused({ appMove: ['a'] }, 'app_move_malformed');
  await refused({ appMove: ['notes', 'bible', 'zzz'] }, 'app_move_malformed');
  await refused({ appMove: ['notes', 'bible', ['tasks']] }, 'app_move_malformed');   // the old [a, b, shown]: no client list
  await refused({ appMove: ['notes', 7] }, 'app_move_malformed');
  await refused({ appOrder: 'notes' }, 'app_order_not_slugs');
  await refused({ appOrder: ['notes', 'Not A Slug'] }, 'app_order_not_slugs');
  await refused({ appOrder: null }, 'app_order_not_slugs');
  await refused({ appMove: 'notes' }, 'app_move_malformed');
  await refused({ appOpened: ['tasks'], appMove: ['a'] }, 'app_move_malformed');   // one bad field: the good one is not applied
});

test('the caps: too many opens and too long a whole list answer 400', async () => {
  await refused({ appOpened: fake(APP_OPENED_MAX + 1) }, 'app_opened_too_long');
  await refused({ appOpened: fake(5000) }, 'app_opened_too_long');
  await refused({ appOrder: fake(APP_ORDER_MAX + 1) }, 'app_order_too_long');
});

test('review 3, body 1: a move carrying a list stores nothing of it (it was 200 copies of one app)', async () => {
  await refused({ appMove: ['fresh', 'tasks', Array(400).fill('fresh')] }, 'app_move_malformed');
});

test('review 3, body 2: a deeply nested body answers 400, not 500', async () => {
  const deep = (n) => '['.repeat(n) + ']'.repeat(n);
  await refused(`{"appMove":${deep(30000)}}`, 'app_move_malformed');
  await refused(`{"appOpened":${deep(30000)}}`, 'app_opened_not_slugs');
  await refused(`{"appOrder":${deep(30000)}}`, 'app_order_not_slugs');
  await refused(`{"appMove":["notes",${deep(29990)}]}`, 'app_move_malformed');
});

test('a body that is not an object answers 400, not 500', async () => {
  for (const text of ['null', '[]', '5', '"notes"', 'true']) await refused(text, 'profile_not_object');
});

test('repeats in every field are stored once', async () => {
  await reset();
  let j = await (await put({ appOrder: ['notes', 'notes', 'bible', 'notes', 'zz'] })).json();
  assert.deepEqual(j.appOrder, ['notes', 'bible'], 'whole list: own apps, each once');
  assert.deepEqual(await nodeOrder(), ['notes', 'bible']);
  j = await (await put({ appOpened: ['tasks', 'tasks', 'bible', 'tasks'] })).json();
  assert.deepEqual(j.appOrder, ['tasks', 'bible', 'notes']);
  j = await (await put({ appMove: ['school', 'school'] })).json();
  assert.equal(j.unchanged, APP_ORDER_NO_OWN_APP, 'a move of an app before itself changes nothing');
  assert.deepEqual(j.appOrder, ['tasks', 'bible', 'notes']);
  j = await (await put({ appMove: ['school', 'notes'] })).json();
  assert.deepEqual(j.appOrder, ['tasks', 'bible', 'school', 'notes', 'redflags'], 'missing own apps appended in listing order, then the move');
  assert.equal(new Set(j.appOrder).size, j.appOrder.length);
});

test('a foreign slug never reaches appOrder, and the answer says nothing changed', async () => {
  await reset();
  let r = await put({ appOpened: ['someoneelses'] }), j = await r.json();
  assert.equal(r.status, 200);
  assert.equal(j.unchanged, APP_ORDER_NO_OWN_APP);
  assert.deepEqual(j.appOrder, OWN);
  assert.deepEqual(await nodeOrder(), OWN);
  r = await put({ appOpened: fake(APP_OPENED_MAX) }); j = await r.json();
  assert.equal(j.unchanged, APP_ORDER_NO_OWN_APP, '20 made-up slugs put nothing at the head');
  r = await put({ appMove: ['someoneelses', 'notes'] }); j = await r.json();
  assert.equal(j.unchanged, APP_ORDER_NO_OWN_APP, 'a move of a foreign app changes nothing');
  assert.deepEqual(await nodeOrder(), OWN);
});

test('repeated foreign opens do not push real apps off the list', async () => {
  await reset();
  for (let i = 0; i < 12; i++) assert.equal((await put({ appOpened: fake(APP_OPENED_MAX, `f${i}-`) })).status, 200);
  assert.deepEqual(await nodeOrder(), OWN);
});

test('mixed: own apps are applied, foreign ones dropped', async () => {
  await reset();
  let j = await (await put({ appOpened: ['someoneelses', 'tasks'] })).json();
  assert.equal(j.unchanged, undefined);
  assert.deepEqual(j.appOrder, ['tasks', 'redflags', 'school', 'notes', 'bible']);
  // 'newapp' is own but not on the node's list yet: the node appends it, then puts it before tasks.
  fs.mkdirSync(path.join(root, 'workspace', 'apps', 'newapp'), { recursive: true });
  fs.writeFileSync(path.join(root, 'workspace', 'apps', 'newapp', 'index.html'), '<!doctype html><title>n</title>');
  j = await (await put({ appMove: ['newapp', 'tasks'] })).json();
  assert.deepEqual(j.appOrder, ['newapp', 'tasks', 'redflags', 'school', 'notes', 'bible']);
  fs.renameSync(path.join(root, 'workspace', 'apps', 'newapp'), path.join(root, 'newapp-gone'));   // not an own app again
});

test('happy path: an open goes first, a move puts a directly before b', async () => {
  await reset();
  let r = await put({ appOpened: ['tasks'] }), j = await r.json();
  assert.equal(r.status, 200);
  assert.deepEqual(j, { ok: true, appOrder: ['tasks', 'redflags', 'school', 'notes', 'bible'] });
  r = await put({ appOpened: [], appMove: ['bible', 'notes'] }); j = await r.json();
  assert.deepEqual(j, { ok: true, appOrder: ['tasks', 'redflags', 'school', 'bible', 'notes'] });
  assert.deepEqual(await nodeOrder(), j.appOrder);
  j = await (await put({ about: 'x' })).json();
  assert.deepEqual(j, { ok: true }, 'a profile save without the fields says nothing about the order');
});

test('a move with appFresh: the own apps the node has not ordered go to its head first, as the drawer showed them', async () => {
  await reset();
  fs.mkdirSync(path.join(root, 'workspace', 'apps', 'fresh'), { recursive: true });
  fs.writeFileSync(path.join(root, 'workspace', 'apps', 'fresh', 'index.html'), '<!doctype html><title>f</title>');
  try {
    // The drawer shows [fresh, redflags, ...]; Move up on redflags sends [redflags, fresh] with fresh as shown fresh.
    const j = await (await put({ appOpened: [], appMove: ['redflags', 'fresh'], appFresh: ['fresh', 'someoneelses'] })).json();
    assert.deepEqual(j.appOrder, ['redflags', 'fresh', 'school', 'notes', 'bible', 'tasks'], 'redflags first, not last');
    assert.deepEqual(await nodeOrder(), j.appOrder);
    await refused({ appMove: ['redflags', 'fresh'], appFresh: 'fresh' }, 'app_fresh_not_slugs');
    await refused({ appFresh: fake(APP_FRESH_MAX + 1) }, 'app_fresh_too_long');
  } finally { fs.renameSync(path.join(root, 'workspace', 'apps', 'fresh'), path.join(root, 'fresh-gone')); }
});

// Property: whatever arrives, the stored order is unique, own apps only, never longer than the own apps (seeded, so a
// failure repeats). Every answer is 200 or 400, never a 500.
test('300 random well-formed and malformed requests keep the stored order unique and own-only', { timeout: 60000 }, async () => {
  await reset();
  const rnd = seeded(20261218);   // helpers-seeded.mjs: the float LCG here gave only even picks
  const pool = [...OWN, 'zz', 'someoneelses', 'Not A Slug', 7, null, ['notes'], { a: 1 }, '', 'x'.repeat(41)];
  const pick = () => pool[rnd(pool.length)];
  const list = (n) => Array.from({ length: n }, pick);
  const field = () => [() => list(rnd(6)), () => list(rnd(300)), () => [pick(), pick()], () => [pick(), pick(), list(3)], pick,
    () => '['.repeat(rnd(3000)) + ']'][rnd(6)];
  for (let i = 0; i < 300; i++) {
    const parts = [];
    for (const k of ['appOrder', 'appOpened', 'appMove', 'appFresh']) {
      if (rnd(3)) continue;
      const make = field(), v = make();
      parts.push(`"${k}":${typeof v === 'string' && v.startsWith('[') ? v : JSON.stringify(v)}`);
    }
    const text = rnd(20) ? `{${parts.join(',')}}` : ['null', '[]', '3'][rnd(3)];
    const r = await putRaw(text);
    assert.ok(r.status === 200 || r.status === 400, `${text.slice(0, 60)}: ${r.status}`);
    await r.arrayBuffer();
  }
  const o = await nodeOrder();
  assert.equal(new Set(o).size, o.length, 'unique');
  assert.ok(o.every((s) => OWN.includes(s)), 'own apps only');
  assert.ok(o.length <= OWN.length, 'no longer than the own apps');
});
