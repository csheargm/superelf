// 启动时打开上次的应用 · Open last app on launch (web/last-app.js), the whole user flow in WebKit at 390 px:
// [webkit-ci]: runs in the macOS WebKit job (it launches WebKit itself, which the job selection does not otherwise see).
// tick it in ⚙ Settings, Save, open the Journal, relaunch → the Journal is open. Then the guards:
// off → Home; a remembered app that is gone → Home. Real web.mjs on a throwaway root (R6).
// Without Playwright's WebKit the file FAILS, unless PA_E2E_SKIP=1 (see test/helpers-e2e-gate.mjs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers-app.mjs';
import { missingReason, resolveSkip } from './helpers-e2e-gate.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';

async function loadWebkit() {
  const spec = process.env.PA_PLAYWRIGHT;
  if (spec) return (await import(pathToFileURL(spec).href)).webkit;
  try { return (await import('playwright')).webkit; } catch { return null; /* reported by missingReason() */ }
}
const webkit = await loadWebkit();
const skip = resolveSkip(await missingReason(webkit));
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };

let port, web, browser;
before(async () => {
  if (skip) return;
  port = await freePort(); const root = mkWebRoot({ port });
  const app = path.join(root, 'workspace', 'apps', 'notes'); fs.mkdirSync(app, { recursive: true });
  for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'shared-apps', 'notes', f), path.join(app, f));
  web = startWeb(root); await waitReady(port);
  browser = await webkit.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); });

async function launch(ctx) {
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'));
  return page;
}
// Settled: the boot's restore has run (the app list is loaded and the empty state or the app is up).
const settled = (page) => page.waitForFunction(() => document.querySelector('#dApps .dapp'), null, { timeout: 15000 });
const appOpen = (page) => page.evaluate(() => $('#frame').style.display === 'flex' ? frameSlug() : '');

test('ticked in Settings: relaunch opens the last app; Home still goes Home', { skip, timeout: 90000 }, async () => {
  const ctx = await browser.newContext(PHONE);
  await ctx.addInitScript((tok) => { try { localStorage.setItem('pa_session', tok); } catch { /* app frame: no storage */ } }, OWNER_TOKEN);
  let page = await launch(ctx); await settled(page);
  assert.equal(await appOpen(page), '', 'off by default: launch is Home');
  await page.tap('#hmore'); await page.tap('#settings');   // Settings lives in the home's ⋯ menu
  await page.waitForFunction(() => document.querySelector('#cfg').open);
  const row = await page.locator('#pLastAppWrap').boundingBox();
  assert.ok(row && row.height >= 44 && row.x >= 0 && row.x + row.width <= 390, '44 px row inside a 390 px screen');
  assert.equal(await page.isChecked('#pLastApp'), false);
  await page.tap('#pLastApp');
  await page.tap('#pSave');
  await page.waitForFunction(() => !document.querySelector('#cfg').open);
  await page.evaluate(() => openApp('owner', 'notes', 'Journal'));
  await page.close();

  page = await launch(ctx);
  await page.waitForFunction(() => $('#frame').style.display === 'flex' && frameSlug() === 'notes', null, { timeout: 15000 });
  assert.equal(await page.textContent('#ftitle'), 'Journal');
  await page.evaluate(() => goHome());
  assert.equal(await appOpen(page), '', 'Home goes Home');
  await page.close();

  // A remembered app that is gone from the list: launch stays Home.
  page = await launch(ctx);
  await page.evaluate(() => localStorage.setItem('pa_last_app', JSON.stringify({ u: 'owner', s: 'deleted-app', t: 'Gone' })));
  await page.reload();
  await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok')); await settled(page);
  await page.waitForTimeout(500);
  assert.equal(await appOpen(page), '', 'a gone app is not opened');
  assert.equal(await page.evaluate(() => localStorage.getItem('pa_last_app')), null, 'and it is forgotten');
  await ctx.close();
});

// ANOTHER TAB IS NOT A CRASH (nightly review 2026-12-14), with the browser's real Web Locks: a second page of the same
// browser launches while the first shows the Journal. The mark in the shared localStorage is the first page's and that
// page lives, so the second opens the Journal with no crash line. The same mark from a page that is gone is a crash.
test('a second tab beside a live tab that shows an app: no crash line, the app opens; a mark from a page that is gone: Home and the line', { skip, timeout: 90000 }, async () => {
  const ctx = await browser.newContext(PHONE);
  await ctx.addInitScript((tok) => { try { localStorage.setItem('pa_session', tok); localStorage.setItem('pa_lastapp_on', '1'); } catch { /* app frame: no storage */ } }, OWNER_TOKEN);
  const a = await launch(ctx); await settled(a);
  await a.evaluate(() => openApp('owner', 'notes', 'Journal'));
  const mark = await a.evaluate(() => localStorage.getItem('pa_last_app_run'));
  assert.ok(mark && mark !== '1', 'CONTROL: the first page left its own mark');
  const toastOn = (p) => p.evaluate(() => document.getElementById('fsToast').classList.contains('on'));
  const b = await launch(ctx);
  await b.waitForFunction(() => $('#frame').style.display === 'flex' && frameSlug() === 'notes', null, { timeout: 15000 });
  assert.equal(await toastOn(b), false, 'no "closed unexpectedly" line in the second tab');
  await b.close(); await a.close();
  // A page that died leaves its mark and frees its lock: a mark no living page holds, in storage before this page boots.
  // Not written from a seed page: the seed's own launch could read it (or clear the key after asking about a page a/b
  // left behind) before this page booted (CI webkit 2/3, run 49301774282).
  // Every toast the page shows, recorded from before boot: the line stays up LAST_APP_NOTICE_MS (5 s) from restore, so
  // looking for it only after settled() missed it on a slow runner (CI webkit 2/3, run 49295535688).
  const c = await ctx.newPage();
  await c.addInitScript(() => { if (window === top) localStorage.setItem('pa_last_app_run', 'gone-page'); const seen = window.__toasts = [];
    new MutationObserver((ms) => { for (const m of ms) if (m.target.id === 'fsToast' && m.target.classList.contains('on')) seen.push(m.target.textContent); })
      .observe(document, { attributes: true, attributeFilter: ['class'], subtree: true }); });
  await c.goto(`http://127.0.0.1:${port}/`);
  await c.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'));
  await settled(c);
  await c.waitForFunction(() => window.__toasts.length > 0, null, { timeout: 15000 });
  assert.match(await c.evaluate(() => window.__toasts[0]), /意外关闭|closed unexpectedly/, 'the line, in the language the shell shows');
  assert.equal(await appOpen(c), '', 'CONTROL (R14): the crash guard still holds: this launch stays Home');
  await ctx.close();
});
