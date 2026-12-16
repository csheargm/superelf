// The language switch · 语言切换 never touches the person's data, and never loses a choice (nightly 2026-11-28),
// in a real browser (R6) on a throwaway node: a 中文 display name stays in the English home greeting; a choice
// the account refused survives a reload and reaches the account once a save works; <option> text added or
// edited after load is never switched; a chat title is the person's and stays whole. No Playwright: FAILS unless PA_E2E_SKIP=1.
// [webkit-ci] CI's macOS WebKit job runs this file (test/ci-webkit-select.test.mjs pins it).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, chromium, fetchFresh } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, waitFor, OWNER_TOKEN } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';

const NAME = '张三';
const KID_TOKEN = 'test-kid-token-0123456789abcdefgh';
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true };
let port, root, web, browser;

before(async () => {
  port = await freePort();
  root = mkWebRoot({ port });
  const cfgPath = path.join(root, 'config.json'), cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  cfg.users[0].name = NAME;   // the owner's display name is 中文
  cfg.users.push({ id: 'kid', name: 'Kid', role: 'member', token: KID_TOKEN, workspace: 'workspace-kid' });   // a second account on the same browser
  fs.mkdirSync(path.join(root, 'workspace-kid'), { recursive: true }); fs.writeFileSync(cfgPath, JSON.stringify(cfg));
  web = startWeb(root); await waitReady(port);
  if (skip) return;
  browser = await chromium.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); if (root) rmTemp(root); });

const profile = async (body, tok = OWNER_TOKEN) => (await fetch(`http://127.0.0.1:${port}/api/profile`, { method: body ? 'PUT' : 'GET',
  headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).json();
const login = async (tok) => (await (await fetch(`http://127.0.0.1:${port}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: tok }) })).json()).token;
async function open(locale, opts = {}) {
  const sess = await login(OWNER_TOKEN);
  const c = await browser.newContext({ ...PHONE, locale, ...opts });
  await c.addInitScript((t) => { try { if (!localStorage.getItem('pa_session')) localStorage.setItem('pa_session', t); } catch { /* sandboxed frame */ } }, sess);   // first load only: a test may switch the session later
  const page = await c.newPage(); await page.goto(`http://127.0.0.1:${port}/`); await page.waitForSelector('#hStart .st');
  return { c, page };
}
const lang = (page) => page.evaluate(() => document.documentElement.dataset.paLang);
const hello = (page) => page.evaluate(() => document.querySelector('#hHello').innerText);

test('a 中文 display name stays in the English home greeting (and in 中文)', { skip, timeout: 90000 }, async () => {
  await profile({ lang: 'en' });
  const { c, page } = await open('en-US');
  try {
    await waitFor(async () => (await hello(page)).includes(NAME), 'the name in the English greeting');
    assert.equal(await lang(page), 'en');
    const nm = await page.evaluate(() => { const e = document.querySelector('#hHello .grad'), b = e.getBoundingClientRect();
      return { shown: getComputedStyle(e).display !== 'none' && b.width > 0, inView: b.x >= 0 && b.x + b.width <= innerWidth && b.y >= 0 }; });
    assert.ok(nm.shown && nm.inView, JSON.stringify(nm));
    await page.evaluate(() => PALangSwitch.choose('zh'));
    await waitFor(async () => (await hello(page)).includes(NAME), 'the name in the 中文 greeting');
    await page.evaluate(() => PALangSwitch.choose('en'));
    await waitFor(async () => (await hello(page)).includes(NAME), 'still there after flipping back');
  } finally { await c.close(); }
});

test('a choice the account refused survives a reload, then reaches the account once a save works', { skip, timeout: 90000 }, async () => {
  await profile({ lang: 'zh' });
  const { c, page } = await open('en-US', { serviceWorkers: 'block' });   // page.route sees every request (a service worker may hide some from it in WebKit)
  try {
    await waitFor(async () => (await lang(page)) === 'zh', 'the account says 中文');
    await page.route('**/api/profile', (r) => (r.request().method() === 'PUT' ? r.fulfill({ status: 503, body: '{}' }) : r.continue()));
    await page.evaluate(() => PALangSwitch.choose('en'));
    await waitFor(async () => /Saved on this device only/.test(await page.evaluate(() => document.getElementById('fsToast').textContent)), 'the toast');
    await page.reload(); await page.waitForSelector('#hStart .st'); await page.waitForTimeout(500);
    assert.equal(await lang(page), 'en', 'the device choice the toast promised is kept across a reload');
    assert.equal((await profile()).lang, 'zh', 'CONTROL: the account still holds the old choice');
    await page.unroute('**/api/profile');
    await page.reload(); await page.waitForSelector('#hStart .st');
    await waitFor(async () => (await profile()).lang === 'en', 'the retried save reaches the account');
    assert.equal(await lang(page), 'en');
    await waitFor(() => page.evaluate(() => localStorage.getItem(PALangSwitch.UNSAVED) === null), 'nothing left unsaved');
  } finally { await c.close(); }
  // Saved now: the account's choice wins again on a device that changes it later (iPad → iPhone).
  await profile({ lang: 'zh' });
  const again = await open('en-US');
  try { await waitFor(async () => (await lang(again.page)) === 'zh', 'the account wins once nothing is unsaved'); }
  finally { await again.c.close(); }
});

test('<option> text added or edited after load is never switched; other new text still is', { skip, timeout: 90000 }, async () => {
  await profile({ lang: 'en' });
  const { c, page } = await open('en-US');
  try {
    const got = await page.evaluate(async () => {
      const tick = () => new Promise((r) => setTimeout(r, 50));
      const sel = document.createElement('select'); sel.append(new Option('甲 · Alpha', 'a')); document.body.append(sel); await tick();
      sel.append(new Option('乙 · Beta', 'b'));
      const g = document.createElement('optgroup'); g.append(new Option('丙 · Gamma', 'c')); sel.append(g); await tick();
      sel.options[0].firstChild.data = '丁 · Delta'; await tick();
      const d = document.createElement('div'); d.textContent = '戊 · Epsilon'; document.body.append(d); await tick();
      const out = { opts: [...sel.options].map((o) => o.text), div: d.textContent }; sel.remove(); d.remove(); return out;
    });
    assert.deepEqual(got.opts, ['丁 · Delta', '乙 · Beta', '丙 · Gamma'], 'option text is the form\'s value, untouched');
    assert.equal(got.div, 'Epsilon', 'CONTROL: the observer still switches new UI text');
  } finally { await c.close(); }
});

const failPuts = (page, which) => { let n = 0;   // which(n): the n-th profile PUT (1-based) is refused
  return page.route('**/api/profile', (r) => (r.request().method() === 'PUT' && which(++n) ? r.fulfill({ status: 503, body: '{}' }) : r.continue())); };

test('taps en, zh, en with only the last save refused: the last tap survives a reload', { skip, timeout: 90000 }, async () => {
  await profile({ lang: 'zh' });
  const { c, page } = await open('en-US', { serviceWorkers: 'block' });
  try {
    await waitFor(async () => (await lang(page)) === 'zh', 'the account says 中文');
    await failPuts(page, (n) => n === 3);
    await page.evaluate(() => { PALangSwitch.choose('en'); PALangSwitch.choose('zh'); PALangSwitch.choose('en'); });   // all three before the first save answers
    await waitFor(async () => /Saved on this device only/.test(await page.evaluate(() => document.getElementById('fsToast').textContent)), 'the third save refused');
    assert.equal((await profile()).lang, 'zh', 'CONTROL: the account took the second tap');
    await page.unroute('**/api/profile');
    await page.reload(); await page.waitForSelector('#hStart .st');
    assert.equal(await lang(page), 'en', 'the first save must not clear the mark of the last tap');
    await waitFor(async () => (await profile()).lang === 'en', 'the retried save reaches the account');
  } finally { await c.close(); }
});

test('another account signed in on the same browser never gets the first one\'s unsaved choice', { skip, timeout: 90000 }, async () => {
  await profile({ lang: 'zh' }); await profile({ lang: 'zh' }, KID_TOKEN);
  const { c, page } = await open('en-US', { serviceWorkers: 'block' });
  try {
    await waitFor(async () => (await lang(page)) === 'zh', 'the owner\'s account says 中文');
    await failPuts(page, () => true);
    await page.evaluate(() => PALangSwitch.choose('en'));
    await waitFor(async () => /Saved on this device only/.test(await page.evaluate(() => document.getElementById('fsToast').textContent)), 'the toast');
    await page.unroute('**/api/profile');
    const kid = await login(KID_TOKEN);
    await page.evaluate((t) => localStorage.setItem('pa_session', t), kid);   // no sign-out: the session simply changed (expired, another sign-in)
    await page.reload(); await page.waitForSelector('#hStart .st');
    await waitFor(async () => (await lang(page)) === 'zh', 'the second account\'s own 中文');
    await page.waitForTimeout(500);
    assert.equal((await profile(null, KID_TOKEN)).lang, 'zh', 'the owner\'s unsaved English was not saved onto the other account');
  } finally { await c.close(); }
});

test('a chat title in the house style stays whole in English (Rename starts from that text)', { skip, timeout: 90000 }, async () => {
  await profile({ lang: 'en' });
  const { c, page } = await open('en-US');
  try {
    const got = await page.evaluate(async () => {
      const tick = () => new Promise((r) => setTimeout(r, 50));
      const html = PAHomeLook.convosHtml([{ id: 'c1', title: '旅行 · Kyoto', updated: Date.now() }], '', true, esc, new Date());
      const box = document.createElement('div'); box.innerHTML = html; document.body.append(box); await tick();
      const t = box.querySelector('.convo .t').textContent; box.remove(); return t;
    });
    assert.equal(got, '旅行 · Kyoto', 'the person\'s title is data: never cut to one side');
    const ctl = await page.evaluate(async () => { const d = document.createElement('div'); d.textContent = '旅行 · Kyoto'; document.body.append(d);
      await new Promise((r) => setTimeout(r, 50)); const t = d.textContent; d.remove(); return t; });
    assert.equal(ctl, 'Kyoto', 'CONTROL: the same text outside a title is switched');
  } finally { await c.close(); }
});

test('two tabs: the newest choice wins the account, and a refused re-save stays pending', { skip, timeout: 90000 }, async () => {
  await profile({ lang: 'zh' });
  const { c, page: a } = await open('en-US', { serviceWorkers: 'block' });
  try {
    const b = await c.newPage(); await b.goto(`http://127.0.0.1:${port}/`); await b.waitForSelector('#hStart .st');   // same browser: shared storage
    await waitFor(async () => (await lang(a)) === 'zh' && (await lang(b)) === 'zh', 'both tabs say 中文');
    let release, n = 0; const held = new Promise((r) => { release = r; });
    let landed; const done = new Promise((r) => { landed = r; });
    await a.route('**/api/profile', async (r) => { if (r.request().method() !== 'PUT') return r.continue();
      if (++n > 1) return r.fulfill({ status: 503, body: '{}' });   // tab A's re-save is refused
      await held; await r.continue(); landed(); });   // tab A's (older) en save is slow
    await a.evaluate(() => PALangSwitch.choose('en'));
    await waitFor(async () => n === 1, 'tab A\'s save is in flight');
    await b.evaluate(() => PALangSwitch.choose('zh'));   // the newer choice, made in tab B
    await waitFor(async () => (await profile()).lang === 'zh' && await b.evaluate(() => localStorage.getItem(PALangSwitch.UNSAVED) === null), 'tab B\'s save done');
    release(); await done;
    await waitFor(async () => n >= 2, 'tab A re-saves the newer choice');
    await waitFor(async () => /只保存在本设备|Saved on this device only/.test(await a.evaluate(() => document.getElementById('fsToast').textContent)), 'the re-save refused');   // tab A follows tab B into 中文
    const m = await a.evaluate(() => JSON.parse(localStorage.getItem(PALangSwitch.UNSAVED) || 'null'));
    assert.equal(m && m.l, 'zh', 'the newer choice stays pending after its re-save was refused');
    await a.unroute('**/api/profile');
    await a.reload(); await a.waitForSelector('#hStart .st');
    await waitFor(async () => (await profile()).lang === 'zh', 'the newest choice reaches the account');
    assert.equal(await lang(a), 'zh');
  } finally { await c.close(); }
});

test('blocked storage: a saved choice is never followed by a save that clears the account language', { skip, timeout: 90000 }, async () => {
  await profile({ lang: 'zh' });
  const { c, page } = await open('en-US', { serviceWorkers: 'block' });
  try {
    await waitFor(async () => (await lang(page)) === 'zh', 'the account says 中文');
    const bodies = [];
    await page.route('**/api/profile', (r) => { if (r.request().method() === 'PUT') bodies.push(r.request().postData()); return r.continue(); });
    await page.evaluate(() => { const S = Storage.prototype, keys = new Set(['pa_lang', PALangSwitch.UNSAVED]);   // storage blocked for the language keys only (the session must still load)
      for (const f of ['getItem', 'setItem', 'removeItem']) { const o = S[f]; S[f] = function (k, ...v) { if (keys.has(k)) throw new Error('blocked'); return o.call(this, k, ...v); }; } });
    await page.evaluate(() => PALangSwitch.choose('en'));
    await waitFor(async () => bodies.length >= 1, 'the en save sent');
    await page.waitForTimeout(1000);   // a wrong follow-up save would have run by now
    assert.deepEqual(bodies.map((b) => JSON.parse(b).lang), ['en'], 'only the one en save, never {lang:\'\'}');
    assert.equal((await profile()).lang, 'en', 'the account keeps its language');
  } finally { await c.close(); }
});

// GPT review of the 2026-11-29 fixes: three more two-tab orders.
test('a late storage event from another tab is applied only if it is still the stored choice, and never written back', { skip, timeout: 90000 }, async () => {
  await profile({ lang: 'zh' });
  const { c, page } = await open('en-US', { serviceWorkers: 'block' });
  try {
    await waitFor(async () => (await lang(page)) === 'zh', 'the account says 中文');
    const after = await page.evaluate(() => { localStorage.setItem(PALang.KEY, 'zh');   // this tab's newer choice is the stored one
      dispatchEvent(new StorageEvent('storage', { key: PALang.KEY, oldValue: 'zh', newValue: 'en' }));   // another tab's older 'en', delivered late
      return { stored: localStorage.getItem(PALang.KEY), shown: PALang.choice() }; });
    assert.deepEqual(after, { stored: 'zh', shown: 'zh' });
  } finally { await c.close(); }
});

test('a pending choice of ANOTHER account is never saved onto this one when our save lands', { skip, timeout: 90000 }, async () => {
  await profile({ lang: 'zh' });
  const { c, page } = await open('en-US', { serviceWorkers: 'block' });
  try {
    await waitFor(async () => (await lang(page)) === 'zh', 'the account says 中文');
    const bodies = []; let release; const held = new Promise((r) => { release = r; }); let landed; const done = new Promise((r) => { landed = r; });
    await page.route('**/api/profile', async (r) => { if (r.request().method() !== 'PUT') return r.continue(); bodies.push(JSON.parse(r.request().postData()).lang);
      if (bodies.length > 1) return r.continue(); await held; await r.continue(); landed(); });
    await page.evaluate(() => PALangSwitch.choose('en'));
    await waitFor(async () => bodies.length === 1, 'our save in flight');
    await page.evaluate(() => localStorage.setItem(PALangSwitch.UNSAVED, JSON.stringify({ u: 'kid', l: 'zh', n: 'other-1' })));   // another account's mark
    release(); await done;
    await page.waitForTimeout(1000);
    assert.deepEqual(bodies, ['en'], 'the other account\'s zh is never sent with this session');
  } finally { await c.close(); }
});

test('two tabs tapping in the same millisecond: the older save never clears the newer tab\'s pending mark', { skip, timeout: 90000 }, async () => {
  await profile({ lang: 'zh' });
  const { c, page: a } = await open('en-US', { serviceWorkers: 'block' });
  try {
    const b = await c.newPage(); await b.goto(`http://127.0.0.1:${port}/`); await b.waitForSelector('#hStart .st');
    await waitFor(async () => (await lang(a)) === 'zh' && (await lang(b)) === 'zh', 'both tabs say 中文');
    let release, na = 0; const held = new Promise((r) => { release = r; }); let landed; const done = new Promise((r) => { landed = r; });
    await a.route('**/api/profile', async (r) => { if (r.request().method() !== 'PUT') return r.continue();
      if (++na > 1) return r.fulfill({ status: 503, body: '{}' });
      await held; await r.continue(); landed(); });
    await b.route('**/api/profile', (r) => (r.request().method() === 'PUT' ? r.fulfill({ status: 503, body: '{}' }) : r.continue()));   // tab B's save is refused
    for (const p of [a, b]) await p.evaluate(() => { Date.now = () => 1700000000000; });   // the same millisecond, each tab's first tap
    await a.evaluate(() => PALangSwitch.choose('en'));
    await waitFor(async () => na === 1, 'tab A\'s save in flight');
    await b.evaluate(() => PALangSwitch.choose('zh'));
    await waitFor(async () => /只保存在本设备|Saved on this device only/.test(await b.evaluate(() => document.getElementById('fsToast').textContent)), 'tab B\'s save refused');
    release(); await done;
    await a.waitForTimeout(500);
    const m = await a.evaluate(() => JSON.parse(localStorage.getItem(PALangSwitch.UNSAVED) || 'null'));
    assert.equal(m && m.l, 'zh', 'tab B\'s newer choice is still pending');
  } finally { await c.close(); }
});

// Nightly review 2026-11-30: tab A re-saves tab B's newer choice; B's own save clears the mark, then the server ends on
// A's OLDER save and A's re-save is refused. The newest choice must be pending again, not lost.
test('a refused cross-tab re-save after the other tab cleared its mark leaves the newest choice pending', { skip, timeout: 90000 }, async () => {
  await profile({ lang: 'zh' });
  const { c, page: a } = await open('en-US', { serviceWorkers: 'block' });
  try {
    const b = await c.newPage(); await b.goto(`http://127.0.0.1:${port}/`); await b.waitForSelector('#hStart .st');
    await waitFor(async () => (await lang(a)) === 'zh' && (await lang(b)) === 'zh', 'both tabs say 中文');
    let relA, relB, bIn, na = 0, acctAfterA = null; const heldA = new Promise((r) => { relA = r; }), heldB = new Promise((r) => { relB = r; });
    const bApplied = new Promise((r) => { bIn = r; });
    const markOf = (p) => p.evaluate(() => JSON.parse(localStorage.getItem(PALangSwitch.UNSAVED) || 'null'));
    await a.route('**/api/profile', async (r) => { if (r.request().method() !== 'PUT') return r.continue();
      if (++na === 1) { await heldA; const resp = await fetchFresh(r); acctAfterA = (await profile()).lang; return r.fulfill({ response: resp }); }   // tab A's older en: reaches the server last
      relB(); await waitFor(async () => (await markOf(b)) === null, 'tab B cleared its mark');
      return r.fulfill({ status: 503, body: '{}' }); });   // tab A's re-save of zh is refused
    await b.route('**/api/profile', async (r) => { if (r.request().method() !== 'PUT') return r.continue();
      const resp = await fetchFresh(r); bIn(); await heldB; return r.fulfill({ response: resp }); });   // applied at once, answered late
    await a.evaluate(() => PALangSwitch.choose('en'));
    await waitFor(async () => na === 1, 'tab A\'s save in flight');
    await b.evaluate(() => PALangSwitch.choose('zh'));
    await bApplied;   // tab B's zh is on the server (the account already said zh before it: never polled)
    relA();
    await waitFor(async () => /只保存在本设备|Saved on this device only/.test(await a.evaluate(() => document.getElementById('fsToast').textContent)), 'tab A\'s re-save refused');
    assert.equal(acctAfterA, 'en', 'the account ended on the older choice');
    assert.equal((await profile()).lang, 'en', 'and stays there: the re-save was refused');
    const m = await markOf(a);
    assert.equal(m && m.l, 'zh', 'the newest choice is pending again');
    await a.unroute('**/api/profile');
    await a.reload(); await a.waitForSelector('#hStart .st');
    await waitFor(async () => (await profile()).lang === 'zh', 'the newest choice reaches the account');
  } finally { await c.close(); }
});
