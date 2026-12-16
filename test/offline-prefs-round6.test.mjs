// PAOfflinePrefs review round 6 (web/offline-prefs.js): the two open findings, on the REAL core and, where the shell is
// involved, the REAL sheet Save handler (web/settings.js #pSave) and the REAL shell saveAppSettings.
//   R1: a timeout NEVER flips the shell offline, on any path: the cause is kept and the slow-node line is said;
//   R2: a part the node refused is said, named, on every return path, the lane deadline included;
//   and: after OPF_RETRY_MAX failed re-reads, a new user Save resets the tries and arms the re-read again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadOfflinePrefsCore, memoryStore, loadShellAppSettings } from './helpers-shell-broker.mjs';

const { makeOfflinePrefs, opfAccountDiff, OPF_SLOW, OPF_RETRY_MS } = loadOfflinePrefsCore();
const clone = (v) => JSON.parse(JSON.stringify(v));
const tick = async (n = 30) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
// The read limit's own error, as web/cache-first.js throws it (code CF_TIMEOUT_CODE).
const cfSrc = fs.readFileSync(new URL('../web/cache-first.js', import.meta.url), 'utf8');
const CF_TIMEOUT_CODE = /const CF_TIMEOUT_CODE='([^']+)'/.exec(cfSrc)[1];
const readTimeout = () => Object.assign(new Error('读取超时 · Read timed out (10000 ms)'), { code: CF_TIMEOUT_CODE });

// A node with the guards that matter here: GET may time out (the cache-first limit), PUT may be refused (400) for one
// app's prefs, or hang until the lane deadline aborts it.
function node(profile) {
  const n = { profile: clone(profile), up: true, getTimeout: false, refuse: null, hangPut: false, puts: [] };
  n.fetchProfile = async () => { if (!n.up) throw new TypeError('Load failed'); if (n.getTimeout) throw readTimeout(); return clone(n.profile); };
  n.putProfile = (b, signal) => {
    if (!n.up) return Promise.reject(new TypeError('Load failed'));
    if (n.refuse && b.appPrefs && b.appPrefs[n.refuse] && Object.keys(b.appPrefs[n.refuse]).includes('bad')) return Promise.resolve({ ok: false, status: 400, error: 'bad value' });
    if (n.hangPut) return new Promise((_, rej) => signal && signal.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))));
    n.puts.push(clone(b)); Object.assign(n.profile, clone(b)); return Promise.resolve({ ok: true });
  };
  return n;
}
function make(n, extra = {}) {
  const told = [], timers = [], store = memoryStore();
  const p = makeOfflinePrefs({ remember: store.remember, recall: store.recall, uid: () => 'u1',
    fetchProfile: (s) => n.fetchProfile(s), putProfile: (b, s) => n.putProfile(b, s), told: (t) => told.push(t),
    label: (slug) => ({ journal: 'Journal', bible: 'Bible' }[slug]),
    later: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, online: () => true, ...extra });
  return { p, told, timers };
}
// The REAL sheet Save handler (web/settings.js #pSave), with a recording PAOffline.noteNet.
function sheet(p, n, base) {
  const settings = fs.readFileSync(new URL('../web/settings.js', import.meta.url), 'utf8');
  const src = settings.slice(settings.indexOf("$('#pSave').onclick="), settings.indexOf('async function loadShelf('));
  const els = {}, $ = (sel) => (els[sel] ||= { value: '', checked: false, disabled: false, close() { this.closed = true; } });
  const api = async (url, o) => { const w = await n.putProfile(JSON.parse(o.body), o.signal);
    return { ok: w.ok, status: w.ok ? 200 : w.status, json: async () => (w.ok ? { ok: true } : { error: w.error }) }; };
  const relayJson = async (pr) => { let r; try { r = await pr; } catch { return { ok: false, code: 'network', text: 'offline' }; }
    return r.ok ? { ok: true, data: await r.json() } : { ok: false, code: 'refused', text: (await r.json()).error }; };
  const st = { base: clone(base), alerts: [], net: [] };
  const run = new Function('$', 'api', 'relayJson', 'PAOfflinePrefs', 'PAOffline', 'OFF_TXT_NOT_KEPT', 'CFG_PIN_ONLINE', 'opfAccountDiff', 'PALastApp', 'alert',
    'cfgFields', 'cfgSync', 'cfgMarkClean', 'profileBody', 'st', 'ME',
    `let _cfgSaving=false, _cfgSnap='', _cfgBase=st.base; ${src}; return async()=>{ _cfgBase=st.base; await $('#pSave').onclick({preventDefault(){}}); st.base=_cfgBase; };`);
  const body = () => ({ ...clone(base), about: $('#pAbout').value });
  const click = run($, api, relayJson, p, { noteNet: (ok) => st.net.push(ok), offline: () => false }, 'not kept', 'pin online', opfAccountDiff,
    { setOn: () => true }, (t) => st.alerts.push(t), () => [$('#pAbout').value], () => {}, () => {}, body, st, { name: base.name });
  return { type: (v) => { $('#pAbout').value = v; }, save: click, st };
}
const PROFILE = { name: 'Owner', about: 'about0', appPrefs: { journal: { a: 0 }, bible: { b: 0 } }, systemPrompts: { apps: {} } };

test('R1: the cache-first code the core keeps is the one web/cache-first.js throws (one value, R3)', () => {
  const opf = fs.readFileSync(new URL('../web/offline-prefs.js', import.meta.url), 'utf8');
  assert.equal(/OPF_TIMEOUT='([^']+)'/.exec(opf)?.[1], CF_TIMEOUT_CODE);
});

test('R1: a sheet Save whose in-lane profile read times out: kept, the slow line said, never noteNet(false)', async () => {
  const n = node(PROFILE), { p, told, timers } = make(n);
  await p.load();
  const sh = sheet(p, n, { name: 'Owner', about: 'about0', systemPrompts: { apps: {} } });
  n.getTimeout = true; sh.type('typed while slow'); await sh.save();
  assert.deepEqual(sh.st.net, [], 'a timeout never flips the shell Offline');
  assert.deepEqual(sh.st.alerts, [], 'no alert: the Save is kept');
  assert.equal(p.pending()['~account']?.set?.about, 'typed while slow', 'kept on the device');
  assert.ok(told.includes(OPF_SLOW), 'the slow-node line is said');
  assert.ok(timers.some((x) => x.ms === OPF_RETRY_MS), 'read again on the bounded timer');
  n.getTimeout = false; timers[timers.length - 1].fn(); await tick();
  assert.equal(n.profile.about, 'typed while slow', 'it reaches the node when the read answers');
});

test('R1: the core answers a timed-out sheet read as net "timeout", a thrown network read as net "network"', async () => {
  const n = node(PROFILE), { p } = make(n);
  await p.load();
  const put = async (b, s) => { const w = await n.putProfile(b, s); return w.ok ? { ok: true } : { ok: false, code: 'refused', text: w.error }; };
  n.getTimeout = true;
  const g = await p.sheetSave({ about: 'about0' }, { about: 'x' }, put, 'not kept');
  assert.equal(g.ok, true); assert.equal(g.offline, true); assert.equal(g.net, 'timeout');
  n.getTimeout = false; n.up = false;
  const h = await p.sheetSave({ about: 'about0' }, { about: 'y' }, put, 'not kept');
  assert.equal(h.net, 'network', 'a real network failure keeps its own cause');
});

test('R1: a timed-out read in the flush says the slow line and keeps the patches', async () => {
  const n = node(PROFILE), { p, told } = make(n);
  await p.load(); n.up = false; p.queue('journal', { a: 0 }, { a: 5 }); n.up = true;
  n.getTimeout = true; const f = await p.flush();
  assert.equal(f.ok, false); assert.equal(f.code, 'timeout');
  assert.ok(told.includes(OPF_SLOW)); assert.equal(p.pending().journal.set.a, 5);
});

test('R1: the REAL shell app Save: a timed-out request keeps its cause and never flips the shell offline', async () => {
  const respond = (url, o) => (o && o.method === 'PUT'
    ? Promise.reject(readTimeout())
    : Promise.resolve({ ok: true, status: 200, json: async () => clone(PROFILE) }));
  const s = loadShellAppSettings({ me: {}, respond });
  await s.offPrefs.load();
  const r = await s.saveAppSettings('journal', { a: 7 }, undefined, '');
  assert.equal(r.ok, true); assert.equal(r.offline, true, 'kept on the device');
  assert.deepEqual(s.net, [], 'noteNet(false) is never called for a timeout');
});

test('R2: a part the node refused, then a PUT that hangs past the lane deadline: the refusal is said and named', async () => {
  const n = node(PROFILE), { p, told } = make(n, { taskMs: 60 });
  await p.load(); n.up = false;
  p.queue('journal', { a: 0 }, { a: 0, bad: 1 }); p.queue('bible', { b: 0 }, { b: 2 });
  n.up = true; n.refuse = 'journal';
  const put = n.putProfile; n.putProfile = (b, s) => { if (b.appPrefs && b.appPrefs.bible && b.appPrefs.bible.b === 2) n.hangPut = true; return put(b, s); };
  const f = await p.flush();
  assert.equal(f.ok, false); assert.equal(f.dropped, true, 'the refusal is carried on the late path');
  const said = told.join('\n');
  assert.match(said, /Settings not saved: Journal: bad value/, 'the refused setting is said, with the app named');
  assert.equal(p.pending().journal, undefined, 'the refused part is retired');
  assert.equal(p.pending().bible.set.b, 2, 'the hung part is kept for the next try');
});

test('after OPF_RETRY_MAX failed re-reads, a new user Save resets the tries and arms the re-read again', async () => {
  const n = node(PROFILE), { p, timers } = make(n);
  n.getTimeout = true; await p.load();
  for (let i = 0; i < 20 && timers.length; i++) { const t = timers.shift(); t.fn(); await tick(); }
  assert.equal(timers.length, 0, 'the bounded tries are used up');
  assert.equal(p.queue('journal', { a: 0 }, { a: 9 }), true);
  assert.equal(timers.length, 1, 'the Save armed the re-read again');
  n.getTimeout = false; timers[0].fn(); await tick();
  assert.equal(n.profile.appPrefs.journal.a, 9, 'the Save reaches the node');
});
