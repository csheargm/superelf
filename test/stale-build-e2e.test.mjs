// After a deploy the page moves to the new build only when nothing is in use（部署后自动更新，只在未使用时）, in a REAL
// browser (docs/adr/0067, web/update.js, R6): the real web.mjs on a throwaway root behind a shaping proxy, the real worker
// and its offline cache, the shipped Bible and Journal, generated data only. The poll goes in short through config
// (offline.update_poll_ms), never by editing constants. PA_E2E_ENGINE=webkit runs it in iPad Safari's engine.
// A return to the page is played by the page's own visibilitychange with document.visibilityState set (a headless tab
// cannot be hidden); a launch is a real new page of the same browser profile.
// USER FLOWS (NEW = fails on origin/main, which reloads an idle page at any check and only shows the line at launch):
//  a. NEW  relaunch with the shell slower than the shell limit and "open last app on launch" on: the new build runs
//          within seconds with no tap, the Bible on the same chapter.
//  b.      a page hidden over a deploy, then shown: it reloads by itself to the new build, the same chapter.
//  c. NEW  the same, but the reader taps in the app before the answer: no reload; the line shows.
//  d. NEW  a page in use over a deploy (ink being written, the note open, a draft in the composer): no reload in 3 polls,
//          the line shows, every stroke reaches the node, the note stays open, the draft stays.
//  e.      the node unreachable on a return and at a launch: no reload, no loop, the cached page keeps working.
//  g. NEW  Settings names the node's build under the running one, and says so when it cannot be read.
// f (the node still serves the old shell after the reload: one reload, then the line, no loop) is in
// test/boot-first-e2e.test.mjs, beside the boot-first case it changes.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { skip, chromium, drawMode, putListAway } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';
import { startShapeProxy } from './helpers-shape-proxy.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { HEAD_TTL_MS } from '../lib/buildid.mjs';
import { readNoteJson } from '../lib/page-store.mjs';

const ENG = process.env.PA_E2E_ENGINE || 'chromium';
const SHA = (c) => c.repeat(7).padEnd(40, '0');   // a..f: the build id's git half is hex (lib/buildid.mjs)
const POLL_MS = 3000;          // offline.update_poll_ms here: 3 polls in 9 s
const SHELL_SLOW_MS = 3000;    // past the shell limit (shell_timeout_ms 2000), under the read limit an update reload waits (10000)
const DWELL_MS = 5000;         // the Bible keeps a chapter in its reading history after RH_DWELL_MS (4 s): the place a launch restores
const API_SLOW_MS = 2500;      // case c: the /api/build answer comes after the reader's tap
let N, browser;

async function node() {
  const port = await freePort(), root = mkWebRoot({ port, extraConfig: { offline: { apps: ['bible', 'notes'], bible_prefetch: false, sync_ms: 150, update_poll_ms: POLL_MS } } });
  fs.writeFileSync(path.join(root, 'REVISION'), `${SHA('a')}\n2026-12-19\n`);
  fs.symlinkSync(path.join(ROOT, 'bible-data'), path.join(root, 'bible-data'));
  for (const slug of ['bible', 'notes']) {
    const d = path.join(root, 'workspace', 'apps', slug); fs.mkdirSync(d, { recursive: true });
    for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'workspace', 'apps', slug, f), path.join(d, f));
  }
  seedNotes(path.join(root, 'workspace', 'data', 'notes'));
  const web = startWeb(root); await waitReady(port);
  const proxy = await startShapeProxy(port);
  // A deploy: the new REVISION (read by the node within HEAD_TTL_MS), and the app pages rebuilt (the node caches a built
  // page by its file's stamp; a real deploy restarts it).
  const deploy = async (c) => {
    fs.writeFileSync(path.join(root, 'REVISION'), `${SHA(c)}\n2026-12-19\n`); const t = Date.now() / 1000 + 1;
    for (const slug of ['bible', 'notes']) fs.utimesSync(path.join(root, 'workspace', 'apps', slug, 'index.html'), t, t);
    await new Promise((r) => setTimeout(r, HEAD_TTL_MS + 500));
  };
  return { root, web, proxy, url: `http://127.0.0.1:${proxy.port}/`, deploy, notes: path.join(root, 'workspace', 'data', 'notes') };
}
// One note of 2 pages, one stroke on each (generated data).
function seedNotes(d) {
  fs.mkdirSync(d, { recursive: true });
  const created = Date.UTC(2026, 0, 1, 9), id = 'n1';
  const pages = [0, 1].map((j) => ({ id: `${id}p${j}`, created, updated: created, images: [], pageHtml: `<p>${id} page ${j + 1}</p>`,
    strokes: [{ id: `${id}p${j}s0`, c: '#202020', w: 0.02, p: [[0.1, 0.3, 0.5], [0.9, 0.31, 0.5]] }] }));
  fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created, updated: created, pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [{ id, title: id, created, updated: created, preview: '', pc: 2 }] }));
}
const strokesOnDisk = (id) => readNoteJson(path.join(N.notes, `entry-${id}.json`)).pages.reduce((n, p) => n + (p.strokes || []).length, 0);

before(async () => { if (skip) return; N = await node(); browser = await chromium.launch(); });
after(async () => { if (browser) await browser.close(); if (N) { await N.proxy.close(); await stopWeb(N.web); rmTemp(N.root); } });

// Each top-level load of a tab counts itself in that tab's sessionStorage: a reload is a load.
async function context() {
  const ctx = await browser.newContext({ viewport: { width: 820, height: 1180 } });
  await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); if (window === window.top) sessionStorage.setItem('e2e_loads', String(Number(sessionStorage.getItem('e2e_loads') || 0) + 1)); } catch { /* the sandboxed app frame has no storage */ } }, OWNER_TOKEN);
  return ctx;
}
const loads = async (p) => { for (let i = 0; i < 40; i++) { const n = await p.evaluate(() => Number(sessionStorage.getItem('e2e_loads'))).catch(() => null); if (n != null) return n; await p.waitForTimeout(250); } return null; };
const footerBuild = (p) => p.evaluate(() => { const m = /\bv\d[^ ]* · (.+)$/.exec(((document.querySelector('#ver-lbl') || {}).textContent || '').trim()); return m ? m[1] : ''; }).catch(() => '');
async function buildBy(p, c, ms) { let b = ''; for (const end = Date.now() + ms; Date.now() < end;) { b = await footerBuild(p); if (b.startsWith(c.repeat(7))) return b; await p.waitForTimeout(250); } return b; }
const lineOn = (p) => p.evaluate(() => !!document.querySelector('#updBar.on')).catch(() => false);
const why = (p) => p.evaluate(() => (typeof PAUpdate.last === 'function' ? PAUpdate.last() : '')).catch(() => '');
// The page's return: the state a hidden page reports, and the event the browser sends.
const setVisible = (p, on) => p.evaluate((v) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (v ? 'visible' : 'hidden') });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => !v });
  document.dispatchEvent(new Event('visibilitychange'));
}, on);
// A shell on a fast link: signed in, the worker in control, the node's config in hand (origin/main has no pollMs: it runs on).
async function shell(ctx) {
  N.proxy.rule = () => 0;
  const p = await ctx.newPage();
  await p.goto(N.url);
  await p.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'), null, { timeout: 30000 });
  await p.waitForFunction((ms) => navigator.serviceWorker.controller && PASW.status().bundle === 'ok' && (typeof PACacheFirst.pollMs !== 'function' || PACacheFirst.pollMs() === ms), POLL_MS, { timeout: 30000 });
  return p;
}
async function appFrame(p, isIt, ms = 30000) {
  for (const end = Date.now() + ms; Date.now() < end;) {
    for (const f of p.frames()) if (f !== p.mainFrame() && await f.evaluate(isIt).catch(() => false)) return f;
    await p.waitForTimeout(100);
  }
  return null;
}
const BIBLE_READY = () => typeof goChapter === 'function' && document.querySelectorAll('.verse').length > 3 && !ANN_LOADING;   // eslint-disable-line no-undef
const JOURNAL_READY = () => typeof openEntry === 'function' && typeof curId !== 'undefined' && !!document.querySelector('.pan-ink') && !document.querySelector('.pan-lock.on');   // eslint-disable-line no-undef
async function openIn(p, slug, ready) { await p.evaluate((s) => openApp('owner', s, s), slug); const f = await appFrame(p, ready); assert.ok(f, `${slug} opened`); return f; }
// The Bible on chapter [b, c], read long enough to be the chapter a launch brings back.
async function bibleAt(p, b, c) {
  const f = await openIn(p, 'bible', BIBLE_READY);
  await f.evaluate(([b, c]) => goChapter(b, c), [b, c]);   // eslint-disable-line no-undef
  await f.waitForFunction(([b, c]) => bookIdx === b && chapter === c && document.querySelectorAll('.verse').length > 3 && !ANN_LOADING, [b, c], { timeout: 20000 });   // eslint-disable-line no-undef
  await p.waitForTimeout(DWELL_MS);
  return f;
}
async function sameChapter(p, b, c) {
  const f = await appFrame(p, BIBLE_READY);
  assert.ok(f, 'the Bible is open again');
  await f.waitForFunction(([b, c]) => bookIdx === b && chapter === c, [b, c], { timeout: 20000 }).catch(() => null);   // eslint-disable-line no-undef
  assert.deepEqual(await f.evaluate(() => [bookIdx, chapter]), [b, c], 'the same chapter');   // eslint-disable-line no-undef
}
// Settings opened: → {run, node} (the footer line, and the node's line under it once it reads).
async function settingsLines(p, want) {
  await p.evaluate(() => document.querySelector('#settings').click());
  await p.waitForFunction((re) => new RegExp(re).test((document.querySelector('#ver-node') || {}).textContent || ''), want.source, { timeout: 25000 }).catch(() => null);
  return p.evaluate(() => ({ run: document.querySelector('#ver-lbl').textContent.trim(), node: ((document.querySelector('#ver-node') || {}).textContent || '').trim(), shown: !!document.querySelector('#ver-node:not([hidden])') }));
}

test('a. NEW relaunch, the shell slower than its limit, "open last app on launch" on: the new build with no tap, the Bible on the same chapter', { skip, timeout: 150000 }, async () => {
  const ctx = await context(), w = await shell(ctx);
  await w.evaluate(() => localStorage.setItem('pa_lastapp_on', '1'));
  await bibleAt(w, 18, 23);   // Psalm 23
  let kept = false;   // the prefetch keeps the Bible page of this build on the device: the launch opens it from there
  for (let i = 0; i < 150 && !kept; i++) { kept = await w.evaluate(async () => !!(await caches.match('/app/owner/bible/', { ignoreVary: true }))); if (!kept) await w.waitForTimeout(200); }
  assert.ok(kept, 'the Bible page is kept on the device');
  await w.evaluate(() => { goHome(); localStorage.removeItem('pa_last_app_run'); });   // this page's "app on screen" mark: the launch must not read it as a crash
  await N.deploy('b');
  N.proxy.rule = (u) => (u === '/' || u === '/index.html' ? SHELL_SLOW_MS : 0);
  const p = await ctx.newPage(), t0 = Date.now();
  p.goto(N.url, { waitUntil: 'commit', timeout: 30000 }).catch(() => { /* the slow shell is the case */ });
  let first = ''; for (let i = 0; i < 300 && !first; i++) { first = await footerBuild(p); if (!first) await p.waitForTimeout(50); }
  await w.close();   // open over the deploy: Playwright's WebKit gives a restarted worker an empty view of its caches (test/cache-first-e2e.test.mjs)
  assert.match(first, /^aaaaaaa/, 'the launch came from the device (the build before the deploy): the case ran (R14)');
  const b = await buildBy(p, 'b', 30000), ms = Date.now() - t0;
  console.log(`# ${ENG} a: the new build on screen ${ms} ms after the launch (shell held ${SHELL_SLOW_MS} ms), no tap; loads ${await loads(p)}`);
  assert.match(b, /^bbbbbbb/, 'the page moved to the new build by itself');
  assert.ok(ms < 20000, `within seconds (${ms} ms)`);
  assert.equal(await loads(p), 2, 'exactly one automatic reload');
  assert.equal(await lineOn(p), false, 'nothing to tap');
  await sameChapter(p, 18, 23);
  N.proxy.rule = () => 0; await ctx.close();
});

test('b. a page hidden over a deploy, then shown: it reloads by itself to the new build, on the same chapter', { skip, timeout: 150000 }, async () => {
  const ctx = await context(), p = await shell(ctx);
  await bibleAt(p, 44, 8);   // Romans 8
  const n0 = await loads(p);
  await setVisible(p, false);
  await N.deploy('c');
  const t0 = Date.now(); await setVisible(p, true);
  const b = await buildBy(p, 'c', 20000);
  console.log(`# ${ENG} b: the new build ${Date.now() - t0} ms after the return`);
  assert.match(b, /^ccccccc/, 'the return took the new build, no tap');
  assert.equal(await loads(p), n0 + 1, 'one reload');
  assert.equal(await lineOn(p), false);
  await sameChapter(p, 44, 8);
  await ctx.close();
});

test('c, g. NEW a tap right after the return, before the answer: no reload, the line; Settings names both builds', { skip, timeout: 150000 }, async () => {
  const ctx = await context(), p = await shell(ctx);
  const f = await bibleAt(p, 39, 5);   // Matthew 5
  await f.evaluate(() => { window.__samePage = true; });
  const n0 = await loads(p), from = await footerBuild(p);
  await setVisible(p, false);
  await N.deploy('d');
  N.proxy.rule = (u) => (u.startsWith('/api/build') ? API_SLOW_MS : 0);
  await setVisible(p, true);
  const box = await p.locator('#fr').boundingBox();
  await p.mouse.click(box.x + box.width / 2, box.y + box.height * 0.7);   // the reader taps the page at once
  await p.waitForFunction(() => document.querySelector('#updBar.on'), null, { timeout: 20000 }).catch(() => null);
  await p.waitForTimeout(2 * POLL_MS);
  const w = await why(p);
  console.log(`# ${ENG} c: line ${await lineOn(p)}; why ${w}; loads ${await loads(p)} (was ${n0})`);
  assert.equal(await loads(p), n0, 'no reload: the page is in use');
  assert.equal(await footerBuild(p), from);
  assert.equal(await f.evaluate(() => window.__samePage).catch(() => false), true, 'the same Bible page');
  assert.equal(await lineOn(p), true, 'the line offers the new build');
  N.proxy.rule = () => 0;
  const s = await settingsLines(p, /ddddddd/);
  console.log(`# ${ENG} g: ${JSON.stringify(s)}`);
  assert.ok(s.shown && s.run.includes(from), `the running build in the footer: ${s.run}`);
  assert.match(s.node, /^节点上的版本 · On the node: v.* · ddddddd.* · 尚未运行 · not running yet$/, 'the node\'s build under it, marked as not running');
  await ctx.close();
});

// A pen on the live page, as the Pencil's PointerEvents (page-width units, as test/note-finger-erase-e2e.test.mjs).
const pen = (f, t, fx, fy) => f.evaluate(([t, fx, fy]) => { const ink = document.querySelector('.pan-ink'), r = ink.getBoundingClientRect();
  ink.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'pen', pointerId: 71, isPrimary: true, clientX: r.left + fx * r.width, clientY: r.top + fy * r.width, buttons: t === 'pointerup' ? 0 : 1, pressure: t === 'pointerup' ? 0 : 0.5 })); }, [t, fx, fy]);

test('d. NEW a page in use over a deploy (ink, the note open, a draft): no reload in 3 polls, the line, every stroke on the node', { skip, timeout: 180000 }, async () => {
  const ctx = await context(), p = await shell(ctx);
  const f = await openIn(p, 'notes', JOURNAL_READY);
  await f.evaluate(() => { if (window.PAAppBar && PAAppBar.state().mounted) PAAppBar.hold(true); window.__samePage = true; });
  if (await putListAway(p, f)) await p.waitForTimeout(300);
  await drawMode(f);
  await f.evaluate(() => document.querySelector('.pan-tool[data-tool=pen]').click());
  const id = await f.evaluate(() => curId), before = strokesOnDisk(id), n0 = await loads(p), from = await footerBuild(p);   // eslint-disable-line no-undef
  await p.evaluate(() => { document.querySelector('#box').value = 'a draft not yet sent'; });
  await N.deploy('e');
  let drawn = 0;
  for (const end = Date.now() + 3 * POLL_MS + 1000; Date.now() < end; drawn++) {   // writing through 3 polls
    const y = 0.2 + 0.05 * (drawn % 8);
    await pen(f, 'pointerdown', 0.2, y); for (const x of [0.3, 0.4, 0.5]) await pen(f, 'pointermove', x, y); await pen(f, 'pointerup', 0.5, y);
    await p.waitForTimeout(700);
  }
  await p.waitForFunction(() => document.querySelector('#updBar.on'), null, { timeout: 10000 }).catch(() => null);
  console.log(`# ${ENG} d: ${drawn} strokes over 3 polls; line ${await lineOn(p)}; loads ${await loads(p)} (was ${n0}); why ${await why(p)}`);
  assert.ok(drawn >= 5, `the pen wrote through the polls (${drawn} strokes; R14)`);
  assert.equal(await loads(p), n0, 'never reloaded while in use');
  assert.equal(await footerBuild(p), from);
  assert.equal(await lineOn(p), true, 'the poll saw the deploy: the line');
  assert.equal(await f.evaluate(() => window.__samePage && curId).catch(() => null), id, 'the note stays open, the same page');   // eslint-disable-line no-undef
  assert.equal(await p.evaluate(() => document.querySelector('#box').value), 'a draft not yet sent', 'the draft stays');
  for (let i = 0; i < 60 && strokesOnDisk(id) < before + drawn; i++) await p.waitForTimeout(250);
  assert.equal(strokesOnDisk(id), before + drawn, 'every stroke reached the node');
  await ctx.close();
});

test('e, g. the node unreachable on a return and at a launch: no reload, no loop, the cached page works; Settings says it cannot read', { skip, timeout: 180000 }, async () => {
  const ctx = await context(), p = await shell(ctx);
  const from = await footerBuild(p), n0 = await loads(p);
  await setVisible(p, false);
  N.proxy.rule = () => 'drop';   // the node is gone (a cut connection), with a deploy behind it
  await N.deploy('f');
  const asked = N.proxy.log.seen.length;
  await setVisible(p, true); await p.waitForTimeout(8000);
  const tried = N.proxy.log.seen.slice(asked).filter((k) => k.startsWith('GET /api/build')).length;
  console.log(`# ${ENG} e: return: /api/build tried ${tried}; loads ${await loads(p)} (was ${n0}); why ${await why(p)}`);
  assert.ok(tried >= 1, 'the return asked (R14: the case ran)');
  assert.equal(await loads(p), n0, 'no reload on the return');
  assert.equal(await lineOn(p), false, 'nothing known, nothing offered');
  const s = await settingsLines(p, /Cannot read/);
  assert.equal(s.node, '读不到节点的版本 · Cannot read the node\'s build', 'Settings says so; no guess');
  // A launch with the node still unreachable: the shell from the device, no reload, no loop.
  const q = await ctx.newPage();
  q.goto(N.url, { waitUntil: 'commit', timeout: 30000 }).catch(() => { /* the cut link is the case */ });
  let b = ''; for (let i = 0; i < 300 && !b; i++) { b = await footerBuild(q); if (!b) await q.waitForTimeout(50); }
  await p.close();
  await q.waitForTimeout(15000);
  console.log(`# ${ENG} e: launch: build ${b}; loads ${await loads(q)}; why ${await why(q)}`);
  assert.equal(b, from, 'the cached shell (the build before the deploy)');
  assert.equal(await loads(q), 1, 'no reload, no loop');
  assert.equal(await footerBuild(q), from);
  assert.equal(await q.evaluate(() => typeof openApp === 'function' && !!document.querySelector('#ver-lbl')), true, 'the page works');
  N.proxy.rule = () => 0; await ctx.close();
});
