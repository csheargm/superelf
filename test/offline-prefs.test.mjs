// PAOfflinePrefs (web/offline-prefs.js): app settings saved with no node are kept on this device as PER-KEY patches and
// written on the next reach through a FRESH profile read, never as a snapshot (owner iPhone 2026-12-16: "I can't change
// settings"). The real core runs on a memory store and a fake node that holds a profile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadOfflinePrefsCore, memoryStore, loadShellAppSettings } from './helpers-shell-broker.mjs';

const { makeOfflinePrefs, opfFetchProfile, opfAccountDiff, OPF_PENDING_KEY, OPF_COPY_KEY, OPF_RETRY_MS } = loadOfflinePrefsCore();

// A node with a profile; `up` false = unreachable (fetch throws, as a fetch with no network does).
function node(profile) {
  const n = { profile: JSON.parse(JSON.stringify(profile)), up: true, puts: [], refuse: null };
  n.fetchProfile = async () => { if (!n.up) throw new TypeError('Load failed'); return JSON.parse(JSON.stringify(n.profile)); };
  n.putProfile = async (body) => { if (!n.up) throw new TypeError('Load failed'); n.puts.push(body); if (n.refuse) return { ok: false, error: n.refuse, status: n.status || 500 };
    Object.assign(n.profile, JSON.parse(JSON.stringify(body))); return { ok: true }; };
  return n;
}
function make(n, uid = 'u1', store = memoryStore()) {
  let who = uid; const told = [], timers = [], flushed = [];
  const p = makeOfflinePrefs({ remember: store.remember, recall: store.recall, uid: () => who, fetchProfile: () => n.fetchProfile(), putProfile: (b) => n.putProfile(b),
    told: (t) => told.push(t), later: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, onFlushed: (pr) => flushed.push(pr) });
  return { p, store, told, timers, flushed, as: (u) => { who = u; } };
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
  assert.equal(off.name, 'A', 'the whole profile is kept: the shell sheet opens on the real name, not blank (review item 2)');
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
  p.queue('notes', { openAi: true }, { openAi: true, scroll: true }, '', 'be brief');   // cleared from the override the sheet opened with (rule a)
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
  const b = await p.flush(); assert.equal(b.ok, false); assert.equal(b.net, undefined); assert.match(b.error, /too large$/, 'the node\'s own reason (R5)');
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
  // Retired setting by setting (review round 3): a=1 landed and leaves the queue; b=2 was never sent and waits.
  assert.deepEqual(p.pending().notes.set, { b: 2 }, 'the newer Save waits for the next reach'); assert.equal(n.profile.appPrefs.notes.a, 1);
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

// ── Review 2026-12-16 (items 2 to 6) ─────────────────────────────────────────────────────────────

test('a refused profile READ is never a merge base: no write, the patches wait, the refusal is said (GPT finding 1)', async () => {
  const n = node(PROFILE), { p, told, timers } = make(n);
  await p.load(); n.up = false; p.queue('notes', {}, { x: 1 }); n.up = true;
  n.fetchProfile = async () => ({ error: 'boom', status: 500 });   // what opfFetchProfile answers for a 5xx with a JSON {error}
  const f = await p.flush();
  assert.equal(f.ok, false); assert.equal(n.puts.length, 0, 'NO write: appPrefs is a whole replace on the node and would erase every other app');
  assert.deepEqual(p.pending().notes.set, { x: 1 }, 'kept');
  assert.equal(told.length, 1); assert.match(told[0], /boom/);
  assert.equal(timers.length, 1, 'tried again on a timer while online'); assert.equal(timers[0].ms, OPF_RETRY_MS);
});

test('opfFetchProfile: a !ok status or an {error} body is a coded failure, never a profile', async () => {
  const resp = (ok, status, body) => async () => ({ ok, status, json: async () => body });
  assert.deepEqual(await opfFetchProfile(resp(false, 503, { error: 'down' })), { error: 'down', status: 503 });
  assert.deepEqual(await opfFetchProfile(resp(true, 200, { error: 'odd' })), { error: 'odd', status: 200 });
  assert.equal((await opfFetchProfile(async () => ({ ok: false, status: 502, json: async () => { throw new SyntaxError('html'); } }))).error, 'HTTP 502');
  assert.equal((await opfFetchProfile(resp(true, 200, { name: 'A' }))).name, 'A');
});

test('a Save the store did not keep is a failure, never "saved" (GPT finding 2)', async () => {
  const n = node(PROFILE), store = memoryStore(); store.remember = () => { /* PASW.remember on a full / private-mode store: swallowed */ };
  const { p } = make(n, 'u1', store);
  await p.load();
  assert.equal(p.queue('notes', {}, { x: 1 }), false, 'queue reads it back and says it was not kept');
  assert.equal(p.keepAccount(opfAccountDiff({ name: 'A' }, { name: 'B' })), false);
  const broken = loadShellAppSettings({ me: { appPrefs: {}, systemPrompts: { apps: {} } }, respond: async () => { throw new TypeError('Load failed'); },
    offPrefs: p });
  const r = await broken.saveAppSettings('notes', { x: 2 }, undefined, '');
  assert.equal(r.ok, false); assert.equal(r.code, 'offline-store'); assert.match(r.error, /Could not keep it on this device/);
  assert.equal(broken.me.appPrefs.notes, undefined, 'ME not changed by a Save that was not kept');
});

// Nightly 2026-12-17: the sheet's offline Save wrote its account part and each app prompt one after another. On a store
// that filled up part way, the sheet said "not kept" while the parts already written stayed queued and went to the node.
test('the sheet\'s offline Save is all or nothing: a store that fills part way keeps none of it, and nothing is sent later', async () => {
  // A store with a size cap, as localStorage has: a write past the cap throws, PASW.remember swallows it, the old value stays.
  const n = node(PROFILE), store = memoryStore(), put = store.remember; let cap = Infinity;
  store.remember = (k, v) => { if (JSON.stringify(v).length <= cap) put(k, v); };
  const { p } = make(n, 'u1', store);
  await p.load(); n.up = false; await p.load();
  assert.equal(p.queue('bible', { order: 'zh' }, { order: 'en' }), true, 'an earlier Save, already kept');
  const before = store.map.get(OPF_PENDING_KEY);
  const base = { name: 'A', about: '', systemPrompts: { global: 'g', apps: { notes: 'be brief' } } };
  const body = { name: 'B', about: 'new about', systemPrompts: { global: 'g2', apps: { notes: 'p'.repeat(400) } } };
  cap = before.length + 300;   // room for the account part alone, not for the app prompt after it
  const one = make(n, 'u1', memoryStore()); await one.p.load();
  assert.equal(one.p.keepAccount({ ...opfAccountDiff(base, body), apps: {} }), true);
  assert.ok(before.length + one.store.map.get(OPF_PENDING_KEY).length <= cap, 'CONTROL: the account part alone fits under the cap');
  const g = await p.sheetSave(base, body, null, 'not kept');
  assert.equal(g.ok, false); assert.equal(g.text, 'not kept', 'the sheet says the Save failed');
  assert.equal(store.map.get(OPF_PENDING_KEY), before, 'so none of it is queued; the earlier Save is as it was');
  cap = Infinity; n.up = true;
  const me = await p.load();
  assert.equal(n.profile.name, 'A', 'the failed Save\'s name never reaches the node'); assert.equal(n.profile.about, undefined);
  assert.deepEqual(n.profile.systemPrompts, PROFILE.systemPrompts); assert.equal(me.appPrefs.bible.order, 'en', 'the earlier Save still does');
  // With room, the same Save is kept whole and sent whole.
  n.up = false; await p.load();
  assert.equal((await p.sheetSave(base, body, null, 'not kept')).ok, true);
  n.up = true; await p.load();
  assert.equal(n.profile.name, 'B'); assert.equal(n.profile.about, 'new about');
  assert.deepEqual(n.profile.systemPrompts, { global: 'g2', apps: { notes: 'p'.repeat(400) } });
});

test('a direct save that lands retires the older queued value of that app (GPT findings 3 and 7)', async () => {
  // saveAppSettings fails once (a=1 queued, ME holds it), then saves a=2 straight to the node: the next flush must not write a=1.
  let up = false; const profile = { appPrefs: { notes: { a: 0 }, bible: { order: 'zh' } }, systemPrompts: { apps: {} } };
  const respond = async (url, o) => { if (!up) throw new TypeError('Load failed');
    if (o && o.method === 'PUT') { Object.assign(profile, JSON.parse(o.body)); return { ok: true, status: 200, json: async () => ({ ok: true }) }; }
    return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(profile)) }; };
  const s = loadShellAppSettings({ me: JSON.parse(JSON.stringify(profile)), respond });
  assert.equal((await s.saveAppSettings('notes', { a: 1 }, undefined, '')).offline, true, 'a=1 kept on the device');
  assert.deepEqual(s.offPrefs.pending().notes.set, { a: 1 });
  up = true;
  assert.equal((await s.saveAppSettings('notes', { a: 2 }, undefined, '')).ok, true);
  assert.equal(profile.appPrefs.notes.a, 2);
  assert.equal(s.offPrefs.pending().notes, undefined, 'the older patch is retired by the write that carried the newer value');
  const f = await s.offPrefs.flush(); assert.deepEqual(f, { ok: true, sent: 0 }); assert.equal(profile.appPrefs.notes.a, 2, 'a=1 never comes back');
});

test('the profile a flush returns carries a change queued while its write was on the wire (GPT finding 3)', async () => {
  const n = node(PROFILE), { p } = make(n);
  await p.load(); n.up = false; p.queue('notes', {}, { a: 1 }); n.up = true;
  const put = n.putProfile; let release; n.putProfile = (b) => new Promise((r) => { release = () => r(put(b)); });
  const f = p.flush(); await new Promise((r) => setImmediate(r));
  p.queue('bible', { order: 'zh' }, { order: 'fr' });
  release(); const out = await f;
  assert.equal(out.profile.appPrefs.bible.order, 'fr', 'the returned profile (which replaces ME) still shows the newer Save');
  assert.equal(n.profile.appPrefs.bible.order, 'zh', 'not yet written: it waits for the next reach');
});

test('a content refusal (4xx) from the boot flush is said and its patch dropped; a 5xx keeps it (GPT finding 6)', async () => {
  const n = node(PROFILE), { p, told } = make(n);
  await p.load(); n.up = false; p.queue('notes', {}, { big: 'x' }); n.up = true;
  n.refuse = 'Preferences too large'; n.status = 400;
  const me = await p.load();
  assert.equal(told.length, 1, 'the boot path says it too'); assert.match(told[0], /Preferences too large/);
  assert.deepEqual(p.pending(), {}, 'dropped: the same patch would be refused at every boot');
  assert.equal(me.appPrefs.notes.big, undefined, 'the sheet and the app do not show a value the node refused');
  n.status = 503; p.queue('notes', {}, { y: 1 });
  await p.load();
  assert.deepEqual(p.pending().notes.set, { y: 1 }, 'a server fault keeps the patch for the next try');
});

test('the shell sheet offline: only the fields it changed are kept and sent, never the blanks of a device copy (review item 2)', async () => {
  // First offline boot with no copy: the sheet opens on blanks. The owner changes About only.
  const base = { name: '', about: '', prefs: '', briefingEmail: '', briefingRetainDays: 30, postcode: '', country: '', autoUpdateApps: false, systemPrompts: {} };
  const body = { ...base, about: 'new about', password: 'secret1' };
  const d = opfAccountDiff(base, body);
  assert.deepEqual(d.fields, { about: 'new about' }, 'name, prefs (Reply style) and the rest are NOT sent');
  assert.equal(d.global, undefined); assert.deepEqual(d.apps, {});
  assert.equal('password' in d.fields, false, 'a password is never kept on a device');
  const prof = { name: 'Owner', about: 'old', prefs: 'RvPrefs', appPrefs: { bible: { order: 'zh' } }, systemPrompts: { global: 'g', apps: { notes: 'n' } } };
  const n = node(prof), { p } = make(n);
  n.up = false; await p.load(); assert.equal(p.deviceOnly(), true);
  assert.equal(p.keepAccount(d), true);
  assert.equal(p.keepAccount(opfAccountDiff({ systemPrompts: { global: 'g', apps: { notes: 'n' } } }, { systemPrompts: { apps: { notes: 'n2' } } })), true);
  n.up = true; const f = await p.flush(); assert.equal(f.ok, true);
  assert.equal(n.profile.prefs, 'RvPrefs', 'Reply style kept on the node'); assert.equal(n.profile.name, 'Owner');
  assert.equal(n.profile.about, 'new about', 'the one changed field written');
  assert.equal(n.profile.systemPrompts.global, undefined, "the global prompt cleared ('' in the sheet)");
  assert.equal(n.profile.systemPrompts.apps.notes, 'n2'); assert.deepEqual(n.profile.appPrefs.bible, { order: 'zh' });
  assert.ok(!n.puts.some((b) => 'password' in b));
});
