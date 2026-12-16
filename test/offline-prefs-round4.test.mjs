// PAOfflinePrefs review round 4 (web/offline-prefs.js): the three GPT-reproduced findings G1 to G3 and the flush's
// retry wording, each run on the REAL core and, where the shell is involved, the REAL shell saveAppSettings.
//   rule a: a field is queued only when it differs from the value the sheet opened with (G1);
//   rule b: the merged profile is in ME inside the lane, before a write waiting behind it builds its body (G2);
//   rule c: every failed profile read schedules the bounded re-read, and a slow node is said while online (G3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadOfflinePrefsCore, memoryStore, loadShellAppSettings } from './helpers-shell-broker.mjs';

const { makeOfflinePrefs, OPF_RETRY_MS, OPF_SLOW, OPF_NOT_YET } = loadOfflinePrefsCore();
const clone = (v) => JSON.parse(JSON.stringify(v));
const tick = async (n = 20) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

// The node behind the shell's api(): GET and PUT /api/profile; `up` false throws as fetch does with no network.
function nodeApi(profile) {
  const n = { profile: clone(profile), up: true, puts: [] };
  n.respond = async (url, o) => {
    if (!n.up) throw new TypeError('Load failed');
    if (o && o.method === 'PUT') { const b = JSON.parse(o.body); n.puts.push(b); Object.assign(n.profile, clone(b)); return { ok: true, status: 200, json: async () => ({ ok: true }) }; }
    return { ok: true, status: 200, json: async () => clone(n.profile) };
  };
  return n;
}

test('G1: a switch flipped offline on a device with NO profile copy leaves the node\'s prompt override untouched', async () => {
  const n = nodeApi({ appPrefs: { notes: { dark: false } }, systemPrompts: { apps: { notes: 'Node prompt' } } });
  n.up = false;
  const s = loadShellAppSettings({ me: {}, respond: n.respond });
  await s.offPrefs.load();   // first offline boot after the upgrade: no copy on this device
  assert.equal(s.offPrefs.deviceOnly(), true);
  // PAAppPrefs.patch() (web/app-prefs.inline.html) sends the override it read from the shell: '' here.
  const read = s.appSettingsOf('notes', '');
  assert.equal(read.systemPrompt.override, '');
  const r = await s.saveAppSettings('notes', { ...read.prefs, dark: true }, read.systemPrompt.override, '');
  assert.equal(r.ok, true); assert.equal(r.offline, true);
  const queued = clone(s.offPrefs.pending().notes);
  n.up = true; await s.offPrefs.load();   // back online: the read flushes the patch
  assert.equal(n.profile.appPrefs.notes.dark, true, 'the switch reached the node');
  assert.equal(n.profile.systemPrompts.apps.notes, 'Node prompt', 'the node\'s prompt is untouched');
  assert.equal('prompt' in queued, false, 'the echoed override was never queued (it was never changed)');
});

test('G1: with a copy, an echoed older prompt never goes back over another device\'s newer one; a real change still goes', async () => {
  const n = nodeApi({ appPrefs: { notes: { dark: false } }, systemPrompts: { apps: { notes: 'Old' } } });
  const s = loadShellAppSettings({ me: {}, respond: n.respond });
  await s.offPrefs.load();   // online: the copy holds 'Old'
  n.up = false; await s.offPrefs.load();
  n.profile.systemPrompts.apps.notes = 'Newer from the laptop';
  const read = s.appSettingsOf('notes', '');
  await s.saveAppSettings('notes', { ...read.prefs, dark: true }, read.systemPrompt.override, '');
  n.up = true; await s.offPrefs.load();
  assert.equal(n.profile.systemPrompts.apps.notes, 'Newer from the laptop', 'the echo of Old is not sent');
  n.up = false; await s.offPrefs.load();
  await s.saveAppSettings('notes', s.appSettingsOf('notes', '').prefs, 'Typed offline', '');
  n.up = true; await s.offPrefs.load();
  assert.equal(n.profile.systemPrompts.apps.notes, 'Typed offline', 'a prompt the user changed is still sent');
});

test('G2: a direct app Save waiting behind a flush keeps a key only the node had', async () => {
  const n = nodeApi({ appPrefs: { notes: { x: 0 } }, systemPrompts: { apps: {} } });
  const s = loadShellAppSettings({ me: clone(n.profile), respond: n.respond });
  await s.offPrefs.load(); assert.equal(s.offPrefs.deviceOnly(), false);
  n.up = false;
  assert.equal((await s.saveAppSettings('notes', { x: 1 }, undefined, '')).offline, true, 'x=1 kept on the device');
  n.up = true;
  n.profile.appPrefs.bible = { remote: 42 };   // another device, meanwhile, straight on the node
  const flushing = s.offPrefs.flush();
  const direct = s.saveAppSettings('notes', { x: 2 }, undefined, '');   // queued behind the flush in the lane
  await flushing; assert.equal((await direct).ok, true);
  assert.deepEqual(n.profile.appPrefs.bible, { remote: 42 }, 'the whole-map PUT was built from what the flush read');
  assert.equal(n.profile.appPrefs.notes.x, 2);
  assert.deepEqual(s.me.appPrefs.bible, { remote: 42 }, 'ME holds the node\'s key too');
});

test('G2/rule b: a landed shell-sheet write updates ME, systemPrompts included, so the next app Save keeps that prompt', async () => {
  const n = nodeApi({ name: 'A', appPrefs: { notes: { x: 0 } }, systemPrompts: { apps: {} } });
  const s = loadShellAppSettings({ me: {}, respond: n.respond });
  await s.offPrefs.load();
  const put = async (b) => { const r = await n.respond('/api/profile', { method: 'PUT', body: JSON.stringify(b) }); return { ok: r.ok, data: {} }; };
  const base = { name: 'A', systemPrompts: { apps: {} } };
  const g = await s.offPrefs.sheetSave(base, { name: 'A', systemPrompts: { apps: { bible: 'Sheet prompt' } } }, put, 'not kept');
  assert.equal(g.ok, true);
  assert.equal(s.me.systemPrompts?.apps?.bible, 'Sheet prompt', 'ME follows the sheet write');
  await s.saveAppSettings('notes', { x: 5 }, undefined, '');
  assert.equal(n.profile.systemPrompts.apps.bible, 'Sheet prompt', 'the app Save did not revert the sheet\'s prompt');
});

// The core alone, with timers kept and the shell's network state given.
function core(n, online = () => true) {
  const told = [], timers = [], store = memoryStore();
  const p = makeOfflinePrefs({ remember: store.remember, recall: store.recall, uid: () => 'u1',
    fetchProfile: () => n.fetchProfile(), putProfile: (b) => n.putProfile(b), told: (t) => told.push(t),
    later: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, online });
  return { p, told, timers };
}
function slowNode(profile) {
  const n = { profile: clone(profile), slow: false, puts: [] };
  n.fetchProfile = async () => { if (n.slow) throw new DOMException('The operation timed out.', 'TimeoutError'); return clone(n.profile); };
  n.putProfile = async (b) => { if (n.slow) throw new DOMException('The operation timed out.', 'TimeoutError'); n.puts.push(b); Object.assign(n.profile, clone(b)); return { ok: true }; };
  return n;
}

test('G3: a profile GET that times out while ONLINE schedules a re-read, says the slow line, and Saves reach the node after it', async () => {
  const n = slowNode({ appPrefs: { notes: { a: 0 } }, systemPrompts: { apps: {} } });
  const { p, told, timers } = core(n);
  await p.load();
  n.slow = true; await p.load();   // a reboot with the node slow: the device copy
  assert.equal(p.deviceOnly(), true);
  assert.equal(timers.length, 1, 'the bounded re-read is scheduled'); assert.equal(timers[0].ms, OPF_RETRY_MS);
  assert.ok(OPF_SLOW && told.includes(OPF_SLOW), 'the slow line is said while the shell is online');
  assert.equal(p.queue('notes', { a: 0 }, { a: 3 }), true, 'a Save meanwhile is kept');
  n.slow = false; timers[0].fn(); await tick();
  assert.equal(p.deviceOnly(), false, 'the re-read reached the node');
  assert.equal(n.profile.appPrefs.notes.a, 3, 'the kept Save reached the node');
  assert.equal(told[told.length - 1], '', 'the slow line is put away');
});

test('G3: offline, a thrown read is quiet (the Offline pill) but still re-read on the bounded timer', async () => {
  const n = slowNode({ appPrefs: {}, systemPrompts: { apps: {} } });
  const { p, told, timers } = core(n, () => false);
  n.slow = true; await p.load();
  assert.deepEqual(told, [], 'no line: the Offline pill says it');
  assert.equal(timers.length, 1, 're-read scheduled');
});

test('a 5xx on the settings flush says "not saved yet, trying again", not "not saved"', async () => {
  const n = slowNode({ appPrefs: { notes: { a: 0 } }, systemPrompts: { apps: {} } });
  const { p, told } = core(n);
  await p.load(); p.queue('notes', { a: 0 }, { a: 1 });
  n.putProfile = async () => ({ ok: false, status: 503, error: 'down' });
  const f = await p.flush();
  assert.equal(f.ok, false); assert.equal(p.pending().notes.set.a, 1, 'kept');
  assert.ok(OPF_NOT_YET, 'the wording is one constant');
  assert.match(told[told.length - 1], /not saved yet, trying again/); assert.doesNotMatch(told[told.length - 1], /Settings not saved: /);
});

test('the shell wires install, merge and online into PAOfflinePrefs, and loadProfile no longer reassigns ME after the lane', () => {
  const src = fs.readFileSync(new URL('../web/offline-prefs.js', import.meta.url), 'utf8');
  const inst = src.slice(src.indexOf('const PAOfflinePrefs='));
  assert.match(inst, /install:\(p\)=>\{ ME=p; \}/); assert.match(inst, /merge:\(part\)=>\{ ME=Object\.assign\(ME\|\|\{\},part\); \}/);
  assert.match(inst, /online:\(\)=>!PAOffline\.offline\(\)/);
  const settings = fs.readFileSync(new URL('../web/settings.js', import.meta.url), 'utf8');
  assert.doesNotMatch(settings, /ME=await PAOfflinePrefs\.load\(\)/, 'a reassignment after the lane would undo a write merged meanwhile');
});
