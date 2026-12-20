// 换成最新内置版 · Use the latest built-in version, in a real browser (owner report 2026-12-20, "Curl paging is not alive
// in private node", candidate C1: an app page the owner changed through 改这个应用 · Change this app is kept by every
// start-up update, so their Smart Notebook never got the curl, and nothing offered a way back).
// A throwaway OWNER node (never the live node) laid out like a Docker node: the image carries the current Smart Notebook;
// the owner's page is the published one with an edit of their own, beside the app's REAL meta.json from the repo (R14: a
// hand-written meta.json once hid that own-bar apps have no shell ⋯); a 3-page notebook with ink on page 1.
// HOW A USER REACHES IT in Smart Notebook (asserted below): the app opens with the shell bar slid away; a tap on the small
// grab handle at the top centre (#barpeek, 显示应用栏 · Show the app bar) slides the bar in; ⋯ sits in that bar.
// USER FLOW, at 390 (phone) and 820 (iPad):
//   the one-time tip shows beside ⋯; ⋯ shows the item; the confirm says what is replaced, what is kept and how to undo;
//   OK → the app reloads with From PDF and the curl, the notebook and its ink intact; the ⋯ then offers no such item;
//   撤销上次修改 · Undo last change restores the edited page; take it again, restart with a newer built-in page: updated.
// The Bible: KNOWN GAP (docs/TODO.md). With its real meta.json ("ownBar": true) the Bible draws its own bar and the shell
// bar, its ⋯ and the item are hidden: the take cannot be reached there today. The case asserts that, and is flipped
// (to the full flow) when the own-bar path is built. The server side for the Bible (review B1) is in
// test/builtin-take-real-pages.test.mjs.
// PA_E2E_ENGINE=webkit runs it in iPad Safari's engine. PA_SHOTS=<dir> keeps screenshots there (never in the repo).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, skip } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, waitFor, api, shellAppFrame } from './helpers-web.mjs';
import { BUILTIN_DIR, BUILTIN_OWNER, sha256 } from '../lib/builtin-app-update.mjs';
import { fixSmallText } from './helpers-builtin-take.mjs';
import { SLUG, ORIGINAL, CURRENT, CURRENT_META, SHOW_MS, put, ownPage, dataDir, seed, ownerContext, openNotebook, notebookFrame, assertCurrentNotebook, strokesOnDisk } from './helpers-sn-owner-e2e.mjs';

const ENGINE = process.env.PA_E2E_ENGINE || 'chromium';
const SHOTS = process.env.PA_SHOTS || '';
// The owner's edit through Change this app: one line added to the published page (any byte makes the hash unknown).
const EDITED = Buffer.from(ORIGINAL.toString('utf8').replace('</body>', '<!-- my own change --></body>'));
const NEWER = Buffer.concat([CURRENT, Buffer.from('\n<!-- a later release -->\n')]);
const VIEWS = { 390: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, locale: 'en-US' },
  820: { viewport: { width: 820, height: 1180 }, hasTouch: true, deviceScaleFactor: 2, locale: 'en-US' } };
let browser = null; const webs = [], roots = [];
after(async () => { if (browser) await browser.close(); for (const w of webs) await stopWeb(w); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

const shot = (page, w, name) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `builtin-take-${ENGINE}-${w}-${name}.png`) }) : null);
const diskSha = (root) => sha256(fs.readFileSync(ownPage(root)));
const auditLog = (root) => { try { return fs.readFileSync(path.join(root, 'audit.log'), 'utf8'); } catch { return ''; } };
async function boot(root, port) { const w = startWeb(root); webs.push(w); await waitReady(port); return w; }
async function halt(w) { await stopWeb(w); webs.splice(webs.indexOf(w), 1); }
// The app bar may have slid away (peek): show it, then open ⋯ and wait for the menu.
async function openMore(page) {
  for (let i = 0; i < 3; i++) {
    if (await barHidden(page)) await page.click('#barpeek');
    try { await page.click('#fmore', { timeout: 4000 }); await page.waitForSelector('#frameMenu #aeItem', { timeout: 2000 }); return; } catch { /* the bar slid away: show it again */ }
  }
  throw new Error('no ⋯ menu');
}
const barHidden = (page) => page.evaluate(() => document.querySelector('#ftitle').getBoundingClientRect().top < 0);
// The tip shows by its control: once the app bar is in (an open app starts with the bar slid away, 'peek', and the
// tip waits, as every bar tip does). Any other tip shown first is closed (one tip at a time) until ours shows.
async function tipShows(page) {
  const mine = page.locator('.pat-tip[data-tip="tip:builtin-take"]');
  for (let i = 0; i < 8 && !(await mine.isVisible()); i++) {
    if (await barHidden(page)) await page.click('#barpeek');
    await page.waitForTimeout(700);
    if (await mine.isVisible()) break;
    if (await page.locator('.pat-tip:not([data-tip="tip:builtin-take"])').count()) { await page.keyboard.press('Escape'); await page.evaluate(() => PATips.whenIdle()); }
  }
  return mine;
}
// Every word a box shows, and that it sits inside the viewport, untruncated.
const inView = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect();
  return { text: e.innerText, inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5, clipped: e.scrollWidth > e.clientWidth + 1 }; }, sel);

for (const w of [390, 820]) {
  test(`[webkit-ci] ${ENGINE} ${w}px: an edited Smart Notebook takes its latest built-in version; data kept, Undo restores, later releases follow again`,
    { skip, timeout: 240000 }, async () => {
      assert.notEqual(sha256(EDITED), sha256(ORIGINAL), 'CONTROL (R14): the edit changed the page');
      const port = await freePort(), root = mkWebRoot({ port }); roots.push(root);
      seed(root, EDITED, CURRENT_META);
      const metaFile = path.join(root, 'workspace', 'apps', SLUG, 'meta.json');
      assert.notEqual(JSON.parse(CURRENT_META).ownBar, true, 'CONTROL (R14): the real Smart Notebook meta.json has no ownBar');
      put(path.join(root, BUILTIN_DIR, BUILTIN_OWNER, SLUG, 'index.html'), CURRENT);   // the image's owner copy (ops/demo/Dockerfile)
      let web = await boot(root, port);
      await waitFor(() => /builtin-apps-update[^\n]*"edited":\["smart-notebook"\]/.test(auditLog(root)), 'CONTROL (R14): the start-up update kept the edited page');
      assert.equal(sha256(fs.readFileSync(ownPage(root))), sha256(EDITED), 'CONTROL (R14): the edited page is still there');
      browser = browser || await chromium.launch();
      const ctx = await ownerContext(browser, VIEWS[w]);
      const s = await openNotebook(browser, port, ctx);
      assert.equal(await s.frame.evaluate(() => !!window.PAPdf), false, 'CONTROL (R14): the edited old page has no PDF.js');
      // How the user gets to ⋯: on open the shell bar is slid away (peek), not replaced by an own bar; the grab handle shows.
      const bar = await s.page.evaluate(() => { const f = document.querySelector('#frame'), h = document.querySelector('#barpeek'), r = h.getBoundingClientRect();
        return { peek: f.classList.contains('peek'), ownbar: f.classList.contains('ownbar'), handle: getComputedStyle(h).display !== 'none' && r.width > 0 && r.top >= 0, label: h.getAttribute('aria-label') }; });
      assert.match(bar.label, /Show the app bar|显示应用栏/, 'the grab handle is the Show the app bar control');
      assert.deepEqual({ ...bar, label: undefined }, { peek: true, ownbar: false, handle: true, label: undefined }, 'Smart Notebook opens with the shell bar slid away and the grab handle shown');
      assert.ok(await barHidden(s.page), 'the bar is slid away on open');
      // The one-time tip beside ⋯.
      const tip = await tipShows(s.page);
      assert.ok(await tip.isVisible(), 'the one-time tip shows beside ⋯');
      assert.match(await tip.innerText(), /This app has your own changes: tap ⋯ to switch to the built-in version, your data stays|有你自己的修改/);
      await shot(s.page, w, '1-tip');
      await s.page.keyboard.press('Escape');
      // ⋯ → the item.
      await openMore(s.page);
      await s.page.waitForSelector('#btItem', { timeout: 5000 });
      const item = await inView(s.page, '#btItem');
      assert.match(item.text, /^(换成最新内置版|Use the latest built-in version|换成最新内置版 · Use the latest built-in version)$/);
      assert.ok(item.inside && !item.clipped, `the item is inside the viewport, untruncated: ${JSON.stringify(item)}`);
      await shot(s.page, w, '2-menu');
      await s.page.click('#btItem');
      // The confirm: what is replaced, what is kept, how to undo.
      await s.page.waitForSelector('#actConfirm[open]', { timeout: 5000 });
      const ask = await inView(s.page, '#actConfirm');
      assert.match(ask.text, /Your own changes to this app's page are replaced|修改会被替换/);
      assert.match(ask.text, /Your data \(notes, notebooks\) is kept|数据（笔记、笔记本）都保留/);
      assert.match(ask.text, /Undo last change" brings your page back|撤销上次修改」可找回/);
      assert.ok(ask.inside, `the confirm is inside the viewport: ${JSON.stringify(ask)}`);
      await shot(s.page, w, '3-confirm');
      const before = fs.readFileSync(path.join(dataDir(root), 'notebooks.json'));
      await s.page.click('#acOk');
      await waitFor(() => diskSha(root) === sha256(CURRENT), 'the built-in page is written');
      assert.deepEqual(fs.readFileSync(path.join(dataDir(root), 'notebooks.json')), before, 'notebooks.json untouched');
      assert.deepEqual(fs.readFileSync(metaFile), CURRENT_META, 'meta.json untouched');
      assert.deepEqual(strokesOnDisk(root), [1, 0, 0], 'the ink is untouched on disk');
      // The app reloads in place, by itself: the new page, the notebook and its ink, From PDF, the curl.
      await waitFor(async () => { try { const f = await notebookFrame(s.page); return await f.evaluate(() => !!window.PAPdf); } catch { return false; } }, 'the app reloaded with the new page', { timeoutMs: SHOW_MS });
      const said = await inView(s.page, '#aeSay');
      assert.match(said.text, /Now on the latest built-in version, data kept|已换成最新内置版/);
      await shot(s.page, w, '4-done');
      s.frame = await notebookFrame(s.page);
      await assertCurrentNotebook(s, root);
      await shot(s.page, w, '5-curl');
      // ⋯ now: Undo is offered, the item is not (the page is the built-in one).
      await s.page.evaluate(() => { const fr = document.querySelector('#fr'); fr.contentWindow.postMessage({ pa: 'tips-dismiss' }, '*'); });
      await openMore(s.page);
      await s.page.waitForSelector('#aeUndoItem', { timeout: 5000 });
      await s.page.waitForTimeout(1500);   // the item's own question has had its answer
      assert.equal(await s.page.locator('#btItem').count(), 0, 'no item for an app on its built-in page');
      // 撤销上次修改 · Undo last change: the edited page comes back, data still there.
      await s.page.click('#aeUndoItem');
      await waitFor(() => diskSha(root) === sha256(EDITED), 'Undo restored the edited page');
      await waitFor(async () => { try { const f = await notebookFrame(s.page); return await f.evaluate(() => !window.PAPdf); } catch { return false; } }, 'the app reloaded with the edited page', { timeoutMs: SHOW_MS });
      assert.deepEqual(strokesOnDisk(root), [1, 0, 0], 'the ink is still there after Undo');
      await ctx.close();
      // Take it again (the server route, as the item does), then a release with a newer built-in page: followed again.
      const r = await api(port, `/api/apps/${SLUG}/builtin?have=${sha256(EDITED)}`, { method: 'POST' });
      assert.equal(r.status, 200, await r.text());
      await halt(web);
      put(path.join(root, BUILTIN_DIR, BUILTIN_OWNER, SLUG, 'index.html'), NEWER);
      web = await boot(root, port);
      await waitFor(() => diskSha(root) === sha256(NEWER), 'the next release updated the page by itself');
      assert.deepEqual(strokesOnDisk(root), [1, 0, 0], 'the ink is still there after the release');
      await halt(web);
    });
}

// KNOWN GAP (docs/TODO.md, own-bar apps): the Bible with its REAL meta.json ("ownBar": true). The server offers the take,
// but the shell bar (and its ⋯, the item, the tip) is hidden for an app that draws its own bar, so the user cannot reach
// it. This asserts today's behaviour; FLIP it to the full flow (tip, item, confirm, done, Undo) when the own-bar path is built.
const BIBLE = 'bible', BIBLE_DIR = path.join(import.meta.dirname, '..', 'workspace', 'apps', BIBLE);
const BIBLE_BUILTIN = fs.readFileSync(path.join(BIBLE_DIR, 'index.html')), BIBLE_META = fs.readFileSync(path.join(BIBLE_DIR, 'meta.json'));
const BIBLE_EDITED = fixSmallText(BIBLE_BUILTIN.toString('utf8')).replace('</body>', '<!-- my own change --></body>');
test(`[webkit-ci] ${ENGINE} 390px: KNOWN GAP: an edited Bible (real meta.json, ownBar) is offered the take, but its ⋯ cannot be reached`,
  { skip, timeout: 180000 }, async () => {
    assert.equal(JSON.parse(BIBLE_META).ownBar, true, 'CONTROL (R14): the real Bible meta.json says ownBar');
    const port = await freePort(), root = mkWebRoot({ port }); roots.push(root);
    const app = path.join(root, 'workspace', 'apps', BIBLE), data = path.join(root, 'workspace', 'data', BIBLE, 'notes.json');
    put(path.join(app, 'index.html'), BIBLE_EDITED);
    put(path.join(app, 'meta.json'), BIBLE_META);
    put(data, '{"notes":[{"ref":"John 3:16","text":"mine"}]}');
    put(path.join(root, BUILTIN_DIR, BUILTIN_OWNER, BIBLE, 'index.html'), BIBLE_BUILTIN);
    const web = await boot(root, port);
    const offer = await (await api(port, `/api/apps/${BIBLE}/builtin`)).json();
    assert.equal(offer.offer, true, 'the server offers the take (the gap is in the shell, not the server)');
    browser = browser || await chromium.launch();
    const ctx = await ownerContext(browser, VIEWS[390]);
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'), null, { timeout: SHOW_MS });
    await page.evaluate((s) => openApp('owner', s, 'Bible'), BIBLE);
    const edited = async () => { try { return await (await shellAppFrame(page)).evaluate(() => document.documentElement.outerHTML.includes('my own change')); } catch { return null; /* the frame is (re)loading */ } };
    await waitFor(async () => (await edited()) === true, 'CONTROL (R14): the edited Bible page is open', { timeoutMs: SHOW_MS });
    await page.waitForSelector('#frame.ownbar', { timeout: SHOW_MS });   // the Bible said ready: its own bar replaces the shell bar
    await page.waitForTimeout(2500);   // the offer's question (ASK_MS 3 s at most) has had time to answer and place a tip
    const reach = await page.evaluate(() => { const vis = (sel) => { const e = document.querySelector(sel); if (!e) return false; const r = e.getBoundingClientRect(); return getComputedStyle(e).display !== 'none' && r.width > 0 && r.height > 0; };
      return { bar: vis('#frame .bar'), handle: vis('#barpeek'), more: vis('#fmore'), item: !!document.querySelector('#btItem'), tip: vis('.pat-tip[data-tip="tip:builtin-take"]') }; });
    assert.deepEqual(reach, { bar: false, handle: false, more: false, item: false, tip: false },
      'KNOWN GAP: no shell bar, handle, ⋯, item or tip for an own-bar app (flip when the own-bar path is built)');
    await shot(page, 390, 'bible-known-gap');
    assert.equal(fs.readFileSync(path.join(app, 'index.html'), 'utf8'), BIBLE_EDITED, 'the edited page stays (nothing was taken)');
    assert.equal(fs.readFileSync(data, 'utf8'), '{"notes":[{"ref":"John 3:16","text":"mine"}]}', 'data untouched');
    await ctx.close();
    await halt(web);
  });
