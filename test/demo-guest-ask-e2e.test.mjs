// A signed-out demo guest asks the AI · 演示访客未登录时提问 (F1-8, owner decision 2026-11-23).
// Overnight 2026-11-23: the guest's typed question vanished from the chat (only a red line stayed), and
// the sign-in / waiting-list popovers had no title, no close ✕, and a send button that read as plain
// text. Now the question stays in the chat with an inline "登录后获得回答 · Sign in to get an answer"
// button, and both popovers carry a title, a ✕ and a real (filled) button.
// Real web.mjs in demo mode + Chromium (R6). Without Playwright the file FAILS unless PA_E2E_SKIP=1.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort, mkWebRoot, startWeb, stopWeb, waitReady, waitFor } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { skip, chromium } from './helpers-note-link.mjs';
import { startStubSupabase } from './helpers-demo-sb.mjs';
import { SIGNIN_LABELS } from '../lib/demo-boot.mjs';
import { POP_TITLES } from '../lib/demo-pop.mjs';
import { JOIN_EVENT } from '../lib/demo-waitlist-ui.mjs';
import { zh } from './helpers-lang.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHELL = fs.readFileSync(path.join(REPO, 'web/index.html'), 'utf8');
let sb, web, root, port, browser;
before(async () => {
  if (skip) return;
  sb = await startStubSupabase(); port = await freePort();
  root = mkWebRoot({ port, extraConfig: { users: [], demo: { enabled: true, title: 'superelf', new_users_per_ip_per_day: 50, auth: { supabase_url: sb.url, supabase_anon_key: 'public-anon', required: true } } } });
  fs.cpSync(path.join(REPO, 'workspace.example'), path.join(root, 'workspace.example'), { recursive: true });
  web = startWeb(root); await waitReady(port); browser = await chromium.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); if (sb) sb.srv.close(); if (root) rmTemp(root); });

test('R3: the shell\'s answer-button label is the demo\'s own', () => {
  assert.ok(SHELL.includes(`DEMO_SIGNIN_ANSWER='${SIGNIN_LABELS.answer}'`));
  assert.match(SIGNIN_LABELS.answer, /^登录后获得回答 · Sign in to get an answer$/);
});

// The boot reloads the page once when it first gets a node session (as test/demo-account-ui-e2e.test.mjs).
async function settled(page) {
  await waitFor(() => page.evaluate(() => document.readyState === 'complete' && performance.getEntriesByType('navigation')[0].type === 'reload')
    .catch(() => false /* mid-navigation: ask again */), 'the boot reload');
  await page.waitForSelector('header #demoSignin');
}
// No first-use tip on screen while a demo popover is open, and every control of the popover is the top element at its
// centre (CI run 50397157601: the language tip's ✕ sat on the sign-in popover's ✕ and took its tap).
async function noTipOver(page, sel) {
  await waitFor(() => page.evaluate(() => !document.querySelector('.pat-tip') && window.PATips.current() === null), 'no tip while the popover is open');
  const hidden = await page.evaluate((s) => [...document.querySelectorAll(`${s} button, ${s} input`)].filter((c) => {
    const r = c.getBoundingClientRect(), at = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
    return !(at === c || c.contains(at)); }).map((c) => c.className || c.id || c.tagName), sel);
  assert.deepEqual(hidden, [], 'every popover control takes its own tap');
}
const filled = (loc) => loc.evaluate((b) => { const c = getComputedStyle(b).backgroundColor; return c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent'; });

test('the question stays in the chat with an inline sign-in button; the popover has a title, ✕ and a real button', { skip, timeout: 60000 }, async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await page.goto(`http://127.0.0.1:${port}/`);
    await settled(page);
    // The guest's first home tip is left OPEN, as a real guest leaves it: it must make way for the popover by itself.
    await page.locator('.pat-tip[data-tip="tip:home-more"]').waitFor();
    await page.fill('#box', 'make me an app for my groceries');
    await page.keyboard.press('Enter');
    const ans = page.locator('#log .msg button.demo-answer');
    await ans.waitFor();
    assert.equal(await ans.innerText(), SIGNIN_LABELS.answer);   // inside #log: the chat log is never switched (docs/TODO.md known limits)
    assert.match(await page.locator('#log .msg.me').last().innerText(), /make me an app for my groceries/, 'the typed question stays in the chat');
    const pop = page.locator('#demoAuth');
    await pop.waitFor();   // the refusal still opens the sign-in popover by itself
    assert.equal(await pop.locator('.demo-pop-h span').innerText(), zh(POP_TITLES.signin));
    assert.ok(await filled(pop.locator('button[type=submit]')), 'the send button is a filled button, not plain text');
    await noTipOver(page, '#demoAuth');
    await pop.locator('.demo-pop-x').click();
    await pop.waitFor({ state: 'detached' });
    await page.locator('.pat-tip[data-tip="tip:home-more"]').waitFor();   // back once the popover closed: it waited unseen
    assert.deepEqual(await page.evaluate(() => window.PATips.seen()), [], 'the waiting tip was not stored as seen');
    await ans.click();
    await pop.waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'no sideways scroll');
  } finally { await page.close(); }
});

test('the waiting-list popover has a title, ✕ and a real button too', { skip, timeout: 60000 }, async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await page.goto(`http://127.0.0.1:${port}/`);
    await settled(page);
    await page.evaluate((ev) => dispatchEvent(new Event(ev)), JOIN_EVENT);
    const pop = page.locator('#demoWait');
    await pop.waitFor();
    assert.equal(await pop.locator('.demo-pop-h span').innerText(), zh(POP_TITLES.join));
    assert.ok(await filled(pop.locator('button[type=submit]')));
    await noTipOver(page, '#demoWait');
    await pop.locator('.demo-pop-x').click();
    await pop.waitFor({ state: 'detached' });
  } finally { await page.close(); }
});

// A guest's home cards are fixed (web/home-v2.js layout), so opening an app keeps and sends NO order: before, every open
// PUT {appOpened} (or the whole appOrder) into a throwaway profile and re-drew Home for nothing (web/app-order.js guest).
test('a guest who opens an app sends no app-order request and keeps no open', { skip, timeout: 60000 }, async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    // The page's own fetch is recorded: Playwright's route does not see a keepalive request in Chromium (app-order-e2e).
    await page.addInitScript(() => { window.__puts = []; window.__calls = 0; const f = window.fetch;
      window.fetch = (u, o) => { window.__calls++; if (o && o.method === 'PUT' && String(u).includes('/api/profile')) window.__puts.push(String(o.body)); return f(u, o); }; });
    await page.goto(`http://127.0.0.1:${port}/`);
    await settled(page);
    await page.evaluate(() => PATips.dismiss());   // the guest's first tip, out of the tile's way (it is not what this test is about)
    const tile = page.locator('#hStart .ecard[data-es="bible"]');
    await tile.click();
    await page.waitForFunction(() => document.querySelector('#frame').style.display === 'flex');
    await page.evaluate(() => PAAppOpened.send());   // the boot's resend path too (PROFILE_READY)
    await page.waitForTimeout(600);   // past any queued PUT (a member's goes out at once: app-order-e2e)
    const r = await page.evaluate(() => ({ puts: window.__puts.filter((b) => /appOpened|appMove|appOrder/.test(b)), calls: window.__calls, kept: PAAppOpened.pending() }));
    assert.ok(r.calls > 0, 'CONTROL: the recorder saw the page\'s requests');
    assert.deepEqual(r.puts, [], 'no order request');
    assert.deepEqual(r.kept, [], 'no open kept on the device for a later resend');
  } finally { await page.close(); }
});
