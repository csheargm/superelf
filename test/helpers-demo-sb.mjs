// A stub Supabase for the demo-mode suites · 演示模式测试用的 Supabase 桩
// Signs ES256 access tokens and serves their JWKS; records every other request (otp, logout) so a
// browser suite can prove the client called them. Used by demo-account-ui-e2e. TODO: demo-signin.test.mjs keeps its own copy; move it here in a test-only refactor (R8).
import crypto from 'node:crypto';
import http from 'node:http';
import { waitFor } from './helpers-web.mjs';

export const KID = 'test-kid';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
export const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv)));

export async function startStubSupabase() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: KID, alg: 'ES256', use: 'sig' };
  const calls = [];
  const replies = {};
  const srv = await listen(http.createServer((req, res) => {
    if (req.url === '/auth/v1/.well-known/jwks.json') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ keys: [jwk] })); }
    calls.push({ method: req.method, url: req.url, auth: req.headers.authorization || '' });
    // CORS: the shell (another origin) calls /auth/v1/* from the browser.
    // A suite may set replies[pathPrefix] = (url) => ({ status, body }) to play an error or a session.
    const hit = Object.keys(replies).find((k) => req.url.startsWith(k));
    const out = hit ? replies[hit](req.url) : { status: req.url.startsWith('/auth/v1/') ? 200 : 404, body: {} };
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    res.writeHead(out.status, cors);
    res.end(JSON.stringify(out.body));
  }));
  const url = `http://127.0.0.1:${srv.address().port}`;
  const iss = `${url}/auth/v1`;
  function jwt(claims = {}, { key = privateKey, kid = KID, alg = 'ES256' } = {}) {
    const now = Math.floor(Date.now() / 1000);
    const head = b64({ alg, kid, typ: 'JWT' });
    const body = b64({ sub: 'user-a', aud: 'authenticated', iss, iat: now, exp: now + 3600, ...claims });
    const sig = crypto.sign('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
    return `${head}.${body}.${sig}`;
  }
  return { srv, url, iss, jwt, calls, replies };
}

// The demo boot is settled: the page is the one its first node session reloaded to (lib/demo-boot.mjs
// start() reloads when it gets a token the page did not boot with), and that page's own boot check is
// done and kept the session the shell booted with (T), so no further reload is coming. A step taken
// before this is wiped by the reload: the share e2e flake (CI v5.40.1, WebKit) called openApp, then
// the reload put the shell back home and #fr stayed hidden for 30 s.
// TODO: demo-account-ui, demo-admin and demo-profile-name wait for the reload with their own copy; move them here (R8).
export const demoSettled = (page, timeoutMs = 20000) => waitFor(() => page.evaluate(async () => {
  if (document.readyState !== 'complete' || performance.getEntriesByType('navigation')[0].type !== 'reload') return false;
  await window.PADemoAuth.busy;
  return typeof T === 'string' && !!T && T === localStorage.getItem('pa_session');
}).catch(() => false /* mid-navigation: ask again */), 'the demo boot to settle', { timeoutMs });
