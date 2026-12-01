// 使用记录 · The owner's usage counter, on the wire (docs/adr/0052, lib/owner-usage.mjs counts).
//   POST /api/usage        the shell's report: { k: 'open' | 'time', app: '' | <slug>, s? } (web/usage.js)
//   GET  /api/admin/usage  the last USAGE_VIEW_DAYS days, summarized (Settings → Activity log shows it)
// Owner only, never on the demo: anyone else gets 403 and nothing is counted. Reports are size-capped
// (USAGE_BODY_MAX), rate-limited per account (USAGE_REPORTS_PER_MIN), and name a real app or '' (home).
// Apps never read the files: GET /api/data/usage/… is refused (usageDataPath), the broker's only way in.
import fs from 'node:fs';
import path from 'node:path';
import { makeOwnerUsage, summarizeUsage, USAGE_DIR, USAGE_VIEW_DAYS } from './owner-usage.mjs';
import { slugOk } from './webutil.mjs';

export const USAGE_BEACON_PATH = '/api/usage';
export const USAGE_READ_PATH = '/api/admin/usage';
export const USAGE_BODY_MAX = 512;
export const USAGE_REPORTS_PER_MIN = 60;
const MINUTE_MS = 60_000;
const SWEEP_MS = 86_400_000;
const KINDS = new Set(['open', 'time']);
const OWNER_ONLY = JSON.stringify({ error: '仅主人 · Owner only' });

// True when `file` (already checked inside workspace `ws`) is in its usage folder, in any letter case
// (a case-insensitive disk names the same folder as USAGE or Usage), by its written path OR its real one:
// lib/webutil.mjs safeJoin returns the written path, so a link inside the workspace that points at the
// usage folder must be caught by where it lands (GPT review).
const firstIsUsage = (base, f) => (path.relative(base, f).split(path.sep)[0] || '').toLowerCase() === USAGE_DIR;
export function usageDataPath(ws, file) {
  if (firstIsUsage(ws, file)) return true;
  try { return firstIsUsage(fs.realpathSync(ws), fs.realpathSync(file)); }
  catch (e) { return e.code !== 'ENOENT'; /* absent: nothing to read. Any other failure refuses (fail closed, R5: deliberate) */ }
}

// d: { audit, isApp(user, slug), demo: () => boolean, owners?: () => [workspace] }. With `owners`, old days are
// swept at start and once a day, so data never outlives USAGE_KEEP_DAYS on an idle node.
export function makeUsageRoutes({ audit, isApp, demo, owners = null }) {
  const counters = new Map();   // workspace → its counter (one per owner)
  const recent = new Map();     // user id → report times in the last minute
  const counted = (user) => !demo() && !!user && user.role === 'owner' && !user.demo && typeof user.workspace === 'string';
  const counterOf = (user) => counters.get(user.workspace) || counters.set(user.workspace, makeOwnerUsage({ ws: user.workspace, audit })).get(user.workspace);
  function allow(id, now) {
    const t = (recent.get(id) || []).filter((x) => now - x < MINUTE_MS);
    if (t.length >= USAGE_REPORTS_PER_MIN) { recent.set(id, t); return false; }
    t.push(now); recent.set(id, t); return true;
  }
  const knownApp = (user, app) => app === '' || (typeof app === 'string' && slugOk(app) && isApp(user, app));
  if (owners) {
    const sweep = () => { if (!demo()) for (const ws of owners()) makeOwnerUsage({ ws, audit }).sweep(); };
    sweep(); setInterval(sweep, SWEEP_MS).unref();
  }

  // One owner turn, once web.mjs chatTurn has accepted and saved it. t: { app (the edit panel's slug when it
  // is an edit turn), oneShot }. A oneShot call is a component's own AI call, not a turn the owner typed.
  function countChat(user, t) {
    if (!counted(user) || !t || t.oneShot === true) return;
    counterOf(user).chat(typeof t.app === 'string' && knownApp(user, t.app) ? t.app : '');
  }
  // The summary, and the days in it that could not be read (shown as such, never as quiet days: R14).
  function summary(user) {
    const c = counterOf(user), days = c.days(USAGE_VIEW_DAYS), damaged = [];
    for (const d of days) { try { c.dayStrict(d.day); } catch { damaged.push(d.day); /* reported in `damaged` below (R5) */ } }
    const sum = summarizeUsage(days);   // its `damaged`: days with a bad app row, still counted without that row
    return { ...sum, damaged: [...new Set([...damaged, ...sum.damaged])].sort() };
  }

  async function report(req, res, user, ctx) {
    const json = (code, body) => ctx.send(res, code, 'application/json', typeof body === 'string' ? body : JSON.stringify(body));
    if (!allow(user.id, Date.now())) return json(429, { error: '太频繁 · Too many reports', code: 'usage_rate' });
    const b = await ctx.readBody(req, USAGE_BODY_MAX);
    if (!b || !KINDS.has(b.k) || !knownApp(user, b.app)) return json(400, { error: 'unknown report or app', code: 'usage_bad' });
    if (b.k === 'open') counterOf(user).open(b.app);
    else counterOf(user).time(b.app, b.s);
    return json(200, { ok: true });
  }

  // ctx: { user, send, readBody(req, limit), apiKey: web.mjs API_KEY_REFUSED when a Shortcut key
  // signs in an account that has a password, else false }.
  // Returns true when it answered.
  async function handle(req, res, p, ctx) {
    if (p !== USAGE_BEACON_PATH && p !== USAGE_READ_PATH) return false;
    const { user, send } = ctx;
    if (!counted(user)) { send(res, 403, 'application/json', OWNER_ONLY); return true; }
    if (ctx.apiKey) { send(res, 403, 'application/json', ctx.apiKey); return true; }   // as every /api/admin route (GPT review)
    if (p === USAGE_BEACON_PATH && req.method === 'POST') { await report(req, res, user, ctx); return true; }
    if (p === USAGE_READ_PATH && req.method === 'GET') {
      send(res, 200, 'application/json', JSON.stringify(summary(user)));
      return true;
    }
    send(res, 405, 'application/json', '{"error":"method"}');
    return true;
  }
  return { handle, countChat };
}

// web.mjs: an app the owner can open — one of their own, or one on the family shelf.
export const ownerAppExists = (appsDir, sharedDir, slug) => slugOk(slug)
  && (fs.existsSync(path.join(appsDir, slug, 'index.html')) || fs.existsSync(path.join(sharedDir, slug, 'index.html')));
