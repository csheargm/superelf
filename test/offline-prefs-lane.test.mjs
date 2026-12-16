// PAOfflinePrefs ONE writer (web/offline-prefs.js, review round 2 findings F2 to F4): every settings write to the node,
// a flush or a direct Save from the app Settings or the shell sheet, goes through one serialized lane; a direct write
// that lands settles the queued parts it carried; a flush sends part by part, so one refused part drops only itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadOfflinePrefsCore, memoryStore, loadShellAppSettings } from './helpers-shell-broker.mjs';

const { makeOfflinePrefs, opfAccountDiff } = loadOfflinePrefsCore();
const WEB = new URL('../web/', import.meta.url);
const clone = (v) => JSON.parse(JSON.stringify(v));

// A node holding a profile. `refuse(body)` → null | {status, error}: the node's answer for that PUT (null = written).
function node(profile) {
  const n = { profile: clone(profile), up: true, puts: [], refuse: () => null };
  n.fetchProfile = async () => { if (!n.up) throw new TypeError('Load failed'); return clone(n.profile); };
  n.putProfile = async (body) => { if (!n.up) throw new TypeError('Load failed'); n.puts.push(clone(body));
    const no = n.refuse(body); if (no) return { ok: false, ...no };
    Object.assign(n.profile, clone(body)); return { ok: true }; };
  return n;
}
function make(n, store = memoryStore()) {
  const told = [], timers = [];
  const p = makeOfflinePrefs({ remember: store.remember, recall: store.recall, uid: () => 'u1', fetchProfile: () => n.fetchProfile(), putProfile: (b) => n.putProfile(b),
    told: (t) => told.push(t), later: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, label: (s) => ({ notes: '日记 Journal' })[s] });
  return { p, store, told, timers };
}
// The sheet's put(body), answering as web/index.html relayJson does.
const sheetPut = (n) => async (b) => { try { const w = await n.putProfile(b); return w.ok ? { ok: true, data: { ok: true } } : { ok: false, code: 'refused', text: w.error }; }
  catch { return { ok: false, code: 'network', text: 'offline' }; } };
const PROFILE = { name: 'Owner', about: 'a', appPrefs: { notes: { a: 0 }, bible: { order: 'zh' } }, systemPrompts: { global: 'g', apps: {} } };

test('F2: a queued sheet value that failed with 503 never overwrites a newer value saved online in the sheet, nor after a reboot', async () => {
  const n = node(PROFILE), store = memoryStore(), { p, timers } = make(n, store);
  await p.load();
  n.up = false; await p.load();   // offline boot: the device copy
  const base = { name: 'Owner', about: 'a', systemPrompts: { global: 'g', apps: {} } };
  const off = await p.sheetSave(base, { ...base, name: 'Offline name' }, sheetPut(n), 'not kept');
  assert.equal(off.offline, true, 'kept on the device');
  n.up = true; n.refuse = () => ({ status: 503, error: 'down' });
  const f = await p.flush();
  assert.equal(f.ok, false); assert.equal(p.pending()['~account'].set.name, 'Offline name', 'kept for a retry');
  assert.equal(timers.length, 1, 'the retry timer is armed');
  n.refuse = () => null;
  // The user saves a newer name in the shell sheet, node reachable.
  const on = await p.sheetSave({ ...base, name: 'Offline name' }, { ...base, name: 'Newer name' }, sheetPut(n), 'not kept');
  assert.equal(on.ok, true); assert.equal(on.offline, undefined, 'written straight to the node');
  assert.equal(n.profile.name, 'Newer name');
  assert.equal(p.pending()['~account'], undefined, 'the direct write settled the older queued value');
  timers[0].fn(); await new Promise((r) => setTimeout(r, 0)); await p.flush();
  assert.equal(n.profile.name, 'Newer name', 'the retry timer did not put the older value back');
  await make(n, store).p.load();   // a reboot on the same device
  assert.equal(n.profile.name, 'Newer name', 'nothing older survived the reboot');
});

// The REAL shell sheet Save handler (web/settings.js #pSave) on fakes: a $() of plain objects and the sheet's own helpers.
function sheet(p, n, base) {
  const settings = fs.readFileSync(new URL('settings.js', WEB), 'utf8');
  const src = settings.slice(settings.indexOf("$('#pSave').onclick="), settings.indexOf('async function loadShelf('));
  const els = {}, $ = (sel) => (els[sel] ||= { value: '', checked: false, disabled: false, close() { this.closed = true; } });
  const api = async (url, o) => { if (!n.up) throw new TypeError('Load failed'); const w = await n.putProfile(JSON.parse(o.body));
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
  return { type: (v) => { $('#pName').value = v; }, save: click, st };
}

test('F2 through the real sheet Save handler: the 503-retried older name never lands after the newer one', async () => {
  const n = node(PROFILE), { p, timers } = make(n);
  await p.load();
  const base = { name: 'Owner', about: 'a', systemPrompts: { global: 'g', apps: {} } };
  n.up = false; await p.load();
  const sh = sheet(p, n, base);
  sh.type('Offline name'); await sh.save();
  assert.equal(p.pending()['~account'].set.name, 'Offline name', 'kept offline');
  n.up = true; n.refuse = () => ({ status: 503, error: 'down' });
  await p.load();   // the node is back (paNetChanged → loadProfile): its flush gets a 503
  assert.equal(p.deviceOnly(), false); assert.equal(timers.length, 1, 'retry armed');
  n.refuse = () => null;
  sh.type('Newer name'); await sh.save();
  assert.equal(n.profile.name, 'Newer name', 'the online Save wrote it');
  timers[0].fn(); await new Promise((r) => setTimeout(r, 0)); await p.flush();
  assert.equal(n.profile.name, 'Newer name', 'the retry did not write "Offline name" back');
  assert.deepEqual(sh.st.alerts, [], 'no alert');
});

test('F2/F3 wiring: every shell write of the profile settings goes through the one lane (no direct PUT beside it)', () => {
  const settings = fs.readFileSync(new URL('settings.js', WEB), 'utf8');
  const save = settings.slice(settings.indexOf("$('#pSave').onclick="), settings.indexOf('async function loadShelf('));
  assert.ok(save.length > 100, 'the sheet Save handler was found');
  for (const line of save.split('\n').filter((l) => l.includes("api('/api/profile'"))) assert.match(line, /PAOfflinePrefs\.sheetSave\(/, 'the sheet PUT runs inside sheetSave: ' + line.trim());
  const shell = fs.readFileSync(new URL('index.html', WEB), 'utf8');
  const fn = shell.slice(shell.indexOf('async function saveAppSettings('), shell.indexOf('// The pad prefs (printInk'));
  const put = fn.indexOf("api('/api/profile'"), lane = fn.indexOf('PAOfflinePrefs.write(');
  assert.ok(put > 0, 'saveAppSettings still writes the profile');
  assert.ok(lane > 0 && lane < put, 'saveAppSettings writes inside PAOfflinePrefs.write');
});

test('F3: a direct app Save waits for a flush whose reply is held, so the newer value lands last', async () => {
  let up = false, hold = null, putsLanded = [];
  const profile = clone(PROFILE);
  const respond = async (url, o) => { if (!up) throw new TypeError('Load failed');
    if (o && o.method === 'PUT') { const body = JSON.parse(o.body);
      const land = () => { Object.assign(profile, body); putsLanded.push(body.appPrefs.notes.a); return { ok: true, status: 200, json: async () => ({ ok: true }) }; };
      if (!hold) { let release; const held = new Promise((r) => { release = r; }); hold = () => release(land()); return held; }
      return land(); }
    return { ok: true, status: 200, json: async () => clone(profile) }; };
  const s = loadShellAppSettings({ me: clone(profile), respond });
  assert.equal((await s.saveAppSettings('notes', { a: 1 }, undefined, '')).offline, true, 'a=1 kept on the device');
  up = true;
  const flushing = s.offPrefs.flush();                     // its PUT (a=1) reaches the node and the reply is held
  for (let i = 0; i < 20 && !hold; i++) await new Promise((r) => setImmediate(r));
  assert.ok(hold, 'the flush PUT is on the wire');
  const direct = s.saveAppSettings('notes', { a: 2 }, undefined, '');   // the user saves a newer value meanwhile
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  assert.deepEqual(putsLanded, [], 'the direct Save did not overtake the flush on the wire');
  hold(); await flushing; assert.equal((await direct).ok, true);
  assert.deepEqual(putsLanded, [1, 2], 'older first, newer last');
  assert.equal(profile.appPrefs.notes.a, 2, 'the newer value wins on the node');
  assert.deepEqual(s.offPrefs.pending(), {}, 'nothing left to send');
});

test('F4: a valid app pref and an invalid sheet field queued offline: only the refused part is dropped, and the line names it', async () => {
  const n = node(PROFILE), { p, told } = make(n);
  await p.load(); n.up = false; await p.load();
  assert.equal(p.queue('notes', { a: 0 }, { a: 5 }), true);
  assert.equal(p.keepAccount(opfAccountDiff({ briefingEmail: '' }, { briefingEmail: 'not-an-email' })), true);
  n.up = true; n.refuse = (b) => ('briefingEmail' in b ? { status: 400, error: 'invalid briefing email' } : null);
  const f = await p.flush();
  assert.equal(f.ok, false); assert.equal(f.dropped, true);
  assert.equal(n.profile.appPrefs.notes.a, 5, 'the valid Journal pref was written');
  assert.equal(n.profile.briefingEmail, undefined, 'the refused field was not');
  assert.deepEqual(p.pending(), {}, 'the refused part is dropped (it would be refused again)');
  assert.equal(told.length, 1);
  assert.equal(told[0], '设置未保存 · Settings not saved: 账户设置 · account settings: invalid briefing email', 'the user sees which setting was not saved');
});

test('F4: a 409 is tried again, never dropped; a 5xx on one part keeps it and the parts after it', async () => {
  const n = node(PROFILE), { p, told, timers } = make(n);
  await p.load(); n.up = false; await p.load();
  p.queue('notes', { a: 0 }, { a: 7 }); p.queue('bible', { order: 'zh' }, { order: 'en' });
  n.up = true; n.refuse = () => ({ status: 409, error: 'changed meanwhile' });
  const f = await p.flush();
  assert.equal(f.ok, false); assert.equal(f.dropped, undefined);
  assert.deepEqual(Object.keys(p.pending()).sort(), ['bible', 'notes'], 'both kept');
  assert.match(told[0], /日记 Journal: changed meanwhile$/, 'the app is named by its title');
  assert.equal(timers.length, 1, 'tried again on the timer');
  n.refuse = () => null; timers[0].fn(); await new Promise((r) => setTimeout(r, 0)); await p.flush();
  assert.equal(n.profile.appPrefs.notes.a, 7); assert.equal(n.profile.appPrefs.bible.order, 'en'); assert.deepEqual(p.pending(), {});
});

test('a Save queued while a flush is on the wire is sent right after it (no wait for the next reach)', async () => {
  const n = node(PROFILE), { p, timers } = make(n);
  await p.load(); n.up = false; p.queue('notes', {}, { a: 1 }); n.up = true;
  const put = n.putProfile; let release; n.putProfile = (b) => new Promise((r) => { release = () => r(put(b)); });
  const f = p.flush(); for (let i = 0; i < 20 && !release; i++) await new Promise((r) => setImmediate(r));
  p.queue('notes', { a: 1 }, { a: 2 });
  release(); assert.equal((await f).ok, true);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(timers.length, 1); assert.equal(timers[0].ms, 0, 'one more flush at once');
  n.putProfile = put; timers[0].fn(); await new Promise((r) => setTimeout(r, 0)); await p.flush();
  assert.equal(n.profile.appPrefs.notes.a, 2); assert.deepEqual(p.pending(), {});
});

test('round 4: after a network fallback the next base is the SUBMITTED body, so edits typed while it was on the wire are kept', async () => {
  const n = node(PROFILE), { p } = make(n);
  await p.load(); assert.equal(p.deviceOnly(), false);
  const base = { name: 'Owner', about: 'a', systemPrompts: { global: 'g', apps: {} } };
  const sh = sheet(p, n, base);
  let fail; const gate = new Promise((r) => { fail = r; });
  n.putProfile = async () => { await gate; throw new TypeError('Load failed'); };   // the PUT hangs, then the network drops
  sh.type('A'); const saving = sh.save();
  await new Promise((r) => setImmediate(r));
  sh.type('B');   // typed while the failing PUT was pending
  fail(); await saving;
  assert.equal(sh.st.base.name, 'A', 'the base is what was submitted, not the live field');
  assert.equal(p.pending()['~account'].set.name, 'A');
  n.up = false; await sh.save();   // the next Save, still no node
  assert.equal(p.pending()['~account'].set.name, 'B', 'the edit typed meanwhile is kept, not diffed against itself');
});
