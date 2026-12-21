// F1 of docs/adr/0068 (B1, 2026-12-19: after the decision the old page stayed usable 5 to 7 s while the reload waited on a
// slow shell; a pen wrote into it and was reloaded under). The new shell is made ready BEFORE the page leaves: the worker
// reads it whole within the limit and answers the reload from it; not in hand in time → no reload (the line).
// Here: the worker (web/sw.js) in its harness, PACacheFirst.prepare on fakes, and the two config limits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { swHarness, shellRoutes, html } from './helpers-sw-harness.mjs';
import { ROOT } from './helpers-app.mjs';
import { PA_BUNDLE_KIND, BUILD_HEADER, offlineSettings, CACHE_FIRST_DEFAULTS } from '../lib/offline.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const page = (body, build, ms = 0) => () => sleep(ms).then(() => { const r = html(body); r.headers.set(BUILD_HEADER, encodeURIComponent(build)); return r; });
const SHELL_MS = 60, READ_MS = 400;
async function warm(h, on) {
  Object.assign(h.state.routes, shellRoutes, { '/': page('<p>shell b1', 'b1') });
  await h.message({ kind: PA_BUNDLE_KIND, build: 'b1' });
  if (on) await h.message({ kind: 'pa-cfg', shell_timeout_ms: SHELL_MS, read_timeout_ms: READ_MS });
  await (await h.request('/')).text(); await sleep(5);
}
const prepare = (h, ms = 300, shell = 'https://node.test/#open=x') => h.message({ kind: 'pa-fresh', shell, ms });

for (const on of [false, true]) {
  test(`worker (race ${on ? 'on' : 'off'}): the shell is read whole before the page leaves, and the reload is answered from it with no network`, async () => {
    const h = swHarness(); await warm(h, on);
    h.state.routes['/'] = page('<p>shell b2', 'b2', 120);
    assert.deepEqual(await prepare(h), [{ kind: 'pa-fresh', ok: true, ready: true }], 'ready only once the whole shell is in hand');
    h.log.net.length = 0;
    assert.equal(await (await h.request('/')).text(), '<p>shell b2', 'the reload gets the node\'s new shell');
    assert.deepEqual(h.log.net, [], 'at once, from the worker (the old page is not left waiting on the node)');
    h.state.routes['/'] = page('<p>shell b3', 'b3');
    assert.equal(await (await h.request('/')).text(), '<p>shell b3', 'once only: the next load asks the node again');
  });
}

test('worker: a shell slower than the limit, a failure or a redirect → not ready (the page then shows the line); nothing is kept', async () => {
  const h = swHarness(); await warm(h, true);
  h.state.routes['/'] = page('<p>shell slow', 'b2', 500);
  const t0 = Date.now();
  assert.deepEqual(await prepare(h, 100), [{ kind: 'pa-fresh', ok: true, ready: false }]);
  assert.ok(Date.now() - t0 < 400, 'the answer comes at the limit, not when the node does');
  for (const r of [() => html('oops', 500), () => new Response(null, { status: 302, headers: { location: '/login' } })]) {
    h.state.routes['/'] = r;
    assert.deepEqual(await prepare(h), [{ kind: 'pa-fresh', ok: true, ready: false }]);
  }
  h.state.online = false;
  assert.deepEqual(await prepare(h), [{ kind: 'pa-fresh', ok: true, ready: false }], 'offline: never ready, never a reload');
  h.state.online = true; h.state.routes['/'] = page('<p>shell b4', 'b4');
  assert.equal(await (await h.request('/')).text(), '<p>shell b4', 'nothing stale was kept for the next load');
  assert.deepEqual(await prepare(h, 0), [{ kind: 'pa-fresh', ok: true, ready: false }], 'no limit given: refused (never an unlimited wait)');
  assert.deepEqual(await prepare(h, 300, 'https://elsewhere.test/'), [{ kind: 'pa-fresh', ok: true, ready: false }], 'another origin: refused');
});

test('worker: a cached launch\'s shell request still running is the one waited for (no second ask behind Chromium\'s cache lock)', async () => {
  const h = swHarness(); await warm(h, true);
  h.state.routes['/'] = page('<p>shell b2', 'b2', 150);
  await (await h.request('/')).text();   // the race answered from the cache; the node's answer is still on its way
  h.log.net.length = 0;
  assert.deepEqual(await prepare(h), [{ kind: 'pa-fresh', ok: true, ready: true }]);
  assert.equal(await (await h.request('/')).text(), '<p>shell b2');
  assert.deepEqual(h.log.net, [], 'the request already made, not a new one');
});

// G1 (GPT review of v5.85.2): the launch's request was reused with no age or build check, so a later return could reload
// into that OLD build (one missed update, then the line). Now: reused only while young (the same age rule as a shell
// load, the larger of the two limits) and only when it carries the build the page asked for; else the node is asked again.
const prepareFor = (h, build, ms = 300) => h.message({ kind: 'pa-fresh', shell: 'https://node.test/', ms, build });
test('worker G1: a launch\'s request answered with ANOTHER build than the one asked for is not the ready shell', async () => {
  const h = swHarness(); await warm(h, true);
  h.state.routes['/'] = page('<p>shell b2', 'b2', 150);
  await (await h.request('/')).text();   // the race answered from the cache; b2 is still on its way (the launch's request)
  h.state.routes['/'] = page('<p>shell b3', 'b3');   // a newer deploy since
  assert.deepEqual(await prepareFor(h, 'b3'), [{ kind: 'pa-fresh', ok: true, ready: true }]);
  assert.equal(await (await h.request('/')).text(), '<p>shell b3', 'the reload gets the build it was decided for');
});
test('worker G1: a launch\'s request older than the shell limits is not reused', async () => {
  const h = swHarness(); await warm(h, true);
  h.state.routes['/'] = page('<p>shell b2', 'b2', 150);
  await (await h.request('/')).text(); await sleep(READ_MS + 300);   // the cache answered (past SHELL_MS); b2 came long ago
  h.state.routes['/'] = page('<p>shell b3', 'b3');
  assert.deepEqual(await prepare(h), [{ kind: 'pa-fresh', ok: true, ready: true }]);
  assert.equal(await (await h.request('/')).text(), '<p>shell b3', 'the node was asked again');
});

test('worker: a ready shell the page did not take in time (its last check found input) is dropped, never served late', async () => {
  const h = swHarness(); await warm(h, true);
  h.state.routes['/'] = page('<p>shell b2', 'b2');
  await prepare(h);
  const real = Date.now; Date.now = () => real() + 11000;   // past READY_SHELL_MS
  try { h.state.routes['/'] = page('<p>shell b3', 'b3'); assert.equal(await (await h.request('/')).text(), '<p>shell b3', 'the node is asked'); }
  finally { Date.now = real; }
  const sw = fs.readFileSync(path.join(ROOT, 'web', 'sw.js'), 'utf8');
  assert.match(sw, /const READY_SHELL_MS=10000;/);
});

// PACacheFirst.prepare on fakes: the page side of the same exchange.
const SRC = fs.readFileSync(path.join(ROOT, 'web', 'cache-first.js'), 'utf8');
// eslint-disable-next-line no-new-func
const M = new Function(`${SRC.slice(0, SRC.indexOf('const PACacheFirst=makeCacheFirst('))}\nreturn { makeCacheFirst, CF_FRESH_ACK_MS };`)();
function cf(reply) {
  const asked = [], sess = new Map();
  const c = M.makeCacheFirst({ recall: () => null, remember: () => {}, post: () => {}, standalone: () => false, storage: null,
    session: { getItem: (k) => sess.get(k) ?? null, setItem: (k, v) => sess.set(k, v), removeItem: (k) => sess.delete(k) },
    ask: async (m, ms) => { asked.push([m, ms]); return reply; }, setTimeout, clearTimeout });
  return { c, asked, sess };
}
test('PACacheFirst.prepare: asks the worker for the shell under the limit; true ONLY when the worker says it is in hand', async () => {
  const yes = cf({ kind: 'pa-fresh', ok: true, ready: true });
  assert.equal(await yes.c.prepare('https://n/', 5000), true);
  assert.deepEqual(yes.asked, [[{ kind: 'pa-fresh', shell: 'https://n/', ms: 5000 }, 5000 + M.CF_FRESH_ACK_MS]], 'the ask waits the limit plus the worker\'s reply time');
  assert.equal(yes.sess.size, 0, 'prepare marks nothing: a reload that does not happen leaves no trace');
  for (const r of [null, { kind: 'pa-fresh', ok: true }, { kind: 'pa-fresh', ok: true, ready: false }]) assert.equal(await cf(r).c.prepare('https://n/', 5000), false, `${JSON.stringify(r)}: no worker, an older worker, or not in time`);
  yes.c.markFresh(); assert.equal(yes.c.afterReload(), true, 'markFresh: the next boot follows an update reload');
});

test('config: offline.update_ready_ms and offline.update_commit_ms, guessed defaults, read at use time through PACacheFirst', () => {
  assert.equal(CACHE_FIRST_DEFAULTS.update_ready_ms, 5000);
  assert.equal(CACHE_FIRST_DEFAULTS.update_commit_ms, 3000);
  const s = offlineSettings({ update_ready_ms: 8000, update_commit_ms: 0 });
  assert.deepEqual([s.update_ready_ms, s.update_commit_ms], [8000, 0]);
  for (const k of ['update_ready_ms', 'update_commit_ms']) for (const bad of [-1, 1.5, 'x']) assert.throws(() => offlineSettings({ [k]: bad }), new RegExp(`offline\\.${k}`));
  const u = cf(null).c; u.take({ update_ready_ms: 7000, update_commit_ms: 900 });
  assert.deepEqual([u.readyMs(), u.commitMs()], [7000, 900]);
  u.take({}); assert.deepEqual([u.readyMs(), u.commitMs()], [0, 0], 'not given: 0, PAUpdate\'s own');
});

// Nightly 2026-12-21: G1 checked the build only of a REUSED launch request. A shell asked for afresh (or asked again after
// that check) was accepted whatever build it carried, so the page reloaded itself into a build it had not decided on
// (a deploy since, an old instance behind the same address) and marked the wrong one as done.
test('worker: a freshly asked shell of ANOTHER build than the one asked for is not ready, and is never served as the reload', async () => {
  const h = swHarness(); await warm(h, true);
  h.state.routes['/'] = page('<p>shell b2', 'b2');
  assert.deepEqual(await prepareFor(h, 'b3'), [{ kind: 'pa-fresh', ok: true, ready: false }], 'b2 came, b3 was decided on: the line, not a reload');
  h.log.net.length = 0;
  await (await h.request('/')).text();
  assert.ok(h.log.net.length > 0, 'nothing was kept ready: the next load asks the node');
  assert.deepEqual(await prepareFor(h, 'b2'), [{ kind: 'pa-fresh', ok: true, ready: true }], 'CONTROL (R14): the build asked for is ready');
  assert.deepEqual(await prepare(h), [{ kind: 'pa-fresh', ok: true, ready: true }], 'and a page that names no build is served as before');
});
test('worker G1: a launch\'s request of another build, asked again and answered with another build again, is not ready', async () => {
  const h = swHarness(); await warm(h, true);
  h.state.routes['/'] = page('<p>shell b2', 'b2', 150);
  await (await h.request('/')).text();   // the launch's request, b2, still on its way
  assert.deepEqual(await prepareFor(h, 'b3'), [{ kind: 'pa-fresh', ok: true, ready: false }], 'the second ask brought b2 too');
});
