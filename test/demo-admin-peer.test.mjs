// The demo admin peer link's gates (lib/demo-admin-peer.mjs, lib/demo-admin-remote.mjs, ADR 0045 amendment).
// The browser flow is test/demo-admin-node-e2e.test.mjs; these pin the edges it does not reach.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { skipIf } from './helpers-skip.mjs';
import { ADMIN_PATHS } from '../lib/demo.mjs';
import { PEER_HEADER, PEER_TOKEN_MIN, peerTokenOk, peerCaller, servePeer } from '../lib/demo-admin-peer.mjs';
import { REMOTE_MESSAGES, callPeer, makeRemoteAdmin, peerConfig } from '../lib/demo-admin-remote.mjs';

const TOKEN = 'k'.repeat(PEER_TOKEN_MIN);
// The peer link is a Unix socket on the Linux VM (and macOS for development); Windows nodes never run it.
const posixOnly = { skip: skipIf(process.platform === 'win32', 'posix-only', 'Unix sockets and bash: the peer link runs on the Linux VM only') };

test('peer token: at least PEER_TOKEN_MIN chars, exact match only, nothing on a missing config', () => {
  assert.equal(peerTokenOk(TOKEN, TOKEN), true);
  assert.equal(peerTokenOk(TOKEN, TOKEN + 'x'), false);
  assert.equal(peerTokenOk(TOKEN, ''), false);
  assert.equal(peerTokenOk('short', 'short'), false);
  assert.equal(peerTokenOk(undefined, undefined), false);
  const on = { demo: { enabled: true, admin_peer_token: TOKEN } }, req = { headers: { [PEER_HEADER]: TOKEN } };
  assert.equal(peerCaller(on, req), 'owner-node');
  assert.equal(peerCaller({ demo: { enabled: true } }, req), '');
  assert.equal(peerCaller({ demo: { enabled: false, admin_peer_token: TOKEN } }, req), '', 'not a demo node');
  assert.equal(peerCaller({ ...on, users: [{ id: 'restored' }] }, req), '', 'a demo holding accounts serves nothing, like its public routes');
});

test('demo_admin config: token long enough and an absolute socket, else off', () => {
  assert.deepEqual(peerConfig({ demo_admin: { token: TOKEN, socket: '/run/admin-peer/demo.sock' } }), { token: TOKEN, socket: '/run/admin-peer/demo.sock' });
  for (const c of [{}, { demo_admin: 'x' }, { demo_admin: { token: 'short', socket: '/s' } }, { demo_admin: { token: TOKEN, socket: 'rel.sock' } },
    { demo_admin: { token: TOKEN + '\n', socket: '/s' } }, { demo_admin: { token: TOKEN + ' x', socket: '/s' } }]) assert.equal(peerConfig(c), null);
});

function harness(call, user = { id: 'owner', role: 'owner' }, apiKeyBlocked = () => false) {
  const out = [], audits = [];
  const cfg = { demo_admin: { token: TOKEN, socket: '/s' } };
  const send = (res, code, type, body) => { res.code = code; res.body = body; };
  const r = makeRemoteAdmin({ cfg, userFor: () => user, apiKeyBlocked, send, readBody: async (req) => req.body, audit: (k, v) => audits.push([k, v]), call: async (x) => { out.push(x); return call(x); } });
  const run = async (method, url, body) => { const res = {}; const p = new URL(url, 'http://x').pathname; const done = await r({ method, url, body }, res, p); return { done, ...res }; };
  return { run, out, audits, cfg };
}

test('remote admin: owner only, forwards GETs with a clean days, validates Reset, maps down and refused', async () => {
  const h = harness(async () => ({ status: 200, text: '{"ok":true}' }));
  assert.equal((await h.run('GET', '/api/other')).done, false, 'not its path');
  assert.equal((await h.run('GET', ADMIN_PATHS.me)).code, 200);
  assert.equal((await h.run('POST', ADMIN_PATHS.takedown, { id: 'x' })).code, 404, 'no Take down');
  assert.equal((await h.run('POST', ADMIN_PATHS.summary)).code, 404, 'wrong method');
  await h.run('GET', `${ADMIN_PATHS.summary}?days=999&x=1`);
  await h.run('GET', `${ADMIN_PATHS.activity}?days=14`);
  assert.deepEqual(h.out.map((x) => x.path), [ADMIN_PATHS.summary, `${ADMIN_PATHS.activity}?days=14`]);
  assert.equal((await h.run('POST', ADMIN_PATHS.reset, { net: '../x' })).code, 400);
  const ok = await h.run('POST', ADMIN_PATHS.reset, { net: 'a'.repeat(64), extra: 1 });
  assert.equal(ok.code, 200);
  assert.equal(h.out.at(-1).body, JSON.stringify({ net: 'a'.repeat(64) }), 'only the network goes to the demo');
  assert.deepEqual(h.audits.at(-1), ['demo-admin-reset', { by: 'owner', via: 'peer', net: 'aaaaaaaa' }]);
  const member = harness(async () => ({ status: 200, text: '{}' }), { id: 'kid', role: 'member' });
  assert.equal((await member.run('GET', ADMIN_PATHS.me)).code, 404);
  assert.equal(member.out.length, 0, 'a member never reaches the demo');
  const key = harness(async () => ({ status: 200, text: '{}' }), undefined, () => true);
  assert.equal((await key.run('GET', ADMIN_PATHS.summary)).code, 404, 'an API key on a password account');
  assert.equal(key.out.length, 0);
  const down = harness(async () => { throw Object.assign(new Error('connect ENOENT'), { code: 'ENOENT' }); });
  const d = await down.run('GET', ADMIN_PATHS.summary);
  assert.equal(d.code, 502); assert.equal(JSON.parse(d.body).error, REMOTE_MESSAGES.down);
  const refused = harness(async () => ({ status: 404, text: 'not found' }));
  const f = await refused.run('GET', ADMIN_PATHS.summary);
  assert.equal(f.code, 502); assert.equal(JSON.parse(f.body).error, REMOTE_MESSAGES.refused);
  h.cfg.demo_admin = undefined;
  const me = await h.run('GET', ADMIN_PATHS.me);
  assert.equal(me.code, 200); assert.equal(JSON.parse(me.body).on, false, 'config removed: off at once');
  assert.equal((await h.run('GET', ADMIN_PATHS.summary)).code, 404);
});

test('the peer socket: 0600, only the peer handler, a wrong token 404, an oversized answer refused', posixOnly, async () => {
  const dir = fs.mkdtempSync('/tmp/sepeer-'), sock = path.join(dir, 'demo.sock');
  const send = (res, code, type, body) => { res.writeHead(code, { 'content-type': type }); res.end(body); };
  const big = 'x'.repeat(256 * 1024);
  const peer = async (req, res, p) => {
    if (p === '/big') { send(res, 200, 'text/plain', big); return true; }
    if (p === '/trickle') { res.writeHead(200); const iv = setInterval(() => res.write('.'), 50); res.on('close', () => clearInterval(iv)); return true; }
    if (p === '/hangup') { req.socket.destroy(); return true; }
    if (p !== ADMIN_PATHS.summary) return false;
    if (!peerCaller({ demo: { enabled: true, admin_peer_token: TOKEN } }, req)) { send(res, 404, 'text/plain', 'not found'); return true; }
    send(res, 200, 'application/json', '{"ok":true}'); return true;
  };
  const srv = servePeer({ sock, peer, send, audit: () => {} });
  try {
    await new Promise((r) => srv.once('listening', r));
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(fs.statSync(sock).mode & 0o777, 0o600);
    assert.equal((await callPeer({ socket: sock, token: TOKEN, method: 'GET', path: ADMIN_PATHS.summary })).status, 200);
    assert.equal((await callPeer({ socket: sock, token: 'y'.repeat(40), method: 'GET', path: ADMIN_PATHS.summary })).status, 404);
    assert.equal((await callPeer({ socket: sock, token: TOKEN, method: 'GET', path: '/api/apps' })).status, 404);
    await assert.rejects(callPeer({ socket: sock, token: TOKEN, method: 'GET', path: '/big', max: 64 * 1024 }));
    await assert.rejects(callPeer({ socket: path.join(dir, 'none.sock'), token: TOKEN, method: 'GET', path: '/' }));
    const t0 = Date.now();   // a trickle that never ends: the wall-clock deadline, not the idle timer, ends it
    await assert.rejects(callPeer({ socket: sock, token: TOKEN, method: 'GET', path: '/trickle', timeout: 300 }), /deadline/);
    assert.ok(Date.now() - t0 < 2000);
    await assert.rejects(callPeer({ socket: sock, token: TOKEN, method: 'GET', path: '/hangup' }), /closed without an answer|socket hang up/);
  } finally { await new Promise((r) => srv.close(r)); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the demo compose gives the peer socket a 1 MB tmpfs volume, never a port or a network', () => {
  const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const c = read('ops/demo/docker-compose.yml').replace(/^\s*#.*$/gm, '');
  assert.match(c, /SUPERELF_ADMIN_PEER_SOCK: \/run\/admin-peer\/demo\.sock/);
  assert.match(c, /^\s+- admin-peer:\/run\/admin-peer(\s|$)/m);
  assert.match(c, /^volumes:\n  admin-peer: \{ name: superelf-admin-peer, external: true \}$/m);
  assert.doesNotMatch(c, /^\s+ports:/m);
  const r = read('ops/demo/rebuild-demo.sh');
  assert.ok(r.indexOf('. ./admin-peer.sh; superelf_admin_peer_volume rebuild-demo || exit 1') > 0 && r.indexOf('\ncompose up') > r.indexOf('superelf_admin_peer_volume'));
  const h = read('ops/demo/admin-peer.sh');
  assert.match(h, /^SUPERELF_ADMIN_PEER_VOLUME=superelf-admin-peer$/m);
  assert.match(h, /^SUPERELF_ADMIN_PEER_OPTS=size=1m,nr_inodes=64,uid=10001,gid=10001,mode=0700,nosuid,nodev,noexec$/m);
});

test('admin-peer.sh: creates the tmpfs volume once, refuses one made differently (docker stubbed)', posixOnly, () => {
  const dir = fs.mkdtempSync('/tmp/sepeer-'), log = path.join(dir, 'log');
  fs.writeFileSync(path.join(dir, 'docker'), `#!/bin/bash
echo "$*" >> "${log}"
if [[ "$1 $2" == "volume inspect" ]]; then [[ -f "${dir}/exists" ]] || exit 1; [[ "$3" == -f ]] && cat "${dir}/exists"; exit 0; fi
exit 0
`, { mode: 0o755 });
  const run = () => spawnSync('bash', ['-c', `. "${fileURLToPath(new URL('../ops/demo/admin-peer.sh', import.meta.url))}"; superelf_admin_peer_volume t`], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}` }, encoding: 'utf8' });
  try {
    assert.equal(run().status, 0);
    assert.match(fs.readFileSync(log, 'utf8'), /volume create --driver local --opt type=tmpfs --opt device=tmpfs --opt o=size=1m,nr_inodes=64,uid=10001,gid=10001,mode=0700,nosuid,nodev,noexec superelf-admin-peer/);
    fs.writeFileSync(path.join(dir, 'exists'), 'local tmpfs size=1m,nr_inodes=64,uid=10001,gid=10001,mode=0700,nosuid,nodev,noexec\n');
    fs.writeFileSync(log, ''); assert.equal(run().status, 0); assert.doesNotMatch(fs.readFileSync(log, 'utf8'), /create/);
    fs.writeFileSync(path.join(dir, 'exists'), 'local  \n');
    const bad = run(); assert.equal(bad.status, 1); assert.match(bad.stderr, /not the 1 MB tmpfs/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
