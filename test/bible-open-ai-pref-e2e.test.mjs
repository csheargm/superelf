// 打开笔记时显示 AI 对话 · "Open AI notes with the note" in the Bible, in a REAL browser (press-every-control 2026-12-13).
// The ⚙ row is offered in the Bible; with it on, verse 5's note opened and its bound conversation stayed collapsed (Ask AI
// not pressed). The real web.mjs on a throwaway root, the shipped Bible, a seeded John 3 (note + thread on v5), the pref
// set through the app's own prefs chain, real taps on the verse and on 笔记 · Note. iPad widths: a phone has no rail.
// PA_E2E_ENGINE=webkit runs it in iPad Safari's engine. PA_SHOTS=<dir> saves pictures.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, waitFor, OWNER_TOKEN } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';

const SHOTS = process.env.PA_SHOTS || '';
const OPEN_MS = 90000;   // a cold Bible frame on a loaded runner (as test/bible-verse-order-e2e.test.mjs); a pass is not slowed
const THREAD = 'pressthread1', ANSWER = 'Verse five answer 第五节的回答';
const SIZES = [[820, 1180], [1180, 820]];
let port, root, web, browser;

before(async () => {
  if (skip) return;
  port = await freePort(); root = mkWebRoot({ port });
  fs.symlinkSync(path.join(ROOT, 'bible-data'), path.join(root, 'bible-data'));
  const d = path.join(root, 'workspace', 'apps', 'bible'); fs.mkdirSync(d, { recursive: true });
  for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'workspace', 'apps', 'bible', f), path.join(d, f));
  const notes = path.join(root, 'workspace', 'data', 'bible', 'notes'); fs.mkdirSync(notes, { recursive: true });
  fs.writeFileSync(path.join(notes, '43-3.json'), JSON.stringify({ notes: { v5: 'born of water and the Spirit' }, draws: {}, chat: { v5: THREAD }, titles: {} }));
  const convos = path.join(root, 'workspace', 'conversations'); fs.mkdirSync(convos, { recursive: true });
  fs.writeFileSync(path.join(convos, `${THREAD}.json`), JSON.stringify({ id: THREAD, title: 'John 3:5', app: 'bible', updated: Date.now(),
    messages: [{ role: 'me', text: 'What does verse 5 mean?' }, { role: 'md', text: ANSWER }] }));
  web = startWeb(root); await waitReady(port);
  browser = await chromium.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); if (root) rmTemp(root); });

const ready = () => typeof INK === 'object' && document.querySelectorAll('.verse').length > 5 && !ANN_LOADING;   // eslint-disable-line no-undef -- the Bible's own globals
async function openBible(viewport) {
  const ctx = await browser.newContext({ viewport });
  await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed app frame has no storage */ } }, OWNER_TOKEN);
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'), null, { timeout: OPEN_MS });
  await page.evaluate(() => openApp(UID, 'bible', 'bible'));   // eslint-disable-line no-undef -- the shell's own globals
  let frame = null;
  await waitFor(() => !!(frame = page.frames().find((f) => f.url().includes('/app/owner/bible/'))), 'bible frame', { timeoutMs: OPEN_MS });
  await frame.waitForFunction(ready, null, { timeout: OPEN_MS });
  await frame.evaluate(() => { if (window.PATips) document.querySelectorAll('.pat-tip').forEach((e) => e.remove()); return PAAppPrefs.whenIdle(); });
  return { ctx, page, frame };
}
// Set the pref as the ⚙ dialog's Save does (the app's ONE prefs chain), then wait for the shell's push to reach PANote.
async function setOpenAi(frame, on) {
  const r = await frame.evaluate((v) => PAAppPrefs.patch({ openAi: v }), on);
  assert.ok(r && r.ok, JSON.stringify(r));
  await frame.waitForFunction((v) => PANote.prefs().openAi === v, on);
}
const chatShown = (frame) => frame.evaluate(() => ({ pressed: document.getElementById('top-ai').getAttribute('aria-pressed'),
  text: [...document.querySelectorAll('.pac-m')].filter((e) => e.offsetParent).map((e) => e.textContent).join(' | ') }));

for (const [w, h] of SIZES) {
  test(`bible ${w}x${h}: with the pref on, a verse's note opens with its conversation; off, alone`, { skip, timeout: 3 * OPEN_MS }, async () => {
    const { ctx, page, frame } = await openBible({ width: w, height: h });
    try {
      await setOpenAi(frame, true);
      await frame.locator('#verses .verse[data-n="5"]').click();
      await frame.locator('#top-note').click();
      await waitFor(async () => (await chatShown(frame)).pressed === 'true', 'pref on: Ask AI opens with the note');
      await waitFor(async () => (await chatShown(frame)).text.includes(ANSWER), 'showing verse 5\'s own thread');
      assert.equal(await frame.locator('#top-note').getAttribute('aria-pressed'), 'true', 'and the note is open');
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `bible-openai-on-${w}.png`) });
      await frame.evaluate(() => { for (const k of ['note', 'chat']) if (!rail.isCollapsed(k)) rail.collapse(k); syncTopBtns(); });   // close both panes; verse 5 stays selected   // eslint-disable-line no-undef -- the Bible's own globals
      await setOpenAi(frame, false);
      await frame.locator('#top-note').click();
      await waitFor(async () => await frame.locator('#top-note').getAttribute('aria-pressed') === 'true', 'pref off: the note opens');
      assert.equal((await chatShown(frame)).pressed, 'false', 'CONTROL: pref off, the chat stays closed');
    } finally { await ctx.close(); }
  });
}
