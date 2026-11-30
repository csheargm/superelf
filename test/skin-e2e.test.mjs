// 外观皮肤 · Skins in a real browser (R6) on a throwaway node, on a phone: the owner opens Settings, sees the
// first-use tip beside the skin row, taps 童趣 Kids and the home re-colours at once; the choice survives a reload;
// an open app page follows the skin and goes back with 清透 Classic. CONTROL (R14): a {pa:'prefs', skin} message the
// app page posts to itself (not from the shell) changes nothing. The five buttons fit a 390px screen.
// No Playwright: FAILS unless PA_E2E_SKIP=1 (test/helpers-note-link.mjs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, waitFor, OWNER_TOKEN } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true };
let port, root, web, browser;

before(async () => {
  port = await freePort(); root = mkWebRoot({ port });
  const d = path.join(root, 'workspace', 'apps', 'plain'); fs.mkdirSync(d, { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'workspace', 'apps', 'notes', 'index.html'), path.join(d, 'index.html'));
  fs.writeFileSync(path.join(d, 'meta.json'), JSON.stringify({ title: 'Plain', desc: 'a plain app' }));
  web = startWeb(root); await waitReady(port);
  if (skip) return;
  browser = await chromium.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); if (root) rmTemp(root); });

const skinOf = (page) => page.evaluate(() => document.documentElement.getAttribute('data-skin'));
const bgOf = (page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test('Settings → tap Kids: the home re-colours, the choice survives a reload, an open app follows, Classic goes back', { skip, timeout: 90000 }, async () => {
  const c = await browser.newContext(PHONE);
  await c.addInitScript((t) => { try { if (!localStorage.getItem('pa_session')) localStorage.setItem('pa_session', t); } catch { /* sandboxed frame */ } }, OWNER_TOKEN);
  const page = await c.newPage();
  try {
    await page.goto(`http://127.0.0.1:${port}/`); await page.waitForSelector('#hStart .st');
    assert.equal(await skinOf(page), null, 'classic by default: no attribute');
    const bg0 = await bgOf(page);
    // A returning owner has closed the older tips (one shows at a time): close each, then come back.
    for (let i = 0; i < 20; i++) {
      await page.waitForTimeout(400);
      if (!(await page.evaluate(() => PATips.current()))) break;
      await page.click('.pat-tip .pat-x');
    }
    await page.reload(); await page.waitForSelector('#hStart .st'); await page.waitForTimeout(400);
    await page.click('#hAvatar');
    await page.waitForSelector('#skinRow button[data-skin="kids"]', { state: 'visible' });
    await waitFor(async () => (await page.locator('#cfg .pat-tip[data-tip="tip:skins"]').count()) > 0, 'the first-use tip beside the row');
    const fit = await page.evaluate(() => [...document.querySelectorAll('#skinRow button')].map((b) => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.height >= 44; }));
    assert.deepEqual(fit, [true, true, true, true, true], 'five 44px-tall buttons inside a 390px screen');
    await page.click('#skinRow button[data-skin="kids"]');
    assert.equal(await skinOf(page), 'kids');
    assert.equal(await page.getAttribute('#skinRow button[data-skin="kids"]', 'aria-pressed'), 'true');
    assert.notEqual(await bgOf(page), bg0, 'the page re-coloured');
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()), '#fff6e0');

    await page.reload(); await page.waitForSelector('#hStart .st');
    assert.equal(await skinOf(page), 'kids', 'kept on this device');

    await page.evaluate(() => openApp(UID, 'plain', 'Plain'));
    let frame = null;
    for (let i = 0; i < 200 && !frame; i++) { frame = page.frames().find((f) => f.url().includes('/app/owner/plain/')) || null; if (!frame) await page.waitForTimeout(50); }
    assert.ok(frame, 'app frame loaded');
    await waitFor(async () => (await skinOf(frame)) === 'kids', 'the app page takes the skin');
    assert.equal(await frame.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()), '#fff6e0');

    // CONTROL: the app page posting the message to itself is not the shell.
    await frame.evaluate(() => postMessage({ pa: 'prefs', fontScale: 1, skin: 'teen' }, '*'));
    await page.waitForTimeout(300);
    assert.equal(await skinOf(frame), 'kids', 'only the shell sets the skin');

    await page.evaluate(() => PASkin.set('classic'));
    await waitFor(async () => (await skinOf(frame)) === null, 'Classic goes back in the app too');
    assert.equal(await skinOf(page), null);
  } finally { await c.close(); }
});
