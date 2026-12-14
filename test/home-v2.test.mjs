// The ask-first home · 先问主页 (web/home-v2.js, web/home-v2.css) (R6): unit checks on the pure helpers,
// then real browsers on throwaway nodes — an owner node (owner + member) and a demo node (guest).
// Without Playwright the browser tests FAIL unless PA_E2E_SKIP=1.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, waitFor, OWNER_TOKEN } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { startStubSupabase } from './helpers-demo-sb.mjs';
import { demoHomeHide, SIGNIN_EVENT } from '../lib/demo-boot.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(REPO, f), 'utf8');
const ctx = vm.createContext({ window: {}, document: {} });
vm.runInContext(read('web/icons.js') + read('web/home-look.js') + read('web/home-v2.js') + ';this.PAHome=PAHome;this.PAIcons=PAIcons;', ctx);
const { PAHome, PAIcons } = ctx;
const app = (name, title, extra = {}) => ({ name, title, ...extra });
const OWN = [app('allergy', '花粉 Allergy & Pollen'), app('bible', '圣经 Bible'), app('bible-values', '圣经价值观 Biblical Values'),
  app('diabetes', '糖尿病 Diabetes'), app('notes', '手写 Journal'), app('tasks', '待办 Tasks', { face: { value: '3', label: 'open' } })];
const names = (xs) => [...xs].map((s) => (s.make ? (s.signin ? '+signin' : '+make') : (s.app || s).name));

test('titles split into 中文 and English; old built-in titles still read bilingual', () => {
  assert.deepEqual([...PAHome.label('花粉 Allergy & Pollen')], ['花粉', 'Allergy & Pollen']);
  assert.deepEqual([...PAHome.label('Bible 圣经')], ['圣经', 'Bible']);
  assert.deepEqual([...PAHome.label('Biblical Values')], ['圣经价值观', 'Biblical Values'], 'an installed copy keeps its old meta.json');
  assert.deepEqual([...PAHome.label('My Timer')], ['My Timer', ''], 'a one-language title stays one line');
  for (const t of ['constructor', '__proto__', 'toString']) assert.deepEqual([...PAHome.label(t)], [t, ''], `${t}: no inherited lookup`);
});

test('layout: guest starts with Bible, Journal, Sign in to build; no app twice; hidden slugs never shown', () => {
  const g = PAHome.layout(OWN, [], { guest: true, hide: ['diabetes'] });
  assert.deepEqual(names(g.start), ['bible', 'notes', '+signin'], 'a guest cannot build: the third tile is Sign in to build');
  const all = [...names(g.start), ...names(g.dock)];
  assert.equal(new Set(all).size, all.length, 'no app repeated');
  assert.ok(!all.includes('diabetes'), 'the demo hides Diabetes');
  const m = PAHome.layout(OWN, [], { guest: false, hide: [], mru: ['tasks', 'allergy'] });
  assert.deepEqual(names(m.start), ['allergy', 'tasks', 'bible'], 'signed in: the most-used first, then the starters');
  const full = PAHome.layout(OWN, [], { guest: false, hide: [], mru: ['diabetes', 'allergy', 'bible-values'] });
  assert.deepEqual(names(full.start), ['allergy', 'bible-values', 'diabetes'], 'three used apps: in the shelf (MRU) order');
  const fresh = PAHome.layout(OWN, [], { guest: false, hide: [], mru: [] });
  assert.deepEqual(names(fresh.start), ['bible', 'notes', 'tasks'], 'no history yet: the familiar starters');
  assert.ok(!names(fresh.dock).some((n) => ['bible', 'notes', 'tasks'].includes(n)));
  assert.deepEqual(names(PAHome.layout([], [], { guest: false }).start), ['+make'], 'no apps: Make an app');
});

test('chips: the open-task count first, from the app faces', () => {
  const c = PAHome.chips([app('sunday-study', '主日查经 Sunday Study', { face: { value: '周日' } }), ...OWN]);
  assert.equal(c[0].zh, '3 件待办'); assert.equal(c[0].en, '3 tasks');
  assert.equal(c[1].zh, '主日查经 周日'); assert.equal(c[1].en, 'Sunday Study', 'a 中文 value is not repeated on the English side');
});

test('distinct dock icons: Bible ≠ Biblical Values; Pollen is a flower', () => {
  assert.notEqual(PAIcons.appIcon(OWN[1]).icon, PAIcons.appIcon(OWN[2]).icon);
  assert.equal(PAIcons.appIcon(OWN[0]).icon, 'flower');
});

test('demo config demo.home_hide is a slug list; anything else is dropped', () => {
  assert.deepEqual(demoHomeHide({ demo: { home_hide: ['diabetes', '../x', 3] } }), ['diabetes']);
  assert.deepEqual(demoHomeHide({ demo: {} }), []);
  assert.match(read('ops/demo/config.demo.json'), /"home_hide": \["diabetes"\]/);
});

const MEMBER_TOKEN = 'home-member-token-0123456789abcdef';
let port, root, web, dport, droot, dweb, sb, browser;
before(async () => {
  port = await freePort();
  root = mkWebRoot({ port, extraConfig: { users: [
    { id: 'owner', name: 'Avery', role: 'owner', token: OWNER_TOKEN, workspace: 'workspace' },
    { id: 'mia', name: 'Mia', role: 'member', token: MEMBER_TOKEN, workspace: 'workspace-mia' }] } });
  for (const ws of ['workspace', 'workspace-mia']) fs.cpSync(path.join(REPO, 'workspace.example', 'apps'), path.join(root, ws, 'apps'), { recursive: true });
  const face = path.join(root, 'workspace', 'data', 'tasks'); fs.mkdirSync(face, { recursive: true });
  fs.writeFileSync(path.join(face, 'face.json'), JSON.stringify({ value: '3', ts: Date.now() }));
  web = startWeb(root); await waitReady(port);
  if (skip) return;
  sb = await startStubSupabase();
  dport = await freePort();
  droot = mkWebRoot({ port: dport, extraConfig: { users: [], demo: { enabled: true, title: 'superelf', home_hide: ['diabetes'], new_users_per_ip_per_day: 50,
    auth: { supabase_url: sb.url, supabase_anon_key: 'public-anon', required: true } } } });
  fs.cpSync(path.join(REPO, 'workspace.example'), path.join(droot, 'workspace.example'), { recursive: true });
  dweb = startWeb(droot); await waitReady(dport);
  browser = await chromium.launch();
});
after(async () => { if (browser) await browser.close(); for (const w of [web, dweb]) if (w) await stopWeb(w); if (sb) sb.srv.close(); for (const r of [root, droot]) if (r) rmTemp(r); });

async function signedIn(token, opts = {}) {
  const sess = (await (await fetch(`http://127.0.0.1:${port}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) })).json()).token;
  const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...opts });
  await c.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* sandboxed frame */ } }, sess);
  const page = await c.newPage(); await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForSelector('#hStart .st');
  return { c, page };
}
const homeApps = (page) => page.evaluate(() => [...document.querySelectorAll('#hStart [data-es],#eApps [data-es]')].map((e) => e.dataset.es));

test('USER FLOW owner: name + task chip, ⋯ holds every moved control, alert dot on ⋯, no app twice', { skip, timeout: 60000 }, async () => {
  const { c, page } = await signedIn(OWNER_TOKEN);
  try {
    assert.match(await page.textContent('#hHello'), /Avery/);
    { const y = await page.evaluate(() => new Date().getFullYear());   // the date line carries the year, 中文 first (owner 2026-11-24)
      assert.match(await page.textContent('#hHello'), new RegExp(`${y}年\\d+月\\d+日 周.$`)); }
    assert.match(await page.textContent('#hChips'), /3 件待办/);
    assert.equal(await page.isVisible('#hAvatar'), true); assert.equal(await page.isVisible('#homeForm #box'), true, 'the ask ring holds the one composer');
    const apps = await homeApps(page); assert.equal(new Set(apps).size, apps.length, `no app twice: ${apps}`);
    const camTip = page.locator('.pat-tip[data-tip="tip:main-chat-camera"] .pat-x');   // web/shell-cam.js's priority tip shows first on a fresh browser: closed, the ⋯ tip follows
    if (await camTip.waitFor({ timeout: 5000 }).then(() => true, () => false)) { await camTip.click(); await page.evaluate(() => window.PATips.whenIdle()); }
    assert.equal(await page.waitForSelector('.pat-tip[data-tip="tip:home-more"]', { timeout: 5000 }).then(() => true, () => false), true, 'first-use tip beside ⋯ (PATips)');
    assert.equal(await page.isVisible('#settings'), false);
    await page.click('#hmore');
    assert.equal(await page.isVisible('.pat-tip[data-tip="tip:home-more"]'), false, 'opening ⋯ retires the tip');
    for (const s of ['#menu', 'header .aa-btn', '#reload', '#settings']) assert.equal(await page.isVisible(s), true, `${s} in ⋯`);
    await page.keyboard.press('Escape'); assert.equal(await page.isVisible('#hmenu'), false);
    await page.evaluate(() => { const d = document.createElement('span'); d.className = 'oa-dot'; document.querySelector('#menu').appendChild(d); });
    assert.notEqual(await page.evaluate(() => getComputedStyle(document.querySelector('#hmore'), '::after').content), 'none', 'the owner-alert dot shows on ⋯');
    await page.click('#hmore'); await page.click('#menu'); await page.waitForSelector('#drawer.open');
    // An app row's ⋯ (the shared .cmenu-pop) closing must not remove the header's More menu.
    await page.evaluate(() => closeMenuPop());
    assert.equal(await page.locator('#hmenu').count(), 1, '#hmenu survives closeMenuPop');
    await page.evaluate(() => closeDrawer());
    // Attachment chips stay visible on the home (they move with the composer row).
    await page.evaluate(() => { attachments.push({ name: 'note.txt', text: 'x' }); renderChips(); });
    assert.equal(await page.isVisible('#chips'), true, 'attachment chips show on the home');
    // Dock tiles open from the keyboard.
    await page.focus('#eApps .ecard.dk'); await page.keyboard.press('Enter'); await page.waitForSelector('#frame', { state: 'visible' });
  } finally { await c.close(); }
});

// Regression (CI run 45915589878): boot docks the composer row into the home ring AFTER sign-in. Moving a
// node drops its focus, so a user who had already started typing lost the caret and Enter did nothing.
test('docking the composer while the user types keeps focus and caret; Enter still sends', { skip, timeout: 60000 }, async () => {
  const { c, page } = await signedIn(OWNER_TOKEN);
  try {
    const state = () => page.evaluate(() => { const b = document.querySelector('#box'); return { focused: document.activeElement === b, caret: [b.selectionStart, b.selectionEnd], home: !!b.closest('#homeForm') }; });
    await page.evaluate(() => hideEmptyState());   // the chat composer, as it stands before boot shows the home
    await page.fill('#box', 'typing already'); await page.evaluate(() => document.querySelector('#box').setSelectionRange(3, 6));
    assert.deepEqual(await state(), { focused: true, caret: [3, 6], home: false });
    await page.evaluate(() => showEmptyState());   // boot docks the row into the home ring
    assert.deepEqual(await state(), { focused: true, caret: [3, 6], home: true }, 'docking keeps the caret');
    // CONTROL: an unfocused box is not grabbed by a dock move.
    await page.evaluate(() => { document.querySelector('#box').blur(); hideEmptyState(); showEmptyState(); });
    assert.equal((await state()).focused, false, 'a dock move never steals focus');
    await page.focus('#box'); await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('#box').value === '');   // the keyboard Enter sent it
  } finally { await c.close(); }
});

test('USER FLOW member: own greeting, no owner chips, Start here opens an app, the ask box sends', { skip, timeout: 60000 }, async () => {
  const { c, page } = await signedIn(MEMBER_TOKEN);
  try {
    assert.match(await page.textContent('#hHello'), /Mia/);
    assert.equal((await page.textContent('#hChips')).trim(), '', 'no task face in her workspace');
    const first = await page.getAttribute('#hStart .st', 'data-es');
    await page.click('#hStart .st'); await page.waitForSelector('#frame', { state: 'visible' });
    assert.equal(await page.textContent('#ftitle'), await page.evaluate((s) => document.querySelector(`#hStart [data-es="${s}"]`).dataset.et, first));
  } finally { await c.close(); }
});

test('USER FLOW demo guest: welcome, Sign in in the header, Diabetes hidden, copy and tile send building to sign-in, phone fits, reduced motion', { skip, timeout: 60000 }, async () => {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' }); const page = await c.newPage();
  try {
    await page.goto(`http://127.0.0.1:${dport}/`);
    await waitFor(() => page.evaluate(() => performance.getEntriesByType('navigation')[0].type === 'reload' && !!document.querySelector('#hStart .st')).catch(() => false), 'the boot reload');
    await page.waitForSelector('#hStart .st');
    assert.equal(await page.isVisible('#hWelcome'), true); assert.equal(await page.isVisible('#hKeep'), true);
    assert.equal(await page.isVisible('header #demoSignin'), true);
    assert.equal(await page.isVisible('#hAvatar'), false);
    assert.deepEqual((await homeApps(page)).slice(0, 2), ['bible', 'notes']);
    assert.ok(!(await homeApps(page)).includes('diabetes'), 'demo.home_hide');
    // Building needs sign-in (AI sign-in only): the guest copy says what works now and that signing in builds apps.
    await page.evaluate(() => PALang.bilingual(true));   // both sides on screen (the home re-draws on PALang.on)
    assert.match(await page.textContent('#hWelcome'), /试用.*try it/, 'the welcome is drawn from T');
    assert.doesNotMatch(await page.textContent('#hWelcome'), /做|make|build|create/i, 'the welcome says what works now, never "ask below for a new one"');
    for (const s of ['#hKeep', '#hPh .ph-l', '#hPh .ph-s', '[data-signin]']) {
      const t = await page.textContent(s); assert.match(t, /登录/, `${s} 中文: ${t}`); assert.match(t, /Sign in/, `${s} English: ${t}`);
      assert.ok(t.indexOf('登录') < t.indexOf('Sign in'), `${s}: 中文 first`);
    }
    assert.doesNotMatch(await page.textContent('#hHello'), /make|做/i, 'the guest greeting no longer asks what to make');
    assert.equal(await page.locator('[data-make]').count(), 0, 'no Make an app tile for a guest');
    await page.click('[data-signin]');
    await page.waitForSelector('#demoAuth #demoGoogle');   // the tile opens the demo sign-in
    assert.equal(await page.inputValue('#box'), '', 'the tile does not start a build prompt');
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('header .mark .spark')).animationName), 'none', 'reduced motion: no twinkle');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll at 390');
    const clipped = await page.evaluate(() => [...document.querySelectorAll('#eApps .dk b')].filter((b) => b.scrollWidth > b.parentElement.clientWidth + 12).length);
    assert.equal(clipped, 0, 'dock labels fit');
  } finally { await c.close(); }
});

test('member ask box placeholder is about CREATING an app, 中文 first', () => {
  assert.deepEqual([...PAHome.T.phMember], ['问我，或让我做一个应用', 'Ask anything, or create an app']);
});

// Regression (owner 2026-11-27): the signed-out demo home invited guests to build apps, but building needs sign-in.
test('guest copy: every line that mentions building also says Sign in; signed-in copy unchanged', () => {
  const T = PAHome.T;
  assert.doesNotMatch(T.welcome.join(' '), /做|make|build|create/i, 'the welcome: what a guest can do now');
  for (const k of ['keep', 'phGuest', 'phGuestShort', 'makeGuest']) {
    const [zh, en] = T[k]; assert.match(zh, /登录/, `${k} 中文`); assert.match(en, /Sign in/, `${k} English`);
  }
  assert.doesNotMatch(T.guestHi.join(' '), /make|做/i);
  // Owner 2026-12-13 "Should say welcome to superelf": the headline names the product in both languages, not "the demo".
  assert.match(T.guestHi[2], /^Hi — welcome to superelf$/); assert.match(T.guestHi[1], /superelf/); assert.doesNotMatch(T.guestHi.join(' '), /demo|试用/i);
  assert.deepEqual([...T.make], ['做个应用', 'Make an app']); assert.deepEqual([...T.starter], ['帮我做一个应用，它能', 'Make me an app that ']);
  assert.deepEqual(names(PAHome.layout([], [], { guest: false }).start), ['+make'], 'a signed-in visitor keeps Make an app');
});

test('R3: the guest welcome and keep lines live only in web/home-v2.js, not also in web/index.html', () => {
  const html = read('web/index.html');
  assert.match(html, /<p class="home-sub" id="hWelcome" hidden><\/p>/); assert.match(html, /<p class="home-keep" id="hKeep" hidden><a href="#"><\/a><\/p>/);
  assert.doesNotMatch(html, /在下方让我做一个新应用|ask below for a new one/);
  assert.ok(read('web/home-v2.js').includes(`SIGNIN_EVENT='${SIGNIN_EVENT}'`), 'the home fires the demo boot\'s sign-in event');
});

test('USER FLOW demo signed in: the member ask copy, no guest welcome, no sign-in tile', { skip, timeout: 60000 }, async () => {
  const c = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await c.addInitScript((s) => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('sb_session', s); } },
    JSON.stringify({ a: sb.jwt({ sub: 'home-user', email: 'home@example.com', user_metadata: {} }), r: 'refresh', e: Math.floor(Date.now() / 1000) + 3600 }));
  const page = await c.newPage();
  try {
    await page.goto(`http://127.0.0.1:${dport}/`);
    await waitFor(() => page.evaluate(() => performance.getEntriesByType('navigation')[0].type === 'reload' && !!document.querySelector('#hStart .st')).catch(() => false), 'the boot reload');
    await page.waitForSelector('#demoDel', { state: 'attached' });
    await page.waitForSelector('#hStart .st');
    assert.equal(await page.isVisible('#hWelcome'), false); assert.equal(await page.isVisible('#hKeep'), false);
    assert.equal(await page.locator('[data-signin]').count(), 0);
    const ph = await page.textContent('#hPh .ph-l');
    assert.match(ph, /^问我，或让我做一个应用/, 'the member line (in the chosen language)'); assert.doesNotMatch(ph, /登录|Sign in/);
  } finally { await c.close(); }
});
