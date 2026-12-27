// 离线时不弹红色提示 · Offline shows no red notice, in a REAL browser at iPhone width (390x844, touch). Owner iPhone
// 2026-12-16, network off: a red notice stayed over a Journal note that opened, Settings could not save, and a note not
// on the device showed the same failure twice. The real web.mjs on a throwaway root with generated notes, behind the
// shaping proxy (test/helpers-shape-proxy.mjs); each case loads once online, then the link to the node is cut ('drop').
// PA_E2E_ENGINE=webkit runs it in iPhone Safari's engine. PA_SHOTS=<dir> saves the screenshots.
// TODO(R4 seam): over budget; split per surface (Journal / Bible / shell Settings) with the shared helpers above
// (context, warm, relaunch, seen, frameWhen) moved to a test/helpers-quiet-offline.mjs.
// USER FLOWS:
//  1. A Journal note this device holds opens offline: no red notice for 5 s, the Offline pill shows, and its stationery
//     picture is drawn from this device's copy.
//  2. Settings offline: two settings changed, Save closes the sheet with no error; both still set after a reload offline;
//     the account setting reaches the node once the link is back.
//  3. A note this device never opened: ONE calm grey line in the page (no notice), and it opens by itself when the
//     link is back.
//  4. The Bible offline: a chapter read before opens with no red notice; its Settings save offline too.
//  5. CONTROL, online with a real refusal (HTTP 500): the red notice and the sheet's error still show.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitFor, waitReady, stopWeb, api, OWNER_TOKEN, PNG_B64 } from './helpers-web.mjs';
import { startShapeProxy } from './helpers-shape-proxy.mjs';
import { rmTemp } from './helpers-tmp.mjs';

const SHOTS = process.env.PA_SHOTS || '';
const ENG = process.env.PA_E2E_ENGINE || 'chromium';
const PHONE = { width: 390, height: 844 };
const OPEN_MS = 60000;      // a cold app frame on a loaded runner; a pass is not slowed
const QUIET_MS = 5000;      // the owner's "stays on": no red notice for this long
const BACK_MS = 30000;      // the shell re-checks the node every 10 s while offline (OFF_RECHECK_MS): three beats
const MARK0 = 'CACHED-NOTE-4471', MARK1 = 'AWAY-NOTE-9302', PIC = 'uploads/stn-quiet.png';
const pg = (html) => ({ id: 'p0', created: 1, updated: 2, pageHtml: `<div>${html}</div>`, images: [], strokes: [] });
let port, root, web, proxy, browser;
const url = () => `http://127.0.0.1:${proxy.port}/`;

before(async () => {
  if (skip) return;
  port = await freePort();
  root = mkWebRoot({ port, extraConfig: { offline: { sync_ms: 150, bible_prefetch: false, read_timeout_ms: 2500 } } });
  fs.symlinkSync(path.join(ROOT, 'bible-data'), path.join(root, 'bible-data'));
  for (const a of ['notes', 'bible']) { const d = path.join(root, 'workspace', 'apps', a); fs.mkdirSync(d, { recursive: true });
    for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'workspace', 'apps', a, f), path.join(d, f)); }
  const d = path.join(root, 'workspace', 'data', 'notes'); fs.mkdirSync(d, { recursive: true });
  const now = Date.now();
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [
    { id: 'n0', title: 'Cached', created: now, updated: now, preview: '', pc: 1 },
    { id: 'n1', title: 'Away', created: now - 86400000, updated: now - 86400000, preview: '', pc: 1 }] }));
  fs.writeFileSync(path.join(d, 'entry-n0.json'), JSON.stringify({ v: 2, id: 'n0', created: 1, updated: 2, stationery: { id: PIC, source: 'picture' }, pages: [pg(MARK0)] }));
  fs.writeFileSync(path.join(d, 'entry-n1.json'), JSON.stringify({ v: 2, id: 'n1', created: 1, updated: 2, pages: [pg(MARK1)] }));
  const up = path.join(root, 'workspace', 'uploads'); fs.mkdirSync(up, { recursive: true });
  fs.writeFileSync(path.join(root, 'workspace', PIC), Buffer.from(PNG_B64, 'base64'));
  web = startWeb(root); await waitReady(port);
  proxy = await startShapeProxy(port);
  browser = await chromium.launch();
});
after(async () => { if (browser) await browser.close(); if (proxy) await proxy.close(); if (web) await stopWeb(web); if (root) rmTemp(root); });

const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `quiet-${ENG}-${name}.png`) }); };
const appFrame = (p, slug) => p.frames().find((f) => f !== p.mainFrame() && (f.url().includes(`/app/owner/${slug}/`) || f.url() === 'about:srcdoc')) || null;
async function frameWhen(p, slug, fn, what, ms = OPEN_MS, arg) {
  const t0 = Date.now();
  for (;;) {
    const f = appFrame(p, slug);
    if (f && await f.evaluate(fn, arg).catch(() => false)) return f;
    if (Date.now() - t0 > ms) {
      const diag = f && await f.evaluate(() => ({ url: location.href, text: ((document.querySelector('.pan-textlayer') || {}).textContent || '').slice(0, 80),
        lock: ((document.querySelector('.pan-lock') || {}).className || '') + ' ' + ((document.querySelector('.pan-lock') || {}).textContent || '').slice(0, 120),
        notice: ((document.getElementById('pa-notice') || {}).textContent || '').slice(0, 120), verses: document.querySelectorAll('.verse').length,
        body: document.body.innerText.slice(0, 200) })).catch((e) => String(e));
      const shell = await p.evaluate(() => ({ frames: [...document.querySelectorAll('iframe')].map((x) => x.id + ':' + (x.src || '').slice(-40)), dot: (document.querySelector('#dot') || {}).className,
        slug: typeof frameSlug === 'function' ? frameSlug() : '?' })).catch((e) => String(e));   // eslint-disable-line no-undef
      throw new Error(`${what}: not by ${ms} ms ${JSON.stringify({ frames: p.frames().map((x) => x.url().slice(-50)), diag, shell })}`);
    }
    await p.waitForTimeout(100);
  }
}
// A page function with its argument: Playwright sends a function's SOURCE, so a closed-over value would be undefined there.
const journalShows = (mark) => ({ fn: (m) => !!document.querySelector('.pan-textlayer') && document.querySelector('.pan-textlayer').textContent.includes(m) && !document.querySelector('.pan-lock.on'), arg: mark });
const bibleReady = { fn: () => typeof INK === 'object' && document.querySelectorAll('.verse').length > 5 && !ANN_LOADING };   // eslint-disable-line no-undef -- the Bible's own globals
// What a user sees: the red notice (is it on, and its text), the Offline pill, and every visible element in red.
const seen = (p, f) => Promise.all([
  f.evaluate(() => { const n = document.getElementById('pa-notice'), l = document.querySelector('.pan-lock.on');
    return { notice: !!(n && n.classList.contains('on')), noticeText: n ? n.textContent : '', lock: l ? l.textContent : '', calm: !!(l && l.classList.contains('calm')),
      lockRole: l ? l.getAttribute('role') : '' }; }),
  p.evaluate(() => { const o = document.getElementById('offLine'); return !!(o && o.classList.contains('on') && o.getClientRects().length); })]).then(([a, pill]) => ({ ...a, pill }));
async function quietFor(p, f, ms) {
  const t0 = Date.now(); let pillSeen = false;
  while (Date.now() - t0 < ms) { const s = await seen(p, f); assert.equal(s.notice, false, `no red notice (${s.noticeText})`); pillSeen ||= s.pill; await p.waitForTimeout(200); }
  return pillSeen;
}

async function context() {
  const ctx = await browser.newContext({ viewport: PHONE, hasTouch: true });
  await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed app frame has no storage */ } }, OWNER_TOKEN);
  return ctx;
}
// One open on a fast link: the app read once, so what it showed is on this device. The page stays open (goHome'd):
// Playwright's WebKit may give a restarted worker an empty view of its caches (as test/boot-first-e2e.test.mjs).
async function warm(ctx, slug, ready) {
  proxy.rule = () => 0;
  const p = await ctx.newPage(); await p.goto(url());
  await p.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'), null, { timeout: OPEN_MS });
  await p.waitForFunction(() => navigator.serviceWorker.controller && PASW.status().bundle === 'ok', null, { timeout: OPEN_MS });   // eslint-disable-line no-undef
  await p.evaluate((s) => { localStorage.setItem('pa_lastapp_on', '1'); openApp('owner', s, s); }, slug);   // eslint-disable-line no-undef
  const f = await frameWhen(p, slug, ready.fn, `warm ${slug}`, OPEN_MS, ready.arg);
  let kept = false;   // the app page is kept on this device, or an offline launch has nothing to show
  for (let i = 0; i < 150 && !kept; i++) { kept = await p.evaluate(async (s) => !!(await caches.match(`/app/owner/${s}/`, { ignoreVary: true })), slug); if (!kept) await p.waitForTimeout(200); }
  assert.ok(kept, `${slug}: the app page is kept on the device`);
  return { p, f };
}
async function relaunch(ctx, slug, ready, what) {
  const p = await ctx.newPage();
  p.goto(url(), { waitUntil: 'commit' }).catch(() => { /* the shell comes from this device: the node is cut */ });
  // The last app reopens by itself (ADR 0060 P2); when the boot guard declines (Playwright's WebKit, a page closed
  // mid-run), the user taps the app, as on the phone. This suite is about what the app shows, not that resume.
  await p.waitForFunction(() => typeof openApp === 'function', null, { timeout: OPEN_MS });   // eslint-disable-line no-undef
  for (let i = 0; i < 40 && !appFrame(p, slug); i++) await p.waitForTimeout(200);
  if (!appFrame(p, slug)) { console.log(`# ${ENG} ${what}: the app was tapped open`); await p.evaluate((s) => openApp('owner', s, s), slug); }   // eslint-disable-line no-undef
  const f = await frameWhen(p, slug, ready.fn, what, OPEN_MS, ready.arg);
  return { p, f };
}
const cut = () => { proxy.rule = () => 'drop'; };
const restore = () => { proxy.rule = () => 0; };
const profile = async () => (await api(port, '/api/profile')).json();
const removeTips = (f) => f.evaluate(() => document.querySelectorAll('.pat-tip').forEach((e) => e.remove()));
// The ⚙ sheet in an app frame: open it, wait for its read.
async function openSheet(f) {
  await removeTips(f);
  await f.evaluate(() => document.querySelector('.pag-gear').click());
  await f.waitForFunction(() => document.querySelector('.pag-ov.on') && !document.querySelector('.pag-go').disabled, null, { timeout: 15000 });
}
const sheetState = (f) => f.evaluate(() => { const ov = document.querySelector('.pag-ov'), m = document.querySelector('.pag-msg');
  const row = (re) => { const l = [...document.querySelectorAll('.pag-chk')].find((x) => re.test(x.textContent)); return l ? l.querySelector('input').checked : null; };
  return { open: ov.classList.contains('on'), msg: m.textContent, err: m.classList.contains('pag-err'),
    openAi: row(/Open AI notes|打开笔记时显示/), order: row(/Verse order|经文顺序/), print: (document.querySelector('.pag-dev-printInk') || {}).checked }; });
const clickRow = (f, re) => f.evaluate((src) => { const l = [...document.querySelectorAll('.pag-chk')].find((x) => new RegExp(src).test(x.textContent)); l.querySelector('input').click(); }, re.source);

test('1 + 3. Journal offline: a cached note opens quietly with its stationery; a note not on the device shows one calm line and opens when back', { skip, timeout: 240000 }, async () => {
  const ctx = await context();
  try {
    const w = await warm(ctx, 'notes', journalShows(MARK0));
    // CONTROL (R14): the picture really came online and is kept on this device.
    await w.f.waitForFunction((id) => PAStationery.has({ id, source: 'picture' }), PIC, { timeout: 15000 });
    await w.p.waitForFunction(async () => (await (await caches.open('pa_attach')).keys()).length > 0, null, { timeout: 15000, polling: 200 });
    await w.p.evaluate(() => { goHome(); localStorage.removeItem('pa_last_app_run'); }); await w.p.waitForTimeout(500);   // eslint-disable-line no-undef
    cut();
    const { p, f } = await relaunch(ctx, 'notes', journalShows(MARK0), 'the cached note, offline');
    const pill = await quietFor(p, f, QUIET_MS);
    assert.ok(pill || (await seen(p, f)).pill, 'the Offline pill is the one sign');
    assert.equal(await f.evaluate((id) => PAStationery.has({ id, source: 'picture' }), PIC), true, 'the stationery picture, from this device');
    await shot(p, '1-cached-note');
    // 3. A note never opened on this device.
    await f.evaluate(() => openEntry('n1'));   // eslint-disable-line no-undef
    await f.waitForFunction(() => document.querySelector('.pan-lock.on.calm'), null, { timeout: 15000 });
    const s = await seen(p, f);
    assert.equal(s.notice, false, 'no red notice'); assert.equal(s.calm, true); assert.equal(s.lockRole, 'status', 'a status, not an alarm');
    // Either half of a bilingual line, as the page's language shows it (web/lang.js).
    const shows = (bi) => bi.split(' · ').some((half) => s.lock.includes(half));
    const T = await f.evaluate(() => PANet.TXT);   // eslint-disable-line no-undef
    assert.ok(shows(T.notHere) && shows(T.whenOnline), `the calm line (${s.lock})`);
    assert.equal(/无法打开|Could not open/.test(s.lock), false, 'not the alarm "Could not open"');
    const red = await f.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'
      && /rgb\(2[0-9]{2}, [0-9]{1,2}, [0-9]{1,2}\)/.test(getComputedStyle(e).backgroundColor)).map((e) => e.className));
    assert.deepEqual(red, [], 'nothing red on the page');
    const geo = await f.evaluate(() => { const r = (s) => { const e = document.querySelector(s); return e ? e.getBoundingClientRect().toJSON() : null; };
      return { msg: r('.pan-lock.on .pan-lockmsg'), btn: r('.pan-lock.on .pan-lockbtn'), top: r('.pan-top'), fs: parseFloat(getComputedStyle(document.querySelector('.pan-lockwhy')).fontSize) }; });
    assert.ok(geo.msg.left >= 0 && geo.msg.right <= PHONE.width && geo.msg.top >= geo.top.bottom - 1, `the line is inside the screen, under the top bar ${JSON.stringify(geo)}`);
    assert.ok(geo.btn.height >= 44, 'Retry is a 44 px tap'); assert.ok(geo.fs >= 16, 'text at least 16 px');
    await shot(p, '3-not-on-device');
    restore();
    await frameWhen(p, 'notes', journalShows(MARK1).fn, 'the note opens by itself when the link is back', BACK_MS, MARK1);
    assert.equal((await seen(p, f)).notice, false);
    await w.p.close(); await p.close();
  } finally { restore(); await ctx.close(); }
});

test('2. Journal Settings offline: two settings saved, the sheet closes, still set after a reload offline; the node gets the account one back online', { skip, timeout: 240000 }, async () => {
  const ctx = await context();
  try {
    const was = await profile(); assert.notEqual(((was.appPrefs || {}).notes || {}).openAi, true, 'CONTROL: off on the node before');
    const w = await warm(ctx, 'notes', journalShows(MARK0));
    await w.p.evaluate(() => { goHome(); localStorage.removeItem('pa_last_app_run'); }); await w.p.waitForTimeout(500);   // eslint-disable-line no-undef
    cut();
    const { p, f } = await relaunch(ctx, 'notes', journalShows(MARK0), 'the Journal, offline');
    await openSheet(f);
    let s = await sheetState(f);
    assert.equal(s.msg, '', `the sheet opens with no error (${s.msg})`); assert.equal(s.openAi, false); assert.equal(typeof s.print, 'boolean', 'the device row is offered');
    const printWas = s.print;
    await clickRow(f, /Open AI notes|打开笔记时显示/);
    await f.evaluate(() => document.querySelector('.pag-dev-printInk').click());
    await shot(p, '2-settings-before-save');
    await f.evaluate(() => document.querySelector('.pag-go').click());
    await f.waitForFunction(() => !document.querySelector('.pag-ov.on'), null, { timeout: 5000 });
    s = await sheetState(f);
    assert.equal(s.err, false, `no error line (${s.msg})`);
    await quietFor(p, f, 1500);
    await f.waitForFunction(() => PANote.prefs().openAi === true, null, { timeout: 5000 });   // eslint-disable-line no-undef -- applied at once
    assert.equal(await p.evaluate(() => localStorage.getItem('pa_printink') !== '0'), !printWas, 'the device setting is kept on this device');
    await shot(p, '2-settings-saved');
    // A reload, still offline: both are still set.
    await p.close();
    const r = await relaunch(ctx, 'notes', journalShows(MARK0), 'the Journal, reloaded offline');
    await openSheet(r.f);
    s = await sheetState(r.f);
    assert.equal(s.openAi, true, 'the account setting, from this device'); assert.equal(s.print, !printWas, 'the device setting');
    assert.equal(s.msg, '');
    await r.f.evaluate(() => document.querySelector('.pag-btn:not(.pag-go)').click());
    restore();
    const t0 = Date.now(); let got = null;
    while (Date.now() - t0 < BACK_MS) { got = ((await profile()).appPrefs || {}).notes || {}; if (got.openAi === true) break; await r.p.waitForTimeout(500); }
    assert.equal(got.openAi, true, 'the account setting reached the node once the link was back');
    await w.p.close(); await r.p.close();
  } finally { restore(); await ctx.close(); }
});

test('4. Bible offline: a chapter read before opens with no red notice; its Settings save offline and reach the node', { skip, timeout: 240000 }, async () => {
  const ctx = await context();
  try {
    const w = await warm(ctx, 'bible', bibleReady);
    const where = await w.f.evaluate(() => [bookIdx, chapter]);   // eslint-disable-line no-undef
    await w.p.evaluate(() => { goHome(); localStorage.removeItem('pa_last_app_run'); }); await w.p.waitForTimeout(500);   // eslint-disable-line no-undef
    cut();
    const { p, f } = await relaunch(ctx, 'bible', bibleReady, 'the Bible, offline');
    assert.deepEqual(await f.evaluate(() => [bookIdx, chapter]), where, 'the same chapter');   // eslint-disable-line no-undef
    const pill = await quietFor(p, f, QUIET_MS);
    assert.ok(pill || (await seen(p, f)).pill, 'the Offline pill is the one sign');
    await shot(p, '4-bible-offline');
    await openSheet(f);
    let s = await sheetState(f);
    assert.equal(s.msg, ''); const orderWas = s.order;
    await clickRow(f, /Verse order|经文顺序/);
    await f.evaluate(() => document.querySelector('.pag-go').click());
    await f.waitForFunction(() => !document.querySelector('.pag-ov.on'), null, { timeout: 5000 });
    s = await sheetState(f); assert.equal(s.err, false, `no error line (${s.msg})`);
    await quietFor(p, f, 1500);
    restore();
    const t0 = Date.now(); let got = null;
    while (Date.now() - t0 < BACK_MS) { got = ((await profile()).appPrefs || {}).bible || {}; if (!!got.englishFirst === !orderWas) break; await p.waitForTimeout(500); }
    assert.equal(!!got.englishFirst, !orderWas, 'the verse order reached the node once the link was back');
    await w.p.close(); await p.close();
  } finally { restore(); await ctx.close(); }
});

test('5. CONTROL online: a real refusal (HTTP 500) still shows the red notice, and the sheet still says Not saved', { skip, timeout: 180000 }, async () => {
  const ctx = await context();
  try {
    const { p, f } = await warm(ctx, 'notes', journalShows(MARK0));
    proxy.rule = (u, m) => (m === 'POST' && u.startsWith('/api/save-data') ? { status: 500, body: { error: 'disk failed' } } : 0);
    await f.evaluate(() => writeIndexNow());   // eslint-disable-line no-undef -- the note list's own write
    await f.waitForFunction(() => document.getElementById('pa-notice').classList.contains('on'), null, { timeout: 10000 });
    assert.equal((await seen(p, f)).notice, true, 'the red notice shows a server refusal');
    restore(); await f.evaluate(() => writeIndexNow());   // eslint-disable-line no-undef
    await f.waitForFunction(() => !document.getElementById('pa-notice').classList.contains('on'), null, { timeout: 10000 });
    proxy.rule = (u, m) => (m === 'PUT' && u.startsWith('/api/profile') ? { status: 500, body: { error: 'disk failed' } } : 0);
    await openSheet(f);
    await clickRow(f, /Open AI notes|打开笔记时显示/);
    await f.evaluate(() => document.querySelector('.pag-go').click());
    await f.waitForFunction(() => document.querySelector('.pag-msg.pag-err'), null, { timeout: 10000 });
    const s = await sheetState(f);
    assert.equal(s.open, true, 'the sheet stays open to retry'); assert.match(s.msg, /disk failed/);
  } finally { restore(); await ctx.close(); }
});

// ── Review 2026-12-16 ────────────────────────────────────────────────────────────────────────────
//  6. A slow but reachable node (item 1): the note's read hangs while the shell stays online. The curtain says the
//     server is slow (never "not on this device"), nothing is red, and the note opens by itself once the link is fine.
//  7. The shell's own ⚙ Settings offline (item 2): it opens on the real name and Reply style, a changed About saves
//     with no alert and the sheet closes; back online only About reaches the node (Reply style is not wiped).
//  8. The Journal's list read hangs on a first open with no launch copy (item 7): a calm curtain, not a blank
//     notebook; the last note opens by itself once the list reads.
const isSlow = (u) => u.includes('entry-n1');
test('6. a slow node: the calm curtain says slow, not "not on this device", and opens the note by itself', { skip, timeout: 240000 }, async () => {
  const ctx = await context();
  try {
    const { p, f } = await warm(ctx, 'notes', journalShows(MARK0));
    proxy.rule = (u) => (isSlow(u) ? 'hang' : 0);
    await f.evaluate(() => openEntry('n1'));   // eslint-disable-line no-undef
    await f.waitForFunction(() => document.querySelector('.pan-lock.on.calm'), null, { timeout: 30000 });
    const s = await seen(p, f), T = await f.evaluate(() => PANet.TXT);   // eslint-disable-line no-undef
    const shows = (bi) => bi.split(' · ').some((half) => s.lock.includes(half));
    assert.equal(s.pill, false, 'CONTROL: the shell still says online');
    assert.ok(shows(T.slow), `the slow line (${s.lock})`); assert.equal(shows(T.notHere), false, 'never "not on this device" while online');
    assert.equal(s.notice, false, `no red notice (${s.noticeText})`);
    await shot(p, '6-slow-node');
    restore();
    await frameWhen(p, 'notes', journalShows(MARK1).fn, 'the note opens by itself on the curtain\'s own retry', BACK_MS + 5000, MARK1);
  } finally { restore(); await ctx.close(); }
});

test('7. the shell\'s ⚙ Settings offline: real values, About saves with no alert, only About reaches the node', { skip, timeout: 240000 }, async () => {
  const PREFS = 'RvPrefs-' + Date.now();
  await api(port, '/api/profile', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Owner Q', about: 'old about', prefs: PREFS }) });
  const ctx = await context();
  try {
    const w = await warm(ctx, 'notes', journalShows(MARK0));
    await w.p.evaluate(() => { goHome(); localStorage.removeItem('pa_last_app_run'); }); await w.p.waitForTimeout(500);   // eslint-disable-line no-undef
    cut();
    const { p } = await relaunch(ctx, 'notes', journalShows(MARK0), 'the shell, offline');
    const alerts = []; p.on('dialog', (d) => { alerts.push(d.message()); d.dismiss().catch(() => {}); });
    await p.evaluate(() => { goHome(); document.getElementById('settings').click(); });   // eslint-disable-line no-undef
    await p.waitForFunction(() => document.getElementById('cfg').open, null, { timeout: 15000 });
    const v = await p.evaluate(() => ({ name: document.getElementById('pName').value, prefs: document.getElementById('pPrefs').value, role: document.getElementById('pAge').textContent }));
    assert.equal(v.name, 'Owner Q', 'the real name from this device'); assert.equal(v.prefs, PREFS, 'the real Reply style'); assert.match(v.role, /owner|所有者/);
    await p.evaluate(() => { const a = document.getElementById('pAbout'); a.value = 'new about offline'; a.dispatchEvent(new Event('input', { bubbles: true })); });
    await shot(p, '7-shell-settings-offline');
    await p.evaluate(() => document.getElementById('pSave').click());
    await p.waitForFunction(() => !document.getElementById('cfg').open, null, { timeout: 5000 });
    assert.deepEqual(alerts, [], 'no alert');
    restore();
    const t0 = Date.now(); let got = null;
    while (Date.now() - t0 < BACK_MS) { got = await profile(); if (got.about === 'new about offline') break; await p.waitForTimeout(500); }
    assert.equal(got.about, 'new about offline', 'About reached the node');
    assert.equal(got.prefs, PREFS, 'Reply style NOT wiped'); assert.equal(got.name, 'Owner Q');
    await w.p.close(); await p.close();
  } finally { restore(); await ctx.close(); }
});

test('8. the Journal\'s list read hangs with no launch copy: a calm curtain, not an empty notebook; it opens by itself', { skip, timeout: 240000 }, async () => {
  const ctx = await context();
  try {
    proxy.rule = (u) => (u.includes('journal.json') ? 'hang' : 0);
    const p = await ctx.newPage(); await p.goto(url());
    await p.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'), null, { timeout: OPEN_MS });   // eslint-disable-line no-undef
    await p.evaluate(() => openApp('owner', 'notes', 'notes'));   // eslint-disable-line no-undef
    const f = await frameWhen(p, 'notes', () => !!document.querySelector('.pan-lock.on.calm'), 'the calm curtain over the unread list', OPEN_MS);
    const s = await seen(p, f);
    assert.equal(s.notice, false, `no red notice (${s.noticeText})`); assert.equal(s.calm, true);
    await shot(p, '8-list-hangs');
    restore();
    await frameWhen(p, 'notes', journalShows(MARK0).fn, 'the last note opens by itself once the list reads', BACK_MS + 5000, MARK0);
    assert.equal((await seen(p, f)).notice, false);
  } finally { restore(); await ctx.close(); }
});

// ── Review round 2, F1 (2026-12-16) ──────────────────────────────────────────────────────────────
//  9. The Bible note offline on a chapter with no notes (its notes were never kept on this device): opening the note
//     and trying one annotation shows no red notice for 5 s, only the pad's calm grey line; 30 s after the link is back
//     the note opens by itself and no notice is left. Journal and Bible note behave the same (case 3).
// TODO(R4 seam): this file is over budget; the harness above (context, warm, relaunch, seen) is the seam to a helper.
const redNotice = (f) => f.evaluate(() => { const n = document.getElementById('pa-notice'); return n && n.classList.contains('on') && !n.classList.contains('info') ? n.textContent : ''; });
test('9. the Bible note offline on a chapter with no notes: calm grey line, no red for 5 s with an annotation tried; opens by itself when back', { skip, timeout: 240000 }, async () => {
  const ctx = await context();
  try {
    const w = await warm(ctx, 'bible', bibleReady);
    assert.equal(await w.f.evaluate(() => Object.keys(ANN.draws).length + Object.keys(ANN.notes).length + ANN_BLOCKED.length), 0, 'CONTROL: a chapter with no notes');   // eslint-disable-line no-undef
    await w.p.evaluate(() => { goHome(); localStorage.removeItem('pa_last_app_run'); }); await w.p.waitForTimeout(500);   // eslint-disable-line no-undef
    cut();
    const { p, f } = await relaunch(ctx, 'bible', bibleReady, 'the Bible, offline');
    const code = await f.evaluate(() => [ANN_BLOCKED !== '', typeof ANN_BLOCKED_CODE === 'string' ? ANN_BLOCKED_CODE : '(none)']);   // eslint-disable-line no-undef
    assert.equal(code[0], true, 'CONTROL: the chapter\'s notes could not be read offline (the case under test)');
    console.log(`# ${ENG} 9: the chapter read failed offline, code ${code[1]}`);
    await f.evaluate(() => openDrawFull());   // eslint-disable-line no-undef -- the Bible note, as the note button opens it
    await f.waitForFunction(() => document.querySelector('.pan-lock.on.calm'), null, { timeout: 15000 });
    const t0 = Date.now(); let tried = false;
    while (Date.now() - t0 < QUIET_MS) {
      assert.equal(await redNotice(f), '', 'no red notice');
      assert.equal((await seen(p, f)).calm, true, 'the calm grey line stays');
      if (!tried && Date.now() - t0 > 1000) {   // one annotation: a verse highlight through the real colour sheet
        await f.evaluate(() => { VM.openSheet([1]); document.querySelector('.pvm-sheet .pvm-sw').click(); });   // eslint-disable-line no-undef
        tried = true; }
      await p.waitForTimeout(200);
    }
    assert.ok(tried, 'the annotation was tried');
    const s = await seen(p, f), T = await f.evaluate(() => PANet.TXT);   // eslint-disable-line no-undef
    const shows = (bi) => bi.split(' · ').some((half) => s.lock.includes(half));
    assert.ok(shows(T.notHere) && shows(T.whenOnline), `the calm line (${s.lock})`);
    assert.equal(/无法打开|Could not open|unreadable|无法读取/.test(s.lock), false, 'not the alarm');
    assert.equal(s.lockRole, 'status');
    assert.equal(await f.evaluate(() => Object.keys(ANN.marks || {}).length), 0, 'the highlight was refused (the chapter was not read), not written over it');   // eslint-disable-line no-undef
    await shot(p, '9-bible-note-offline');
    restore();
    const back = Date.now();
    await f.waitForFunction(() => drawPad.isOpen() && !document.querySelector('.pan-lock.on') && ANN_BLOCKED === '', null, { timeout: BACK_MS, polling: 200 });   // eslint-disable-line no-undef
    console.log(`# ${ENG} 9: the note opened ${Date.now() - back} ms after the link was back`);
    await p.waitForTimeout(1000);
    assert.equal((await seen(p, f)).notice, false, `no notice left (${(await seen(p, f)).noticeText})`);
    await shot(p, '9-bible-note-back');
    await w.p.close(); await p.close();
  } finally { restore(); await ctx.close(); }
});

// ── Review round 3 (2026-12-16) ──────────────────────────────────────────────────────────────────
// 10. The shell's ⚙ Settings: a name saved ONLINE is what the sheet shows after an offline relaunch (the device copy
//     follows every write that lands); offline, a Save with an email the node would refuse stays open with the node's
//     words, and once fixed the valid About reaches the node when the link is back.
// 11. The Bible note on a chapter WITH a notebook this device never read: offline, the calm line; when the link is back
//     and the chapter's re-read is slow, the pad waits for it and opens the notebook, never a blank pad a stroke would
//     save over it.
const openShellSheet = async (p) => { await p.evaluate(() => { goHome(); document.getElementById('settings').click(); });   // eslint-disable-line no-undef
  await p.waitForFunction(() => document.getElementById('cfg').open, null, { timeout: 15000 }); };
const typeIn = (p, id, v) => p.evaluate(([i, x]) => { const a = document.getElementById(i); a.value = x; a.dispatchEvent(new Event('input', { bubbles: true })); }, [id, v]);
test('10. shell Settings: an online change survives an offline relaunch; an offline Save with a bad email stays open; the good field reaches the node', { skip, timeout: 240000 }, async () => {
  await api(port, '/api/profile', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Name0', about: 'about0', briefingEmail: '' }) });
  const ctx = await context();
  try {
    const w = await warm(ctx, 'notes', journalShows(MARK0));
    const alerts = []; const onDialog = (d) => { alerts.push(d.message()); d.dismiss().catch(() => {}); };
    w.p.on('dialog', onDialog);
    await openShellSheet(w.p); await typeIn(w.p, 'pName', 'Name-online');
    await w.p.evaluate(() => document.getElementById('pSave').click());
    await w.p.waitForFunction(() => !document.getElementById('cfg').open, null, { timeout: 15000 });
    assert.equal((await profile()).name, 'Name-online', 'CONTROL: the node has the online change');
    await w.p.evaluate(() => { goHome(); localStorage.removeItem('pa_last_app_run'); }); await w.p.waitForTimeout(500);   // eslint-disable-line no-undef
    cut();
    const { p } = await relaunch(ctx, 'notes', journalShows(MARK0), 'the shell, offline');
    p.on('dialog', onDialog);
    await openShellSheet(p);
    assert.equal(await p.evaluate(() => document.getElementById('pName').value), 'Name-online', 'the sheet opens on the value saved online');
    await typeIn(p, 'pAbout', 'about-offline'); await typeIn(p, 'pBriefEmail', 'not-an-email');
    await p.evaluate(() => document.getElementById('pSave').click());
    for (let i = 0; i < 25 && !alerts.length; i++) await p.waitForTimeout(200);
    assert.equal(alerts.length, 1); assert.match(alerts[0], /邮箱格式无效|Invalid email address/, 'the node\'s own words (in the shell\'s language), at once');
    assert.equal(await p.evaluate(() => document.getElementById('cfg').open), true, 'the sheet stays open for the fix');
    await shot(p, '10-sheet-bad-email-offline');
    await typeIn(p, 'pBriefEmail', '');
    await p.evaluate(() => document.getElementById('pSave').click());
    await p.waitForFunction(() => !document.getElementById('cfg').open, null, { timeout: 5000 });
    assert.equal(alerts.length, 1, 'no second alert');
    restore();
    const t0 = Date.now(); let got = null;
    while (Date.now() - t0 < BACK_MS) { got = await profile(); if (got.about === 'about-offline') break; await p.waitForTimeout(500); }
    assert.equal(got.about, 'about-offline', 'the valid About reached the node'); assert.equal(got.name, 'Name-online');
    assert.ok(!got.briefingEmail, 'no email was set');
    await w.p.close(); await p.close();
  } finally { restore(); await ctx.close(); }
});

const MARK2 = 'BIBLE-NOTEBOOK-5521';
test('11. the Bible note with a notebook: offline calm; back online with a slow re-read, the pad opens the notebook, not blank', { skip, timeout: 240000 }, async () => {
  const ctx = await context();
  try {
    const w = await warm(ctx, 'bible', bibleReady);
    const where = await w.f.evaluate(() => ({ path: annPath(), scope: scopeKey(), empty: Object.keys(ANN.draws).length === 0 }));   // eslint-disable-line no-undef
    assert.equal(where.empty, true, 'CONTROL: the device read this chapter with no notes');
    await w.p.evaluate(() => { goHome(); localStorage.removeItem('pa_last_app_run'); }); await w.p.waitForTimeout(500);   // eslint-disable-line no-undef
    cut();
    // Written on another device meanwhile: the node holds a notebook this device has never read.
    const file = path.join(root, 'workspace', 'data', 'bible', ...where.path.split('/')); fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ notes: {}, draws: { [where.scope]: { v: 2, pages: [pg(MARK2)] } } }));
    const { p, f } = await relaunch(ctx, 'bible', bibleReady, 'the Bible, offline');
    assert.equal(await f.evaluate(() => ANN_BLOCKED !== ''), true, 'CONTROL: the chapter could not be read offline');   // eslint-disable-line no-undef
    await f.evaluate(() => openDrawFull());   // eslint-disable-line no-undef
    await f.waitForFunction(() => document.querySelector('.pan-lock.on.calm'), null, { timeout: 15000 });
    assert.equal(await redNotice(f), '', 'no red notice');
    const base = path.basename(where.path);
    proxy.rule = (u) => (u.includes(base) ? 1500 : 0);   // the link is back; the chapter's re-read is slow (under the 2500 ms read limit)
    await frameWhen(p, 'bible', journalShows(MARK2).fn, 'the pad opens the notebook once the slow re-read lands', BACK_MS + 15000, MARK2);
    await p.waitForTimeout(1000);
    assert.equal(await f.evaluate((m) => document.querySelector('.pan-textlayer').textContent.includes(m), MARK2), true, 'still the notebook, not replaced by a blank pad');
    assert.equal(await redNotice(f), '', 'no red notice left');
    assert.ok(fs.readFileSync(file, 'utf8').includes(MARK2), 'the notebook on the node is intact');
    await w.p.close(); await p.close();
  } finally { restore(); await ctx.close(); }
});

// ── Review round 4 (2026-12-16) ──────────────────────────────────────────────────────────────────
// 12. P1: adding a photo offline is quiet in the Bible note, the same as in the Journal. Each app is opened online, the
//     link cut, the app relaunched, its note pad opened, and a photo added through the pad's own photo menu (the OS
//     picker, which no test can drive, answers with a generated picture); the Bible's hook (NOTE_OPTS.uploadImage) is
//     also called directly. No red notice for 5 s, in either app.
async function addPhotoOffline(p, f, slug) {
  const r = await f.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 20; c.height = 20;
    const b = await new Promise((res) => c.toBlob(res, 'image/png'));
    const files = [new File([b], 'a.png', { type: 'image/png' }), new File([b], 'b.png', { type: 'image/png' })];
    window.PAPhoto.pick = async () => ({ ok: true, files });   // the OS picker only; upload and the app's hook are real
    const btn = document.querySelector('.pan-hphoto') || document.querySelector('.pan-photo'); btn.click();
    if(document.querySelector('.pan-photopop.on')) document.querySelector('.pan-photopop [data-photo="library"]').click();
    return !!btn;
  });
  assert.equal(r, true, `${slug}: the pad's photo menu was used`);
}
test('12. a photo added offline: no red notice in the Bible note, the same as in the Journal (P1)', { skip, timeout: 300000 }, async () => {
  for (const [slug, ready, open] of [['notes', journalShows(MARK0), null], ['bible', bibleReady, () => openDrawFull()]]) {   // eslint-disable-line no-undef
    const ctx = await context();
    try {
      const w = await warm(ctx, slug, ready);
      await w.p.evaluate(() => { goHome(); localStorage.removeItem('pa_last_app_run'); }); await w.p.waitForTimeout(500);   // eslint-disable-line no-undef
      cut();
      const { p, f } = await relaunch(ctx, slug, ready, `${slug}, offline`);
      if (open) { await f.evaluate(open); await f.waitForFunction(() => document.querySelector('.pan-top'), null, { timeout: 15000 }); }
      await addPhotoOffline(p, f, slug);
      if (slug === 'bible') {
        const hook = await f.evaluate(async () => { const c = document.createElement('canvas'); c.width = 20; c.height = 20;
          const b = await new Promise((res) => c.toBlob(res, 'image/png'));
          return NOTE_OPTS.uploadImage(new File([b], 'x.png', { type: 'image/png' })); });   // eslint-disable-line no-undef
        assert.equal(hook && hook.ok, false, 'CONTROL: the upload really failed offline');
        console.log(`# ${ENG} 12: the Bible's hook answered ${JSON.stringify(hook)}`);
      }
      const t0 = Date.now(); let pill = false;
      while (Date.now() - t0 < QUIET_MS) { assert.equal(await redNotice(f), '', `${slug}: no red notice`); pill ||= (await seen(p, f)).pill; await p.waitForTimeout(200); }
      assert.equal(pill, true, `${slug}: the Offline pill is the one sign`);
      await shot(p, `12-${slug}-photo-offline`);
      await w.p.close(); await p.close();
    } finally { restore(); await ctx.close(); }
  }
});

test('Journal offline: a timed-out read opens cached ink for editing, survives relaunch and syncs', { skip, timeout: 120000 }, async () => {
  const ctx = await context();
  const { penStroke } = await import('./helpers-note-launch.mjs');
  const { readNoteJson } = await import('../lib/page-store.mjs');
  const disk = () => readNoteJson(path.join(root, 'workspace/data/notes/entry-n0.json')).pages[0].strokes.length;
  try {
    const w = await warm(ctx, 'notes', journalShows(MARK0));
    await w.p.evaluate(() => { goHome(); localStorage.removeItem('pa_last_app_run'); });
    await w.p.waitForTimeout(400);
    await w.p.close();
    // The phone still has a mobile connection, but the node is unreachable.
    proxy.rule = u => u.startsWith('/api/data/') ? 'hang' : 'drop';
    const { p, f } = await relaunch(ctx, 'notes', journalShows(MARK0), 'writable offline copy');
    assert.ok(await p.evaluate(() => PAOffline.offline()));
    const n = disk();
    assert.equal(await penStroke(f), true);
    assert.equal(await f.evaluate(async () => (await pad.flush()).ok), true);
    assert.equal(disk(), n);
    await p.close();
    const again = await relaunch(ctx, 'notes', journalShows(MARK0), 'saved offline copy');
    assert.equal(await again.f.evaluate(() => pad.inkBoxes().strokes.length), n + 1);
    restore();
    await again.p.evaluate(() => window.dispatchEvent(new Event('online')));
    await waitFor(() => disk() === n + 1, 'stroke reached the node once', { timeoutMs: BACK_MS });
  } finally { restore(); await ctx.close(); }
});
