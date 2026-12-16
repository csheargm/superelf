// PAOfflinePrefs (web/offline-prefs.js): app settings saved with no node are kept on this device as PER-KEY patches and
// written on the next reach through a FRESH profile read, never as a snapshot (owner iPhone 2026-12-16: "I can't change
// settings"). The real core runs on a memory store and a fake node that holds a profile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadOfflinePrefsCore, memoryStore, loadShellAppSettings } from './helpers-shell-broker.mjs';

const { makeOfflinePrefs, OPF_PENDING_KEY, OPF_COPY_KEY } = loadOfflinePrefsCore();

// A node with a profile; `up` false = unreachable (fetch throws, as a fetch with no network does).
function node(profile) {
  const n = { profile: JSON.parse(JSON.stringify(profile)), up: true, puts: [], refuse: null };
  n.fetchProfile = async () => { if (!n.up) throw new TypeError('Load failed'); return JSON.parse(JSON.stringify(n.profile)); };
  n.putProfile = async (body) => { if (!n.up) throw new TypeError('Load failed'); n.puts.push(body); if (n.refuse) return { ok: false, error: n.refuse };
    Object.assign(n.profile, JSON.parse(JSON.stringify(body))); return { ok: true }; };
  return n;
}
function make(n, uid = 'u1') {
  const store = memoryStore(); let who = uid;
  const p = makeOfflinePrefs({ remember: store.remember, recall: store.recall, uid: () => who, fetchProfile: () => n.fetchProfile(), putProfile: (b) => n.putProfile(b) });
  return { p, store, as: (u) => { who = u; } };
}
const PROFILE = { name: 'A', appPrefs: { notes: { openAi: true, pageTurn: 'slide' }, bible: { order: 'zh' } }, systemPrompts: { global: 'g', apps: { notes: 'be brief' } } };

test('load online keeps a copy; load offline opens on that copy (the sheet shows the right settings)', async () => {
  const n = node(PROFILE), { p, store } = make(n);
  const me = await p.load();
  assert.equal(me.name, 'A'); assert.equal(p.deviceOnly(), false);
  assert.deepEqual(JSON.parse(store.map.get(OPF_COPY_KEY)).u1.appPrefs, PROFILE.appPrefs, 'kept on the device');
  n.up = false;
  const off = await p.load();
  assert.equal(p.deviceOnly(), true, 'the profile is only this device\'s copy now');
  assert.deepEqual(off.appPrefs, PROFILE.appPrefs); assert.deepEqual(off.systemPrompts, PROFILE.systemPrompts);
  assert.equal(off.name, undefined, 'only the app settings are kept, not the rest of the profile');
});

test('queue keeps only the keys a Save changed; flush lays them over a FRESH read, so another device\'s change survives', async () => {
  const n = node(PROFILE), { p } = make(n);
  await p.load(); n.up = false; await p.load();
  p.queue('notes', { openAi: true, pageTurn: 'slide' }, { openAi: false, pageTurn: 'slide' }, 'be very brief');
  p.queue('notes', { openAi: false, pageTurn: 'slide' }, { openAi: false }, undefined);   // a second Save drops pageTurn
  assert.deepEqual(p.pending().notes.set, { openAi: false }); assert.deepEqual(p.pending().notes.del, ['pageTurn']);
  assert.equal(p.pending().notes.prompt, 'be very brief', 'the prompt from the first Save stays');
  // Meanwhile another device changed the Bible's prefs and a notes key this device never touched.
  n.profile.appPrefs.bible = { order: 'en' }; n.profile.appPrefs.notes.spread = true;
  n.up = true;
  const f = await p.flush();
  assert.equal(f.ok, true); assert.equal(n.puts.length, 1, 'one write');
  assert.deepEqual(n.profile.appPrefs.bible, { order: 'en' }, 'the other app\'s newer settings are NOT put back (no snapshot)');
  assert.deepEqual(n.profile.appPrefs.notes, { openAi: false, spread: true }, 'this device\'s keys over the fresh copy');
  assert.equal(n.profile.systemPrompts.apps.notes, 'be very brief'); assert.equal(n.profile.systemPrompts.global, 'g', 'the global prompt kept');
  assert.deepEqual(p.pending(), {}, 'sent: nothing left'); assert.equal(p.deviceOnly(), false);
  assert.deepEqual((await p.flush()), { ok: true, sent: 0 }, 'nothing to send: no write');
  assert.equal(n.puts.length, 1);
});

test('the overlay shows pending settings at once, also after a reload offline; a blank prompt clears the override', async () => {
  const n = node(PROFILE), { p } = make(n);
  await p.load(); n.up = false;
  p.queue('notes', { openAi: true }, { openAi: true, scroll: true }, '');
  const me = await p.load();   // a reload, still offline
  assert.equal(me.appPrefs.notes.scroll, true, 'still set after the reload');
  assert.equal(me.systemPrompts.apps.notes, undefined, "'' cleared the override");
  assert.deepEqual(me.appPrefs.bible, { order: 'zh' }, 'other apps as kept');
});

test('a refused write keeps the patches for the next reach; an unreachable flush changes nothing', async () => {
  const n = node(PROFILE), { p } = make(n);
  await p.load(); n.up = false;
  p.queue('bible', { order: 'zh' }, { order: 'en' });
  const a = await p.flush(); assert.equal(a.ok, false); assert.equal(a.net, true, 'still offline');
  n.up = true; n.refuse = 'too large';
  const b = await p.flush(); assert.equal(b.ok, false); assert.equal(b.net, undefined); assert.equal(b.error, 'too large', 'the node\'s own reason (R5)');
  assert.deepEqual(p.pending().bible.set, { order: 'en' }, 'kept');
  n.refuse = null; assert.equal((await p.flush()).ok, true); assert.deepEqual(n.profile.appPrefs.bible, { order: 'en' });
});

test('a Save queued while a flush is on the wire is not retired by it (gen)', async () => {
  const n = node(PROFILE), { p } = make(n);
  await p.load(); n.up = false; p.queue('notes', {}, { a: 1 }); n.up = true;
  const put = n.putProfile; let release; n.putProfile = (b) => new Promise((r) => { release = () => r(put(b)); });
  const f = p.flush(); await new Promise((r) => setImmediate(r));
  p.queue('notes', { a: 1 }, { a: 1, b: 2 });   // the user saves again meanwhile
  release(); assert.equal((await f).ok, true);
  assert.deepEqual(p.pending().notes.set, { a: 1, b: 2 }, 'the newer Save waits for the next reach');
});

test('the boot read flushes pending patches with the profile it just read (no second read), per account', async () => {
  const n = node(PROFILE), { p, as } = make(n);
  await p.load(); n.up = false; p.queue('notes', {}, { x: 1 });
  as('u2'); assert.deepEqual(p.pending(), {}, 'another account on this browser sees none of it');
  as('u1'); n.up = true; let reads = 0; const get = n.fetchProfile; n.fetchProfile = async () => { reads++; return get(); };
  const me = await p.load();
  assert.equal(reads, 1); assert.equal(me.appPrefs.notes.x, 1); assert.equal(n.profile.appPrefs.notes.x, 1, 'written');
  assert.ok(!n.puts.some((b) => 'name' in b), 'only appPrefs and systemPrompts are written');
});

test('the shell\'s saveAppSettings: while the profile is only this device\'s copy, it never writes the whole object', async () => {
  const s = loadShellAppSettings({ me: { appPrefs: { bible: { order: 'zh' } }, systemPrompts: { apps: {} } }, respond: async () => { throw new TypeError('Load failed'); } });
  await s.offPrefs.load();   // offline boot: the device copy (none yet) and deviceOnly
  assert.equal(s.offPrefs.deviceOnly(), true);
  const before = s.calls.length;
  const r = await s.saveAppSettings('bible', { order: 'en' }, undefined, '');
  assert.equal(r.ok, true); assert.equal(s.calls.length, before, 'no PUT from a device copy');
  assert.deepEqual(s.offPrefs.pending().bible.set, { order: 'en' });
  assert.equal(OPF_PENDING_KEY in Object.fromEntries(s.store.map), true, 'kept in the per-device memory');
});
