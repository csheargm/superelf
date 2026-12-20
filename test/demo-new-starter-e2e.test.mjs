// 新入门应用出现在回访访客的主页 · A starter app added in a release shows on a RETURNING guest's Home (R6). [webkit-ci]
// Live v5.83.0 (try.superelf.app, iPhone, guest from an earlier visit, 2026-12-19): Home listed the old starters but
// not Smart Notebook (new in v5.83.0) nor Sunday Study (added 2026-11-24). Cause: an anonymous guest with a live
// session never calls POST /api/demo/start again (the boot only pings), and only that route offered new starters
// (lib/demo-starter-apps.mjs). Now the app list itself (GET /api/apps) offers them, under the same rules.
// On a throwaway DEMO node (never the live one), phone 390x844, Chromium and (PA_E2E_ENGINE=webkit) WebKit:
// guests seeded from an image WITHOUT the two apps, a release (restart with them), a reload in the same profile.
// Needs PA_PLAYWRIGHT; without it the file FAILS (R14) unless PA_E2E_SKIP=1. PA_SHOTS=<dir> saves the Home picture.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { chromium as engine, skip } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, stopWeb, waitReady } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';

const NEW = ['smart-notebook', 'sunday-study'];   // the starters the guests' image did not have
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, locale: 'en-US' };
const USER_MB = 2;   // the disk cap a guest is pushed over (lib/demo-quota.mjs checkDisk); the image is ~0.5 MB
const DEMO = { enabled: true, auth: { required: false }, ai_calls_per_user_per_day: 10, ai_calls_per_ip_per_day: 100, new_users_per_ip_per_day: 50, user_disk_mb: USER_MB, total_disk_gb: 5 };
const SHOTS = process.env.PA_SHOTS || '';
let port, root, web, browser;
const image = () => path.join(root, 'workspace.example', 'apps');

before(async () => {
  if (skip) return;
  port = await freePort(); root = mkWebRoot({ port, extraConfig: { users: [], demo: DEMO } });
  fs.cpSync(path.join(ROOT, 'workspace.example'), path.join(root, 'workspace.example'), { recursive: true });
  for (const s of NEW) fs.rmSync(path.join(image(), s), { recursive: true });   // the image before the release
  web = startWeb(root); await waitReady(port);
  browser = await engine.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); if (root) rmTemp(root); });

// A guest's Home as the page draws it: the app slugs of the Start here row and the dock.
const homeApps = (page) => page.evaluate(() => [...document.querySelectorAll('#emptyState [data-es]')].map((e) => e.dataset.es));
async function openHome(page, load) {
  await load();
  await page.waitForFunction(() => typeof UID === 'string' && !!UID && document.querySelectorAll('#emptyState [data-es]').length > 0, null, { timeout: 30000 });
  await page.waitForTimeout(500);   // the Home redraws once /api/apps answers
  return { uid: await page.evaluate(() => UID), apps: await homeApps(page) };
}
async function guest() {
  const ctx = await browser.newContext(PHONE), page = await ctx.newPage();
  const first = await openHome(page, () => page.goto(`http://127.0.0.1:${port}/`));
  return { ctx, page, ...first, ws: path.join(root, `workspace-${first.uid}`) };
}

test('a returning guest sees a new starter on the first Home load after a release; deleted stays gone; over-cap later', { skip, timeout: 240000 }, async () => {
  const a = await guest(), b = await guest();
  for (const g of [a, b]) for (const s of NEW) assert.ok(!g.apps.includes(s), `control: ${s} not in the image the guest was seeded from`);
  assert.ok(a.apps.includes('bible') && a.apps.includes('tasks'), `the guest's Home lists the starters (${a.apps})`);
  fs.mkdirSync(path.join(b.ws, 'data'), { recursive: true });
  fs.writeFileSync(path.join(b.ws, 'data', 'pad.bin'), Buffer.alloc((USER_MB + 1) * 1024 * 1024));   // guest b is over the disk cap

  await stopWeb(web);   // the release: the image now holds the new starters
  for (const s of NEW) fs.cpSync(path.join(ROOT, 'workspace.example', 'apps', s), path.join(image(), s), { recursive: true });
  web = startWeb(root); await waitReady(port);

  const back = await openHome(a.page, () => a.page.reload());   // the same profile, one reload: the owner's flow
  assert.equal(back.uid, a.uid, 'control: the same guest, session kept');
  for (const s of NEW) assert.ok(back.apps.includes(s), `${s} on Home on the first load after the release (${back.apps})`);
  const tile = await a.page.locator('#emptyState [data-es="smart-notebook"]').innerText();
  assert.match(tile, /Smart Notebook/, `the tile reads its title (${JSON.stringify(tile)})`);
  const box = await a.page.locator('#emptyState [data-es="smart-notebook"]').boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= PHONE.viewport.width, 'the tile sits inside the 390 px width');
  if (SHOTS) { await a.page.locator('#emptyState [data-es="smart-notebook"]').scrollIntoViewIfNeeded(); await a.page.screenshot({ path: path.join(SHOTS, `starter-home-${engine.name()}.png`) }); }

  fs.rmSync(path.join(a.ws, 'apps', 'sunday-study'), { recursive: true });   // the guest deletes a starter
  const later = await openHome(a.page, () => a.page.reload());
  assert.ok(!later.apps.includes('sunday-study'), 'a deleted starter never comes back');
  assert.ok(later.apps.includes('smart-notebook'), 'control: the other one stays');

  const capped = await openHome(b.page, () => b.page.reload());
  assert.equal(capped.uid, b.uid, 'control: guest b kept their session');
  for (const s of NEW) assert.ok(!capped.apps.includes(s), `over the cap: ${s} is not copied in`);
  fs.rmSync(path.join(b.ws, 'data', 'pad.bin'));   // space freed
  const freed = await openHome(b.page, () => b.page.reload());
  for (const s of NEW) assert.ok(freed.apps.includes(s), `under the cap again: ${s} offered (${freed.apps})`);

  const c = await guest();   // a brand-new guest after the release
  for (const s of fs.readdirSync(image())) assert.ok(c.apps.includes(s), `a new guest's Home lists ${s} (${c.apps})`);
  for (const g of [a, b, c]) await g.ctx.close();
});
