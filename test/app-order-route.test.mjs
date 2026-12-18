// 应用顺序接口的校验 · PUT /api/profile {appOpened, appMove} on the real web.mjs (a throwaway node, empty data).
// A review of fix/home-top-order 6902af52 found the route took these fields unchecked: a string or an object answered 200
// and did nothing, a foreign slug went to the head of appOrder, 5000 made-up slugs put 20 at the head, a 'shown' list of
// 5000 was accepted, and repeated requests pushed real apps off the 200-entry list. lib/app-order.mjs appOrderChange now
// answers 400 with a code for a malformed or oversized change and keeps only the member's own apps.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, api } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { APP_OPENED_MAX, APP_MOVE_SHOWN_MAX, APP_ORDER_NO_OWN_APP } from '../lib/app-order.mjs';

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

const put = (body) => api(port, '/api/profile', { method: 'PUT', body: JSON.stringify(body) });
const nodeOrder = async () => (await (await api(port, '/api/profile')).json()).appOrder;
async function reset() { assert.equal((await put({ appOrder: OWN })).status, 200); assert.deepEqual(await nodeOrder(), OWN); }
const fake = (n, p = 'x') => Array.from({ length: n }, (_, i) => `${p}${i}`);

async function refused(body, code) {
  await reset();
  const r = await put(body), j = await r.json();
  assert.equal(r.status, 400, `${JSON.stringify(body).slice(0, 80)} is refused`);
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
  await refused({ appMove: ['notes', 'bible', ['tasks', 3]] }, 'app_move_malformed');
  await refused({ appMove: 'notes' }, 'app_move_malformed');
  await refused({ appOpened: ['tasks'], appMove: ['a'] }, 'app_move_malformed');   // one bad field: the good one is not applied
});

test('the caps: too many opens, too long a shown list, and the size backstop answer 400', async () => {
  await refused({ appOpened: fake(APP_OPENED_MAX + 1) }, 'app_opened_too_long');
  await refused({ appMove: ['bible', 'notes', fake(APP_MOVE_SHOWN_MAX + 1)] }, 'app_move_too_long');
  await refused({ appOpened: fake(5000) }, 'app_order_too_large');
  await refused({ appMove: ['bible', 'notes', fake(5000)] }, 'app_order_too_large');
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
  r = await put({ appMove: ['someoneelses', 'notes', ['someoneelses', 'notes', ...OWN]] }); j = await r.json();
  assert.equal(j.unchanged, APP_ORDER_NO_OWN_APP, 'a move of a foreign app changes nothing');
  assert.deepEqual(await nodeOrder(), OWN);
});

test('repeated foreign opens do not push real apps off the list', async () => {
  await reset();
  for (let i = 0; i < 12; i++) assert.equal((await put({ appOpened: fake(APP_OPENED_MAX, `f${i}-`) })).status, 200);
  assert.deepEqual(await nodeOrder(), OWN);
});

test('mixed: own apps are applied, foreign ones dropped (also from a move\'s shown list)', async () => {
  await reset();
  let j = await (await put({ appOpened: ['someoneelses', 'tasks'] })).json();
  assert.equal(j.unchanged, undefined);
  assert.deepEqual(j.appOrder, ['tasks', 'redflags', 'school', 'notes', 'bible']);
  // 'newapp' is own but not on the node's list yet: applyMove takes the shown list, foreign entries removed.
  fs.mkdirSync(path.join(root, 'workspace', 'apps', 'newapp'), { recursive: true });
  fs.writeFileSync(path.join(root, 'workspace', 'apps', 'newapp', 'index.html'), '<!doctype html><title>n</title>');
  j = await (await put({ appMove: ['newapp', 'tasks', ['zz1', 'newapp', 'tasks', 'zz2', 'redflags']] })).json();
  assert.deepEqual(j.appOrder, ['newapp', 'tasks', 'redflags', 'school', 'notes', 'bible']);
  fs.renameSync(path.join(root, 'workspace', 'apps', 'newapp'), path.join(root, 'newapp-gone'));   // not an own app again
});

test('happy path: an open goes first, a move puts a directly before b', async () => {
  await reset();
  let r = await put({ appOpened: ['tasks'] }), j = await r.json();
  assert.equal(r.status, 200);
  assert.deepEqual(j, { ok: true, appOrder: ['tasks', 'redflags', 'school', 'notes', 'bible'] });
  r = await put({ appOpened: [], appMove: ['bible', 'notes', ['tasks', 'redflags', 'school', 'bible', 'notes']] }); j = await r.json();
  assert.deepEqual(j, { ok: true, appOrder: ['tasks', 'redflags', 'school', 'bible', 'notes'] });
  assert.deepEqual(await nodeOrder(), j.appOrder);
  j = await (await put({ about: 'x' })).json();
  assert.deepEqual(j, { ok: true }, 'a profile save without the fields says nothing about the order');
});
