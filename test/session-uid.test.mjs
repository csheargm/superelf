// 会话与账号同时记住 · A session and its account are remembered together (security review 2026-12-20, branch
// fix/bible-open-from-device). The device remembers WHICH account its session is for (pa_uid, web/sw-client.js
// SW_UID_KEY); the early open (web/boot-first.js) and the Bible's place on the cf-flags answer (bibleWho, web/index.html)
// read it BEFORE the boot's ping answers. doAuth and doSetup used to set the token at once but pa_uid only when the next
// ping answered, so a reload in between (account B's token, account A's uid) handed A's {book, chapter, at} to the Bible
// frame, opened A's last app early, and offline signed B's session in as A. The rule pinned here:
//  · EVERY place that sets the session sets pa_uid in the same step (the shell's startSession; the demo boot's start());
//    another account's app list (pa_apps) goes with the old uid, since the early open and an offline boot read it;
//  · sign-out removes the device place (pa_bible_place) beside the other device keys, so the FIRST open after a sign-out
//    falls back to reading.json, even for the same account;
//  · an expired session followed by the same account's sign-in keeps that account's place (it is keyed by uid).
// RUN, not stubbed: doAuth, doSetup, startSession, logout, ping and the Bible-place lines are sliced from the shell as
// served (lib/shellhtml.mjs readShell) and run with the REAL sw-client; the demo boot script runs as injected. Only the
// node's answers, the DOM and storage are fakes. The browser flow is test/bible-open-device-e2e.test.mjs (account switch).
// R11: searched "startSession", "signedInAs", "sessionStarted", "UID_KEY", "APPS_KEY" in web/, lib/, test/: none existed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SHELL, SW_CORE } from './helpers-shell-broker.mjs';
import { ROOT } from './helpers-app.mjs';
import { injectDemoBoot, SB_KEY } from '../lib/demo-boot.mjs';

const cut = (a, b) => { const i = SHELL.indexOf(a), j = SHELL.indexOf(b, i); assert.ok(i > 0 && j > i, `the shell still has ${a} … ${b}`); return SHELL.slice(i, j); };
const line = (re, what) => { const m = re.exec(SHELL); assert.ok(m, `the shell's ${what} is findable`); return m[0]; };
const AUTH = cut('async function doAuth(){', 'async function ensureToken(){');   // doAuth, doSetup and (fixed) startSession
const PING = line(/^async function ping\(signal\)[^\n]*\n[^\n]*\n[^\n]*$/m, 'ping()');
const LOGOUT = line(/^async function logout\(\)[^\n]*$/m, 'logout()');
const PLACE = line(/^const bibleWho=[^\n]*\n[^\n]*\nconst BIBLE_SLUG=[^\n]*\nconst bibleOwnPlace=[^\n]*$/m, 'Bible place lines');

function storage() {
  const m = new Map();
  return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}
// One page load of the shell on a device (`ls`): T from the stored session, UID unknown until a ping, as at boot.
// `node` answers /api/login, /api/setup and /api/ping by path.
function boot(ls, node = {}) {
  const els = {}, $ = (s) => els[s] || (els[s] = { value: '', textContent: '', style: {} });
  const fetch = async (p) => node[p];
  const relayJson = async (p) => ({ ok: true, data: await p });
  const api = async (p) => ({ status: (node[p] || {}).status || 200, json: async () => node[p] });
  const deps = { $, fetch, relayJson, api, window: { caches: null }, localStorage: ls, PABootFirst: { closed: () => false },
    PAOffline: { noteNet: () => {} }, setHeaderName: () => {}, rememberFamily: () => {}, swSignedOut: async () => {},
    alert: (m) => { throw new Error(m); }, location: { reload: () => { deps.reloaded = true; } },
    PALang: { KEY: 'pa_lang' }, PALangSwitch: { UNSAVED: 'pa_lang_unsaved' } };
  const names = Object.keys(deps);
  // eslint-disable-next-line no-new-func
  const run = new Function(...names, `${SW_CORE}
const PASW=makeSwClient({ storage:localStorage, now:()=>Date.now() });
let bootPing=null, API_BASE='', T=localStorage.getItem('pa_session')||'', UID=null, ROLE='', accountRemoved=false, regMode=false;
const ACCOUNT_REMOVED_CODE='account_removed';
${PING}
${AUTH}
${LOGOUT}
${PLACE}
return { doAuth, doSetup, logout, ping, PASW, place:()=>bibleOwnPlace({ slug:'bible' }).place, who:()=>PASW.recall(SW_UID_KEY), uid:()=>UID, token:()=>T };`);
  return { ...run(...names.map((n) => deps[n])), $, deps };
}
const AT = 1734700000000, ROMANS8 = { book: 45, chapter: 8, at: AT };
// Account A signed in on this device, its ping answered, and the Bible kept its place there.
async function deviceOfA() {
  const ls = storage(), a = boot(ls, { '/api/login': { ok: true, token: 'tok-A', uid: 'A' }, '/api/ping': { ok: true, uid: 'A', name: 'A' } });
  a.$('#luser').value = 'a'; a.$('#lpin').value = 'pw-a';
  assert.equal(await a.doAuth(), true); assert.equal(await a.ping(), true);
  a.PASW.remember('pa_apps', [{ uid: 'A', name: 'private-a' }]);
  assert.equal(a.PASW.keepBiblePlace('A', ROMANS8), true);
  const again = boot(ls); assert.deepEqual(again.place(), ROMANS8, 'CONTROL: A\'s own reboot gets A\'s place before the ping');
  return ls;
}
const signInB = async (ls, how) => {
  const b = boot(ls, { '/api/login': { ok: true, token: 'tok-B', uid: 'B' }, '/api/setup': { ok: true, token: 'tok-B', uid: 'B' } });
  if (how === 'doSetup') { b.$('#sUser').value = 'b'; b.$('#sPin').value = 'pw-b'; b.$('#sCode').value = 'code'; assert.equal(await b.doSetup(), true); }
  else { b.$('#ltok').value = 'invite-b'; assert.equal(await b.doAuth(), true); }   // a token (invite code) sign-in: the same doAuth
  return b;
};

for (const how of ['doAuth', 'doSetup']) test(`${how}: B signs in on A's device; a reboot before any ping answers hands B nothing of A's`, async () => {
  const ls = await deviceOfA();
  const b = await signInB(ls, how);
  assert.equal(b.who(), 'B', 'the device remembers B at the sign-in itself, not at the next ping');
  const r = boot(ls);   // the reload: B's token, no ping yet
  assert.equal(r.token(), 'tok-B');
  assert.equal(r.place(), null, 'the cf-flags answer carries no place of A');
  assert.equal(r.who(), 'B', 'the early open (web/boot-first.js who) is for B');
  assert.equal(r.PASW.recall('pa_apps'), null, 'A\'s app list is gone: no early open of A\'s last app, no offline list of A\'s');
});

test('an expired session then another account: nothing of A\'s; then the same account again keeps its own place', async () => {
  const ls = await deviceOfA();
  const x = boot(ls, { '/api/ping': { status: 401, ok: false, error: 'bad token' } });
  assert.equal(await x.ping(), false, 'CONTROL: the session expired (a plain 401, not a removed account)');
  await signInB(ls, 'doAuth');
  assert.equal(boot(ls).place(), null, 'B after A\'s expired session: no place of A');
  const ls2 = await deviceOfA();
  const y = boot(ls2, { '/api/ping': { status: 401, ok: false }, '/api/login': { ok: true, token: 'tok-A2', uid: 'A' } });
  assert.equal(await y.ping(), false);
  y.$('#luser').value = 'a'; y.$('#lpin').value = 'pw-a'; assert.equal(await y.doAuth(), true);
  const r = boot(ls2);
  assert.deepEqual(r.place(), ROMANS8, 'the same account after an expired session: its own place, before the ping');
  assert.deepEqual(r.PASW.recall('pa_apps'), [{ uid: 'A', name: 'private-a' }], 'the same account keeps its app list');
});

test('sign-out removes the device place: the first open after it (any account, the same one too) falls back to reading.json', async () => {
  const ls = await deviceOfA();
  const a = boot(ls); await a.logout();
  assert.equal(a.deps.reloaded, true, 'CONTROL: the sign-out ran to its reload');
  assert.equal(ls.getItem('pa_bible_place'), null, 'the place left with the session');
  assert.equal(ls.getItem('pa_session'), null);
  const again = boot(ls, { '/api/login': { ok: true, token: 'tok-A3', uid: 'A' } });
  again.$('#luser').value = 'a'; again.$('#lpin').value = 'pw-a'; assert.equal(await again.doAuth(), true);
  assert.equal(boot(ls).place(), null, 'A signs in again: no place (reading.json decides, as on a first run)');
});

test('a removed account: its place goes with its session', async () => {
  const ls = await deviceOfA();
  const x = boot(ls, { '/api/ping': { status: 401, ok: false, code: 'account_removed' } });
  assert.equal(await x.ping(), false);
  assert.equal(ls.getItem('pa_bible_place'), null); assert.equal(ls.getItem('pa_uid'), null);
});

// No node path answers a sign-in without a uid today (read in the code); if one ever does, the device must not keep A's.
test('a sign-in answer with no uid forgets the device\'s earlier account', async () => {
  const ls = await deviceOfA();
  const x = boot(ls, { '/api/login': { ok: true, token: 'tok-X' } });
  x.$('#ltok').value = 'invite-x'; assert.equal(await x.doAuth(), true);
  const r = boot(ls);
  assert.equal(r.token(), 'tok-X', 'CONTROL: the new session is the one in storage');
  assert.equal(r.who(), null, 'A is no longer remembered as this device\'s account');
  assert.equal(r.place(), null, 'no place of A before the ping');
});

// ── The demo boot (lib/demo-boot.mjs): a Supabase sign-in, an email link or code, or a token refresh that starts a NEW node
// session reloads the page at once; the uid must be on the device before that reload. ──
function demoBoot(ls, answer) {
  const html = injectDemoBoot('<html><head></head><body></body></html>', { demo: { enabled: true } });
  const src = /<script>(\(function\(\)\{var NK=[\s\S]*?)<\/script>/.exec(html);
  assert.ok(src, 'the demo boot script is findable');
  const ss = storage(), out = { reloaded: 0 };
  const win = { addEventListener: () => {}, fetch: null };
  const fetch = async () => ({ ok: true, status: 200, json: async () => answer }); win.fetch = fetch;
  const deps = { window: win, localStorage: ls, sessionStorage: ss, fetch, location: { search: '', hash: '', pathname: '/', reload: () => { out.reloaded++; } },
    history: { replaceState: () => {} }, setInterval: () => 0, document: { readyState: 'complete', addEventListener: () => {} }, addEventListener: () => {} };
  const names = Object.keys(deps);
  // eslint-disable-next-line no-new-func
  new Function(...names, src[1])(...names.map((n) => deps[n]));
  return out;
}
const tick = async (n = 10) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };
test('demo boot: a new node session for ANOTHER account remembers that uid before its reload; the old app list goes', async () => {
  const ls = storage();
  ls.setItem('pa_session', 'tok-anon'); ls.setItem('pa_uid', JSON.stringify('anon-1')); ls.setItem('pa_apps', '[{"uid":"anon-1","name":"x"}]');
  ls.setItem('pa_bible_place', JSON.stringify({ uid: 'anon-1', ...ROMANS8 }));
  ls.setItem(SB_KEY, JSON.stringify({ a: 'jwt', r: '', e: Math.floor(Date.now() / 1000) + 7200 }));   // signed in with Supabase: start() runs
  const out = demoBoot(ls, { ok: true, token: 'tok-mail', uid: 'mail-1', demo: true }); await tick();
  assert.equal(out.reloaded, 1, 'CONTROL: the new session reloads the page');
  assert.equal(ls.getItem('pa_session'), 'tok-mail');
  assert.equal(JSON.parse(ls.getItem('pa_uid')), 'mail-1', 'the reload boots as the new account, not the last one');
  assert.equal(ls.getItem('pa_apps'), null, 'the last account\'s app list went with its uid');
  const r = boot(ls); assert.equal(r.place(), null, 'the shell after that reload hands no place of the last account');
});
test('demo boot: the same account rebound to a new node session keeps its app list', async () => {
  const ls = storage();
  ls.setItem('pa_session', 'tok-old'); ls.setItem('pa_uid', JSON.stringify('mail-1')); ls.setItem('pa_apps', '[{"uid":"mail-1","name":"x"}]');
  ls.setItem(SB_KEY, JSON.stringify({ a: 'jwt', r: '', e: Math.floor(Date.now() / 1000) + 7200 }));
  demoBoot(ls, { ok: true, token: 'tok-new', uid: 'mail-1', demo: true }); await tick();
  assert.equal(ls.getItem('pa_session'), 'tok-new'); assert.equal(JSON.parse(ls.getItem('pa_uid')), 'mail-1');
  assert.equal(ls.getItem('pa_apps'), '[{"uid":"mail-1","name":"x"}]');
});

// ── The scan: a new place that sets the session must set the uid with it ──
const SOURCES = () => {
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (!/^(vendor|node_modules)$/.test(e.name)) walk(p); } else if (/\.(m?js|html)$/.test(e.name)) out.push(p);
  } };
  walk('web'); walk('lib'); out.push('web.mjs');
  return out;
};
// Known stand-ins that are not a device's session: a sandboxed preview of a copy (its storage is in memory or its own
// opaque origin, with a fake node) and the headless render check (a fresh browser context each shot).
const NOT_A_DEVICE = new Set(['lib/selfpub/preview-page.mjs', 'lib/selfpub/render.mjs']);
test('scan: every place that sets the session token sets the account uid in the same step', () => {
  const SET = /setItem\(\s*(?:'pa_session'|K|SESSION_KEY)\s*,|\bput\(K\s*,(?!\s*null)|\bT\s*=\s*[A-Za-z_$][\w$]*\.token\b/g;
  const hits = [];
  for (const f of SOURCES()) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    const kIsSession = /\bK='pa_session'/.test(src) || /\bSESSION_KEY = 'pa_session'/.test(src);   // K / SESSION_KEY name other keys in other files
    for (const m of src.matchAll(SET)) if (/'pa_session'|\bT\s*=/.test(m[0]) || kIsSession) hits.push({ f, at: m.index, src });
  }
  assert.ok(hits.length >= 3, `CONTROL: the scan sees the session writers (${hits.map((h) => h.f).join(', ')})`);
  for (const { f, at, src } of hits) {
    if (NOT_A_DEVICE.has(f)) { assert.match(src.slice(at, at + 40), /'pa_session',\s*'(preview|render)'/, `${f}: only its fake token`); continue; }
    const fn = src.lastIndexOf('function ', at), body = src.slice(fn, src.indexOf('\n}', at) < 0 ? at + 600 : Math.min(src.indexOf('\n}', at), at + 600));
    const named = /^function (\w+)/.exec(src.slice(fn));
    if (f === 'web/index.html') assert.equal(named && named[1], 'startSession', `web/index.html:${src.slice(0, at).split('\n').length}: the session is set only inside startSession`);
    else assert.match(body, /put\(UK,/, `${f}:${src.slice(0, at).split('\n').length}: the uid (UK = pa_uid) is set with the session`);
  }
  const shell = fs.readFileSync(path.join(ROOT, 'web/index.html'), 'utf8');
  assert.match(shell, /function startSession\(tok,uid\)\{[\s\S]{0,400}?PASW\.remember\(SW_UID_KEY,u\)/, 'startSession remembers the uid');
  const demo = fs.readFileSync(path.join(ROOT, 'lib/demo-boot.mjs'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'web/sw-client.js'), 'utf8');
  for (const [k, n] of [['UID_KEY', 'SW_UID_KEY'], ['APPS_KEY', 'SW_APPS_KEY']]) {
    const a = new RegExp(`\\b${k} = '([a-z_]+)'`).exec(demo), b = new RegExp(`const ${n}='([a-z_]+)'`).exec(sw);
    assert.ok(a && b && a[1] === b[1], `R3: lib/demo-boot.mjs ${k} = web/sw-client.js ${n}`);
  }
});
