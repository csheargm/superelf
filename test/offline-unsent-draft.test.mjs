// 未发送的离线草稿不被在线保存盖过 · An online save never posts over an unsent offline draft (nightly 2026-12-23).
// (1) web/offline-client.js write(): a queued row the drain has not reconciled goes through the queue, so rule A merges
//     the edits made elsewhere; before, the POST replaced the node's file blind.
// (2) a mirror lookup that gives no answer while drafts wait no longer switches the guard off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHELL, OFFLINE_CORE, MERGE_BLOCK, SYNC_CORE } from './helpers-shell-broker.mjs';
import { between } from './helpers-app.mjs';
import { fakeIndexedDB, lineStub } from './helpers-offline.mjs';

const SW_BLOCK = between(SHELL, '/* ══ PA_SW_CLIENT_BEGIN', 'PA_SW_CLIENT_END ══ */');
const SW_CORE = SW_BLOCK.slice(0, SW_BLOCK.indexOf('const PASW=makeSwClient('));
// eslint-disable-next-line no-new-func
const { makeOffline, makeSync, offDb, OFF_DB, mergeOffline } = new Function(`${SW_CORE}\n${OFFLINE_CORE}\n${MERGE_BLOCK}\n${SYNC_CORE}\nreturn { makeOffline, makeSync, offDb, OFF_DB, mergeOffline };`)();

const NET = { ok: false, code: 'network', error: 'network unreachable' };
const P = 'journal.json', KEY = 'notes/' + P;
const J = (letters) => JSON.stringify({ entries: [...letters].map((id) => ({ id, updated: 1 })) });
const ids = (text) => JSON.parse(text).entries.map((e) => e.id).sort().join('');

function harness() {
  const f = fakeIndexedDB(), node = new Map(), posts = [], kicks = [];
  let now = 1000;
  const store = offDb(f.idb);
  const o = makeOffline({ db: store, uid: () => 'u1', now: () => ++now, onLine: () => true, line: () => lineStub(),
    fetchJson: async () => ({ warm_files: 50 }), remember: () => {}, recall: () => null, onNet: null, kick: () => kicks.push(1) });
  const s = makeSync({ db: store, uid: () => 'u1', now: () => ++now, reachable: async () => true,
    read: async (slug, path) => (node.has(slug + '/' + path) ? { ok: true, text: node.get(slug + '/' + path) } : { ok: false, code: 'not-found', status: 404 }),
    post: async (slug, path, text) => { posts.push(text); node.set(slug + '/' + path, text); return { ok: true }; },
    merge: mergeOffline, state: o.syncState, onTrigger: null });
  return { o, s, f, node, posts, kicks, store, files: () => f.rows(OFF_DB, 'files') };
}
// The user's flow: read 'a' online, add 'b' with the node gone, someone adds 'q' on the node, the node answers again.
async function draftThenRemoteEdit(h) {
  h.node.set(KEY, J('a'));
  await h.o.read('notes', P, async () => ({ ok: true, text: J('a') }));
  assert.equal((await h.o.write('notes', P, J('ab'), async () => NET)).offline, true, 'CONTROL (R14): the draft is queued');
  h.node.set(KEY, J('aq'));
  h.o.noteNet(true);
}

test('an online save over an unsent draft is queued and merged by the drain: the edit made elsewhere survives', async () => {
  const h = harness();
  await draftThenRemoteEdit(h);
  let blind = 0;
  const r = await h.o.write('notes', P, J('abc'), async () => { blind++; h.node.set(KEY, J('abc')); return { ok: true }; });
  assert.equal(blind, 0, 'no POST over the node before the draft is reconciled');
  assert.equal(r.ok, true); assert.equal(r.offline, true);
  assert.equal(h.kicks.length, 1, 'queued while the node answers: the drain is asked to run now');
  assert.equal(await h.s.drain(), 'drained');
  assert.equal(ids(h.node.get(KEY)), 'abcq', 'both devices\' entries on the node');
  assert.equal(h.files()[0].queued, false);
});

test('a save queued because the network is gone asks for no drain', async () => {
  const h = harness();
  h.node.set(KEY, J('a'));
  await h.o.read('notes', P, async () => ({ ok: true, text: J('a') }));
  await h.o.write('notes', P, J('ab'), async () => NET);
  assert.equal(h.kicks.length, 0);
});

test('a mirror lookup with no answer while a draft waits: no blind POST, the queue merges', async () => {
  const h = harness();
  await draftThenRemoteEdit(h);
  const get = h.store.get; let failed = 0;
  h.store.get = async () => { failed++; throw new Error('store busy'); };
  let blind = 0;
  const r = await h.o.write('notes', P, J('abc'), async () => { blind++; return { ok: true }; });
  h.store.get = get;
  assert.ok(failed > 0, 'CONTROL (R14): the lookup really failed');
  assert.equal(blind, 0);
  assert.equal(r.offline, true, 'kept in the queue, whose own transaction reads the row');
  assert.equal(await h.s.drain(), 'drained');
  assert.equal(ids(h.node.get(KEY)), 'abcq');
});

test('the lookup and the queue both fail while a draft waits: a red failure, never a blind POST', async () => {
  const h = harness();
  await draftThenRemoteEdit(h);
  h.store.get = async () => { throw new Error('store busy'); };
  h.store.enqueue = async () => { throw new Error('the device store gave no answer'); };
  let blind = 0;
  const r = await h.o.write('notes', P, J('abc'), async () => { blind++; return { ok: true }; });
  assert.equal(blind, 0);
  assert.equal(r.ok, false); assert.equal(r.code, 'offline-store');
  assert.match(r.error, /Could not keep it on this device.*gave no answer/);
});

// GPT review 2026-12-23: the marker the refused drain left must not outlive what the drain saw on the node.
test('direct: a refused drain allows one direct POST; a read that shows the node changed takes that back', async () => {
  for (const nodeChanges of [false, true]) {
    const h = harness();
    h.node.set(KEY, J('a'));
    await h.o.read('notes', P, async () => ({ ok: true, text: J('a') }));
    await h.o.write('notes', P, J('ab'), async () => NET);
    const denied = { ok: false, code: 'unauthorized', status: 403 };
    const refused = makeSync({ db: h.store, uid: () => 'u1', now: () => 5000, reachable: async () => true, merge: mergeOffline, state: h.o.syncState, onTrigger: null,
      read: async () => ({ ok: true, text: h.node.get(KEY) }), post: async () => denied });
    assert.equal(await refused.drain(), 'failed');
    assert.equal(h.files()[0].direct, true, 'CONTROL (R14): the drain saw the node unchanged');
    if (nodeChanges) { h.node.set(KEY, J('aq')); await h.o.read('notes', P, async () => ({ ok: true, text: J('aq') })); }
    let posts = 0;
    const r = await h.o.write('notes', P, J('abc'), async () => { posts++; return denied; });
    if (!nodeChanges) { assert.equal(posts, 1); assert.deepEqual(r, denied, 'the refusal reaches the user'); continue; }
    assert.equal(posts, 0, 'the node changed since: no blind POST');
    assert.equal(r.offline, true);
    assert.equal(await h.s.drain(), 'drained');
    assert.equal(ids(h.node.get(KEY)), 'abcq');
  }
});

// The store wrapper itself (web/offline-db.js enqueue): bounded, and a transaction that wakes late publishes nothing.
test('enqueue: a store that gives no answer rejects in bounded time; when it wakes afterwards the transaction is aborted', { timeout: 20000 }, async () => {
  let getReq, aborted = 0, added = 0;
  const tx = { objectStore: () => ({ get: () => (getReq = {}), add: () => { added++; return {}; }, put: () => ({}) }), abort() { aborted++; this.onabort?.(); } };
  const idb = { open: () => { const r = {}; queueMicrotask(() => { r.result = { objectStoreNames: { contains: () => true }, transaction: () => tx }; r.onsuccess(); }); return r; } };
  const t0 = Date.now();
  await assert.rejects(offDb(idb).enqueue({ uid: 'u1', slug: 'notes', path: P, text: J('a') }, 'k', undefined, false), /gave no answer/);
  assert.ok(Date.now() - t0 < 10000, 'bounded');
  getReq.result = undefined; getReq.onsuccess();   // the store wakes after the caller was told "not kept"
  assert.equal(aborted, 1); assert.equal(added, 0, 'nothing is published late');
});

test('no draft waiting: a failed lookup still leaves the online save available', async () => {
  const h = harness();
  h.node.set(KEY, J('a'));
  await h.o.read('notes', P, async () => ({ ok: true, text: J('a') }));
  h.store.get = async () => { throw new Error('store busy'); };
  let calls = 0;
  const r = await h.o.write('notes', P, J('ab'), async () => { calls++; return { ok: true }; });
  assert.equal(calls, 1); assert.equal(r.ok, true);
});
