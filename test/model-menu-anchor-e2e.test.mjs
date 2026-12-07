// 模型菜单贴着模型按钮打开 · The model menu opens at its chip (owner 2026-12-06: "the menu all the way left on browser").
// At ~1200px the composer's "Claude ▾" chip sat in the centred column while its menu was pinned at left:12px of
// the WINDOW (index.html .pac-mmenu, position:fixed), far from the chip. Invariant (web/popover.js placeMenu with
// {align:'left', above:true}): the menu's left edge is within ANCHOR_SLACK of the chip's left edge (or clamped at
// CHIP_MENU_EDGE), it opens above the chip, and it lies fully inside the window. REAL web.mjs on a throwaway root.
// Without Playwright it FAILS unless PA_E2E_SKIP=1. MODEL_SHOT_DIR=<dir> also saves a screenshot per width.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { hashPassword } from '../lib/auth.mjs';

const ANCHOR_SLACK = 24;
const SHOTS = process.env.MODEL_SHOT_DIR || '';
const VIEWPORTS = [{ width: 390, height: 844 }, { width: 820, height: 1180 }, { width: 1280, height: 800 }, { width: 1920, height: 1080 }];
// The real lane groups, so the menu is as tall and wide as the owner's.
const MODELS = [
  { id: 'deepseek', label: 'DeepSeek', group: 'Fast' }, { id: 'kimi', label: 'kimi-k2-turbo', group: 'Fast' }, { id: 'glmf', label: 'GLM Flash', group: 'Fast' },
  { id: 'glm', label: 'GLM', group: 'Deep' }, { id: 'claude-x', label: 'Claude', group: 'Agent' }, { id: 'codex', label: 'GPT (Codex)', group: 'Agent' },
  { id: 'research', label: 'Research', group: 'Research' }];

let port, root, web, browser;
before(async () => {
  port = await freePort();
  root = mkWebRoot({ port, extraConfig: { users: [
    { id: 'owner', name: 'Owner', role: 'owner', token: OWNER_TOKEN, workspace: 'workspace', passHash: hashPassword('owner-pass-123') }] } });
  web = startWeb(root); await waitReady(port);
  if (!skip) browser = await chromium.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); if (root) rmTemp(root); });

for (const vp of VIEWPORTS) {
  test(`${vp.width}px: the composer's model menu opens above its chip, inside the window`, { skip, timeout: 60000 }, async () => {
    const ctx = await browser.newContext({ viewport: vp }); const page = await ctx.newPage();
    try {
      await page.goto(`http://127.0.0.1:${port}/`);
      await page.waitForSelector('#login[open]');
      await page.fill('#luser', 'owner'); await page.fill('#lpin', 'owner-pass-123'); await page.click('#loginBtn');
      await page.waitForFunction(() => !document.querySelector('#login[open]'));
      await page.waitForFunction(() => document.querySelector('#dot.ok') && document.body.classList.contains('home-on'));
      // After the boot's own /api/models read (it would replace the list), open the chat view, where the chip shows.
      await page.evaluate(async (list) => { await chatModelsFresh; hideEmptyState();
        CHAT_MODELS = list; syncShellModel(); }, MODELS);
      await page.click('#shellModel'); await page.locator('.pac-mmenu').waitFor();
      const CHIP_MENU_EDGE = await page.evaluate(() => CHIP_MENU_EDGE);   // web/popover.js, read from the page (R3)
      const { b, m, w, h } = await page.evaluate(() => {
        const r = (e) => { const q = e.getBoundingClientRect(); return { top: q.top, bottom: q.bottom, left: q.left, right: q.right }; };
        return { b: r(document.querySelector('#shellModel')), m: r(document.querySelector('.pac-mmenu')), w: innerWidth, h: innerHeight };
      });
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `model-menu-${vp.width}.png`) });
      const clamped = Math.round(m.left) === CHIP_MENU_EDGE || Math.round(w - m.right) === CHIP_MENU_EDGE;
      assert.ok(Math.abs(m.left - b.left) <= ANCHOR_SLACK || clamped, `left edge ${m.left - b.left}px off its chip, not clamped`);
      assert.ok(m.bottom <= b.top && b.top - m.bottom <= ANCHOR_SLACK, `opens just above its chip (gap ${b.top - m.bottom}px)`);
      assert.ok(m.left >= CHIP_MENU_EDGE - 1 && m.right <= w - CHIP_MENU_EDGE + 1 && m.top >= 0 && m.bottom <= h, 'fully inside the window');
      await page.click('.pac-mi[data-m="research"]');
      assert.equal(await page.locator('.pac-mmenu').count(), 0, 'a pick closes the menu');
      assert.equal(await page.evaluate(() => SHELL_CURMODEL), 'research', 'the pick is the lane');
    } finally { await ctx.close(); }
  });
}
