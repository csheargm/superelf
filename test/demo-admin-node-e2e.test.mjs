// 演示管理 on the owner's private node, in a REAL browser (R6) · 私有节点上的演示管理 (ADR 0045 amendment).
// Two real web.mjs: a demo (demo mode, stub Supabase and Ollama) serving its admin routes on a peer Unix
// socket (lib/demo-admin-peer.mjs), and an owner-mode node whose config.json demo_admin points at that socket
// (lib/demo-admin-remote.mjs). The owner signs in on their own node, opens ⋯ → 演示管理 · Demo admin, sees the
// demo member's visit in 动态 · Activity and resets a capped network on the demo. A member gets 404 and no row;
// a wrong token is refused with words; the demo down says so in both languages; the demo's public port never
// takes the peer token. PA_E2E_VIEW=WxH sets the size (default 390x844), PA_SHOTS a screenshot folder.
// Without Playwright the browser tests FAIL, unless PA_E2E_SKIP=1 (test/helpers-e2e-gate.mjs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort, mkWebRoot, startWeb, stopWeb, waitReady, waitFor, OWNER_TOKEN } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { skip as noBrowser, chromium } from './helpers-note-link.mjs';
import { startStubSupabase, listen } from './helpers-demo-sb.mjs';
import { hashPassword } from '../lib/auth.mjs';
import { AUTH_HEADER } from '../lib/demo-auth.mjs';
import { ADMIN_PATHS } from '../lib/demo.mjs';
import { ADMIN_LABELS } from '../lib/demo-admin-ui.mjs';
import { PEER_HEADER, PEER_SOCKET_ENV } from '../lib/demo-admin-peer.mjs';
import { REMOTE_MESSAGES } from '../lib/demo-admin-remote.mjs';
import { zh } from './helpers-lang.mjs';
import { skipIf } from './helpers-skip.mjs';

// The peer link is a Unix socket on the Linux VM; Windows nodes never run it (CI's Windows job skips the file).
const WIN = skipIf(process.platform === 'win32', 'posix-only', 'Unix sockets: the peer link runs on the Linux VM only');
const skip = WIN || noBrowser;
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SIZE = /^(\d+)x(\d+)$/.exec(process.env.PA_E2E_VIEW || '') || [null, '390', '844'];
const VIEW = { viewport: { width: +SIZE[1], height: +SIZE[2] } };
const SHOTS = process.env.PA_SHOTS || '';
const TOKEN = 'peer-token-0123456789abcdef0123456789abcdef';
const MEMBER_TOKEN = 'test-member-token-0123456789abcdef';
const BLOCKED_IP = '203.0.113.77';
let sb, ollama, demo, node, demoRoot, nodeRoot, demoPort, nodePort, sockDir, sock, browser;

const nodeCfgPath = () => path.join(nodeRoot, 'config.json');
function setDemoAdmin(v) {   // the node reads config.json live (lib/config-watch.mjs)
  const c = JSON.parse(fs.readFileSync(nodeCfgPath(), 'utf8'));
  if (v) c.demo_admin = v; else delete c.demo_admin;
  fs.writeFileSync(nodeCfgPath(), JSON.stringify(c, null, 2));
}
let ownerSession = '', memberSession = '';   // password sign-ins: an API key on a PIN account is refused (lib/demo-admin-remote.mjs)
const login = async (username, password) => (await (await fetch(`http://127.0.0.1:${nodePort}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) })).json()).token;
const nodeApi = (p, token = ownerSession, o = {}) => fetch(`http://127.0.0.1:${nodePort}${p}`, { ...o, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(o.headers || {}) } });
const until = (p, want, what) => waitFor(async () => (await nodeApi(p)).status === want, what, { timeoutMs: 8000 });

before(async () => {
  if (WIN) return;
  sb = await startStubSupabase();
  ollama = await listen(http.createServer((req, res) => { req.resume(); req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/x-ndjson' });
    res.end(JSON.stringify({ message: { role: 'assistant', content: 'ANSWER' }, done: true }) + '\n'); }); }));
  sockDir = fs.mkdtempSync('/tmp/sepeer-');   // short: a Unix socket path has a ~104-byte limit
  sock = path.join(sockDir, 'demo.sock');
  demoPort = await freePort();
  demoRoot = mkWebRoot({ port: demoPort, extraConfig: { users: [], ollama_url: `http://127.0.0.1:${ollama.address().port}`,
    chat_models: [{ id: 'fast', label: 'Fast', provider: 'ollama', model: 'fake' }],
    demo: { enabled: true, title: 'superelf', behind_cloudflare: true, new_users_per_ip_per_day: 50, sessions_per_ip_per_day: 4, admin_emails: ['owner@example.org'],
      admin_peer_token: TOKEN, auth: { supabase_url: sb.url, supabase_anon_key: 'public-anon', required: true } } } });
  fs.cpSync(path.join(REPO, 'workspace.example'), path.join(demoRoot, 'workspace.example'), { recursive: true });
  process.env[PEER_SOCKET_ENV] = sock;
  try { demo = startWeb(demoRoot); } finally { delete process.env[PEER_SOCKET_ENV]; }   // the demo child only
  await waitReady(demoPort);
  await waitFor(() => fs.existsSync(sock), 'the demo peer socket');
  const call = (p, o = {}) => fetch(`http://127.0.0.1:${demoPort}${p}`, { ...o, headers: { 'content-type': 'application/json', 'cf-connecting-ip': o.ip || '198.51.100.5', ...(o.headers || {}) } });
  const m = await (await call('/api/demo/start', { method: 'POST', headers: { 'cf-ipcountry': 'DE', 'cf-ipcity': 'Berlin', 'user-agent': 'Mozilla/5.0 (iPhone) Mobile Safari/604.1',
    [AUTH_HEADER]: sb.jwt({ sub: 'seed-member', email: 'ruth@example.org', user_metadata: { full_name: 'Ruth Seed' } }) } })).json();
  await (await call('/api/chat', { method: 'POST', headers: { authorization: `Bearer ${m.token}` }, body: JSON.stringify({ message: 'hello', app: 'notes' }) })).text();
  await (await call(`/app/${m.uid}/notes/`)).text();
  for (let i = 0; i < 4; i++) await call('/api/demo/start', { method: 'POST', ip: BLOCKED_IP });
  nodePort = await freePort();
  nodeRoot = mkWebRoot({ port: nodePort, extraConfig: { users: [
    { id: 'owner', username: 'mom', name: 'Mom', role: 'owner', token: OWNER_TOKEN, workspace: 'workspace', passHash: hashPassword('owner-pass-123') },
    { id: 'kid', username: 'kid', name: 'Kid', role: 'member', token: MEMBER_TOKEN, workspace: 'workspace-kid', passHash: hashPassword('kid-pass-12345') }],
    demo_admin: { token: TOKEN, socket: sock } } });
  node = startWeb(nodeRoot); await waitReady(nodePort);
  ownerSession = await login('mom', 'owner-pass-123'); memberSession = await login('kid', 'kid-pass-12345');
  assert.ok(ownerSession && memberSession, 'both signed in');
  if (!skip) browser = await chromium.launch();
});
after(async () => {
  if (browser) await browser.close();
  for (const w of [node, demo]) if (w) await stopWeb(w);
  if (sb) sb.srv.close(); if (ollama) ollama.close();
  for (const r of [nodeRoot, demoRoot]) if (r) rmTemp(r);
  if (sockDir) fs.rmSync(sockDir, { recursive: true, force: true });
});

const shot = (page, name) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `node-${SIZE[1]}-${name}.png`) }) : null);
async function signIn(user, pass) {
  const ctx = await browser.newContext(VIEW);
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${nodePort}/`);
  await page.waitForSelector('#login[open]');
  await page.fill('#luser', user); await page.fill('#lpin', pass); await page.click('#loginBtn');
  await page.waitForFunction(() => !document.querySelector('#login[open]'));
  return { ctx, page };
}
// The shell's own first-use tips (camera, ⋯, language) come first on a fresh account: close them as a user would.
async function openMenuRow(page) {
  const other = page.locator('.pat-tip:not([data-tip="tip:demo-admin"]) .pat-x');
  for (let i = 0; i < 6; i++) {
    if (!(await page.locator('#demoAdminItem').isVisible())) await page.click('#hmore');
    await page.locator('#demoAdminItem').waitFor({ state: 'visible' });
    await page.waitForTimeout(800);
    if (!(await other.first().isVisible())) break;
    await other.first().click();
  }
}

test('the owner opens ⋯ → Demo admin on their own node: the demo member in Activity, the tip, Reset over the peer link', { skip, timeout: 90000 }, async () => {
  const { ctx, page } = await signIn('mom', 'owner-pass-123');
  await page.waitForSelector('#demoAdminItem', { state: 'attached' });
  await openMenuRow(page);
  assert.equal((await page.locator('#demoAdminItem').textContent()).trim(), zh(ADMIN_LABELS.item));
  const tip = page.locator('.pat-tip[data-tip="tip:demo-admin"]');
  await tip.waitFor({ state: 'visible', timeout: 5000 });
  await page.waitForTimeout(400);   // the tip's fade-in
  await shot(page, 'menu-tip');
  await page.click('#demoAdminItem');
  const visit = page.locator('#demoAdm .da-v', { hasText: 'ruth@example.org' });
  await visit.waitFor();
  const vt = await visit.textContent();
  assert.match(vt, /Ruth Seed/); assert.match(vt, /Berlin/); assert.match(vt, new RegExp(zh(ADMIN_LABELS.k.open) + '.*notes'));
  assert.ok(!vt.includes('hello'), 'never what they wrote');
  await page.waitForTimeout(400);
  await shot(page, 'activity');
  await page.click('#demoAdm .da-t button:nth-child(2)');
  const blocked = page.locator('#demoAdm .da-c.bad');
  await blocked.waitFor();
  assert.equal(await blocked.count(), 1, 'one network at the cap on the demo');
  await shot(page, 'today');
  await page.click('#demoAdm .da-c.bad button');
  await page.waitForFunction(() => !document.querySelector('#demoAdm .da-c.bad'));
  await waitFor(() => fs.readFileSync(path.join(demoRoot, 'audit.log'), 'utf8').includes('"demo-admin-reset"'), 'the demo audits the reset');
  assert.match(fs.readFileSync(path.join(demoRoot, 'audit.log'), 'utf8'), /"demo-admin-reset".*"by":"owner-node"/);
  await page.click('#demoAdm .da-t button:nth-child(7)');
  assert.equal(await page.locator('#demoAdm .da-down').count(), 0, 'no Take down from the node');
  const overflow = await page.evaluate(() => { const d = document.getElementById('demoAdm'); return d.scrollWidth - d.clientWidth; });
  assert.ok(overflow <= 1, `no sideways scroll (${overflow}px)`);
  await ctx.close();
});

test('a member, an API key and no session get 404 from every Demo admin path; a member has no menu row', { skip, timeout: 60000 }, async () => {
  for (const p of [ADMIN_PATHS.me, ADMIN_PATHS.summary, ADMIN_PATHS.activity, ADMIN_PATHS.shares]) assert.equal((await nodeApi(p, memberSession)).status, 404, p);
  assert.equal((await nodeApi(ADMIN_PATHS.reset, memberSession, { method: 'POST', body: JSON.stringify({ net: 'a'.repeat(64) }) })).status, 404);
  assert.equal((await nodeApi(ADMIN_PATHS.me, MEMBER_TOKEN)).status, 404, 'member API key');
  assert.equal((await nodeApi(ADMIN_PATHS.summary, OWNER_TOKEN)).status, 404, 'the owner\'s API key on a password account is not a sign-in');
  assert.equal((await fetch(`http://127.0.0.1:${nodePort}${ADMIN_PATHS.summary}`)).status, 404, 'no session');
  const { ctx, page } = await signIn('kid', 'kid-pass-12345');
  await page.click('#hmore'); await page.locator('#reload').waitFor({ state: 'visible' });
  await page.waitForTimeout(800);
  assert.equal(await page.locator('#demoAdminItem').count(), 0);
  await ctx.close();
});

test('the demo public port never takes the peer token; Take down is not offered on the node', { skip: WIN }, async () => {
  const r = await fetch(`http://127.0.0.1:${demoPort}${ADMIN_PATHS.summary}`, { headers: { [PEER_HEADER]: TOKEN, 'cf-connecting-ip': '198.51.100.9' } });
  assert.equal(r.status, 404);
  assert.equal((await nodeApi(ADMIN_PATHS.takedown, ownerSession, { method: 'POST', body: '{"id":"x"}' })).status, 404, 'the signed-in owner: no Take down from the node');
  const s = await nodeApi(`${ADMIN_PATHS.summary}?days=3`);
  assert.equal(s.status, 200); assert.equal((await s.json()).days, 3);
});

test('a wrong token is refused with words; the demo down says so; no demo_admin hides the row', { skip, timeout: 60000 }, async () => {
  setDemoAdmin({ token: 'x'.repeat(40), socket: sock });
  await until(ADMIN_PATHS.summary, 502, 'the node reads the wrong token');
  assert.equal((await (await nodeApi(ADMIN_PATHS.summary)).json()).error, REMOTE_MESSAGES.refused);
  setDemoAdmin({ token: TOKEN, socket: path.join(sockDir, 'gone.sock') });
  await waitFor(async () => (await (await nodeApi(ADMIN_PATHS.summary)).json()).code === 'demo_down', 'the node reads the missing socket');
  const { ctx, page } = await signIn('mom', 'owner-pass-123');
  await page.waitForSelector('#demoAdminItem', { state: 'attached' });
  await openMenuRow(page);
  await page.click('#demoAdminItem');
  const card = page.locator('#demoAdm .da-c.bad');
  await card.waitFor();
  assert.equal((await card.textContent()).trim(), zh(REMOTE_MESSAGES.down));
  await page.click('#demoAdm .da-t button:nth-child(3)');
  assert.equal((await page.locator('#demoAdm .da-c.bad').textContent()).trim(), zh(REMOTE_MESSAGES.down), 'the reason stays on another tab');
  await shot(page, 'demo-down');
  await ctx.close();
  setDemoAdmin(null);
  await until(ADMIN_PATHS.summary, 404, 'the node forgets demo_admin');
  assert.equal((await (await nodeApi(ADMIN_PATHS.me)).json()).on, false, 'the owner is told "off": the row stays hidden');
  setDemoAdmin({ token: TOKEN, socket: sock });
  await until(ADMIN_PATHS.summary, 200, 'back on');
  setDemoAdmin({ token: 'short', socket: sock });
  await until(ADMIN_PATHS.summary, 404, 'a token under the minimum is no config');
  setDemoAdmin({ token: TOKEN, socket: sock });
  await until(ADMIN_PATHS.summary, 200, 'back on');
});
