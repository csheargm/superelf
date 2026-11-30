// Demo activity timeline through the REAL web.mjs in demo mode (R6) · 演示动态集成测试 (ADR 0045 amendment).
// A member signs in from a phone in a known city, opens an app and chats in it; a guest visits from a
// desktop; the owner's own check (x-superelf-test) also visits. The admin's Activity answer shows the
// member's visit with sign-in time, place, device and the timed actions, the guest as a guest, and not
// the owner's check. Nothing written holds chat text or an IP. Delete my account removes the member's
// events and leaves one 'deleted' row under a new random id (a later sign-in cannot name it).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort, mkWebRoot, startWeb, stopWeb, waitReady } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { startStubSupabase, listen } from './helpers-demo-sb.mjs';
import { AUTH_HEADER, sbUserId } from '../lib/demo-auth.mjs';
import { ADMIN_PATHS, DEMO_DELETE_PATH } from '../lib/demo.mjs';
import { ACTIVITY_DIR } from '../lib/demo-activity.mjs';
import { TEST_HEADER } from '../lib/demo-quota.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ADMIN = 'owner@example.org', BYPASS = 'test-bypass-token-0123456789abcdef';
const PHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const DESK_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36';
let sb, ollama, web, root, port;

before(async () => {
  sb = await startStubSupabase();
  ollama = await listen(http.createServer((req, res) => { req.resume(); req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/x-ndjson' });
    res.end(JSON.stringify({ message: { role: 'assistant', content: 'ANSWER' }, done: true }) + '\n'); }); }));
  port = await freePort();
  root = mkWebRoot({ port, extraConfig: { users: [], ollama_url: `http://127.0.0.1:${ollama.address().port}`,
    chat_models: [{ id: 'fast', label: 'Fast', provider: 'ollama', model: 'fake' }],
    demo: { enabled: true, behind_cloudflare: true, new_users_per_ip_per_day: 50, sessions_per_ip_per_day: 50, admin_emails: [ADMIN], test_bypass_token: BYPASS,
      auth: { supabase_url: sb.url, supabase_anon_key: 'public-anon', required: true } } } });
  fs.cpSync(path.join(REPO, 'workspace.example'), path.join(root, 'workspace.example'), { recursive: true });
  web = startWeb(root); await waitReady(port);
});
after(async () => { await stopWeb(web); sb.srv.close(); ollama.close(); rmTemp(root); });

const call = (p, { token, sbToken, ip = '198.51.100.1', h = {}, ...o } = {}) => fetch(`http://127.0.0.1:${port}${p}`, { ...o, headers: {
  'content-type': 'application/json', 'cf-connecting-ip': ip, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(sbToken ? { [AUTH_HEADER]: sbToken } : {}), ...h } });
const admin = () => sb.jwt({ sub: 'owner-1', email: ADMIN, amr: [{ method: 'otp', timestamp: 1 }] });
const timeline = async () => (await (await call(`${ADMIN_PATHS.activity}?days=14`, { sbToken: admin() })).json()).visits;
const rawLog = () => (fs.existsSync(path.join(root, ACTIVITY_DIR)) ? fs.readdirSync(path.join(root, ACTIVITY_DIR)).map((f) => fs.readFileSync(path.join(root, ACTIVITY_DIR, f), 'utf8')).join('') : '');

test('a member signs in on a phone in a city, opens an app and chats: the admin sees who, when, where, what', async () => {
  const member = sb.jwt({ sub: 'member-a', email: 'ann@example.org', user_metadata: { full_name: 'Ann Act' } });
  const where = { 'cf-ipcountry': 'DE', 'cf-region': 'Berlin', 'cf-ipcity': 'Berlin', 'user-agent': PHONE_UA };
  const t0 = Date.now();
  const m = await (await call('/api/demo/start', { method: 'POST', sbToken: member, ip: '198.51.100.20', h: where })).json();
  await (await call(`/app/${m.uid}/notes/`, { ip: '198.51.100.20' })).text();
  for (let i = 0; i < 2; i++) await (await call('/api/chat', { method: 'POST', token: m.token, ip: '198.51.100.20', body: JSON.stringify({ message: 'secret words', app: 'notes' }) })).text();
  const guest = await (await call('/api/demo/start', { method: 'POST', ip: '198.51.100.21', h: { 'cf-ipcountry': 'US', 'user-agent': DESK_UA } })).json();
  await call('/api/demo/start', { method: 'POST', ip: '198.51.100.22', h: { [TEST_HEADER]: BYPASS, 'user-agent': DESK_UA } });   // the owner's own check

  const vs = await timeline();
  assert.equal((await call(ADMIN_PATHS.activity, { sbToken: member })).status, 404, 'a member cannot read it');
  const a = vs.find((v) => v.id === sbUserId('member-a'));
  assert.equal(a.email, 'ann@example.org'); assert.equal(a.name, 'Ann Act'); assert.equal(a.signed, true);
  assert.ok(a.start >= t0 && a.start <= Date.now(), 'the sign-in time');
  assert.deepEqual(a.place, { country: 'DE', region: 'Berlin', city: 'Berlin' });
  assert.deepEqual(a.dev, { type: 'phone', browser: 'Safari' });
  assert.deepEqual(a.events.map((e) => [e.k, e.app, e.n]), [['signin', '', 1], ['open', 'notes', 1], ['ai', 'notes', 2]]);
  const g = vs.find((v) => v.id === guest.uid);
  assert.equal(g.signed, false); assert.equal(g.email, '');
  assert.deepEqual(g.place, { country: 'US' }); assert.deepEqual(g.dev, { type: 'desktop', browser: 'Chrome' });
  assert.equal(vs.length, 2, 'the owner\'s own check is not on the timeline');
  const raw = rawLog();
  assert.ok(!raw.includes('secret words') && !raw.includes('ANSWER') && !raw.includes('198.51.100'), 'no chat text, no IP');
});

test('Delete my account removes the member\'s events and leaves one row that names nobody', async () => {
  const member = sb.jwt({ sub: 'member-del', email: 'del@example.org', user_metadata: { full_name: 'Del Me' } });
  const m = await (await call('/api/demo/start', { method: 'POST', sbToken: member, ip: '198.51.100.30', h: { 'cf-ipcountry': 'FR' } })).json();
  await (await call(`/app/${m.uid}/notes/`, { ip: '198.51.100.30' })).text();
  assert.ok(rawLog().includes(m.uid));
  assert.equal((await call(DEMO_DELETE_PATH, { method: 'POST', token: m.token, ip: '198.51.100.30' })).status, 200);
  assert.ok(!rawLog().includes(m.uid), 'every event of theirs is gone');
  const dels = rawLog().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.k === 'delete');
  assert.equal(dels.length, 1); assert.deepEqual(Object.keys(dels[0]).sort(), ['id', 'k', 't']);
  // The same account signs in again: the old 'delete' row still names nobody.
  await (await call('/api/demo/start', { method: 'POST', sbToken: member, ip: '198.51.100.30' })).json();
  const v = (await timeline()).find((x) => x.id === dels[0].id);
  assert.equal(v.email, ''); assert.equal(v.name, '');
  assert.deepEqual(v.events.map((e) => e.k), ['delete']);
});
