// 模型菜单贴着模型按钮打开 · The model menu opens at its chip (owner 2026-12-06: "the menu all the way left on browser").
// At ~1200px the composer's "Claude ▾" chip sat in the centred column while its menu was pinned at left:12px of
// the WINDOW (index.html .pac-mmenu, position:fixed), far from the chip. Invariant (web/popover.js placeMenu with
// {align:'left', above:true}): the menu's left edge is within ANCHOR_SLACK of the chip's left edge (or clamped at
// CHIP_MENU_EDGE), it opens above the chip, and it lies fully inside the window. REAL web.mjs on a throwaway root.
// Without Playwright it FAILS unless PA_E2E_SKIP=1. MODEL_SHOT_DIR=<dir> also saves a screenshot per width.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { researchServices } from './helpers-research-services.mjs';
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

// Sign in, then (after the boot's own /api/models read, which would replace the list) open the chat view with `list`.
async function openChatWithModels(page, list) {
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForSelector('#login[open]');
  await page.fill('#luser', 'owner'); await page.fill('#lpin', 'owner-pass-123'); await page.click('#loginBtn');
  await page.waitForFunction(() => !document.querySelector('#login[open]'));
  await page.waitForFunction(() => document.querySelector('#dot.ok') && document.body.classList.contains('home-on'));
  await page.evaluate(async (l) => { await chatModelsFresh; hideEmptyState(); CHAT_MODELS = l; syncShellModel(); }, list);
}

for (const vp of VIEWPORTS) {
  test(`${vp.width}px: the composer's model menu opens above its chip, inside the window`, { skip, timeout: 60000 }, async () => {
    const ctx = await browser.newContext({ viewport: vp }); const page = await ctx.newPage();
    try {
      await openChatWithModels(page, MODELS);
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

// 矮窗口、长列表：菜单留在窗口内并可滚动，最后一项点得到 · A short window with a long list (nightly 2026-12-07):
// the menu ran past the window with no scroll, so the bottom lanes could not be picked. Invariant (placeMenu): the
// menu lies inside the window, scrolls, and its LAST item can be scrolled into the window and picked.
const SHORT_VIEWPORT = { width: 390, height: 320 };   // a phone in landscape is about this short
const LONG_LIST_COUNT = 24;   // far more rows than SHORT_VIEWPORT holds at the 44px row height
test('a model list taller than the window scrolls, and its last lane can be picked', { skip, timeout: 60000 }, async () => {
  const ctx = await browser.newContext({ viewport: SHORT_VIEWPORT }); const page = await ctx.newPage();
  try {
    await openChatWithModels(page, Array.from({ length: LONG_LIST_COUNT }, (_, i) => ({ id: 'lane' + i, label: 'Lane ' + i, group: 'Fast' })));
    await page.click('#shellModel'); await page.locator('.pac-mmenu').waitFor();
    const lastId = 'lane' + (LONG_LIST_COUNT - 1);
    const box = await page.evaluate(() => { const e = document.querySelector('.pac-mmenu'), q = e.getBoundingClientRect();
      return { top: q.top, bottom: q.bottom, h: innerHeight, scrolls: e.scrollHeight > e.clientHeight }; });
    assert.ok(box.top >= 0 && box.bottom <= box.h, `inside the window (top ${box.top}, bottom ${box.bottom}, window ${box.h})`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'model-menu-short.png') });
    assert.ok(box.scrolls, 'the menu scrolls');
    const last = await page.evaluate((id) => { const b = document.querySelector(`.pac-mi[data-m="${id}"]`); b.scrollIntoView({ block: 'nearest' });
      const q = b.getBoundingClientRect(); return { top: q.top, bottom: q.bottom, h: innerHeight }; }, lastId);
    assert.ok(last.top >= 0 && last.bottom <= last.h, `the last lane scrolls into the window (top ${last.top}, bottom ${last.bottom})`);
    await page.click(`.pac-mi[data-m="${lastId}"]`);
    assert.equal(await page.evaluate(() => SHELL_CURMODEL), lastId, 'the last lane is picked');
  } finally { await ctx.close(); }
});

test('[webkit-ci] member Web shortcuts review just one public question and keep the plain model', { skip, timeout: 60000 }, async t => {
  const { calls, base }=await researchServices(t);
  const token='test-student-token-0123456789abcdef', p=await freePort();
  const dir=mkWebRoot({port:p,extraConfig:{tavily_key:'test-only',firecrawl_key:'test-only',
    ollama_url:base,research:{tavily_url:base+'/search',firecrawl_url:base+'/read'},
    users:[{id:'owner',name:'Owner',role:'owner',token:OWNER_TOKEN,workspace:'workspace'},
      {id:'student',name:'Student',role:'member',token,workspace:'ws-student',status:'active'}]}});
  const server=startWeb(dir), ctx=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,locale:'en-US'});
  try{
    await waitReady(p);
    await ctx.addInitScript(t=>{if(window===top)localStorage.setItem('pa_session',t);},token);
    const page=await ctx.newPage();
    page.setDefaultTimeout(6500);
    await page.goto('http://127.0.0.1:'+p+'/');
    await page.waitForSelector('#dot.ok');
    await page.waitForFunction(()=>CHAT_MODELS.some(m=>m.id==='research'));
    assert.equal(await page.evaluate(()=>CHAT_MODELS.some(m=>m.group==='Agent')),false);
    await page.evaluate(()=>{renderMsgs([{role:'me',text:'Berkeley MSE courses? me@example.org'},{role:'md',text:'Private chat'}]);});
    await page.fill('#box','Weather in Berkeley');
    await page.tap('#shellWeb');
    await page.waitForSelector('#emPublic');
    assert.equal(await page.inputValue('#emPublic'),'Weather in Berkeley');
    await page.tap('#emClose');
    assert.deepEqual(calls,[]);
    await page.tap('.msg.me button[aria-label*="Search this question"]');
    await page.waitForSelector('#emPublic');
    assert.equal(await page.inputValue('#emPublic'),'Berkeley MSE courses?');
    assert.deepEqual(calls,[]);
    await page.tap('#emSearch');
    await page.waitForSelector('#emAnswer a');
    assert.deepEqual(calls.map(c=>c.path),['/search','/read','/api/chat']);
    assert.equal(calls[0].body.query,'Berkeley MSE courses?');
    assert.doesNotMatch(JSON.stringify(calls),/me@example|Private chat|Weather in Berkeley/);
    assert.equal(await page.evaluate(()=>SHELL_CURMODEL),'deepseek');
    await page.tap('#emClose');
    assert.equal(await page.inputValue('#box'),'Weather in Berkeley');
    if(SHOTS) await page.screenshot({path:path.join(SHOTS,'member-web.png')});
    await page.evaluate(()=>{CHAT_MODELS=CHAT_MODELS.filter(m=>m.id!=='research');syncShellModel();});
    assert.ok(await page.isHidden('#shellWeb'));
    assert.ok(await page.isHidden('.msg.me .web-query'));
  }finally{await ctx.close();await stopWeb(server);rmTemp(dir);}
});
