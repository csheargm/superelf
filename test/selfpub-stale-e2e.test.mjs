// 跟上新版本 · The owner's flow for a change made on an older superelf (docs/adr/0050, R6). 2026-11-28: the skins
// change was made on v5.38.12 (parts listed in lib/shellhtml.mjs code), and Try it on v5.39.0 showed no new skin.
// A throwaway node + "public repo" with the real web/, a FAKE `claude` with the real CLI's permission model, and
// the REAL render check:
// Try it under the reply opens the preview directly; an older base gets the Update step FIRST (docs/adr/0049 §5).
//   A. old base (no web/shell-parts.json): the change lists its part in code → Try it shows the update step: "built
//      on an older version — update it first", no Try it (it would show nothing new) and no Publish; main moves
//      (shell-parts.json arrives) → Update → conflict, the one bilingual line → "change superelf: redo" → redone on
//      the current base → Try it goes straight into the preview, which draws the new part;
//   B. current-shell change, main moves on again → Try it shows the update step: a newer version is out, Try it
//      still offered beside Update → Update (clean) → straight on into the preview on the new base.
// Visual check at 390/820/1280/1920 (PA_SHOTS=<dir> keeps the screenshots).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';
import { writeFakeCli } from './helpers-platform.mjs';
import { FAKE_PERMS_SRC } from './helpers-fake-claude-perms.mjs';
import { selfpubFixture, tgit } from './helpers-selfpub.mjs';
import { assertFits } from './helpers-visual.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { hashPassword } from '../lib/auth.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = process.env.PA_SHOTS || '';
const WIDTHS = [[390, 844], [820, 1180], [1280, 800], [1920, 1080]];
const SKIN = "addEventListener('DOMContentLoaded',()=>{ const d=document.createElement('div'); d.id='skinMark'; d.textContent='SKIN-PART-DRAWN'; d.style.cssText='position:fixed;left:0;right:0;bottom:0;z-index:5;padding:6px;background:#c2185b;color:#fff'; document.body.appendChild(d); });\n";
const OLD_LIST = "export const SHELL_PARTS = [\n  ['/* PA_LANG_JS */', 'lang.js'],\n];\n";
// First turn: the old way (the part listed in lib/shellhtml.mjs code, as the live skins change did). A redo
// (the server's message says "older superelf"): the new way, web/shell-parts.json.
const FAKE = `#!/usr/bin/env node
${FAKE_PERMS_SRC}
const SKIN = ${JSON.stringify(SKIN)};
let s = ''; process.stdin.on('data', (d) => s += d).on('end', () => {
  const path = process.getBuiltinModule('node:path');
  const argv = process.argv.slice(2), sys = argv.join(' '), p = perms(argv), tools = [];
  const put = (f, fn) => { tools.push({ type: 'tool_use', name: 'Edit', input: { file_path: path.join(process.cwd(), f) } }); const cur = p.read(f); return p.write(f, fn(cur === null ? '' : cur)); };
  const marker = (c) => c.replace('/* PA_SELFPUB_JS */', '/* PA_SKIN_JS */\\n/* PA_SELFPUB_JS */');
  let say = 'ok';
  if (/git checkout of superelf/.test(sys) && /older superelf/.test(s)) {
    const ok = put('web/skin.js', () => SKIN) && put('web/index.html', marker)
      && put('web/shell-parts.json', (c) => JSON.stringify([...JSON.parse(c), { marker: '/* PA_SKIN_JS */', file: 'skin.js', why: 'skin' }], null, 1));
    say = ok ? 'Changes: web/skin.js; web/shell-parts.json lists it; web/index.html its marker.' : 'could not write';
  } else if (/git checkout of superelf/.test(sys) && /skin part/.test(s)) {
    const ok = put('web/skin.js', () => SKIN) && put('web/index.html', marker)
      && put('lib/shellhtml.mjs', (c) => c.replace('];', "  ['/* PA_SKIN_JS */', 'skin.js'],\\n];"));
    say = ok ? 'Changes: web/skin.js; lib/shellhtml.mjs lists it; web/index.html its marker.' : 'could not write';
  }
  process.stdout.write(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sid-t' }) + '\\n');
  process.stdout.write(JSON.stringify({ type: 'assistant', message: { content: [...tools, { type: 'text', text: say }] } }) + '\\n');
  p.text(say);
  process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', result: say, session_id: 'sid-t' }) + '\\n');
});
`;

let port, root, web, fx, browser, page;
// main moves on, as a release would.
function advance(files) {
  tgit(fx.work, 'fetch', '-q', 'origin'); tgit(fx.work, 'checkout', '-q', '-B', 'main', 'origin/main');
  for (const [rel, text] of Object.entries(files)) {
    if (text === null) { fs.rmSync(path.join(fx.work, rel)); continue; }
    fs.mkdirSync(path.dirname(path.join(fx.work, rel)), { recursive: true }); fs.writeFileSync(path.join(fx.work, rel), text);
  }
  tgit(fx.work, 'add', '-A'); tgit(fx.work, 'commit', '-qm', 'main moves'); tgit(fx.work, 'push', '-q', 'origin', 'main');
}
before(async () => {
  fx = selfpubFixture({ web: true });
  advance({ 'web/shell-parts.json': null, 'lib/shellhtml.mjs': OLD_LIST });   // the v5.38.12 world: the list in code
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
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (r) => r.abort());
  page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/`); await page.waitForSelector('#login[open]');
  await page.fill('#luser', 'owner'); await page.fill('#lpin', 'owner-pass-123'); await page.click('#loginBtn');
  await page.waitForFunction(() => !document.querySelector('#login[open]'));
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); if (root) rmTemp(root); if (fx) rmTemp(fx.d); });

const click = (sel) => page.evaluate((s) => document.querySelector(s).click(), sel);   // a first-use tip may sit over a control
async function ask(text, nRows) {
  await page.fill('#box', text); await page.click('#send');
  await page.waitForFunction((n) => document.querySelectorAll('.sp-row').length === n && !document.querySelector('#log .pa-think'), nRows, { timeout: 180000 });
  return page.locator('#log .msg').last().textContent();
}
const tapTry = () => page.evaluate(() => { const b = [...document.querySelectorAll('.sp-row .sp-go')].pop(); b.click(); });
async function updateStep() { await tapTry(); await page.locator('#pubSheet #spStale').waitFor({ timeout: 30000 }); }
const inner = () => page.frames().find((f) => /\/selfpub-try\/[a-f0-9]{48}\/page\//.test(f.url()));
async function preview() {
  await page.locator('#spTryView').waitFor({ timeout: 180000 });
  for (let i = 0; i < 100 && !inner(); i++) await page.waitForTimeout(100);
  const f = inner(); assert.ok(f, 'the preview loaded'); await f.waitForSelector('#box', { timeout: 30000 });
  await page.waitForTimeout(500);   // the part's DOMContentLoaded work
  return f;
}
async function widths(label, sel, name) {
  for (const [w, h] of WIDTHS) {
    await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(300);
    await assertFits(page, `${label} @${w}`, sel);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}-${w}.png`) });
  }
  await page.setViewportSize({ width: 390, height: 844 });
}

test('A: a change built on the old shell → Try it shows the update step (no Try, no Publish) → main moves → Update conflicts → redo → Try it draws the part', { skip, timeout: 400000 }, async () => {
  assert.match(await ask('change superelf: add a skin part', 1), /可以发布/);
  // The row under the reply is derived from the change as it is now: an old shell offers 更新 · Update, not Try it.
  await page.waitForFunction(() => document.querySelector('.sp-row .sp-go').textContent === '更新', null, { timeout: 30000 });
  await updateStep();
  assert.equal(await page.locator('#spStaleNote').textContent(), '这个改动基于旧版本，先更新', 'the old-shell note (PALang: 中文 in the e2e locale)');
  assert.equal(await page.locator('#spTryView').count(), 0, 'the update step first, not the preview');
  assert.equal(await page.locator('#pubGo').count(), 0, 'no Publish while it is built on the old shell');
  assert.equal(await page.locator('#spTry').count(), 0, 'no Try it either: the old-way part would not be drawn');
  assert.equal(await page.locator('#spUpdate').count(), 1);
  await widths('update step with the old-version note', '#pubSheet,#spStale,.pat-tip', 'stale-sheet');

  advance({ 'web/shell-parts.json': fs.readFileSync(path.join(REPO, 'web', 'shell-parts.json'), 'utf8'), 'lib/shellhtml.mjs': '// reads web/shell-parts.json\n' });   // the v5.39.0 moment
  await click('#spUpdate');
  await page.waitForFunction(() => /重做/.test(document.getElementById('spStaleNote').textContent), null, { timeout: 120000 });
  assert.match(await page.locator('#spStaleNote').textContent(), /冲突.*没有更新.*「改 superelf：重做」/, 'the one bilingual conflict line, with the redo to say');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'stale-conflict-390.png') });
  await click('#pubClose');

  const reply = await ask('change superelf: 重做', 2);
  assert.match(reply, /已在新版本上重做/); assert.match(reply, /可以发布/);
  await tapTry();
  const f = await preview();
  assert.equal(await page.locator('#pubSheet').count(), 0, 'redone on the current base: no update step, straight into the preview');
  assert.equal(await f.locator('#skinMark').textContent(), 'SKIN-PART-DRAWN', 'Try it draws the new part');
  assert.equal(await page.locator('#spTryPub').count(), 1, 'Publish is offered, in the preview');
  await click('#spTryClose');
});

test('B: main moves on again → "a newer version" note → Update (clean) → checked again, no note → Try it draws the part', { skip, timeout: 300000 }, async () => {
  advance({ 'docs/later.md': 'a later release\n' });
  await updateStep();
  assert.equal(await page.locator('#spStaleNote').textContent(), '有新版本：建议先更新这个改动');
  assert.equal(await page.locator('#spTry').count(), 1, 'behind only: Try it stays beside Update');
  assert.equal(await page.locator('#pubGo').count(), 1, 'behind only, and this tree was tried in A: Publish stays (GitHub refuses a real conflict)');
  await widths('update step, behind', '#pubSheet,#spStale,.pat-tip', 'behind-sheet');
  await click('#spUpdate');
  const f = await preview();   // updated: straight on into the preview, no second tap
  assert.equal(await page.locator('#pubSheet').count(), 0, 'the update step is done');
  assert.equal(await page.locator('#spTryPub').count(), 1);
  assert.equal(await f.locator('#skinMark').textContent(), 'SKIN-PART-DRAWN', 'the part on the new base');
  const st = JSON.parse(fs.readFileSync(path.join(fx.d, 'src', 'state.json'), 'utf8'));
  const ready = Object.values(st.changes).filter((c) => c.state === 'ready');
  assert.equal(ready.length, 1); assert.equal(ready[0].base, tgit(fx.work, 'rev-parse', 'HEAD').trim(), 'the record is on today\'s main');
});
