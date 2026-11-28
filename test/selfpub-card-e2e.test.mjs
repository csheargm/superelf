// The publish card tells the truth (owner 2026-11-26, R6): a throwaway node, a throwaway "public repo" with the real
// web/, a FAKE `claude` that keeps the real CLI's permission model, the REAL render check (headless Chromium).
//   1. the owner's version-line change (3 files) → Try it → Details: the card lists all 3 above the shots, and After shows the line;
//   2. a reply that names a file the change does not have → said plainly (not "Checks failed"), Try it with the issue in its banner, no Publish;
//   3. a change Home does not draw → "改动在截图里看不出 · Change not visible in screenshots", no pictures as proof.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';
import { writeFakeCli } from './helpers-platform.mjs';
import { FAKE_PERMS_SRC } from './helpers-fake-claude-perms.mjs';
import { selfpubFixture } from './helpers-selfpub.mjs';
import { VERLINE_EDITS, VERLINE_CSS, VERLINE_FILES } from './helpers-selfpub-verline.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { hashPassword } from '../lib/auth.mjs';

const SHOTS = process.env.PA_SHOTS || '';
// Writes go through perms().write, so a write the real CLI would deny fails here too.
const FAKE = `#!/usr/bin/env node
${FAKE_PERMS_SRC}
const EDITS = ${JSON.stringify(VERLINE_EDITS)}, CSS = ${JSON.stringify(VERLINE_CSS)};
let s = ''; process.stdin.on('data', (d) => s += d).on('end', () => {
  const path = process.getBuiltinModule('node:path');
  const argv = process.argv.slice(2), sys = argv.join(' '), p = perms(argv), tools = [];
  const edit = (f, fn) => { tools.push({ type: 'tool_use', name: 'Edit', input: { file_path: path.join(process.cwd(), f) } }); const cur = p.read(f); return cur !== null && p.write(f, fn(cur)); };
  let say = 'ok';
  if (/git checkout of superelf/.test(sys)) {
    if (/version line/.test(s)) {
      let ok = true;
      for (const [k, [from, to]] of Object.entries(EDITS)) ok = edit(k.split('#')[0], (c) => c.replace(from, () => to)) && ok;
      ok = edit('web/home-v2.css', (c) => c + CSS) && ok;
      say = ok ? 'Changes: web/index.html new <p class="home-ver" id="hVer"> after the app grid; web/home-v2.js new syncVer() called from render(); web/home-v2.css small muted centred style for .home-ver.' : 'could not write';
    } else if (/claims more/.test(s)) {
      edit('web/home-v2.css', (c) => c + '\\nheader h1{font-size:27px}\\n');
      say = 'Changes: web/home-v2.css larger title; web/settings.js new toggle.';
    } else if (/invisible/.test(s)) {
      edit('web/home-v2.css', (c) => c + '\\n.nowhere-on-home{color:red}\\n');
      say = 'Changes: web/home-v2.css new .nowhere-on-home rule.';
    }
  }
  process.stdout.write(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sid-c' }) + '\\n');
  process.stdout.write(JSON.stringify({ type: 'assistant', message: { content: [...tools, { type: 'text', text: say }] } }) + '\\n');
  p.text(say);
  process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', result: say, session_id: 'sid-c' }) + '\\n');
});
`;

let port, root, web, fx, browser, page, ctx;
before(async () => {
  fx = selfpubFixture({ web: true });
  port = await freePort();
  root = mkWebRoot({ port, extraConfig: { task_timeout_minutes: 1, selfpub_root: path.join(fx.d, 'src'), selfpub_clone_url: fx.bare,
    github_publish_token: 'fake-token-never-used', github_api_url: 'http://127.0.0.1:9', publish_remote_url: fx.bare,
    users: [{ id: 'owner', name: 'Owner', role: 'owner', token: OWNER_TOKEN, workspace: 'workspace', passHash: hashPassword('owner-pass-123') }] } });
  const cfgPath = path.join(root, 'config.json'), cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  const bin = path.join(root, 'fakebin'); fs.mkdirSync(bin);
  cfg.claude_cmd = writeFakeCli(bin, 'claude', FAKE); fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  fs.writeFileSync(path.join(root, 'privacy-terms.txt'), 'Zorblax\n');
  fs.writeFileSync(path.join(root, 'workspace', 'identity-denylist.txt'), 'Quux Town\n');
  web = startWeb(root); await waitReady(port);
  if (skip) return;
  browser = await chromium.launch();
  ctx = await browser.newContext({ viewport: { width: 390, height: 844 } }); page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/`); await page.waitForSelector('#login[open]');
  await page.fill('#luser', 'owner'); await page.fill('#lpin', 'owner-pass-123'); await page.click('#loginBtn');
  await page.waitForFunction(() => !document.querySelector('#login[open]'));
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); if (root) rmTemp(root); if (fx) rmTemp(fx.d); });

// One request in a fresh chat; resolves with the reply text once the turn ended and its row is under it.
async function ask(q) {
  await page.evaluate(() => document.querySelectorAll('.sp-row').forEach((r) => r.remove()));
  await page.fill('#box', q); await page.click('#send');
  await page.waitForFunction(() => document.querySelector('.sp-row') && !document.querySelector('#log .pa-think'), null, { timeout: 180000 });
  return page.locator('#log .msg').last().textContent();
}
// 试用 · Try it opens the preview first (docs/adr/0049 §5); the card is its 详情 · Details.
const openDetails = async () => { await page.click('.sp-row .sp-go'); await page.locator('#spTryView #spTryInfo').waitFor({ timeout: 30000 }); await page.click('#spTryInfo'); };
const discardOpen = async () => { await page.click('#pubSheet [data-sp="discard"]'); await page.waitForFunction(() => !document.getElementById('pubSheet')); };

test('the version-line change: all 3 files listed ABOVE the shots, and After differs from Before', { skip, timeout: 300000 }, async () => {
  const reply = await ask('change superelf: add a version line on the home page');
  assert.match(reply, /可以发布/);
  assert.doesNotMatch(reply, /Change not visible/);
  await openDetails();
  await page.locator('#pubSheet #spFiles').waitFor({ timeout: 30000 });
  assert.deepEqual(await page.locator('#spFiles code').allTextContents(), VERLINE_FILES);
  assert.match(await page.locator('#pubSheet').textContent(), /改动的文件（3）/);
  await page.waitForFunction(() => document.querySelectorAll('#spShots img').length === 2, null, { timeout: 30000 });
  const order = await page.evaluate(() => !!(document.getElementById('spFiles').compareDocumentPosition(document.getElementById('spShots')) & Node.DOCUMENT_POSITION_FOLLOWING));
  assert.ok(order, 'the file list comes before the shots, never below the fold under them');
  const shots = await page.evaluate(() => Promise.all([...document.querySelectorAll('#spShots img')].map(async (i) => [...new Uint8Array(await (await fetch(i.src)).arrayBuffer())].join(','))));
  assert.notEqual(shots[0], shots[1], 'After shows the version line');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'selfpub-card-verline.png') });
  await discardOpen();
});

test('a reply naming a file the change does not have: said plainly, Try it still offered (also on reopen), no Publish', { skip, timeout: 300000 }, async () => {
  const reply = await ask('change superelf: claims more than it changed');
  assert.match(reply, /^还不能发布 · Not ready to publish yet/, 'a claims mismatch is no failed check (2026-11-28)');
  assert.match(reply, /回复说改了 web\/settings\.js，但改动里没有，不能发布/);
  // The turn's own row starts from ready:false; the server's GET re-derives it: trying is how the owner checks it.
  const lastTry = () => page.waitForFunction(() => { const r = [...document.querySelectorAll('.sp-row')].pop(); return r && r.querySelector('.sp-go') && !r.querySelector('.sp-why'); }, null, { timeout: 30000 });
  const go = () => page.locator('.sp-row').last().locator('.sp-go');
  await lastTry();
  assert.equal(await go().textContent(), '试用');
  // Reopened from the stored message (selfpub { ready: false }): Try it again, derived from the change as it is now.
  await page.evaluate(() => openConvo(convoId));
  await lastTry();
  await go().click();
  await page.locator('#spTryView #spTryIssues').waitFor({ timeout: 30000 });
  assert.match(await page.locator('#spTryIssues').textContent(), /回复说改了 web\/settings\.js/, 'the outstanding issue, one line, in the banner');
  assert.equal(await page.locator('#spTryPub').count(), 0, 'no Publish: it is not ready');
  if (SHOTS) for (const [w, h] of [[390, 844], [820, 1180], [1280, 800], [1920, 1080]]) {
    await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SHOTS, `selfpub-try-unverified-${w}.png`) });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click('#spTryClose');
  await go().click(); await page.locator('#spTryView #spTryInfo').waitFor({ timeout: 30000 }); await page.click('#spTryInfo');
  await page.locator('#pubSheet #spFiles').waitFor({ timeout: 30000 });
  assert.equal(await page.locator('#pubGo').count(), 0, 'no Publish in the details either');
  await discardOpen();
});

test('a change Home does not draw: "Change not visible in screenshots", and no pictures shown as proof', { skip, timeout: 300000 }, async () => {
  const reply = await ask('change superelf: invisible rule');
  assert.match(reply, /改动在截图里看不出/);
  await openDetails();
  await page.locator('#pubSheet #spFiles').waitFor({ timeout: 30000 });
  assert.match(await page.locator('#spChecks').textContent(), /改动在截图里看不出/);
  await page.waitForTimeout(1500);   // the shots would have loaded by now
  assert.equal(await page.locator('#spShots img').count(), 0);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'selfpub-card-invisible.png') });
  await discardOpen();
});
