// 应用内聊天的模型菜单：列表比聊天区高时可滚动 · An app's own PAChat model menu (nightly 2026-12-07, the same fault
// as the shell's chooser in test/model-menu-anchor-e2e.test.mjs): the menu grows UP from the composer, so a list
// taller than the chat ran off the top with no scroll and its first lanes could not be picked. Invariant: the menu
// lies inside the app's window, scrolls, and its FIRST and LAST lanes can each be scrolled into view and picked.
// REAL web.mjs on a throwaway root. Without Playwright it FAILS unless PA_E2E_SKIP=1.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN, shellAppFrame } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';

const SHORT_VIEWPORT = { width: 390, height: 420 };   // a short landscape window
const LONG_LIST_COUNT = 24;   // far more rows than SHORT_VIEWPORT holds
const MODELS = Array.from({ length: LONG_LIST_COUNT }, (_, i) => ({ id: 'lane' + i, label: 'Lane ' + i, group: 'Fast' }));
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{height:100%;margin:0;overflow:hidden}body{display:flex;flex-direction:column}#chat-host{flex:1;min-height:0;display:flex;flex-direction:column}</style></head>
<body><div id="chat-host"></div><!--PA_CHAT_UI-->
<script>PAChat.mount(document.getElementById('chat-host'),{placeholder:'Ask',persist:'menu'});</script></body></html>`;

let port, root, web, browser;
before(async () => {
  port = await freePort(); root = mkWebRoot({ port });
  const app = path.join(root, 'workspace/apps/menu'); fs.mkdirSync(app, { recursive: true });
  fs.writeFileSync(path.join(app, 'index.html'), PAGE); fs.writeFileSync(path.join(app, 'meta.json'), JSON.stringify({ title: 'Menu' }));
  web = startWeb(root); await waitReady(port);
  if (!skip) browser = await chromium.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); if (root) rmTemp(root); });

test('an app chat model list taller than the chat scrolls; first and last lanes can be picked', { skip, timeout: 60000 }, async () => {
  const ctx = await browser.newContext({ viewport: SHORT_VIEWPORT });
  await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed app frame has no storage */ } }, OWNER_TOKEN);
  try {
    const page = await ctx.newPage(); await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'), null, { timeout: 20000 });
    await page.evaluate(() => openApp('owner', 'menu', 'Menu'));
    const app = page.frameLocator('#fr'); await app.locator('.pac-inp').waitFor();
    const fr = await shellAppFrame(page);
    // The shell's own prefs message, with a long list (the real path the lanes arrive by).
    await page.evaluate(async (list) => { await chatModelsFresh;   // after the shell's own list push, which would replace this one
      document.getElementById('fr').contentWindow.postMessage({ pa: 'prefs', models: list }, '*'); }, MODELS);
    await app.locator('.pac-model').click(); await app.locator('.pac-mmenu').waitFor();
    const box = await fr.evaluate(() => { const e = document.querySelector('.pac-mmenu'), q = e.getBoundingClientRect();
      return { top: q.top, bottom: q.bottom, h: innerHeight, scrolls: e.scrollHeight > e.clientHeight, rows: e.querySelectorAll('.pac-mi').length }; });
    assert.equal(box.rows, LONG_LIST_COUNT, 'the long list arrived (R14: not a short menu passing by default)');
    assert.ok(box.top >= 0 && box.bottom <= box.h, `inside the app window (top ${box.top}, bottom ${box.bottom}, window ${box.h})`);
    assert.ok(box.scrolls, 'the menu scrolls');
    for (const id of ['lane0', 'lane' + (LONG_LIST_COUNT - 1)]) {
      if (!(await app.locator('.pac-mmenu').count())) await app.locator('.pac-model').click();
      const r = await fr.evaluate((k) => { const b = document.querySelector(`.pac-mi[data-m="${k}"]`); b.scrollIntoView({ block: 'nearest' });
        const q = b.getBoundingClientRect(); return { top: q.top, bottom: q.bottom, h: innerHeight }; }, id);
      assert.ok(r.top >= 0 && r.bottom <= r.h, `${id} scrolls into the window (top ${r.top}, bottom ${r.bottom})`);
      await app.locator(`.pac-mi[data-m="${id}"]`).click();
      assert.equal(await app.locator('.pac-model').textContent(), MODELS.find((x) => x.id === id).label + ' ▾', `${id} is picked`);
    }
  } finally { await ctx.close(); }
});
