// ONE CARD PER APP（同一个应用只出现一次）in a real browser · owner 2026-12-18 "Hide duplicate". The rule (web/app-order.js
// shelfShown, unit: test/shelf-dup.test.mjs): a Family shelf entry whose slug is one of the member's own apps is not listed.
// Real web.mjs on a throwaway root (never a live node): an owner who put their own Journal on the shelf, a member with their
// own Journal, and a member without one. At 390 and 1280 px:
//   · no Journal twice on Home or in the ☰ drawer, and no "Family shelf" heading over an empty section;
//   · the member without a Journal still sees the shelf's;
//   · the owner opens the Journal from Home and, after a reload, it leads the top cards;
//   · a link to the shelf copy (#open=shared/journal) still opens it for a member who has their own.
// PA_E2E_ENGINE === 'webkit' runs it in WebKit (iPhone/iPad Safari's engine), else Chromium (test/helpers-note-link.mjs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { skip, chromium as engine } from './helpers-note-link.mjs';

const KID = 'kid-token-shelfdup-0123456789', ANN = 'ann-token-shelfdup-0123456789';
const WIDTHS = [390, 1280];
let port, root, web, browser;

function putApp(dir, title) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><meta name="viewport" content="width=device-width"><h1>${title}</h1>`);
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ title }));
}
before(async () => {
  if (skip) return;
  port = await freePort();
  root = mkWebRoot({ port, extraConfig: { users: [
    { id: 'owner', name: 'Owner', role: 'owner', token: OWNER_TOKEN, workspace: 'workspace' },
    { id: 'kid', name: 'Kid', role: 'member', token: KID, workspace: 'ws-kid', status: 'active' },
    { id: 'ann', name: 'Ann', role: 'member', token: ANN, workspace: 'ws-ann', status: 'active' }] } });
  // Four own apps, so the starters (bible, notes, tasks) hold the top cards and the Journal starts in the dock.
  for (const [slug, title] of [['journal', 'Journal'], ['bible', 'Bible'], ['notes', 'Notes'], ['tasks', 'Tasks']]) putApp(path.join(root, 'workspace', 'apps', slug), title);
  putApp(path.join(root, 'ws-kid', 'apps', 'journal'), 'Journal');   // the member's own Journal: the same slug, so the same data folder
  fs.mkdirSync(path.join(root, 'ws-ann'), { recursive: true });       // the member with no apps of their own
  putApp(path.join(root, 'shared-apps', 'journal'), 'Journal');        // the owner's Journal on the curated shelf
  fs.writeFileSync(path.join(root, 'shared-apps', 'journal', 'meta.json'), JSON.stringify({ title: 'Journal', shared: true, sharedBy: 'owner', version: '1.0.0' }));
  web = startWeb(root); await waitReady(port);
  browser = await engine.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); if (root) rmTemp(root); });

// The owner's saved order back to the starters only, so the Journal (never ordered) starts in the dock.
async function resetOrder() {
  const r = await fetch(`http://127.0.0.1:${port}/api/profile`, { method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${OWNER_TOKEN}` }, body: JSON.stringify({ appOrder: ['bible', 'notes', 'tasks'] }) });
  assert.equal(r.status, 200, 'the order reset was saved');
}
const view = (w) => (w < 768 ? { viewport: { width: w, height: 844 }, hasTouch: true, isMobile: engine.name() !== 'firefox', deviceScaleFactor: 3 } : { viewport: { width: w, height: 800 } });
async function home(token, w) {
  const ctx = await browser.newContext(view(w));
  await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* app frame: no storage */ } }, token);
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await settled(page);
  return { ctx, page };
}
const settled = (page) => page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok') && document.querySelector('#dApps .dapp'), null, { timeout: 20000 });
// Every Journal card the member can tap, on Home (top cards + dock) and in the ☰ drawer: "uid/slug".
const journals = (page) => page.evaluate(() => [
  ...[...document.querySelectorAll('#hStart [data-es="journal"],#eApps [data-es="journal"]')].map((e) => 'home:' + e.dataset.eu),
  ...[...document.querySelectorAll('#dApps .dapp[data-n="journal"]')].map((e) => 'drawer:' + e.dataset.u)]);
const headings = (page) => page.evaluate(() => ({ home: document.querySelectorAll('#eApps .grid-sep').length, drawer: document.querySelectorAll('#dApps .shelf-head').length }));
const topCards = (page) => page.evaluate(() => [...document.querySelectorAll('#hStart .ecard')].map((e) => e.dataset.es));

for (const w of WIDTHS) {
  test(`${w}px · the owner who shared their own Journal sees it once, as their own; opening it moves it to the top cards`, { skip, timeout: 90000 }, async () => {
    await resetOrder();   // each width starts from the same order: the open in the previous width moved the Journal up on the node
    const { ctx, page } = await home(OWNER_TOKEN, w);
    assert.deepEqual(await journals(page), ['home:owner', 'drawer:owner'], 'one Journal on Home, one in the drawer: the own one');
    assert.deepEqual(await headings(page), { home: 0, drawer: 0 }, 'the shelf held only the Journal: no empty Family shelf heading');
    assert.ok(!(await topCards(page)).includes('journal'), 'CONTROL (R14): the Journal starts below the top cards');
    const card = page.locator('#eApps [data-es="journal"]');
    const box = await card.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= w, 'the Journal card sits inside the screen');
    await card.click();
    await page.waitForFunction(() => document.querySelector('#frame').style.display === 'flex' && frameSlug() === 'journal' && frameUid() === 'owner');
    await page.waitForFunction(() => !PAAppOpened.pending().length, null, { timeout: 15000 });   // the node confirmed the open
    await page.reload(); await settled(page);
    await page.evaluate(() => goHome());
    await page.waitForFunction(() => document.querySelector('#hStart .ecard')?.dataset.es === 'journal', null, { timeout: 15000 });
    assert.deepEqual(await journals(page), ['home:owner', 'drawer:owner'], 'still once after the reload');
    await ctx.close();
  });

  test(`${w}px · a member with their own Journal sees one; a link to the shelf copy still opens it`, { skip, timeout: 90000 }, async () => {
    const { ctx, page } = await home(KID, w);
    assert.deepEqual(await journals(page), ['home:kid', 'drawer:kid']);
    assert.deepEqual(await headings(page), { home: 0, drawer: 0 }, 'no empty Family shelf heading');
    const listed = await page.evaluate(async () => (await (await api('/api/apps')).json()).map((a) => a.uid + '/' + a.name));
    assert.ok(listed.includes('shared/journal'), 'the node still lists the shelf copy, so a link and the last-app restore find it');
    const link = await ctx.newPage();   // a fresh page load: a hash change on the open page would not boot the shell again
    await link.goto(`http://127.0.0.1:${port}/#open=shared/journal`);
    await link.waitForFunction(() => typeof frameSlug === 'function' && document.querySelector('#frame').style.display === 'flex' && frameSlug() === 'journal' && frameUid() === 'shared', null, { timeout: 20000 });
    await ctx.close();
  });

  test(`${w}px · a member without a Journal still sees the shelf's, under its heading`, { skip, timeout: 90000 }, async () => {
    const { ctx, page } = await home(ANN, w);
    assert.deepEqual(await journals(page), ['home:shared', 'drawer:shared']);
    assert.deepEqual(await headings(page), { home: 1, drawer: 1 });
    const box = await page.locator('#eApps [data-es="journal"]').boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= w, 'the shelf card sits inside the screen');
    await ctx.close();
  });
}
