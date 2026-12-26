// PACacheFirst (web/cache-first.js), ADR 0060 phase P1: the read time limits and the shell race setting.
// makeCacheFirst runs on fakes (a stepped clock, a fetch the test answers); then the switches in lib/offline.mjs,
// and the wiring in the composed shell. The switch off must hand fetch the very init object it was given, with no
// timer: today's call, unchanged. A write is never given a limit (attack 2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SHELL, ROOT } from './helpers-app.mjs';
import { fakeClock } from './helpers-sandbox-app.mjs';
import { offlineSettings, OFFLINE_DEFAULTS, CACHE_FIRST_DEFAULTS, BUILD_HEADER, APP_READ_DEADLINE_MS } from '../lib/offline.mjs';

const SRC = fs.readFileSync(path.join(ROOT, 'web', 'cache-first.js'), 'utf8');
const CORE = SRC.slice(0, SRC.indexOf('const PACacheFirst=makeCacheFirst('));
// eslint-disable-next-line no-new-func
const M = new Function(`${CORE}\nreturn { makeCacheFirst, CF_OFF, CF_REMEMBER_KEY, CF_CFG_KIND, CF_FRESH_KIND, CF_TIMEOUT_CODE, CF_LONG_READ };`)();

function unit({ remembered = null, standalone = false, storage = null } = {}) {
  const sess = new Map(), session = { getItem: (k) => sess.get(k) ?? null, setItem: (k, v) => sess.set(k, String(v)), removeItem: (k) => sess.delete(k) };
  const clock = fakeClock(), mem = new Map(remembered ? [[M.CF_REMEMBER_KEY, remembered]] : []), posted = [], asked = [], calls = [];
  const cf = M.makeCacheFirst({ recall: (k) => mem.get(k) ?? null, remember: (k, v) => (v == null ? mem.set(k, null) : mem.set(k, v)), post: (m) => posted.push(m),
    ask: async (m) => { asked.push(m); return { kind: m.kind, ok: true }; }, standalone: () => standalone, storage, session, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout });
  // A fetch that answers when the test says (resolve), honours its signal as a browser does, and logs each call.
  const fetchFn = (url, init) => new Promise((resolve, reject) => {
    const call = { url, init, resolve, aborted: false }; calls.push(call);
    if (init && init.signal) init.signal.addEventListener('abort', () => { call.aborted = true; reject(new DOMException('aborted', 'AbortError')); }, { once: true });
  });
  return { cf, clock, mem, posted, asked, calls, fetchFn };
}
const ON = { shell_timeout_ms: 2000, read_timeout_ms: 10000, persist_storage: true, boot_last_app_first: true, bible_verses_first: true, journal_preview: true, data_etag: true, auto_update: true, update_poll_ms: 120000, update_ready_ms: 5000, update_commit_ms: 3000, bible_loading_ms: 400 };

test('one list of switches: web/cache-first.js CF_OFF has exactly the keys of lib/offline.mjs CACHE_FIRST_DEFAULTS, each OFF', () => {
  assert.deepEqual(Object.keys(M.CF_OFF).sort(), Object.keys(CACHE_FIRST_DEFAULTS).sort());
  assert.deepEqual(M.CF_OFF, { shell_timeout_ms: 0, read_timeout_ms: 0, persist_storage: false, boot_last_app_first: false, bible_verses_first: false, journal_preview: false, data_etag: false, auto_update: false, update_poll_ms: 0, update_ready_ms: 0, update_commit_ms: 0, bible_loading_ms: 0 }, 'the OFF values are today\'s behaviour (ADR 0068 off: only the line; PAUpdate\'s own 15 min poll; the Bible\'s Loading line at once)');
  for (const k of Object.keys(CACHE_FIRST_DEFAULTS)) assert.equal(OFFLINE_DEFAULTS[k], CACHE_FIRST_DEFAULTS[k], `${k} is in OFFLINE_DEFAULTS`);
  // In web/ the key names live in the one reader, plus the worker's message field (it cannot read the config).
  for (const f of fs.readdirSync(path.join(ROOT, 'web')).filter((n) => /\.(js|html)$/.test(n) && !['cache-first.js', 'sw.js'].includes(n))) {
    const t = fs.readFileSync(path.join(ROOT, 'web', f), 'utf8');
    for (const k of Object.keys(CACHE_FIRST_DEFAULTS)) assert.ok(!t.includes(k), `web/${f} names ${k}: read it through PACacheFirst.settings() (R3)`);
  }
  assert.match(fs.readFileSync(path.join(ROOT, 'web', 'sw.js'), 'utf8'), new RegExp(`const BUILD_HEADER='${BUILD_HEADER}';`), 'the worker\'s build header == lib/offline.mjs BUILD_HEADER');
  assert.match(fs.readFileSync(path.join(ROOT, 'web', 'sw.js'), 'utf8'), new RegExp(`const CFG_KIND='${M.CF_CFG_KIND}';[\\s\\S]*const FRESH_KIND='${M.CF_FRESH_KIND}';`), 'and its message kinds == the reader\'s');
});

test('the read limit stays below the notes app\'s own 20 s read deadline (plan attack 7); the limits accept 0 and refuse the rest', () => {
  const app = fs.readFileSync(path.join(ROOT, 'workspace', 'apps', 'notes', 'index.html'), 'utf8');
  const appMs = Number((/const LOAD_TIMEOUT_MS=(\d+);/.exec(app) || [])[1]);
  assert.ok(appMs > 0 && CACHE_FIRST_DEFAULTS.read_timeout_ms < appMs, `${CACHE_FIRST_DEFAULTS.read_timeout_ms} < ${appMs}`);
  assert.ok(CACHE_FIRST_DEFAULTS.shell_timeout_ms < CACHE_FIRST_DEFAULTS.read_timeout_ms);
  const off = offlineSettings({ shell_timeout_ms: 0, read_timeout_ms: 0, persist_storage: false });
  assert.deepEqual([off.shell_timeout_ms, off.read_timeout_ms, off.persist_storage], [0, 0, false], 'the switch off is a valid config');
  for (const bad of [-1, 1.5, 'x']) {
    assert.throws(() => offlineSettings({ shell_timeout_ms: bad }), /offline\.shell_timeout_ms/);
    assert.throws(() => offlineSettings({ read_timeout_ms: bad }), /offline\.read_timeout_ms/);
  }
  assert.throws(() => offlineSettings({ persist_storage: 'yes' }), /offline\.persist_storage/);
});

// Nightly review 2026-12-16: the config accepted a read limit at or past the app's own deadline, so the app gave up
// first and left the worker's request running. The order is now enforced where the config is read.
test('config read enforces shell < read < the apps\' read deadline; APP_READ_DEADLINE_MS == every app\'s LOAD_TIMEOUT_MS', () => {
  for (const f of ['workspace/apps/notes/index.html', 'workspace/apps/bible/index.html', 'shared-apps/notes/index.html', 'shared-apps/bible/index.html', 'workspace.example/apps/notes/index.html', 'workspace.example/apps/bible/index.html']) {
    const m = /const LOAD_TIMEOUT_MS=(\d+);/.exec(fs.readFileSync(path.join(ROOT, f), 'utf8'));
    assert.equal(Number(m && m[1]), APP_READ_DEADLINE_MS, `${f} LOAD_TIMEOUT_MS == lib/offline.mjs APP_READ_DEADLINE_MS`);
  }
  for (const read of [APP_READ_DEADLINE_MS, APP_READ_DEADLINE_MS + 1, 60000]) assert.throws(() => offlineSettings({ read_timeout_ms: read }), /read deadline/, `read ${read} refused`);
  assert.throws(() => offlineSettings({ shell_timeout_ms: APP_READ_DEADLINE_MS, read_timeout_ms: 0 }), /read deadline/, 'a shell limit past the deadline is refused too');
  for (const shell of [10000, 12000]) assert.throws(() => offlineSettings({ shell_timeout_ms: shell, read_timeout_ms: 10000 }), /below offline\.read_timeout_ms/, `shell ${shell} >= read refused`);
  const ok = offlineSettings({ shell_timeout_ms: 500, read_timeout_ms: APP_READ_DEADLINE_MS - 1 });
  assert.deepEqual([ok.shell_timeout_ms, ok.read_timeout_ms], [500, APP_READ_DEADLINE_MS - 1], 'CONTROL: an ordered pair is accepted as is');
  assert.equal(offlineSettings({ shell_timeout_ms: 2000, read_timeout_ms: 0 }).read_timeout_ms, 0, 'CONTROL: 0 is a limit switched off, not an order break');
  const d = offlineSettings({});
  assert.ok(d.shell_timeout_ms < d.read_timeout_ms && d.read_timeout_ms < APP_READ_DEADLINE_MS, 'the defaults keep the order');
  assert.throws(() => offlineSettings({ boot_last_app_first: 1 }), /offline\.boot_last_app_first/);
  assert.equal(offlineSettings({ boot_last_app_first: false }).boot_last_app_first, false, 'P2 off is a valid config');
});

test('switch off (nothing remembered, before the node answers): fetch gets the same init object and no timer is set', async () => {
  const u = unit(), init = { headers: { a: '1' } };
  const p = u.cf.read(u.fetchFn, '/api/ping', init);
  assert.equal(u.calls[0].init, init, 'the very object: today\'s call');
  u.clock.advance(60 * 60 * 1000);
  assert.equal(u.calls[0].aborted, false, 'no limit at all');
  u.calls[0].resolve('ok'); assert.equal(await p, 'ok');
  assert.equal(u.cf.read(u.fetchFn, '/x') instanceof Promise, true);
  assert.equal(u.calls[1].init, undefined, 'no init stays no init');
});

test('switch on: a read past the limit is aborted and fails with code timeout; a write is never given a limit (attack 2)', async () => {
  const u = unit({ remembered: ON });
  const r = u.cf.read(u.fetchFn, '/api/data/notes/a.json', { headers: {} });
  u.clock.advance(9999); assert.equal(u.calls[0].aborted, false);
  u.clock.advance(1);
  await assert.rejects(r, (e) => e.code === M.CF_TIMEOUT_CODE && /读取超时 · Read timed out \(10000 ms\)/.test(e.message));
  assert.equal(u.calls[0].aborted, true, 'no request left running (R19)');
  assert.equal(u.cf.status().timeouts, 1);
  const save = { method: 'POST', body: '{}' };
  const w = u.cf.read(u.fetchFn, '/api/save-data', save);
  assert.equal(u.calls[1].init, save, 'a write goes out exactly as given');
  u.clock.advance(60 * 60 * 1000); assert.equal(u.calls[1].aborted, false, 'never aborted by a time limit');
  u.calls[1].resolve('saved'); assert.equal(await w, 'saved');
  const long = { [M.CF_LONG_READ]: true }; u.cf.read(u.fetchFn, '/api/websearch?q=x', long);
  assert.equal(u.calls[2].init, long, 'a long read (the node searches up to 15 s) keeps no limit here');
});

test('switch on: an answer in time clears the limit; the caller\'s own cancel still cancels and is not called a timeout; later reads are not held', async () => {
  const u = unit({ remembered: ON });
  const a = u.cf.read(u.fetchFn, '/api/apps', {});
  const b = u.cf.read(u.fetchFn, '/api/ping', {});
  u.calls[1].resolve('pong'); assert.equal(await b, 'pong', 'a later read answers while an earlier one hangs (R19)');
  u.calls[0].resolve('apps'); assert.equal(await a, 'apps');
  u.clock.advance(20000); assert.equal(u.calls[0].aborted, false, 'no abort after the answer');
  const ac = new AbortController();
  const c = u.cf.read(u.fetchFn, '/api/ping', { signal: ac.signal });
  ac.abort();
  await assert.rejects(c, (e) => e.name === 'AbortError' && e.code !== M.CF_TIMEOUT_CODE);
});

test('switch on: the caller\'s signal still cuts the BODY after the answer started (a node that sends headers, then stalls)', async () => {
  const u = unit({ remembered: ON });
  const ac = new AbortController();
  const c = u.cf.read(u.fetchFn, '/api/ping', { signal: ac.signal });
  u.calls[0].resolve('headers'); assert.equal(await c, 'headers');
  const used = u.calls[0].init.signal;   // the signal the browser reads the body under
  assert.equal(used.aborted, false);
  ac.abort();   // the caller's deadline (recheckWhileOffline 8 s, fetchConfig sync_timeout_ms) fires during the body read
  assert.equal(used.aborted, true, 'the stalled body read is aborted by the caller\'s own signal');
  const d = new AbortController(), e = u.cf.read(u.fetchFn, '/api/apps', { signal: d.signal });
  u.calls[1].resolve('x'); await e; u.clock.advance(20000);
  assert.equal(u.calls[1].init.signal.aborted, false, 'the read limit itself never cuts a body (a big photo on a slow link)');
});

test('take(): the node\'s answer is remembered, handed to the worker and used at once; a malformed or old answer is the switch off', async () => {
  const u = unit();
  u.cf.take({ ...OFFLINE_DEFAULTS, shell_timeout_ms: 1500 });
  assert.deepEqual(u.cf.settings(), { ...ON, shell_timeout_ms: 1500 });
  assert.deepEqual(u.mem.get(M.CF_REMEMBER_KEY), { ...ON, shell_timeout_ms: 1500 }, 'for the reads of the next boot, before the node answers');
  assert.deepEqual(u.posted, [{ kind: M.CF_CFG_KIND, shell_timeout_ms: 1500, read_timeout_ms: 10000 }]);
  u.cf.take({ warm_files: 40 });   // a node from before P1: no keys
  assert.deepEqual(u.cf.settings(), M.CF_OFF);
  assert.equal(u.mem.get(M.CF_REMEMBER_KEY), null, 'switched off: nothing kept on the device, as today (the shell\'s remember removes the key)');
  u.cf.take({ shell_timeout_ms: -5, read_timeout_ms: '9', persist_storage: 'yes' });
  assert.deepEqual(u.cf.settings(), M.CF_OFF);
  assert.equal(await u.cf.beforeReload(), false, 'switch off: the reload asks the worker nothing');
  assert.deepEqual(u.asked, []);
  assert.equal(u.cf.afterReload(), false, 'a first load');
  u.cf.take(ON);
  assert.equal(await u.cf.beforeReload(), true); assert.deepEqual(u.asked, [{ kind: M.CF_FRESH_KIND }]);
  assert.equal(u.cf.afterReload(), true, 'the boot after an update reload knows it: the check then shows the line instead of reloading again');
  assert.equal(u.cf.afterReload(), false, 'once');
  let told = 0; u.cf.onTake(() => { told++; }); u.cf.onTake(() => { throw new Error('a faulty listener'); });
  u.cf.take({ ...ON, update_poll_ms: 3000 });
  assert.equal(told, 1, 'onTake: each listener is told after a config answer (web/update.js re-arms its poll)');
  assert.equal(u.cf.pollMs(), 3000, 'a listener that throws does not stop the hand-over');
});

test('persist_storage: navigator.storage.persist() once per load, only in the home-screen app and only with the switch on', async () => {
  let asked = 0;
  const storage = { persisted: async () => false, persist: async () => { asked++; return true; } };
  const tab = unit({ storage }); tab.cf.take(ON); await new Promise((r) => setTimeout(r, 0));
  assert.equal(asked, 0, 'a browser tab is not asked');
  const off = unit({ storage, standalone: true }); off.cf.take({ ...ON, persist_storage: false }); await new Promise((r) => setTimeout(r, 0));
  assert.equal(asked, 0, 'switch off: never');
  const app = unit({ storage, standalone: true }); app.cf.take(ON); app.cf.take(ON); await new Promise((r) => setTimeout(r, 0));
  assert.equal(asked, 1, 'once, however often the config is read');
  assert.equal(app.cf.status().persist, 'yes');
});

test('the composed shell: one part before api(), every read through it, the config reads feed it, the update reload asks the worker first', () => {
  const at = (m) => SHELL.indexOf(m);
  assert.ok(at('/* ══ PA_CACHE_FIRST_BEGIN') > 0 && at('/* ══ PA_CACHE_FIRST_BEGIN') < at("let API_BASE='';"), 'inlined before api()');
  assert.match(SHELL, /const api=\(p,opt=\{\}\)=>PACacheFirst\.read\(fetch,API_BASE\+p,/);
  assert.match(SHELL, /PACacheFirst\.read\(fetch,'\/api\/setup-status'\)/);
  assert.match(SHELL, /onConfig:\(c\)=>PACacheFirst\.take\(c\)/, 'PAOffline\'s boot read of the config');
  assert.match(SHELL, /const c=await r\.json\(\); PACacheFirst\.take\(c\); return c; \}/, 'PALocalSave\'s read at boot and on each return to the page');
  assert.match(SHELL, /if\(err&&err\.code===CF_TIMEOUT_CODE\) return \{ok:false,code:CF_TIMEOUT_CODE,/, 'a timed-out read is a failure, never "offline" (which would answer from a device copy)');
  assert.match(SHELL, /if\(!PACacheFirst\.raceOn\(\)\)\{ location\.reload\(\); return true; \}\s*PACacheFirst\.beforeReload\(\)\.then\(\(\)=>location\.reload\(\),\(\)=>location\.reload\(\)\);/);
  assert.match(SHELL, /if\(PACacheFirst\.raceOn\(\)\) PAUpdate\.check\(\{prompt:PACacheFirst\.afterReload\(\),moment:updLaunch\}\);/, 'with the race on, a boot checks at once: by itself only at the launch moment (ADR 0068, test/auto-reload.test.mjs)');
});

test('the cache mark the worker writes is the one the shell looks for (one pair, pinned)', () => {
  const SW = fs.readFileSync(new URL('../web/sw.js', import.meta.url), 'utf8');
  const mark = /const CACHED_MARK='([^']+)'/.exec(SW)[1];
  const sel = /const SW_CACHED_SEL='([^']+)'/.exec(fs.readFileSync(new URL('../web/sw-client.js', import.meta.url), 'utf8'))[1];
  const m = /<meta name="([^"]+)" content="([^"]+)">/.exec(mark);
  assert.ok(m, 'the mark is one meta tag');
  assert.equal(sel, `meta[name="${m[1]}"][content="${m[2]}"]`);
  assert.match(fs.readFileSync(new URL('../web/sw-client.js', import.meta.url), 'utf8'), /cachedShell:\(\)=>!!document\.querySelector\(SW_CACHED_SEL\)/, 'the shell wires it');
});

test('the shell\'s remember removes the key for null (the switch off stores nothing in localStorage)', () => {
  assert.match(SHELL, /remember:\(k,v\)=>\{ try\{ if\(v==null\) localStorage\.removeItem\(k\); else localStorage\.setItem\(k,JSON\.stringify\(v\)\); \}/);
});

test('startup read is single use and discarded on account change, write or sign-out', async () => {
  for (const mode of ['reuse','account','write','clear']) {
    const {cf,fetchFn,calls}=unit();
    const path='/api/profile', headers={authorization:'Bearer one'};
    cf.prime(path,headers.authorization,signal=>cf.read(fetchFn,path,{headers,signal}));
    calls[0].resolve('first');
    if(mode==='clear') cf.clearBoot();
    const opt=mode==='account'?{headers:{authorization:'Bearer two'}}:mode==='write'?{method:'PUT',headers}:{headers};
    const answer=cf.read(fetchFn,path,opt);
    if(mode!=='reuse') calls[1].resolve('new');
    assert.equal(await answer,mode==='reuse'?'first':'new');
    const later=cf.read(fetchFn,path,{headers});
    calls.at(-1).resolve('later');
    assert.equal(await later,'later');
  }
});
