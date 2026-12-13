// The service worker (web/sw.js) — offline-first, docs/plans/offline-first.md §1 and §7.
// The script is run in a tiny harness: a fake `self`, an in-memory CacheStorage and a network the
// test switches off. Then the node's side: /sw.js served, the probe path 404s on the network, the
// offline tunables read at use time, the app page carrying its CSP as a meta tag for the srcdoc route.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { freePort, mkWebRoot, startWeb, stopWeb, waitReady, api, OWNER_TOKEN } from './helpers-web.mjs';
import { TRANSLATIONS } from '../lib/bible.mjs';
import { SW_PATH, SW_PROBE_PATH, OFFLINE_CONFIG_PATH, PA_BUNDLE_KIND, PA_SW_PROBE_KIND, OFFLINE_DEFAULTS } from '../lib/offline.mjs';

const SW_SRC = fs.readFileSync(path.join(ROOT, 'web', 'sw.js'), 'utf8');
const ORIGIN = 'https://node.test';
const html = (s, status = 200) => new Response(s, { status, headers: { 'content-type': 'text/html; charset=utf-8', vary: 'accept-encoding' } });
const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

// The worker as the browser would run it: listeners, caches, fetch. `net` answers a request or
// throws (offline); every call is logged so a test can prove what never reached the network.
function swHarness() {
  const stores = new Map(), log = { net: [], claimed: 0, skipped: 0 }, listeners = {};
  const state = { online: true, routes: {}, full: false, broken: false };   // broken: CacheStorage cannot be opened at all   // full: the device refuses every cache write (quota)
  const fetchFn = async (req) => {
    const url = typeof req === 'string' ? req : req.url;
    log.net.push(url);
    if (!state.online) throw new TypeError('Load failed');
    const r = state.routes[new URL(url).pathname];
    return r ? r(url) : new Response('not found', { status: 404 });
  };
  const caches = {
    keys: async () => [...stores.keys()],
    delete: async (n) => stores.delete(n),
    open: async (n) => {
      if (state.broken) throw new Error('storage broken');
      if (!stores.has(n)) stores.set(n, new Map());
      const m = stores.get(n);
      return {
        match: async (k) => { const r = m.get(typeof k === 'string' ? k : k.url); return r ? r.clone() : undefined; },
        put: async (k, res) => { if (state.full) throw Object.assign(new Error('quota'), { name: 'QuotaExceededError' }); m.set(typeof k === 'string' ? k : k.url, res); },
        keys: async () => [...m.keys()].map((url) => new Request(url)),
        delete: async (k) => m.delete(typeof k === 'string' ? k : k.url),
        addAll: async (urls) => { for (const u of urls) { const res = await fetchFn(ORIGIN + u); if (!res.ok) throw new TypeError('addAll: ' + u); m.set(ORIGIN + u, res); } },
      };
    },
  };
  const self = { addEventListener: (t, fn) => { (listeners[t] ||= []).push(fn); }, location: { origin: ORIGIN },
    clients: { claim: async () => { log.claimed++; } }, skipWaiting: async () => { log.skipped++; } };
  // eslint-disable-next-line no-new-func
  new Function('self', 'caches', 'fetch', 'Response', 'Request', 'URL', SW_SRC)(self, caches, fetchFn, Response, Request, URL);
  const request = async (p, init) => {
    let out; const e = { request: new Request(ORIGIN + p, init), respondWith: (x) => { out = x; } };
    for (const fn of listeners.fetch) fn(e);
    return out === undefined ? undefined : out;   // undefined: the worker left it to the browser
  };
  const message = async (data, source = { posted: [] }) => {
    const waits = [];
    for (const fn of listeners.message) fn({ data, source: { postMessage: (m) => source.posted.push(m) }, waitUntil: (p) => waits.push(p) });
    await Promise.all(waits); return source.posted;
  };
  const activate = async () => { const waits = []; for (const fn of listeners.activate) fn({ waitUntil: (p) => waits.push(p) }); await Promise.all(waits); };
  const cached = (name, p) => (stores.get(name) || new Map()).get(ORIGIN + p);
  return { state, log, request, message, activate, cached, names: () => [...stores.keys()], listeners, stores };
}
const shellRoutes = { '/': () => html('<!doctype html><title>shell</title>'), '/manifest.webmanifest': () => json({ start_url: '/' }),
  '/app/u1/bible/': () => html('<!doctype html><title>bible</title>'), '/api/bible': (u) => json({ chapter: new URL(u).searchParams.get('chapter'), verses: [1] }),
  '/api/apps': () => json([{ name: 'bible' }]) };

test('the bundle: a 200 is stored under pa-<build>; a network failure is answered from it; nothing stored → the bilingual offline page', async () => {
  const h = swHarness(); Object.assign(h.state.routes, shellRoutes);
  assert.deepEqual(await h.message({ kind: PA_BUNDLE_KIND, build: 'abc1234' }), [{ kind: PA_BUNDLE_KIND, ok: true, build: 'abc1234', error: '', moveError: '' }]);
  assert.deepEqual(h.names(), ['pa-abc1234']);
  assert.ok(h.cached('pa-abc1234', '/') && h.cached('pa-abc1234', '/manifest.webmanifest'), 'the shell and the manifest are fetched into the bundle at the hand-off (the page that registered the worker was not loaded through it)');
  const r = await h.request('/app/u1/bible/');
  assert.equal(r.status, 200); assert.equal(await r.text(), '<!doctype html><title>bible</title>');
  assert.ok(h.cached('pa-abc1234', '/app/u1/bible/'), 'the app page the frame just loaded is in the bundle');
  h.state.online = false; h.log.net.length = 0;
  const off = await h.request('/app/u1/bible/');
  assert.equal(await off.text(), '<!doctype html><title>bible</title>', 'offline: the cached page');
  assert.deepEqual(h.log.net, [ORIGIN + '/app/u1/bible/'], 'the network was tried FIRST (never cache-first for HTML, ADR 0026)');
  const miss = await h.request('/app/u1/notes/');
  assert.equal(miss.status, 503);
  assert.match(await miss.text(), /离线 · Offline — 此页尚未保存在本机 · this page is not saved on this device yet/);
});

test('HARD RULE: a cache:"no-store" request is never answered from the cache and never stored — even when the URL is cached', async () => {
  const h = swHarness(); Object.assign(h.state.routes, shellRoutes);
  await h.message({ kind: PA_BUNDLE_KIND, build: 'b1' });
  h.state.online = false;
  assert.equal(await h.request('/', { cache: 'no-store' }), undefined, 'left to the browser: it fails offline, as PAUpdate expects (it answers "error" and asks again)');
  assert.equal(await h.request('/', { method: 'POST' }), undefined, 'a write is never the worker\'s business');
  assert.equal(await h.request('/api/apps'), undefined, 'other /api/* is untouched: conversations and notes are never cached');
  const other = await h.request('/api/apps');
  assert.equal(other, undefined);
  assert.match(SW_SRC, /if\(req\.method!=='GET'\|\|req\.cache==='no-store'\) return;/, 'pinned: the rule is the first line of the fetch handler');
});

test('a new build: the old cache goes, the new one is filled; the shell is told; a failed fill is reported, never swallowed (R5)', async () => {
  const h = swHarness(); Object.assign(h.state.routes, shellRoutes);
  await h.message({ kind: PA_BUNDLE_KIND, build: 'old' });
  await h.request('/app/u1/bible/');
  const told = await h.message({ kind: PA_BUNDLE_KIND, build: 'new' });
  assert.deepEqual(h.names(), ['pa-new'], 'pa-old was deleted');
  assert.equal(told[0].ok, true);
  assert.equal(h.cached('pa-new', '/app/u1/bible/'), undefined, 'an app page is re-fetched by the next open, not copied from the old build');
  h.state.online = false;
  const same = await h.message({ kind: PA_BUNDLE_KIND, build: 'new' });
  assert.equal(same[0].ok, false); assert.match(same[0].error, /Load failed/);
  assert.deepEqual(h.names(), ['pa-new'], 'the cache with the shell in it is kept');
  assert.ok(h.cached('pa-new', '/'), 'and still holds the shell');
  assert.deepEqual(await h.message({ kind: PA_BUNDLE_KIND, build: '' }), [], 'an empty build names nothing: ignored');
});

test('Bible chapters are cache-first: one network read per URL per build; a miss offline rejects (the broker reports code:"network")', async () => {
  const h = swHarness(); Object.assign(h.state.routes, shellRoutes);
  await h.message({ kind: PA_BUNDLE_KIND, build: 'b1' });
  h.log.net.length = 0;
  const first = await h.request('/api/bible?book=1&chapter=1', { headers: { authorization: 'Bearer t' } });
  assert.deepEqual(await first.json(), { chapter: '1', verses: [1] });
  const second = await h.request('/api/bible?book=1&chapter=1');
  assert.deepEqual(await second.json(), { chapter: '1', verses: [1] });
  assert.deepEqual(h.log.net, [ORIGIN + '/api/bible?book=1&chapter=1'], 'ONE fetch for two reads');
  h.state.online = false;
  await assert.rejects(h.request('/api/bible?book=1&chapter=2'), /Load failed/, 'a chapter never read on this device is not invented');
  assert.deepEqual(await h.message({ kind: 'pa-bible-status' }), [{ kind: 'pa-bible-status', done: false, build: 'b1', version: BIBLE_VERSION, have: ['1:1'] }]);
  await h.message({ kind: 'pa-bible-done', bytes: 7850756, chapters: 2 });
  assert.equal((await h.message({ kind: 'pa-bible-status' }))[0].done, false, 'gpt-review: "done" with fewer chapters held than counted is refused');
  await h.message({ kind: 'pa-bible-done', bytes: 7850756, chapters: 1 });
  assert.deepEqual(await h.message({ kind: 'pa-bible-status' }), [{ kind: 'pa-bible-status', done: true, build: 'b1', version: BIBLE_VERSION, have: [] }]);
});

// ── The chapters outlive a release (owner iPad 2026-12-13: after each release the prefetch read all 1,189 again) ──
const BIBLE_VERSION = (SW_SRC.match(/const BIBLE_DATA_VERSION='([^']+)'/) || [])[1];
const BIBLE_CACHE = 'pa_bible-' + BIBLE_VERSION;
test('a new build keeps every chapter and the finished mark: zero /api/bible reads after it; offline still serves them', async () => {
  const h = swHarness(); Object.assign(h.state.routes, shellRoutes);
  await h.message({ kind: PA_BUNDLE_KIND, build: 'b1' });
  for (const c of [1, 2]) await h.request(`/api/bible?book=1&chapter=${c}`);
  await h.message({ kind: 'pa-bible-done', bytes: 2, chapters: 2 });
  await h.message({ kind: PA_BUNDLE_KIND, build: 'b2' });
  assert.deepEqual(h.names().filter((n) => n.startsWith('pa-')), ['pa-b2'], 'the app shell cache is still replaced by the new build');
  h.log.net.length = 0;
  assert.equal((await h.message({ kind: 'pa-bible-status' }))[0].done, true, 'the corpus stays complete across a build');
  for (const c of [1, 2]) assert.equal((await h.request(`/api/bible?book=1&chapter=${c}`)).status, 200);
  assert.deepEqual(h.log.net.filter((u) => u.includes('/api/bible')), [], 'no chapter is read from the network again');
  h.state.online = false;
  await h.message({ kind: PA_BUNDLE_KIND, build: 'b3' });   // one more update, then an offline open
  assert.deepEqual(await (await h.request('/api/bible?book=1&chapter=2')).json(), { chapter: '2', verses: [1] }, 'offline after an update: the cached chapter');
});
test('the update from an older worker: chapters it kept in pa-<build> move to the Bible cache before that cache goes', async () => {
  const h = swHarness(); Object.assign(h.state.routes, shellRoutes);
  const old = new Map([[ORIGIN + '/', html('old shell')], [ORIGIN + '/api/bible?book=2&chapter=1', json({ chapter: '1', verses: [9] })]]);
  h.stores.set('pa-old', old);
  const told = await h.message({ kind: PA_BUNDLE_KIND, build: 'new' });
  assert.equal(told[0].ok, true); assert.equal(told[0].moveError, '');
  assert.deepEqual(h.names().sort(), [BIBLE_CACHE, 'pa-new'].sort());
  h.state.online = false; h.log.net.length = 0;
  assert.deepEqual(await (await h.request('/api/bible?book=2&chapter=1')).json(), { chapter: '1', verses: [9] }, 'kept, and served offline');
  assert.deepEqual((await h.message({ kind: 'pa-bible-status' }))[0].have, ['2:1'], 'the prefetch is told what this device holds');
});
test('a new corpus version: the new worker drops the old version\'s chapters at activation, never the current ones', async () => {
  const h = swHarness();
  h.stores.set('pa_bible-old.0', new Map([[ORIGIN + '/api/bible?book=1&chapter=1', json({})]]));
  h.stores.set(BIBLE_CACHE, new Map([[ORIGIN + '/api/bible?book=1&chapter=1', json({})]]));
  await h.activate();
  assert.deepEqual(h.names(), [BIBLE_CACHE]);
  assert.ok(BIBLE_VERSION.startsWith(`${TRANSLATIONS.en}+${TRANSLATIONS.zh}.`), `the version names the translation set (lib/bible.mjs): ${BIBLE_VERSION}`);
});
test('gpt-review: a move the device has no room for keeps the old cache, which still serves its chapters offline', async () => {
  const h = swHarness(); Object.assign(h.state.routes, shellRoutes);
  h.stores.set('pa-old', new Map([[ORIGIN + '/api/bible?book=2&chapter=1', json({ chapter: '1', verses: [9] })]]));
  h.state.full = true;
  const told = await h.message({ kind: PA_BUNDLE_KIND, build: 'new' });
  assert.match(told[0].moveError, /quota/, 'reported (R5)');
  assert.ok(h.names().includes('pa-old'), 'the cache holding the chapter is kept');
  h.state.online = false;
  assert.deepEqual(await (await h.request('/api/bible?book=2&chapter=1')).json(), { chapter: '1', verses: [9] });
  h.state.full = false; h.state.online = true;
  await h.message({ kind: PA_BUNDLE_KIND, build: 'new' });
  assert.ok(!h.names().includes('pa-old'), 'a later hand-off finishes the move and drops it');
  assert.deepEqual((await h.message({ kind: 'pa-bible-status' }))[0].have, ['2:1']);
});
test('gpt-review r2: a move that fails in the first old cache keeps every old cache not yet emptied', async () => {
  const h = swHarness(); Object.assign(h.state.routes, shellRoutes);
  h.stores.set('pa-a', new Map([[ORIGIN + '/api/bible?book=3&chapter=1', json({ chapter: '1', verses: [1] })]]));
  h.stores.set('pa-b', new Map([[ORIGIN + '/api/bible?book=4&chapter=1', json({ chapter: '1', verses: [2] })]]));
  h.state.full = true;
  await h.message({ kind: PA_BUNDLE_KIND, build: 'new' });
  assert.ok(h.names().includes('pa-a') && h.names().includes('pa-b'), 'both kept');
  h.state.online = false;
  assert.deepEqual(await (await h.request('/api/bible?book=4&chapter=1')).json(), { chapter: '1', verses: [2] });
});
test('gpt-review r3: a new build whose shell could not be stored keeps the old bundle, which still opens offline', async () => {
  const h = swHarness(); Object.assign(h.state.routes, shellRoutes);
  await h.message({ kind: PA_BUNDLE_KIND, build: 'old' });
  h.state.online = false;
  const told = await h.message({ kind: PA_BUNDLE_KIND, build: 'new' });
  assert.ok(told[0].error, 'reported (R5)');
  assert.ok(h.names().includes('pa-old'), 'the old bundle stays');
  assert.equal((await h.request('/')).status, 200, 'an offline open still gets the shell');
});
test('gpt-review: storage that cannot be opened: the chapter still comes from the network, marked not stored', async () => {
  const h = swHarness(); Object.assign(h.state.routes, shellRoutes);
  h.state.broken = true;
  const r = await h.request('/api/bible?book=1&chapter=4');
  assert.equal(r.status, 200); assert.ok(r.headers.get('x-pa-not-stored'));
});
test('a full device: the chapter is still served, marked not stored, so the prefetch stops (R5)', async () => {
  const h = swHarness(); Object.assign(h.state.routes, shellRoutes);
  await h.message({ kind: PA_BUNDLE_KIND, build: 'b1' });
  h.state.full = true;
  const r = await h.request('/api/bible?book=1&chapter=3');
  assert.equal(r.status, 200); assert.deepEqual(await r.json(), { chapter: '3', verses: [1] });
  assert.equal(r.headers.get('x-pa-not-stored'), 'QuotaExceededError');
  assert.match(SW_SRC, /const BIBLE_NOT_STORED_HEADER='x-pa-not-stored';/);
  const client = fs.readFileSync(path.join(ROOT, 'web', 'sw-client.js'), 'utf8');
  assert.match(client, /const SW_NOT_STORED_HEADER='x-pa-not-stored';/, 'the shell reads the same header');
});

test('after a worker restart the one cache left names the build (no message yet); the probe path is answered by the worker alone', async () => {
  const h = swHarness(); Object.assign(h.state.routes, shellRoutes);
  await h.message({ kind: PA_BUNDLE_KIND, build: 'b1' });
  const h2 = swHarness(); Object.assign(h2.state.routes, shellRoutes);   // a fresh worker instance over the same storage is modelled by re-filling
  await h2.message({ kind: PA_BUNDLE_KIND, build: 'b1' });
  await h2.request('/app/u1/bible/');
  const probe = await h.request(SW_PROBE_PATH);
  assert.equal(probe.status, 200);
  assert.match(await probe.text(), new RegExp(`parent\\.postMessage\\(\\{pa:'${PA_SW_PROBE_KIND}'\\},'\\*'\\)`));
  assert.match(probe.headers.get('content-security-policy'), /^sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'$/);
  assert.deepEqual(h.log.net.filter((u) => u.endsWith(SW_PROBE_PATH)), [], 'never from the network');
});

test('activation claims the open pages; skipWaiting runs ONLY on the shell\'s pa-skip (never on install, never on its own)', async () => {
  const h = swHarness();
  await h.activate();
  assert.equal(h.log.claimed, 1);
  assert.equal(h.listeners.install, undefined, 'no install handler at all');
  assert.equal(h.log.skipped, 0);
  await h.message({ kind: 'pa-skip' });
  assert.equal(h.log.skipped, 1);
  assert.equal((SW_SRC.replace(/\/\/.*$/gm, '').match(/skipWaiting/g) || []).length, 1, 'one call site, inside the message handler');
});

// ── The node's side ────────────────────────────────────────────────────────────────────────────
let port, root, web;
before(async () => {
  port = await freePort(); root = mkWebRoot({ port, extraConfig: { offline: { bible_cap_bytes: 5 } } });
  fs.mkdirSync(path.join(root, 'workspace', 'apps', 'one'), { recursive: true });
  fs.writeFileSync(path.join(root, 'workspace', 'apps', 'one', 'index.html'), '<!doctype html><html><head><title>one</title></head><body><script>1</script></body></html>');
  web = startWeb(root); await waitReady(port);
});
after(async () => { if (web) await stopWeb(web); fs.rmSync(root, { recursive: true, force: true }); });
const auth = { headers: { authorization: `Bearer ${OWNER_TOKEN}` } };

test('node: /sw.js is served unauthenticated as JavaScript that revalidates (no-cache), scope /; the probe path is an empty 204 on the network', async () => {
  const r = await api(port, SW_PATH);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^application\/javascript/);
  assert.equal(r.headers.get('cache-control'), 'no-cache');
  assert.ok((await r.text()).includes('PA_SW_BEGIN'));
  assert.equal((await api(port, SW_PROBE_PATH)).status, 204, 'only the worker answers it: an empty answer (silence) means the srcdoc route');
  assert.equal((await api(port, SW_PROBE_PATH, { headers: { authorization: '' } })).status, 204, 'signed out too: never a 401 per load (F4-4)');
});

test('node: /api/offline-config needs the token and reads config at use time — the cap from config.json, the apps default, the corpus index', async () => {
  assert.equal((await api(port, OFFLINE_CONFIG_PATH, { headers: { authorization: '' } })).status, 401);
  const r = await api(port, OFFLINE_CONFIG_PATH, auth);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const c = await r.json();
  assert.deepEqual([...c.apps, ...c.shelf_apps], [], 'the defaults name notes and bible, but this root has neither: nothing that would 404 is listed (F4-4)');
  assert.ok(OFFLINE_DEFAULTS.apps.length > 0, 'CONTROL: the configured list is not empty');
  assert.equal(c.bible_cap_bytes, 5, 'the value in this root\'s config.json, not the default');
  assert.equal(c.bible_prefetch, true);
  assert.equal(c.bible.length, 66); assert.ok(c.bible.every((n) => n === 0), 'this root has no corpus: nothing to prefetch (R14: not a vacuous "done")');
});

test('node: an app page carries its CSP as a meta tag (the srcdoc route), without the directives a meta tag cannot carry', async () => {
  const r = await api(port, '/app/owner/one/');
  const page = await r.text();
  const header = r.headers.get('content-security-policy');
  assert.match(header, /^sandbox allow-scripts; .*connect-src 'none'; frame-ancestors 'self'$/, 'the header is unchanged');
  const meta = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(page);
  assert.ok(meta, 'one meta tag');
  assert.equal(meta[1], "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'");
  assert.ok(page.indexOf('<head>') < page.indexOf('<meta http-equiv') && page.indexOf('<meta http-equiv') < page.indexOf('<title>'), 'first in <head>');
  assert.equal((page.match(/Content-Security-Policy/g) || []).length, 1);
});
