// PAOfflinePrefs review round 5 (web/offline-prefs.js): the four findings B1 to B4, each on the REAL core and, where
// the shell is involved, the REAL shell saveAppSettings or the REAL sheet Save handler (web/settings.js #pSave).
//   B1: the sheet's Save sends only what it changed, laid over the profile read inside the lane (never the form whole);
//   B2: a direct app Save re-checks "device copy only" INSIDE the lane, so a failed read ahead of it never becomes its base;
//   B3: after EVERY ok sheet Save the next base is the submitted body, online or offline;
//   B4: every lane task has one whole-call deadline; past it the request is aborted, the Save is kept on the device,
//       the slow line is said while online, and the lane moves on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadOfflinePrefsCore, memoryStore, loadShellAppSettings } from './helpers-shell-broker.mjs';

const { makeOfflinePrefs, opfAccountDiff, OPF_SLOW } = loadOfflinePrefsCore();
const clone = (v) => JSON.parse(JSON.stringify(v));
const tick = async (n = 30) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// A node that applies a PUT as web.mjs does: a blank name is ignored, the text fields are set when strings, and
// systemPrompts is replaced WHOLE keeping only non-blank strings (the guards matter: a lenient fake would hide B1).
function nodePut(profile, b) {
  if (typeof b.name === 'string' && b.name.trim()) profile.name = b.name.trim();
  for (const k of ['about', 'prefs', 'briefingEmail', 'postcode', 'country']) if (typeof b[k] === 'string') profile[k] = b[k];
  if (b.appPrefs) profile.appPrefs = clone(b.appPrefs);
  if (b.systemPrompts && typeof b.systemPrompts === 'object') {
    const sp = {}; if (typeof b.systemPrompts.global === 'string' && b.systemPrompts.global.trim()) sp.global = b.systemPrompts.global;
    const apps = {}; for (const [k, v] of Object.entries(b.systemPrompts.apps || {})) if (typeof v === 'string' && v.trim()) apps[k] = v;
    if (Object.keys(apps).length) sp.apps = apps; profile.systemPrompts = sp;
  }
}
function node(profile) {
  const n = { profile: clone(profile), up: true, puts: [], getStatus: 200, hangPut: false };
  n.fetchProfile = async () => { if (!n.up) throw new TypeError('Load failed'); return n.getStatus === 200 ? clone(n.profile) : { error: 'boom', status: n.getStatus }; };
  n.putProfile = (b, signal) => { if (!n.up) return Promise.reject(new TypeError('Load failed'));
    if (n.hangPut) return new Promise((_, rej) => { if (signal) signal.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))); });
    n.puts.push(clone(b)); nodePut(n.profile, b); return Promise.resolve({ ok: true }); };
  return n;
}
function make(n, extra = {}) {
  const told = [], timers = [], store = memoryStore();
  const p = makeOfflinePrefs({ remember: store.remember, recall: store.recall, uid: () => 'u1',
    fetchProfile: (s) => n.fetchProfile(s), putProfile: (b, s) => n.putProfile(b, s), told: (t) => told.push(t),
    later: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, online: () => true, ...extra });
  return { p, told, timers };
}
const sheetPut = (n) => async (b, signal) => { try { const w = await n.putProfile(b, signal); return w.ok ? { ok: true, data: { ok: true } } : { ok: false, code: 'refused', text: w.error }; }
  catch { return { ok: false, code: 'network', text: 'offline' }; } };
const PROFILE = { name: 'Owner', about: 'about0', prefs: 'prefs0', appPrefs: { notes: { a: 0 } }, systemPrompts: { global: 'G', apps: { notes: 'Node prompt' } } };
// The sheet as it opens with NO device copy and no node: every field blank (web/settings.js profileBody).
const BLANK = { name: '', about: '', prefs: '', briefingEmail: '', briefingRetainDays: 30, postcode: '', country: '', autoUpdateApps: false, systemPrompts: { apps: {} } };

test('B1: an offline-opened blank sheet, then the re-read timer reaches the node, then Save: only the changed field lands', async () => {
  const n = node(PROFILE); n.up = false;
  const { p, timers } = make(n);
  await p.load(); assert.equal(p.deviceOnly(), true, 'no node: the device copy (none here: blank)');
  n.up = true; timers[0].fn(); await tick();   // the bounded re-read fires while the sheet is open (no busy() given)
  const g = await p.sheetSave(BLANK, { ...BLANK, about: 'typed offline' }, sheetPut(n), 'not kept');
  assert.equal(g.ok, true);
  assert.equal(n.profile.about, 'typed offline', 'the change landed');
  assert.equal(n.profile.prefs, 'prefs0', 'a field the user never touched is not blanked');
  assert.deepEqual(n.profile.systemPrompts, { global: 'G', apps: { notes: 'Node prompt' } }, 'the prompt overrides are not erased');
  assert.equal(n.profile.name, 'Owner');
});

test('B1: the re-read timer does not reload the profile while the shell sheet is open (busy), as paNetChanged does not', async () => {
  const n = node(PROFILE); n.up = false;
  let open = true; const { p, timers } = make(n, { busy: () => open });
  await p.load(); n.up = true; timers[0].fn(); await tick();
  assert.equal(p.deviceOnly(), true, 'skipped while the sheet is open (its close reads the profile)');
  const g = await p.sheetSave(BLANK, { ...BLANK, about: 'typed' }, sheetPut(n), 'not kept');
  assert.equal(g.offline, true, 'kept as a per-field patch'); assert.deepEqual(p.pending()['~account'].set, { about: 'typed' });
  open = false; await p.load();
  assert.equal(n.profile.about, 'typed'); assert.deepEqual(n.profile.systemPrompts.apps, { notes: 'Node prompt' });
});

test('B2: a direct app Save behind a profile read that fails (5xx) is kept on the device, never a whole-map PUT from the copy', async () => {
  const profile = clone(PROFILE); profile.appPrefs.bible = { old: 1 }; let getStatus = 200;
  const respond = async (url, o) => {
    if (o && o.method === 'PUT') { nodePut(profile, JSON.parse(o.body)); return { ok: true, status: 200, json: async () => ({ ok: true }) }; }
    return getStatus === 200 ? { ok: true, status: 200, json: async () => clone(profile) } : { ok: false, status: getStatus, json: async () => ({ error: 'boom' }) };
  };
  const s = loadShellAppSettings({ me: {}, respond });
  await s.offPrefs.load();   // online: the device copy holds bible {old:1}
  profile.appPrefs.bible = { remote: 42 };   // another device, meanwhile
  getStatus = 500;
  const loading = s.offPrefs.load();   // ahead in the lane; its read fails: the device copy is installed
  const saved = s.saveAppSettings('notes', { a: 2 }, undefined, '');   // deviceOnly() was false when it was called
  await loading; const r = await saved;
  assert.equal(r.ok, true); assert.equal(r.offline, true, 'kept on the device: the lane said the profile is only the copy');
  assert.deepEqual(profile.appPrefs.bible, { remote: 42 }, 'the other app was not reverted to the device copy');
  getStatus = 200; await s.offPrefs.load();
  assert.equal(profile.appPrefs.notes.a, 2, 'the kept Save reached the node once it answered');
  assert.deepEqual(profile.appPrefs.bible, { remote: 42 });
});

// The REAL sheet Save handler (web/settings.js #pSave) on fakes, as test/offline-prefs-lane.test.mjs runs it.
function sheet(p, n, base) {
  const settings = fs.readFileSync(new URL('../web/settings.js', import.meta.url), 'utf8');
  const src = settings.slice(settings.indexOf("$('#pSave').onclick="), settings.indexOf('async function loadShelf('));
  const els = {}, $ = (sel) => (els[sel] ||= { value: '', checked: false, disabled: false, close() { this.closed = true; } });
  const api = async (url, o) => { if (!n.up) throw new TypeError('Load failed'); const w = await n.putProfile(JSON.parse(o.body), o.signal);
    return { ok: w.ok, status: w.ok ? 200 : w.status, json: async () => (w.ok ? { ok: true } : { error: w.error }) }; };
  const relayJson = async (pr) => { let r; try { r = await pr; } catch { return { ok: false, code: 'network', text: 'offline' }; }
    return r.ok ? { ok: true, data: await r.json() } : { ok: false, code: 'refused', text: (await r.json()).error }; };
  const st = { base: clone(base), alerts: [] };
  const run = new Function('$', 'api', 'relayJson', 'PAOfflinePrefs', 'PAOffline', 'OFF_TXT_NOT_KEPT', 'CFG_PIN_ONLINE', 'opfAccountDiff', 'PALastApp', 'alert',
    'cfgFields', 'cfgSync', 'cfgMarkClean', 'profileBody', 'st', 'ME',
    `let _cfgSaving=false, _cfgSnap='', _cfgBase=st.base; ${src}; return async()=>{ _cfgBase=st.base; await $('#pSave').onclick({preventDefault(){}}); st.base=_cfgBase; };`);
  const body = () => ({ ...clone(base), name: $('#pName').value });
  const click = run($, api, relayJson, p, { noteNet() {} }, 'not kept', 'pin online', opfAccountDiff, { setOn: () => true }, (t) => st.alerts.push(t),
    () => [$('#pName').value], () => {}, () => {}, body, st, { name: base.name });
  return { type: (v) => { $('#pName').value = v; }, save: click, st, closed: () => !!$('#cfg').closed };
}

test('B3: a Save online, the field edited back while it was on the wire, then offline Save: kept, never "saved" with nothing sent', async () => {
  const n = node({ ...PROFILE, name: 'A' }), { p } = make(n);
  await p.load();
  const sh = sheet(p, n, { name: 'A', systemPrompts: { apps: {} } });
  const put = n.putProfile; let release;
  n.putProfile = (b, s) => new Promise((res) => { release = () => { n.putProfile = put; res(put(b, s)); }; });
  sh.type('B'); const first = sh.save();
  await tick(); assert.ok(release, 'the B Save is on the wire');
  sh.type('A'); release(); await first;   // edited back to A during the save: the sheet stays open, still dirty
  assert.equal(n.profile.name, 'B'); assert.equal(sh.closed(), false);
  n.up = false; await sh.save();   // the network goes; the user saves A
  assert.equal(p.pending()['~account']?.set?.name, 'A', 'A is kept for the node (the base moved to B when B landed)');
  n.up = true; await p.load();
  assert.equal(n.profile.name, 'A', 'the server ends on what the user saved last');
});

test('B4: a profile PUT that hangs is cut by the lane deadline: the app Save is kept, the slow line said, the lane free', async () => {
  const n = node(PROFILE), { p, told, timers } = make(n, { taskMs: 40 });
  await p.load(); n.hangPut = true;
  const t0 = Date.now();
  const w = await p.write({ notes: 'all' }, (signal) => n.putProfile({ appPrefs: { notes: { a: 9 } } }, signal).then(() => ({ ok: true })));
  assert.ok(Date.now() - t0 < 1000, 'answered by the deadline');
  assert.equal(w.ok, false); assert.equal(w.net, true); assert.equal(w.code, 'timeout');
  assert.ok(told.includes(OPF_SLOW), 'the slow-node line is said while online');
  assert.ok(timers.some((x) => x.ms > 0), 'read again on the bounded timer');
  n.hangPut = false;
  const me = await p.load();   // Settings opens: the lane is not held
  assert.equal(me.name, 'Owner');
});

test('B4: the REAL shell app Save behind a hung PUT: its own request is aborted and the Save is kept on the device', async () => {
  const profile = clone(PROFILE); let hang = true, aborted = false;
  const respond = (url, o) => {
    if (o && o.method === 'PUT') {
      if (hang) return new Promise((_, rej) => o.signal && o.signal.addEventListener('abort', () => { aborted = true; rej(new DOMException('aborted', 'AbortError')); }));
      nodePut(profile, JSON.parse(o.body)); return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true }) });
    }
    return Promise.resolve({ ok: true, status: 200, json: async () => clone(profile) });
  };
  const s = loadShellAppSettings({ me: {}, respond, taskMs: 40 });
  await s.offPrefs.load();
  const r = await s.saveAppSettings('notes', { a: 7 }, undefined, '');
  assert.equal(aborted, true, 'the stalled PUT was aborted, not left running to land later');
  assert.equal(r.ok, true); assert.equal(r.offline, true, 'kept on the device');
  assert.deepEqual(s.net, [], 'a timeout does not flip the shell offline');
  hang = false; await s.offPrefs.load();
  assert.equal(profile.appPrefs.notes.a, 7, 'it reaches the node on the next read');
});

test('B4 wiring: the shell passes the lane signal to every profile request (sheet, app Save, read, flush)', () => {
  const settings = fs.readFileSync(new URL('../web/settings.js', import.meta.url), 'utf8');
  assert.match(settings, /sheetSave\(_cfgBase,body,\(b,signal\)=>relayJson\(api\('\/api\/profile',\{method:'PUT',headers:\{[^}]*\},body:JSON\.stringify\(b\),signal\}/);
  const shell = fs.readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  const fn = shell.slice(shell.indexOf('async function saveAppSettings('), shell.indexOf('// The pad prefs (printInk'));
  assert.match(fn, /PAOfflinePrefs\.write\(\{\[slug\]:'all'\},async\(signal\)=>/); assert.match(fn, /body:JSON\.stringify\(n\),signal\}/);
  const opf = fs.readFileSync(new URL('../web/offline-prefs.js', import.meta.url), 'utf8');
  assert.match(opf, /fetchProfile:\(s\)=>opfFetchProfile\(api,s\), putProfile:\(body,s\)=>opfPutProfile\(api,body,s\)/);
  assert.match(opf, /busy:\(\)=>/);
});
