// Demo admin over the peer link · 私有节点读演示管理 — the DEMO side (ADR 0045 amendment 2026-11-30
// "on the private node", docs/demo-node.md). The owner's private node on the same VM reads the demo's
// admin data server to server, never through Cloudflare or any network: the demo answers on a Unix
// socket in a 1 MB tmpfs volume only the two containers mount (ops/demo/admin-peer.sh) (SUPERELF_ADMIN_PEER_SOCK, set by
// ops/demo/docker-compose.yml). The public port never serves these routes: only this socket's server
// calls the peer handler, and only with config.json demo.admin_peer_token (read at use time, at least
// PEER_TOKEN_MIN chars, compared in constant time). Read-only except 清零 · Reset (same audit, by
// PEER_WHO); 下架 · Take down stays on the demo's own page. No token configured: every call is 404.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { ADMIN_PATHS } from './demo.mjs';
import { demoOn } from './demo-quota.mjs';

export const PEER_HEADER = 'x-superelf-admin-peer';
export const PEER_SOCKET_ENV = 'SUPERELF_ADMIN_PEER_SOCK';
export const PEER_WHO = 'owner-node';
export const PEER_TOKEN_MIN = 32;
export const PEER_PATHS = Object.freeze([ADMIN_PATHS.summary, ADMIN_PATHS.activity, ADMIN_PATHS.shares, ADMIN_PATHS.reset]);
const PEER_REQUEST_TIMEOUT_MS = 15_000;
const SOCKET_MODE = 0o600;   // both containers run as uid 10001

// Constant time over fixed-length digests, so neither the value nor its length leaks.
export function peerTokenOk(want, given) {
  if (typeof want !== 'string' || want.length < PEER_TOKEN_MIN || typeof given !== 'string' || !given) return false;
  const h = (x) => crypto.createHash('sha256').update(x).digest();
  return crypto.timingSafeEqual(h(want), h(given));
}

// Also refused, like the public routes: a node not in demo mode, or one holding accounts (a restore that brought
// private accounts back must not be read out through the socket either; lib/demo-routes.mjs DEMO_HAS_ACCOUNTS).
export function peerCaller(cfg, req) {
  if (!cfg || !demoOn(cfg) || (cfg.users || []).length) return '';
  const want = cfg && cfg.demo && typeof cfg.demo === 'object' ? cfg.demo.admin_peer_token : '';
  return peerTokenOk(want, String(req.headers[PEER_HEADER] || '')) ? PEER_WHO : '';
}

// The socket's own server: only `peer` (lib/demo-routes.mjs handle.peer) answers on it; anything else is 404.
// A listen failure is logged and audited, never thrown: the public demo must keep serving, and the owner's
// menu then says the demo is not answering (lib/demo-admin-remote.mjs).
export function servePeer({ sock, peer, send, audit }) {
  const off = (why) => { audit('demo-admin-peer-off', { error: String(why).slice(0, 120) }); console.error(`[web] demo admin peer socket ${sock} is off: ${why}`); };
  // A socket left by the last run (one container owns the folder: compose recreates it only after the old one
  // stopped). Any other file stays and the listen below fails, logged. Never thrown: the public demo keeps serving.
  try { if (fs.lstatSync(sock).isSocket()) fs.unlinkSync(sock); }
  catch (e) { if (e.code !== 'ENOENT') { off(`cannot clear it: ${e.code || e.message}`); return null; } }
  const srv = http.createServer(async (req, res) => {
    let p;
    try { p = new URL(req.url, 'http://x').pathname; } catch { return send(res, 400, 'text/plain', 'bad request'); }
    try { if (!(await peer(req, res, p))) send(res, 404, 'text/plain', 'not found'); }
    catch (e) {
      audit('demo-admin-peer-error', { error: String((e && e.message) || e).slice(0, 200) });
      if (!res.headersSent) send(res, 500, 'text/plain', 'error'); else res.destroy();
    }
  });
  srv.requestTimeout = PEER_REQUEST_TIMEOUT_MS;
  srv.on('error', (e) => off((e && e.code) || (e && e.message) || e));
  srv.listen(sock, () => {
    try { fs.chmodSync(sock, SOCKET_MODE); }
    catch (e) { off(`chmod: ${e.code || e.message}`); srv.close(); }   // never left open wider than 0600
  });
  return srv;
}
