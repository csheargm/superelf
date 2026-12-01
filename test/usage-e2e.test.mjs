// 使用记录 · The owner's usage counter, the real user flow (R6, docs/adr/0052): the owner opens an app,
// stays a few seconds, switches away (the page goes hidden), and the counter shows the open and the
// seconds; Settings → Activity log then shows 我的使用 · My usage with the app and the privacy line.
// CONTROL (R14): a member who does the same counts nothing. Without Playwright this FAILS unless PA_E2E_SKIP=1.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, waitFor, api, OWNER_TOKEN } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { hashPassword } from '../lib/auth.mjs';
import { USAGE_DIR } from '../lib/owner-usage.mjs';

const STAY_MS = 2500;
let port, root, web, browser;
before(async () => {
  port = await freePort();
  root = mkWebRoot({ port, extraConfig: { users: [
    { id: 'owner', username: 'mom', name: 'Mom', role: 'owner', token: OWNER_TOKEN, workspace: 'workspace', passHash: hashPassword('owner-pass-123') },
    { id: 'kid', username: 'kid', name: 'Kid', role: 'member', token: 'test-member-token-0123456789abcdef', workspace: 'workspace-kid', passHash: hashPassword('kid-pass-12345') }] } });
  for (const w of ['workspace', 'workspace-kid']) { const a = path.join(root, w, 'apps', 'hello'); fs.mkdirSync(a, { recursive: true }); fs.writeFileSync(path.join(a, 'index.html'), '<!doctype html><title>Hello</title><p>hello</p>'); }
  web = startWeb(root); await waitReady(port);
  if (!skip) browser = await chromium.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); if (root) rmTemp(root); });

async function signIn(user, pass) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForSelector('#login[open]');
  await page.fill('#luser', user); await page.fill('#lpin', pass); await page.click('#loginBtn');
  await page.waitForFunction(() => !document.querySelector('#login[open]'));
  return { ctx, page };
}
// Switching away from the browser, as the page sees it: visibilityState 'hidden' + the event.
const switchAway = (page) => page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
const openHello = async (page) => { await page.waitForFunction(() => typeof UID === 'string' && UID); await page.evaluate(() => openApp(UID, 'hello', 'Hello')); await page.waitForSelector('#frame[style*="flex"]'); };
// Read as the signed-in owner (a session): the config token is a Shortcut key, refused once the account has a password.
const helloOf = async (page) => { const s = await page.evaluate(async () => (await api('/api/admin/usage')).json()); return s.top.find((a) => a.slug === 'hello'); };

test('open an app, switch away: the counter goes up and My usage shows it', { skip, timeout: 60000 }, async () => {
  assert.equal(fs.existsSync(path.join(root, 'workspace', USAGE_DIR)), false, 'nothing counted yet');
  const keyRead = await api(port, '/api/admin/usage');
  assert.equal(keyRead.status, 403, 'a Shortcut key on a password account cannot read usage (GPT review)');
  const { ctx, page } = await signIn('mom', 'owner-pass-123');
  await openHello(page);
  await page.waitForTimeout(STAY_MS);
  await switchAway(page);
  const day = await waitFor(async () => { const d = fs.readdirSync(path.join(root, 'workspace', USAGE_DIR)).find((f) => f.endsWith('.json')); if (!d) return null;
    const v = JSON.parse(fs.readFileSync(path.join(root, 'workspace', USAGE_DIR, d), 'utf8')); return v.apps.hello && v.apps.hello.seconds >= 2 ? v : null; }, 'the seconds in hello');
  assert.equal(day.apps.hello.open, 1);
  assert.ok(day.home.visits >= 1, 'the home page was counted at boot');
  assert.equal((await helloOf(page)).open, 1);
  // Owner surface: Settings → Activity log carries My usage on top, 中文 first, with the privacy line.
  await page.evaluate(() => goHome());
  await page.click('#hmore'); await page.click('#settings');
  await page.waitForSelector('#cfg[open] #auditBtn:visible'); await page.click('#auditBtn');
  await page.waitForSelector('#activityLog[open] .usage-box');
  const text = await page.locator('#activityLog .usage-box').textContent();
  // The shell shows one language (PALang, docs/adr/0048): this device reads 中文, so the 中文 half shows.
  assert.match(text, /我的使用/);
  assert.match(text, /常用应用：hello/);
  assert.match(text, /近 7 天/);
  assert.match(text, /只记录次数和时长，不记录内容，90 天后删除/);
  assert.doesNotMatch(text, /还没有记录/);
  if (process.env.PA_SHOTS) await page.locator('#activityLog').screenshot({ path: path.join(process.env.PA_SHOTS, 'usage-390.png') });
  await ctx.close();
});

test('CONTROL: a member opening the same app counts nothing', { skip, timeout: 60000 }, async () => {
  const { ctx, page } = await signIn('kid', 'kid-pass-12345');
  await openHello(page);
  await page.waitForTimeout(1200);
  await switchAway(page);
  await page.waitForTimeout(800);
  assert.equal(fs.existsSync(path.join(root, 'workspace-kid', USAGE_DIR)), false);
  await ctx.close();
});
