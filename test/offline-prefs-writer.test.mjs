// PAOfflinePrefs, review round 3 (web/offline-prefs.js): the ONE settings writer keeps the device copy in step with what
// landed (B1), checks the sheet's fields on the device as the node does and drops only the refused setting (B2), says a
// refusal whatever stopped the flush (B3), reads the profile inside the lane (B4), and never installs a refused profile
// read as the profile (B5). The real core on a memory store and a fake node; the field rules against the REAL web.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadOfflinePrefsCore, memoryStore, loadShellAppSettings, SHELL, OFFLINE_CORE } from './helpers-shell-broker.mjs';
import { between } from './helpers-app.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, api } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';

const core = loadOfflinePrefsCore();
const { makeOfflinePrefs, opfAccountDiff } = core;
const clone = (v) => JSON.parse(JSON.stringify(v));
const tick = async (n = 20) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

// A node holding a profile. `refuse(body)` → null | {status, error}; `cut(body)` → true: the PUT meets no network.
function node(profile) {
  const n = { profile: clone(profile), up: true, puts: [], refuse: () => null, cut: () => false };
  n.fetchProfile = async () => { if (!n.up) throw new TypeError('Load failed'); return clone(n.profile); };
  n.putProfile = async (body) => { if (!n.up || n.cut(body)) throw new TypeError('Load failed'); n.puts.push(clone(body));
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
const sheetPut = (n) => async (b) => { try { const w = await n.putProfile(b); return w.ok ? { ok: true, data: { ok: true } } : { ok: false, code: 'refused', text: w.error }; }
  catch { return { ok: false, code: 'network', text: 'offline' }; } };
const PROFILE = { name: 'Name0', about: 'about0', briefingEmail: '', appPrefs: { notes: { a: 0 }, bible: { order: 'zh' } }, systemPrompts: { global: 'g', apps: {} } };
const BASE = { name: 'Name0', about: 'about0', briefingEmail: '', postcode: '', systemPrompts: { global: 'g', apps: {} } };
// The node's refusals of the account fields, as web.mjs gives them (the parity test below pins these against it).
const nodeRules = (b) => (typeof b.briefingEmail === 'string' && b.briefingEmail && !b.briefingEmail.includes('@') ? { status: 400, error: 'Invalid email address · 邮箱格式无效' } : null);

test('B1: a direct write that lands goes into the device copy, so an offline relaunch opens on it (sheet and app Save)', async () => {
  const n = node(PROFILE), store = memoryStore(), { p } = make(n, store);
  await p.load();
  const g = await p.sheetSave(BASE, { ...BASE, name: 'Name-online', password: 'secret12' }, sheetPut(n), 'not kept');
  assert.equal(g.ok, true); assert.equal(n.profile.name, 'Name-online', 'CONTROL: the node has it');
  n.up = false;
  const off = await make(n, store).p.load();   // the network goes off; the app is relaunched
  assert.equal(off.name, 'Name-online', 'the sheet opens on the value saved online, not the older one');
  assert.equal('password' in off, false, 'a password is never kept on the device');
  // The app's own Settings (web/index.html saveAppSettings) on the same rule.
  let up = true; const prof = clone(PROFILE);
  const respond = async (url, o) => { if (!up) throw new TypeError('Load failed');
    if (o && o.method === 'PUT') { Object.assign(prof, JSON.parse(o.body)); return { ok: true, status: 200, json: async () => ({ ok: true }) }; }
    return { ok: true, status: 200, json: async () => clone(prof) }; };
  const s = loadShellAppSettings({ me: clone(prof), respond });
  await s.offPrefs.load();
  assert.equal((await s.saveAppSettings('notes', { a: 2 }, 'be brief', '')).ok, true); assert.equal(prof.appPrefs.notes.a, 2);
  up = false;
  const again = await s.offPrefs.load();
  assert.equal(again.appPrefs.notes.a, 2, 'the app runs offline on the pref saved online'); assert.equal(again.systemPrompts.apps.notes, 'be brief');
  assert.deepEqual(again.appPrefs.bible, { order: 'zh' }, 'the other app as it was');
});

test('B2: an offline sheet Save with a field the node would refuse is refused at once (sheet stays open), nothing kept', async () => {
  const n = node(PROFILE), { p } = make(n);
  await p.load(); n.up = false; await p.load();
  const g = await p.sheetSave(BASE, { ...BASE, about: 'about-offline', briefingEmail: 'not-an-email' }, sheetPut(n), 'not kept');
  assert.equal(g.ok, false, 'not "saved"'); assert.equal(g.text, 'Invalid email address · 邮箱格式无效', 'the node\'s own words');
  assert.deepEqual(p.pending(), {}, 'nothing kept: the user fixes it in the open sheet');
  // A network failure online falls back to the device on the same check.
  n.up = true; await p.load(); n.up = false;
  const h = await p.sheetSave(BASE, { ...BASE, postcode: '!!' }, sheetPut(n), 'not kept');
  assert.equal(h.ok, false); assert.match(h.text, /Invalid postcode/); assert.equal(h.net, 'network');
  const ok = await p.sheetSave(BASE, { ...BASE, about: 'about-offline' }, sheetPut(n), 'not kept');
  assert.equal(ok.offline, true, 'a valid Save is kept');
});

test('B2: one refused account field drops only itself; the valid account change queued with it still lands', async () => {
  const n = node(PROFILE), { p, told } = make(n);
  await p.load(); n.up = false; await p.load();
  assert.equal(p.keepAccount(opfAccountDiff(BASE, { ...BASE, name: 'B' })), true);
  assert.equal(p.queueAccount({ briefingEmail: 'junk' }), true);   // a value queued before the device check (an older build)
  n.up = true; n.refuse = nodeRules;
  const f = await p.flush();
  assert.equal(n.profile.name, 'B', 'the valid name change reached the node');
  assert.equal(n.profile.briefingEmail, '', 'the refused field did not');
  assert.deepEqual(p.pending(), {}, 'the refused field is dropped (it would be refused again)');
  assert.equal(f.dropped, true);
  assert.deepEqual(told, ['设置未保存 · Settings not saved: 账户设置 · account settings: Invalid email address · 邮箱格式无效']);
});

test('B2: a dropped setting is said on the state line WITHOUT "tap to retry" (a tap would never send it again)', () => {
  const SW_BLOCK = between(SHELL, '/* ══ PA_SW_CLIENT_BEGIN', 'PA_SW_CLIENT_END ══ */');
  // eslint-disable-next-line no-new-func
  const { offLineText, OFF_TXT_RETRY } = new Function(`${SW_BLOCK.slice(0, SW_BLOCK.indexOf('const PASW=makeSwClient('))}\n${OFFLINE_CORE}\nreturn { offLineText, OFF_TXT_RETRY };`)();
  const said = '设置未保存 · Settings not saved: 账户设置 · account settings: Invalid email address · 邮箱格式无效';
  assert.equal(offLineText({ net: 'online', pending: 0, told: said }, true), said);
  assert.ok(!offLineText({ net: 'online', pending: 0, told: said }, true).includes(OFF_TXT_RETRY));
  const shell = SHELL.slice(SHELL.indexOf('const PAOfflinePrefs=makeOfflinePrefs({'));
  assert.match(shell.slice(0, 400), /told:\(t\)=>PAOffline\.syncState\(\{told:t\}\)/, 'the settings writer says it on that line, not as a sync failure');
});

test('B3: a refusal is said even when a later part then meets no network', async () => {
  const n = node(PROFILE), { p, told, timers } = make(n);
  await p.load(); n.up = false; await p.load();
  p.queueAccount({ briefingEmail: 'junk' }); p.queue('notes', { a: 0 }, { a: 9 });
  n.up = true; n.refuse = nodeRules; n.cut = (b) => !!b.appPrefs;   // the account part is refused, then the link drops
  const f = await p.flush();
  assert.equal(f.ok, false); assert.equal(f.net, true);
  assert.equal(told.length, 1, 'the refusal is said'); assert.match(told[0], /account settings: Invalid email/);
  assert.deepEqual(Object.keys(p.pending()), ['notes'], 'the unsent part waits'); assert.equal(timers.length, 1, 'and is tried again');
});

test('B4: a profile read during a direct write waits for it, so a flush never puts an older value back', async () => {
  let up = false, release = null; const prof = clone(PROFILE);
  const respond = async (url, o) => { if (!up) throw new TypeError('Load failed');
    if (o && o.method === 'PUT') { const body = JSON.parse(o.body); const land = () => { Object.assign(prof, body); return { ok: true, status: 200, json: async () => ({ ok: true }) }; };
      if (body.appPrefs && body.appPrefs.bible && body.appPrefs.bible.order === 'en' && !release) return new Promise((r) => { release = () => r(land()); });
      return land(); }
    return { ok: true, status: 200, json: async () => clone(prof) }; };
  const s = loadShellAppSettings({ me: clone(prof), respond });
  assert.equal((await s.saveAppSettings('notes', { a: 1 }, undefined, '')).offline, true, 'a Journal pref waits on the device');
  up = true;
  const direct = s.saveAppSettings('bible', { order: 'en' }, undefined, '');   // the Bible Save: its PUT is on the wire
  await tick(); assert.ok(release, 'CONTROL: the Bible PUT is held');
  const opened = s.offPrefs.load();   // Settings opened meanwhile: the profile read and the flush of the Journal pref
  await tick(); release();
  assert.equal((await direct).ok, true); await opened;
  assert.equal(prof.appPrefs.bible.order, 'en', 'the Bible Save is not undone by the flush');
  assert.equal(prof.appPrefs.notes.a, 1, 'the Journal pref reached the node');
});

test('B5: a refused profile read keeps the last valid profile; an app Save then never erases the other apps', async () => {
  let mode = 'ok'; const prof = clone(PROFILE); prof.systemPrompts.apps = { bible: 'study aid' };
  const respond = async (url, o) => {
    if (o && o.method === 'PUT') { Object.assign(prof, JSON.parse(o.body)); return { ok: true, status: 200, json: async () => ({ ok: true }) }; }
    if (mode === '503') return { ok: false, status: 503, json: async () => ({ error: 'node busy' }) };
    return { ok: true, status: 200, json: async () => clone(prof) }; };
  const me = {}, s = loadShellAppSettings({ me, respond });
  Object.assign(me, await s.offPrefs.load());   // a good boot: the device copy
  mode = '503';
  const second = await s.offPrefs.load();       // the next boot: the node refuses the read
  for (const k of Object.keys(me)) delete me[k]; Object.assign(me, second);
  assert.deepEqual(me.appPrefs, PROFILE.appPrefs, 'the last valid profile, never {error}');
  assert.equal(s.offPrefs.deviceOnly(), true, 'whole-map writes wait for a valid read');
  const r = await s.saveAppSettings('notes', { a: 3 }, undefined, '');
  assert.equal(r.ok, true);
  assert.deepEqual(prof.appPrefs.bible, { order: 'zh' }, 'the Bible prefs are not erased'); assert.equal(prof.systemPrompts.apps.bible, 'study aid', 'nor its prompt');
  mode = 'ok'; await s.offPrefs.load();   // the retry: a valid read, the Journal pref sent over it
  assert.equal(prof.appPrefs.notes.a, 3); assert.deepEqual(prof.appPrefs.bible, { order: 'zh' }); assert.equal(prof.systemPrompts.apps.bible, 'study aid');
});

test('B5: the refused read is said, and read again on a timer', async () => {
  const n = node(PROFILE), { p, told, timers } = make(n);
  await p.load(); n.fetchProfile = async () => ({ error: 'node busy', status: 503 });
  const me = await p.load();
  assert.equal(me.name, 'Name0'); assert.equal(told.length, 1); assert.match(told[0], /node busy/);
  assert.equal(timers.length, 1, 'a retry is armed');
  n.fetchProfile = async () => clone(n.profile); timers[0].fn(); await tick();
  assert.equal(p.deviceOnly(), false, 'a valid read ends the device-only state'); assert.equal(told.at(-1), '', 'and clears the line');
});

// The device's field checks against the REAL node (web.mjs PUT /api/profile): the same accept or refuse, the same words.
test('B2 parity: the device field checks accept and refuse exactly as web.mjs does', { timeout: 60000 }, async () => {
  const port = await freePort(), root = mkWebRoot({ port }); const web = startWeb(root);
  try {
    await waitReady(port);
    const rows = [['briefingEmail', 'a@b.co'], ['briefingEmail', 'not-an-email'], ['briefingEmail', ''], ['briefingEmail', ' x@y.z '], ['briefingEmail', 'a@b'],
      ['postcode', '94040'], ['postcode', 'SW1A 1AA'], ['postcode', '!!'], ['postcode', 'ab'], ['postcode', ''], ['postcode', '1234567890123'],
      ['country', 'us'], ['country', 'USA'], ['country', ''], ['country', '1x'],
      ['briefingRetainDays', 30], ['briefingRetainDays', 0], ['briefingRetainDays', 3650], ['briefingRetainDays', 3651], ['briefingRetainDays', 1.5]];
    const st = memoryStore(), p = makeOfflinePrefs({ remember: st.remember, recall: st.recall, uid: () => 'u1' });
    for (const [k, v] of rows) {
      const r = await api(port, '/api/profile', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ [k]: v }) });
      const nodeSays = r.ok ? '' : (await r.json()).error;
      p.restore();   // device-only: sheetSave checks on the device and keeps nothing it would refuse
      const g = await p.sheetSave({}, { [k]: v }, null, 'not kept');
      assert.equal(g.ok ? '' : g.text, nodeSays, `${k}=${JSON.stringify(v)}`);
    }
  } finally { await stopWeb(web); rmTemp(root); }
});
