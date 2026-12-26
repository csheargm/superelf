// PAAttachCopy (web/offline-attach.js): attach-url keeps a device copy of each picture it fetched, so a stationery
// picture (owner iPhone 2026-12-16) shows offline; a miss is a quiet 'offline' refusal. The real core, on a fake Cache
// Storage that keeps insertion order the way the Cache API's keys() does (a re-put moves an entry to the end).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ATTACH_CORE, OFFLINE_CORE } from './helpers-shell-broker.mjs';

// eslint-disable-next-line no-new-func
const { makeAttachCopy, OFF_NEEDS_NODE, OFF_ATTACH_KEY } = new Function(`${OFFLINE_CORE}\n${ATTACH_CORE}\nreturn { makeAttachCopy, OFF_NEEDS_NODE, OFF_ATTACH_KEY };`)();

function fakeCaches({ failPut = false } = {}) {
  const stores = new Map();
  const open = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name);
    return {
      match: async (k) => (m.has(k) ? new Response(m.get(k)) : undefined),
      put: async (k, res) => { if (failPut) throw Object.assign(new Error('quota'), { name: 'QuotaExceededError' }); m.delete(k); m.set(k, await res.text()); },
      keys: async () => [...m.keys()],
      delete: async (k) => m.delete(k),
    };
  };
  return { open, stores };
}
function make({ offline = false, cap = null, caches = fakeCaches(), uid = 'u1' } = {}) {
  const st = { offline, cap, uid, faults: [] };
  const a = makeAttachCopy({ caches, uid: () => st.uid, recall: (k) => (k === OFF_ATTACH_KEY ? st.cap : null), offline: () => st.offline, fault: (t) => st.faults.push(t) });
  return { a, st, caches };
}
const net = (url) => async () => ({ ok: true, dataUrl: url });
const down = async () => ({ ok: false, code: 'network', error: 'network unreachable' });

test('online: the answer passes through and is kept; offline: the kept copy answers', async () => {
  const { a, st } = make();
  assert.deepEqual(await a.read('uploads/p1.png', net('data:image/png;base64,AAA')), { ok: true, dataUrl: 'data:image/png;base64,AAA' });
  st.offline = true;
  let asked = 0;
  const r = await a.read('uploads/p1.png', async () => { asked++; return down(); });
  assert.deepEqual(r, { ok: true, dataUrl: 'data:image/png;base64,AAA', local: true });
  assert.equal(asked, 0, 'offline: the node is not asked');
});

test('offline with no copy: the same coded refusal as before (quiet: web/net-quiet.js)', async () => {
  const { a } = make({ offline: true });
  assert.deepEqual(await a.read('uploads/never.png', net('x')), { ok: false, code: 'offline', error: OFF_NEEDS_NODE });
});

test('a network failure while the shell still thinks it is online falls back to the copy; a real refusal does not', async () => {
  const { a } = make();
  await a.read('uploads/p.png', net('data:A'));
  assert.equal((await a.read('uploads/p.png', down)).dataUrl, 'data:A');
  assert.equal((await a.read('uploads/p.png', async () => ({ ok: false, code: 'timeout' }))).dataUrl, 'data:A', 'a read past its limit too');
  const refused = { ok: false, code: 'unauthorized', error: 'signed out' };
  assert.deepEqual(await a.read('uploads/p.png', async () => refused), refused, 'signed out is the node\'s answer, not a network failure');
});

test('the copies are per account', async () => {
  const { a, st } = make();
  await a.read('uploads/p.png', net('data:A'));
  st.uid = 'u2'; st.offline = true;
  assert.equal((await a.read('uploads/p.png', down)).ok, false, 'another account on this browser does not see it');
});

test('the cap (offline.attach_files, remembered) keeps the newest; none known keeps all', async () => {
  const { a, st, caches } = make();
  for (const i of [1, 2, 3]) await a.read(`uploads/${i}.png`, net('data:' + i));
  assert.equal(caches.stores.get('pa_attach').size, 3, 'no cap known yet: nothing trimmed');
  st.cap = 2;
  await a.read('uploads/1.png', net('data:1'));   // fetched again: newest now
  await a.read('uploads/4.png', net('data:4'));
  const keys = [...caches.stores.get('pa_attach').keys()].map((k) => k.split('/').pop());
  assert.deepEqual(keys, ['1.png', '4.png'], 'the two used last');
});

test('a full device keeps no copy, says why in status, and the online answer is unaffected', async () => {
  const { a, st } = make({ caches: fakeCaches({ failPut: true }) });
  assert.deepEqual(await a.read('uploads/p.png', net('data:A')), { ok: true, dataUrl: 'data:A' });
  assert.match(st.faults[0], /picture copy: quota/);
});

test('no Cache Storage (blocked): online passes through; offline is the refusal', async () => {
  const { a, st } = make({ caches: null });
  assert.equal((await a.read('uploads/p.png', net('data:A'))).dataUrl, 'data:A');
  st.offline = true; assert.equal((await a.read('uploads/p.png', net('data:A'))).code, 'offline');
});

test('wiring: attach-url is answered through the copy, and it is no longer refused before it', async () => {
  const { SHELL } = await import('./helpers-shell-broker.mjs');
  assert.match(SHELL, /reply\(await PAAttachCopy\.read\(m\.path,async\(\)=>\{ const g=await relayCall\('\/api\/data\/'/);
  const { OFF_NODE_KINDS } = new Function(`${OFFLINE_CORE}\nreturn { OFF_NODE_KINDS };`)();
  assert.equal(OFF_NODE_KINDS.has('attach-url'), false);
  assert.match(OFFLINE_CORE, /if\(Number\.isInteger\(cfg\.attach_files\)&&cfg\.attach_files>0\) d\.remember\(OFF_ATTACH_KEY,cfg\.attach_files\);/, 'the cap is remembered from the node\'s config');
});

test('online uploaded photos reuse the account copy, while edited paths get their own bytes',async()=>{
  const {a,st}=make();
  const path='uploads/1798244783592_scene.png';
  const other='uploads/1798244783593_scene.png';
  await a.read(path,net('data:original'));
  const unexpected=()=>assert.fail('repeated photo download');
  assert.deepEqual(await a.read(path,unexpected),{ok:true,local:true,dataUrl:'data:original'});
  assert.equal((await a.read(other,net('data:edit'))).dataUrl,'data:edit');
  st.uid='u2';
  assert.equal((await a.read(path,net('data:second'))).dataUrl,'data:second');
  st.uid='u1';
  assert.equal((await a.read(path,unexpected)).dataUrl,'data:original');
});

test('account changes during a device read or download never deliver or store another account’s photo',async()=>{
  const {a,st}=make();
  const path='uploads/1798244783592_scene.png';
  await a.put(path,'data:first');
  const pending=a.read(path,down);
  st.uid='u2';
  assert.equal((await pending).ok,false);
  assert.equal((await a.read(path,async()=>{st.uid='u3';return {ok:true,dataUrl:'data:second'};})).ok,false);
  assert.equal(await a.get(path),null);
});

test('a page, thumbnail and curl preview share one photo request, never a different account or a failed attempt',async()=>{
  const {a,st}=make();
  const path='uploads/1798244783592_scene.png';
  let calls=0;
  const fetchPhoto=async()=>{ calls++; return down(); };
  const misses=await Promise.all([1,2,3].map(()=>a.read(path,fetchPhoto)));
  assert.equal(calls,1);
  assert.ok(misses.every(r=>!r.ok));
  const first=a.read(path,net('data:first'));
  st.uid='u2';
  assert.equal((await a.read(path,net('data:second'))).dataUrl,'data:second');
  assert.equal((await first).ok,false);
  assert.equal(await a.get(path),'data:second');
});
