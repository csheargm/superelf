// The language switch · 语言切换 never touches the person's data, and never loses a choice (nightly 2026-11-28),
// in a real browser (R6) on a throwaway node: a 中文 display name stays in the English home greeting; a choice
// the account refused survives a reload and reaches the account once a save works; <option> text added or
// edited after load is never switched. No Playwright: FAILS unless PA_E2E_SKIP=1.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, waitFor, OWNER_TOKEN } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';

const NAME = '张三';
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true };
let port, root, web, browser;

before(async () => {
  port = await freePort();
  root = mkWebRoot({ port });
  const cfgPath = path.join(root, 'config.json'), cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  cfg.users[0].name = NAME; fs.writeFileSync(cfgPath, JSON.stringify(cfg));   // the owner's display name is 中文
  web = startWeb(root); await waitReady(port);
  if (skip) return;
  browser = await chromium.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); if (root) rmTemp(root); });

const profile = async (body) => (await fetch(`http://127.0.0.1:${port}/api/profile`, { method: body ? 'PUT' : 'GET',
  headers: { authorization: `Bearer ${OWNER_TOKEN}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).json();
async function open(locale, opts = {}) {
  const sess = (await (await fetch(`http://127.0.0.1:${port}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: OWNER_TOKEN }) })).json()).token;
  const c = await browser.newContext({ ...PHONE, locale, ...opts });
  await c.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* sandboxed frame */ } }, sess);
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
