// 最近用的应用排在主页最前 · The app you just used is the first home card (R6), a real browser on a throwaway node.
// Owner 2026-12-18 (desktop, home v2), after using the Journal: "is it supposed to be on the top apps?" The three large
// cards were other apps. Each flow below opens the Journal one way, comes back Home, reloads: the Journal is first.
// Before web/app-order.js these failed: a reload inside the 400 ms debounce lost the open; a failed PUT was swallowed
// and the reload read the old order; a second tab with an older list wrote it back; an open before the profile
// arrived wiped the whole order to [notes].
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, api, OWNER_TOKEN } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORDER = ['redflags', 'school', 'technews', 'bible', 'tasks', 'notes'];   // the Journal last: the report's state
let port, root, web, browser;

before(async () => {
  if (skip) return;
  port = await freePort(); root = mkWebRoot({ port });
  const apps = path.join(root, 'workspace', 'apps');
  for (const [s, t] of [['redflags', 'Red Flags'], ['school', 'School Helper'], ['technews', 'Tech News'], ['bible', 'Bible'], ['tasks', 'Tasks']]) {
    fs.mkdirSync(path.join(apps, s), { recursive: true });
    fs.writeFileSync(path.join(apps, s, 'index.html'), `<!doctype html><title>${t}</title><body>${t}</body>`);
    fs.writeFileSync(path.join(apps, s, 'meta.json'), JSON.stringify({ title: t }));
  }
  fs.mkdirSync(path.join(apps, 'notes'), { recursive: true });
  for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(REPO, 'shared-apps', 'notes', f), path.join(apps, 'notes', f));
  web = startWeb(root); await waitReady(port);
  browser = await chromium.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); if (root) rmTemp(root); });

const putOrder = (o) => api(port, '/api/profile', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ appOrder: o }) });
const nodeOrder = async () => (await (await api(port, '/api/profile')).json()).appOrder;
async function context() {
  await putOrder(ORDER);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addInitScript((tok) => { try { localStorage.setItem('pa_session', tok); } catch { /* the app frame: no storage */ } }, OWNER_TOKEN);
  return ctx;
}
const homeUp = (p) => p.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#hStart .ecard'), null, { timeout: 15000 });
async function launch(ctx) { const p = await ctx.newPage(); await p.goto(`http://127.0.0.1:${port}/`); await homeUp(p); return p; }
const firstCard = (p) => p.evaluate(() => document.querySelector('#hStart .ecard').dataset.es);
const settledFirst = (p, slug) => p.waitForFunction((s) => document.querySelector('#hStart .ecard')?.dataset.es === s, slug, { timeout: 5000 }).then(() => true, () => false);
const openJournal = (p) => p.click('#eApps .ecard[data-es="notes"][data-eu="owner"]');
async function reloadFirst(p) { await p.reload(); await homeUp(p); await settledFirst(p, 'notes'); return firstCard(p); }

// Check request order at dispatch. A browser with six connections can otherwise queue
// the profile behind background work and delay the first correctly ordered home screen.
test('home requests the profile and app list before usage reporting', { skip, timeout: 30000 }, async () => {
  const ctx = await context();
  try {
    await ctx.addInitScript(() => {
      const fetch = window.fetch;
      window.requests = [];
      window.fetch = (url, opts) => {
        window.requests.push(new URL(url.url || url, location.href).pathname);
        return fetch(url, opts);
      };
    });
    const p = await launch(ctx);
    await p.waitForFunction(() => requests.includes('/api/usage'));
    const sent = await p.evaluate(() => requests);
    assert.ok(sent.includes('/api/ping'));
    const background = sent.indexOf('/api/usage');
    for (const path of ['/api/profile', '/api/apps']) {
      assert.ok(sent.indexOf(path) > sent.indexOf('/api/ping') && sent.indexOf(path) < background, path);
    }
    assert.equal(await firstCard(p), ORDER[0]);
  } finally { await ctx.close(); }
});

test('opened from its tile: Home and a reload show the Journal first', { skip, timeout: 60000 }, async () => {
  const ctx = await context(), p = await launch(ctx);
  await openJournal(p); await p.evaluate(() => goHome());
  assert.ok(await settledFirst(p, 'notes'), 'Home: the Journal is the first card');
  assert.equal(await reloadFirst(p), 'notes', 'after a reload too');
  assert.equal((await nodeOrder())[0], 'notes', 'and on the node');
  await ctx.close();
});

test('reloaded at once after opening: the open is not lost', { skip, timeout: 60000 }, async () => {
  const ctx = await context(), p = await launch(ctx);
  await openJournal(p); await p.reload(); await homeUp(p);
  assert.ok(await settledFirst(p, 'notes'), 'the Journal is first after the quick reload');
  await p.waitForFunction(() => !PAAppOpened.pending().length, null, { timeout: 5000 });
  assert.equal((await nodeOrder())[0], 'notes', 'the node has it');
  await ctx.close();
});

test('the order PUT fails: the Journal stays first after a reload, and the next boot delivers it (R5)', { skip, timeout: 60000 }, async () => {
  const ctx = await context(), p = await launch(ctx);
  // The page's own fetch refuses the PUT (Playwright's route does not see a keepalive request in Chromium).
  await p.evaluate(() => { const f = window.fetch; window.fetch = (u, o) => (o && o.method === 'PUT' && String(u).endsWith('/api/profile')
    ? Promise.resolve(new Response('{}', { status: 500 })) : f(u, o)); });
  await openJournal(p); await p.evaluate(() => goHome());
  assert.ok(await settledFirst(p, 'notes'), 'Home: first while the node has not taken it');
  assert.equal((await nodeOrder())[0], 'redflags', 'the node really never got it (no vacuous pass)');
  assert.deepEqual(await p.evaluate(() => PAAppOpened.pending()), ['notes'], 'kept on this device');
  assert.equal(await reloadFirst(p), 'notes', 'a reload (the PUT works again) still shows it first');
  await p.waitForFunction(() => !PAAppOpened.pending().length, null, { timeout: 5000 });
  assert.equal((await nodeOrder())[0], 'notes', 'the boot sent it again');
  await ctx.close();
});

test('a second tab with an older order does not push the Journal off the top cards', { skip, timeout: 60000 }, async () => {
  const ctx = await context(), a = await launch(ctx), b = await launch(ctx);
  await openJournal(a); await a.evaluate(() => goHome()); await settledFirst(a, 'notes');
  await a.waitForFunction(() => !PAAppOpened.pending().length, null, { timeout: 5000 });
  await b.evaluate(() => openApp(UID, 'school', 'School Helper'));   // tab b still holds the order before the Journal
  await b.waitForFunction(() => !PAAppOpened.pending().length, null, { timeout: 5000 });
  assert.deepEqual((await nodeOrder()).slice(0, 2), ['school', 'notes']);
  await a.reload(); await homeUp(a); await settledFirst(a, 'school');
  const cards = await a.evaluate(() => [...document.querySelectorAll('#hStart .ecard')].map((e) => e.dataset.es));
  assert.deepEqual(cards.slice(0, 2), ['school', 'notes'], 'the Journal is still a top card, second to the newer open');
  await ctx.close();
});

test('opened before the profile arrived: the rest of the order is kept', { skip, timeout: 60000 }, async () => {
  const ctx = await context();
  await ctx.route('**/api/profile', async (r) => { if (r.request().method() === 'GET') await new Promise((res) => setTimeout(res, 2000)); return r.continue(); });
  const p = await ctx.newPage(); await p.goto(`http://127.0.0.1:${port}/`);
  await p.waitForFunction(() => typeof openApp === 'function' && typeof UID === 'string' && UID, null, { timeout: 15000 });
  await p.evaluate(() => openApp(UID, 'notes', 'Journal'));
  await p.waitForFunction(() => ME && Array.isArray(ME.appOrder) && !PAAppOpened.pending().length, null, { timeout: 15000 });
  assert.deepEqual(await nodeOrder(), ['notes', 'redflags', 'school', 'technews', 'bible', 'tasks'], 'not wiped to [notes]');
  await p.evaluate(() => goHome());
  assert.ok(await settledFirst(p, 'notes'));
  await ctx.close();
});

// ── ▲/▼ after an open (review of 2c319557, blocker 1 and 2): the manual move must survive a reload ──
const drawer = (p) => p.evaluate(() => [...document.querySelectorAll('#dApps .dapp')].map((d) => d.dataset.n));
const drawerFirst = (p, s) => p.waitForFunction((x) => document.querySelector('#dApps .dapp')?.dataset.n === x, s, { timeout: 5000 });
const cards = (p) => p.evaluate(() => [...document.querySelectorAll('#hStart .ecard')].map((e) => e.dataset.es));
async function nodeHead(want) {   // the node's order, polled: a move PUT is answered after the tap
  for (let i = 0; i < 50; i++) { const o = await nodeOrder(); if (want.every((s, k) => o[k] === s)) return o; await new Promise((r) => setTimeout(r, 100)); }
  return nodeOrder();
}
async function reloadSettled(p) {
  await p.reload(); await homeUp(p);
  await p.waitForFunction(() => !PAAppOpened.pending().length, null, { timeout: 5000 });
  await new Promise((r) => setTimeout(r, 600));   // GUESSED: longer than one local PUT; a boot resend would show by now
  return cards(p);
}

test('move down after an open the node never confirmed, then reload: the move stays', { skip, timeout: 60000 }, async () => {
  const ctx = await context(), p = await launch(ctx);
  await p.evaluate(() => { window.__failPut = true; const f = window.fetch; window.fetch = (u, o) => (window.__failPut && o && o.method === 'PUT'
    && String(u).endsWith('/api/profile') ? Promise.resolve(new Response('{}', { status: 500 })) : f(u, o)); });
  await openJournal(p); await p.evaluate(() => goHome());
  assert.ok(await settledFirst(p, 'notes')); await drawerFirst(p, 'notes');
  assert.deepEqual(await p.evaluate(() => PAAppOpened.pending()), ['notes'], 'unconfirmed (no vacuous pass)');
  await p.evaluate(() => { window.__failPut = false; moveApp('notes', 1); });
  await drawerFirst(p, 'redflags'); assert.deepEqual((await drawer(p)).slice(0, 2), ['redflags', 'notes'], 'the move shows');
  assert.deepEqual((await nodeHead(['redflags', 'notes'])).slice(0, 2), ['redflags', 'notes'], 'the node took the move');
  assert.deepEqual((await reloadSettled(p)).slice(0, 2), ['redflags', 'notes'], 'after a reload the Journal stays moved down');
  assert.deepEqual((await nodeOrder()).slice(0, 2), ['redflags', 'notes'], 'no boot resend undid it');
  await ctx.close();
});

test('two quick opens, then a move, then reload: the move stays', { skip, timeout: 60000 }, async () => {
  const ctx = await context(), p = await launch(ctx);
  await p.evaluate(() => { openApp(UID, 'notes', 'Journal'); openApp(UID, 'bible', 'Bible'); goHome(); });
  await drawerFirst(p, 'bible');
  await p.evaluate(() => moveApp('bible', 1));
  await drawerFirst(p, 'notes'); assert.deepEqual((await drawer(p)).slice(0, 2), ['notes', 'bible']);
  assert.deepEqual((await nodeHead(['notes', 'bible'])).slice(0, 2), ['notes', 'bible'], 'the node took the move');
  assert.deepEqual(await p.evaluate(() => PAAppOpened.pending()), [], 'no open is left kept');
  assert.deepEqual((await reloadSettled(p)).slice(0, 2), ['notes', 'bible'], 'the Bible stays second after a reload');
  assert.deepEqual((await nodeOrder()).slice(0, 2), ['notes', 'bible']);
  await ctx.close();
});

// ── The order the user SEES is the order a ▲/▼ press applies to (web/app-order.js shownOrder), review of ee10488c ──
// Apps made after this device's first listing are new to it (the fresh rank); they are created on disk after a first load.
const appsDir = () => path.join(root, 'workspace', 'apps');
function makeApps(slugs) {
  for (const s of slugs) {
    fs.mkdirSync(path.join(appsDir(), s), { recursive: true });
    fs.writeFileSync(path.join(appsDir(), s, 'index.html'), `<!doctype html><title>${s}</title><body>${s}</body>`);
  }
}
function dropApps(slugs) {   // moved out of the apps folder (not removed): the later tests see the six apps again
  for (const s of slugs) fs.renameSync(path.join(appsDir(), s), path.join(root, `gone-${s}-${Date.now()}`));
}
const drawerIs = (p, want) => p.waitForFunction((w) => JSON.stringify([...document.querySelectorAll('#dApps .dapp')].map((d) => d.dataset.n)) === w,
  JSON.stringify(want), { timeout: 5000 }).then(() => true, () => false);
async function nodeIs(want) {   // polled: a move's PUT is answered after the press
  for (let i = 0; i < 50; i++) { const o = await nodeOrder(); if (JSON.stringify(o) === JSON.stringify(want)) return o; await new Promise((r) => setTimeout(r, 100)); }
  return nodeOrder();
}
// One press, checked: the drawer right after it, the node's stored order (restricted to what it holds), the drawer after a
// reload, and the pressed app one place up or down with no other app changing place.
async function pressAndCheck(p, before, slug, dir) {
  const i = before.indexOf(slug), want = [...before];
  [want[i], want[i + dir]] = [want[i + dir], want[i]];
  await p.evaluate(([s, d]) => moveApp(s, d), [slug, dir]);
  const label = `${slug} ${dir < 0 ? 'up' : 'down'} from ${before.join(',')}`;
  assert.ok(await drawerIs(p, want), `${label}: the drawer right after the press ${JSON.stringify(await drawer(p))}`);
  const node = await nodeIs(want);
  assert.deepEqual(want.filter((s) => node.includes(s)), node, `${label}: the node's stored order`);
  await p.reload(); await homeUp(p);
  assert.ok(await drawerIs(p, want), `${label}: the drawer after a reload ${JSON.stringify(await drawer(p))}`);
  assert.deepEqual(await p.evaluate(() => PAAppOpened.pending()), [], 'nothing kept that a boot could resend');
}

test('the reviewer\'s flow: a fresh app first, Move up on redflags puts redflags first and it stays after a reload', { skip, timeout: 60000 }, async () => {
  const ctx = await context(), p = await launch(ctx);   // this device's first listing: the six apps
  makeApps(['fresh']);
  try {
    await p.reload(); await homeUp(p);
    const before = ['fresh', ...ORDER];
    assert.ok(await drawerIs(p, before), `fresh is first in the drawer ${JSON.stringify(await drawer(p))}`);
    await pressAndCheck(p, before, 'redflags', -1);
    assert.deepEqual(await nodeOrder(), ['redflags', 'fresh', 'school', 'technews', 'bible', 'tasks', 'notes']);
  } finally { dropApps(['fresh']); await ctx.close(); }
});

test('every legal press on fresh, never-ordered and ordered apps: drawer, node and reload agree', { skip, timeout: 240000 }, async () => {
  // fresh1: new and not ordered; fresh2: new but ordered (opened on another device); tasks: old, never ordered.
  const STORED = ['school', 'fresh2', 'redflags', 'technews', 'bible', 'notes'];
  const SHOWN = ['fresh1', 'school', 'fresh2', 'redflags', 'technews', 'bible', 'notes', 'tasks'];
  const ctx = await context(), p = await launch(ctx);
  makeApps(['fresh1', 'fresh2']);
  try {
    let presses = 0;
    for (let i = 0; i < SHOWN.length; i++) {
      for (const dir of [-1, 1]) {
        if (i + dir < 0 || i + dir >= SHOWN.length) continue;
        assert.equal((await putOrder(STORED)).status, 200);
        await p.reload(); await homeUp(p);
        assert.ok(await drawerIs(p, SHOWN), `the arrangement before the press ${JSON.stringify(await drawer(p))}`);
        await pressAndCheck(p, SHOWN, SHOWN[i], dir); presses++;
      }
    }
    assert.equal(presses, 2 * (SHOWN.length - 1), 'every legal press ran');
  } finally { dropApps(['fresh1', 'fresh2']); await ctx.close(); }
});

// The node's answer re-draws Home when it differs from this device's view (another device's opens): PROFILE_READY →
// PAAppOpened.send → loadApps. That re-draw must leave what the member is doing alone: the text typed in the ask box and its
// focus, the Home scroll position, an open ⋯ menu.
async function redrawWithKeptOpen(p, slug, other) {
  await putOrder(other);   // another device reordered meanwhile: the answer differs from what this page shows
  const n = await p.evaluate((s) => { window.__renders = window.__renders || 0; if (!window.__wrapped) { window.__wrapped = 1; const r = PAHome.render; PAHome.render = (a) => { window.__renders++; return r(a); }; }
    PASW.remember('pa_app_opened', { [UID]: [{ s, q: Date.now() }] }); PAAppOpened.send(); return window.__renders; }, slug);   // an open the node never confirmed
  await p.waitForFunction(([k, second]) => window.__renders > k && document.querySelectorAll('#hStart .ecard')[1]?.dataset.es === second, [n, other[0]], { timeout: 5000 });
}
test('the re-draw after the node answers keeps typed text, focus, scroll and an open ⋯ menu', { skip, timeout: 60000 }, async () => {
  const ctx = await context(), p = await ctx.newPage();
  await p.setViewportSize({ width: 390, height: 520 }); await p.goto(`http://127.0.0.1:${port}/`); await homeUp(p);
  await p.evaluate(() => PATips.dismiss());   // a first-use tip would take the first tap below
  await p.fill('#box', 'half a question'); await p.focus('#box');
  const at = await p.evaluate(() => { const e = document.querySelector('#emptyState'); e.scrollTop = 40; return e.scrollTop; });
  assert.ok(at > 0, 'CONTROL: Home scrolls at this size');
  await redrawWithKeptOpen(p, 'notes', ['tasks', ...ORDER.filter((s) => s !== 'tasks')]);
  assert.deepEqual(await p.evaluate(() => ({ v: $('#box').value, f: document.activeElement === $('#box'), y: $('#emptyState').scrollTop })),
    { v: 'half a question', f: true, y: at }, 'typed text, focus and scroll survive the re-draw');
  await p.click('#hmore'); await p.locator('#hmenu').waitFor();
  await redrawWithKeptOpen(p, 'bible', ['school', ...ORDER.filter((s) => s !== 'school')]);
  assert.equal(await p.evaluate(() => !$('#hmenu').hidden), true, 'the open ⋯ menu stays open');
  assert.equal(await p.evaluate(() => $('#box').value), 'half a question', 'and the text is still there');
  await ctx.close();
});
