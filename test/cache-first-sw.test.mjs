// The timed shell race in the service worker (web/sw.js), ADR 0060 phase P1, run in the worker harness.
// Switch off (no limits handed over) = today's network-first, byte for byte in what it fetches and stores. Switch on:
// the shell answers from the cache of the SAME build past offline.shell_timeout_ms; a late answer fills only the cache
// of the build it carries; after a cached shell its app pages come from that build (plan attack 1); the Bible miss
// and the hand-off's own reads are under offline.read_timeout_ms. Each case names the failure it guards against.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { swHarness, html, shellRoutes, ORIGIN, SW_SRC } from './helpers-sw-harness.mjs';
import { PA_BUNDLE_KIND, BUILD_HEADER } from '../lib/offline.mjs';

const SHELL_MS = 60, READ_MS = 400;   // short stand-ins for 2000 / 10000 (the harness runs on real timers)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// An HTML answer naming its build the way web.mjs sendHtml does (URI-encoded), after `ms`.
const page = (body, build, ms = 0) => () => sleep(ms).then(() => { const r = html(body); r.headers.set(BUILD_HEADER, encodeURIComponent(build)); return r; });
const hang = () => new Promise(() => {});
const on = (h) => h.message({ kind: 'pa-cfg', shell_timeout_ms: SHELL_MS, read_timeout_ms: READ_MS });
// A device that loaded build b1 (shell + Journal page cached) while the node was fast.
async function warm(h, b = 'b1 · note 1234abcd') {
  Object.assign(h.state.routes, shellRoutes, { '/': page('<p>shell ' + b, b), '/app/u1/notes/': page('<p>notes ' + b, b) });
  await h.message({ kind: PA_BUNDLE_KIND, build: b });
  await (await h.request('/')).text(); await (await h.request('/app/u1/notes/')).text();
  await sleep(5);   // the stores of the answers above settle
}
const timed = async (p) => { const t0 = Date.now(); const r = await p; return { r, ms: Date.now() - t0, text: r && await r.text() }; };

test('switch off (no limits handed over): a slow shell is waited for, as today; no new cache is created', async () => {
  const h = swHarness(); await warm(h);
  h.state.routes['/'] = page('<p>shell new', 'b1 · note 1234abcd', 150);
  const { ms, text } = await timed(h.request('/'));
  assert.equal(text, '<p>shell new', 'the network answer, however slow (today\'s network-first)');
  assert.ok(ms >= 140, `waited for the node (${ms} ms)`);
  assert.ok(!h.names().includes('pa_cfg'), 'the switch off leaves storage as today: no limits cache');
  assert.match(SW_SRC, /return c\.shell\?timedBundleFetch\(req,c\):bundleFetchNet\(req\);/, 'one branch: the off path is the untouched function');
});

test('switch on: a shell slower than the limit is answered from the cache of the same build; its late answer still fills that cache', async () => {
  const h = swHarness(); await warm(h); await on(h);
  h.state.routes['/'] = page('<p>shell newer text', 'b1 · note 1234abcd', 300);
  const { ms, text } = await timed(h.request('/'));
  assert.equal(text, '<p>shell b1 · note 1234abcd', 'the cached shell');
  assert.ok(ms < 250, `well before the node (${ms} ms)`);
  await sleep(350);
  assert.equal(await h.cached('pa-b1 · note 1234abcd', '/').clone().text(), '<p>shell newer text', 'the late answer of the SAME build replaced the copy for next time');
});

test('switch on, a deploy on a fast link: the new shell shows on the first load, and its app page is never the old copy', async () => {
  const h = swHarness(); await warm(h); await on(h);
  h.state.routes['/'] = page('<p>shell b2', 'b2', 5);
  assert.equal(await (await h.request('/')).text(), '<p>shell b2', 'the node answered within the limit: the new shell');
  h.state.routes['/app/u1/notes/'] = page('<p>notes b2', 'b2', 200);   // the app page is slow this time
  const { text } = await timed(h.request('/app/u1/notes/'));
  assert.equal(text, '<p>notes b2', 'past the limit the b1 copy would have answered: the new shell waits for the new page instead');
  assert.equal(await h.cached('pa-b1 · note 1234abcd', '/').clone().text(), '<p>shell b1 · note 1234abcd', 'and b2 answers never went into the b1 cache');
});

test('ATTACK 1: after a cached shell, an app page of a newer build is never handed to it', async () => {
  const h = swHarness(); await warm(h); await on(h);
  h.state.routes['/'] = page('<p>shell b2', 'b2', 300);   // the deploy, on a link slower than the limit
  assert.equal(await (await h.request('/')).text(), '<p>shell b1 · note 1234abcd', 'the old shell, from the cache');
  h.state.routes['/app/u1/notes/'] = page('<p>notes b2', 'b2', 0);   // the app page answers at once, from the NEW build
  assert.equal(await (await h.request('/app/u1/notes/')).text(), '<p>notes b1 · note 1234abcd', 'the old shell gets the old page, from its own build\'s cache');
  h.state.routes['/app/u1/bible/'] = page('<p>bible b2', 'b2', 0);   // a page this build never stored
  const r = await h.request('/app/u1/bible/');
  assert.equal(r.status, 503);
  assert.match(await r.text(), /已有新版本，请重新打开本应用 · A new version is out — reopen the app/, 'a line to reopen, never the new page under the old shell');
  await sleep(350);
  assert.equal(await h.cached('pa-b1 · note 1234abcd', '/').clone().text(), '<p>shell b1 · note 1234abcd', 'the late b2 shell did not go into the b1 cache (ADR 0060 §2)');
});

test('after a cached shell, an app page of the SAME build from the node is shown (an app edited on the node is not hidden)', async () => {
  const h = swHarness(); await warm(h); await on(h);
  h.state.routes['/'] = hang;
  assert.equal(await (await h.request('/')).text(), '<p>shell b1 · note 1234abcd');
  h.state.routes['/app/u1/notes/'] = page('<p>notes edited', 'b1 · note 1234abcd', 0);
  assert.equal(await (await h.request('/app/u1/notes/')).text(), '<p>notes edited');
  h.state.routes['/app/u1/notes/'] = hang;
  const { ms, text } = await timed(h.request('/app/u1/notes/'));
  assert.equal(text, '<p>notes edited', 'a hung page: that build\'s copy (the edit was kept) past the shell limit');
  assert.ok(ms < 250, `${ms} ms`);
});

test('a worker that stops and starts keeps the limits and the cached-shell pin (both live in pa_cfg)', async () => {
  const h = swHarness(); await warm(h); await on(h);
  h.state.routes['/'] = hang;
  await h.request('/');
  const again = swHarness({ stores: h.stores });   // same device, new worker: its memory gone
  Object.assign(again.state.routes, h.state.routes, { '/app/u1/notes/': page('<p>notes b2', 'b2', 0) });
  assert.equal(await (await again.request('/app/u1/notes/')).text(), '<p>notes b1 · note 1234abcd', 'still pinned to b1 after the restart');
  const { ms } = await timed(again.request('/'));
  assert.ok(ms < 250, `the restarted worker still races the shell (${ms} ms)`);
});

test('PAUpdate\'s reload (pa-fresh): the next shell load waits for the node under the read limit, so a slow link cannot loop on the old shell', async () => {
  const h = swHarness(); await warm(h); await on(h);
  const acked = await h.message({ kind: 'pa-fresh' });
  assert.deepEqual(acked, [{ kind: 'pa-fresh', ok: true }], 'the shell waits for this before it reloads');
  h.state.routes['/'] = page('<p>shell b2', 'b2', 200);   // slower than the shell limit, inside the read limit
  assert.equal(await (await h.request('/')).text(), '<p>shell b2', 'the new shell');
  h.state.routes['/'] = page('<p>shell b2 again', 'b2', 200);
  assert.equal(await (await h.request('/')).text(), '<p>shell b1 · note 1234abcd', 'one load only: the race is back for the next');
});

test('a reload while the node still answers the last shell request reuses that request (no second ask behind Chromium\'s cache lock)', async () => {
  const h = swHarness(); await warm(h); await on(h);
  h.state.routes['/'] = page('<p>shell b2', 'b2', 250);
  await (await h.request('/')).text();   // the cached shell; the node's answer is still on its way
  await h.message({ kind: 'pa-fresh' });
  h.log.net.length = 0;
  assert.equal(await (await h.request('/')).text(), '<p>shell b2', 'the update reload gets the node\'s answer');
  assert.deepEqual(h.log.net, [], 'from the request already made, not a new one');
});

test('the hand-off of a shell this cache just served reads nothing again (no second ask on a slow link)', async () => {
  const h = swHarness(); await warm(h); await on(h);
  h.state.routes['/'] = hang;
  await h.request('/');
  h.log.net.length = 0;
  const told = await h.message({ kind: PA_BUNDLE_KIND, build: 'b1 · note 1234abcd' });
  assert.equal(told[0].ok, true);
  assert.deepEqual(h.log.net, [], 'the cache of b1 already holds the shell it served');
});

test('the network fails outright (offline): the cached shell, pinned, as today', async () => {
  const h = swHarness(); await warm(h); await on(h);
  h.state.online = false;
  assert.equal(await (await h.request('/')).text(), '<p>shell b1 · note 1234abcd');
  assert.equal(await (await h.request('/app/u1/notes/')).text(), '<p>notes b1 · note 1234abcd');
  assert.equal((await h.request('/app/u1/other/')).status, 503, 'nothing stored: the bilingual offline page');
});

test('a Bible chapter missing on the device is read under the read limit: past it the read fails and the request is aborted', async () => {
  const h = swHarness(); await warm(h);
  h.state.routes['/api/bible'] = hang;
  await on(h);
  const t0 = Date.now();
  await assert.rejects(h.request('/api/bible?book=1&chapter=9'), /timed out after 400 ms/);
  assert.ok(Date.now() - t0 < 800, 'given up at the limit');
  assert.deepEqual(h.log.aborted, [ORIGIN + '/api/bible?book=1&chapter=9'], 'no request left running (R19)');
});

test('the hand-off of a stale shell never stores the newer build\'s shell in the old cache', async () => {
  const h = swHarness(); await warm(h); await on(h);
  h.state.routes['/'] = page('<p>shell b2', 'b2', 0);   // the node moved on; the page that posts is still b1
  const told = await h.message({ kind: PA_BUNDLE_KIND, build: 'b1 · note 1234abcd' });
  assert.equal(told[0].ok, false); assert.match(told[0].error, /the node runs build b2/, 'reported (R5)');
  assert.equal(await h.cached('pa-b1 · note 1234abcd', '/').clone().text(), '<p>shell b1 · note 1234abcd', 'the b1 cache still holds the b1 shell');
});

test('a shell answered from the cache says so in its page (so it opens apps through the worker); a shell from the node does not', async () => {
  const h = swHarness(); await warm(h); await on(h);
  h.state.routes['/'] = page('<html><head><title>x</title></head><p>shell b1', 'b1 · note 1234abcd', 0);
  assert.doesNotMatch(await (await h.request('/')).text(), /pa-shell/, 'the node\'s shell is unmarked');
  await sleep(5);   // its store settles
  h.state.routes['/'] = page('<html><head><title>x</title></head><p>shell b2', 'b2', 300);
  const slow = await (await h.request('/')).text();
  assert.equal(slow, '<html><head><meta name="pa-shell" content="cache"><title>x</title></head><p>shell b1', 'the cached shell, marked');
  assert.doesNotMatch(await h.cached('pa-b1 · note 1234abcd', '/').clone().text(), /pa-shell/, 'the stored copy stays clean');
  const off = swHarness(); await warm(off);
  off.state.routes['/'] = page('<html><head></head>x', 'b1 · note 1234abcd', 0);
  assert.doesNotMatch(await (await off.request('/')).text(), /pa-shell/, 'switch off: unmarked, as today');
});

test('switched back off (limits 0): the worker drops pa_cfg, so storage is as today, and the next shell is network-first', async () => {
  const h = swHarness(); await warm(h); await on(h);
  h.state.routes['/'] = page('<p>shell slow', 'b1 · note 1234abcd', 300);
  await (await h.request('/')).text();   // a cached shell: the pin is recorded
  assert.ok(h.names().includes('pa_cfg'));
  await h.message({ kind: 'pa-cfg', shell_timeout_ms: 0, read_timeout_ms: 0 });
  assert.ok(!h.names().includes('pa_cfg'), 'no limits cache left behind');
  h.state.routes['/'] = page('<p>shell from the node', 'b1 · note 1234abcd', 150);
  assert.equal(await (await h.request('/')).text(), '<p>shell from the node', 'waited for, as today');
  const fresh = swHarness(); await warm(fresh);
  await fresh.message({ kind: 'pa-cfg', shell_timeout_ms: 0, read_timeout_ms: 0 });
  assert.ok(!fresh.names().includes('pa_cfg'), 'a worker that never had limits creates nothing for an off message');
});
