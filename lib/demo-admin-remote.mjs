// Demo admin on the owner's private node · 私有节点上的演示管理 (ADR 0045 amendment 2026-11-30, docs/vm-node.md).
// The owner asked to see the demo's admin page from their own node, signed in as themselves, instead of a
// second account on a second page. The private node answers the same /api/demo/admin/* paths the shared
// page (lib/demo-admin-ui.mjs NODE_ADMIN_UI) calls, for the node's OWNER only, and reads each answer from
// the demo over the peer socket (lib/demo-admin-peer.mjs): host-local, never the internet.
//
// config.json demo_admin: { "token": <the demo's demo.admin_peer_token>, "socket": <absolute path> },
// read at use time. Missing or malformed: every path is 404, so the menu row never shows (fail closed).
// A member, a guest or no session: 404, the same as an unknown path. Read-only except 清零 · Reset.
import http from 'node:http';
import path from 'node:path';
import { ADMIN_PATHS } from './demo.mjs';
import { PEER_HEADER, PEER_TOKEN_MIN } from './demo-admin-peer.mjs';
import { NET_HASH_LEN } from './demo-usage.mjs';

export const REMOTE_MESSAGES = Object.freeze({
  down: '演示节点没有响应，请稍后再试 · The demo node is not answering — try again later',
  refused: '演示节点拒绝了这台节点的令牌（检查 demo_admin.token） · The demo node refused this node\'s token (check demo_admin.token)',
  bad: '无效的网络 · Bad network',
});
const PEER_TIMEOUT_MS = 10_000;
const PEER_MAX_BYTES = 8 * 1024 * 1024;
const RESET_BODY_LIMIT = 256;
const DAYS_RE = /^[1-9][0-9]?$/;
const JSON_TYPE = 'application/json';
const NO_STORE = { 'cache-control': 'no-store' };
// path → the one method the peer serves it with; me is answered here (no call to the demo).
const FORWARD = new Map([[ADMIN_PATHS.summary, 'GET'], [ADMIN_PATHS.activity, 'GET'], [ADMIN_PATHS.shares, 'GET'], [ADMIN_PATHS.reset, 'POST']]);

export function peerConfig(cfg) {
  const c = cfg && cfg.demo_admin;
  if (!c || typeof c !== 'object') return null;
  const { token, socket } = c;
  if (typeof token !== 'string' || token.length < PEER_TOKEN_MIN || typeof socket !== 'string' || !path.isAbsolute(socket)) return null;
  return { token, socket };
}

// One request over the Unix socket → { status, text }. Rejects on no socket, a refused connection, the
// deadline, or an answer past PEER_MAX_BYTES; the caller maps every one of those to "not answering".
export function callPeer({ socket, token, method, path: p, body }) {
  return new Promise((resolve, reject) => {
    const headers = { [PEER_HEADER]: token, accept: JSON_TYPE };
    if (body) { headers['content-type'] = JSON_TYPE; headers['content-length'] = Buffer.byteLength(body); }
    const req = http.request({ socketPath: socket, path: p, method, headers, timeout: PEER_TIMEOUT_MS }, (res) => {
      const parts = []; let got = 0;
      res.on('data', (c) => { got += c.length; if (got > PEER_MAX_BYTES) { req.destroy(new Error('demo admin answer too large')); return; } parts.push(c); });
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(parts).toString('utf8') }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('demo admin peer timed out')));
    req.on('error', reject);
    req.end(body || undefined);
  });
}

// x: { cfg (live), userFor, send, readBody, audit, call? (tests) }. → true when it answered.
export function makeRemoteAdmin({ cfg, userFor, send, readBody, audit, call = callPeer }) {
  const json = (res, code, obj) => send(res, code, JSON_TYPE, JSON.stringify(obj), NO_STORE);
  const nope = (res) => send(res, 404, 'text/plain', 'not found');
  return async function remoteAdmin(req, res, p) {
    if (p !== ADMIN_PATHS.me && !FORWARD.has(p)) return Object.values(ADMIN_PATHS).includes(p) ? (nope(res), true) : false;
    const user = userFor(req), peer = peerConfig(cfg);
    if (!user || user.role !== 'owner' || !peer) { nope(res); return true; }
    if (p === ADMIN_PATHS.me) { if (req.method === 'GET') json(res, 200, { ok: true }); else nope(res); return true; }
    if (req.method !== FORWARD.get(p)) { nope(res); return true; }
    let target = p, body = '';
    if (req.method === 'GET') {
      const days = new URL(req.url, 'http://x').searchParams.get('days');
      if (days && DAYS_RE.test(days)) target += `?days=${days}`;
    } else {
      const b = (await readBody(req, RESET_BODY_LIMIT)) || {};
      if (typeof b.net !== 'string' || !/^[0-9a-f]{64}$/.test(b.net)) { json(res, 400, { ok: false, error: REMOTE_MESSAGES.bad }); return true; }
      body = JSON.stringify({ net: b.net });
    }
    let r;
    try { r = await call({ ...peer, method: req.method, path: target, body }); }
    catch (e) {
      audit('demo-admin-remote', { ok: false, why: 'down', error: String((e && e.code) || (e && e.message) || e).slice(0, 80) });
      json(res, 502, { ok: false, code: 'demo_down', error: REMOTE_MESSAGES.down }); return true;
    }
    if (r.status === 404) {   // the peer answers 404 to a wrong or missing token and nothing else on these paths
      audit('demo-admin-remote', { ok: false, why: 'refused' });
      json(res, 502, { ok: false, code: 'demo_refused', error: REMOTE_MESSAGES.refused }); return true;
    }
    if (p === ADMIN_PATHS.reset && r.status === 200) audit('demo-admin-reset', { by: user.id, via: 'peer', net: JSON.parse(body).net.slice(0, NET_HASH_LEN) });
    send(res, r.status, JSON_TYPE, r.text, NO_STORE);
    return true;
  };
}
