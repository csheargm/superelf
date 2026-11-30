// Demo activity timeline · 演示动态 (ADR 0045 amendment 2026-11-30, docs/demo-node.md "Demo admin").
// Product analytics only: who used the demo, when, from roughly where, and which apps they opened, used
// with AI, built or changed, so the owner learns which apps are useful and improves them. Said in the
// sign-in popover's privacy line (lib/demo-boot.mjs SIGNIN_LABELS.privacy); no banner, no extra popup.
//
// One event per line, appended to <root>/demo-activity/YYYY-MM-DD.jsonl (UTC day), beside demo-usage:
//   { t, id, k, app?, place?, dev? }   k ∈ ACTIVITY_KINDS; place/dev only on a visit or sign-in.
// NEVER recorded: message text, prompts, search queries, the IP address. place = Cloudflare's own
// country / region / city headers (city and region only when the zone adds visitor location headers);
// dev = a coarse device class and browser family from the user agent.
// Bounded: demo.activity.per_day and per_person_per_day (config, read at use time; ACTIVITY_DEFAULTS);
// kept demo.usage_retention_days like the usage rollups. The owner's own checks (TEST_IP) are left out.
// Every write is best effort: a failure is audited (demo-activity-failed) and the visit goes on.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from './atomicwrite.mjs';
import { TEST_IP, quotaIp, trustCf } from './demo-quota.mjs';
import { makeDemoUsage, retentionDays, utcDay } from './demo-usage.mjs';
import { slugOk } from './webutil.mjs';

export const ACTIVITY_DIR = 'demo-activity';
export const ACTIVITY_KINDS = Object.freeze(['visit', 'signin', 'open', 'ai', 'build', 'edit', 'waitlist', 'share', 'delete']);
export const ACTIVITY_DEFAULTS = Object.freeze({ per_day: 5000, per_person_per_day: 300 });
export const VISIT_GAP_MS = 30 * 60_000;   // a pause this long starts a new visit on the timeline
export const VISITS_MAX = 300;             // visits one admin answer carries, newest first
export const VISIT_EVENTS_MAX = 200;       // timeline rows per visit (repeats of one action are merged first)
const CAP_MAX = 100_000;                  // the highest per_day a config may set
export const READ_ROWS_MAX = 100_000;     // events one admin answer reads, newest days first: a memory bound
const PLACE_MAX = 48;
const OPEN_EVERY_MS = 60_000;              // an app page counts once a minute per visitor and app (as lib/demo-usage.mjs)
const OPEN_SEEN_MAX = 10_000;
const DAY_MS = 86_400_000;
const DAY_RE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;
const ID_RE = /^(anon|sb)-[0-9a-f]{16}$/;
const STARTS = new Set(['visit', 'signin']);
const KEEP_MIN_DAYS = 2;                  // yesterday survives until the daily report (lib/demo-report.mjs) has read it

export function activityCap(cfg, key) {
  const a = cfg && cfg.demo && typeof cfg.demo === 'object' && cfg.demo.activity && typeof cfg.demo.activity === 'object' ? cfg.demo.activity : {};
  const v = a[key];
  return Number.isInteger(v) && v >= 0 && v <= CAP_MAX ? v : ACTIVITY_DEFAULTS[key];
}

// One header value as plain short text: percent-decoded when it is, no control characters, trimmed.
function headerText(v) {
  let s = String(Array.isArray(v) ? v[0] : v || '');
  if (/%[0-9a-f]{2}/i.test(s)) { try { s = decodeURIComponent(s); } catch { /* not really percent-encoded: kept as sent */ } }
  return s.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, PLACE_MAX);
}
// Cloudflare's visitor location headers → { country, region, city } (absent parts left out), or null.
// Read only behind Cloudflare: anywhere else a visitor could send them.
export function placeOf(cfg, headers) {
  if (!trustCf(cfg) || !headers) return null;
  const country = headerText(headers['cf-ipcountry']).toUpperCase(), region = headerText(headers['cf-region']), city = headerText(headers['cf-ipcity']);
  const out = {};
  if (/^[A-Z][A-Z0-9]$/.test(country) && country !== 'XX') out.country = country;
  if (region) out.region = region;
  if (city) out.city = city;
  return Object.keys(out).length ? out : null;
}
// The user agent → a coarse 'phone' | 'tablet' | 'desktop' and a browser family. Nothing else is kept.
export function deviceOf(ua) {
  const s = String(ua || '');
  const type = /iPad|Tablet|Android(?!.*Mobile)/i.test(s) ? 'tablet' : /iPhone|iPod|Android|Mobile/i.test(s) ? 'phone' : 'desktop';
  const browser = /Edg\//.test(s) ? 'Edge' : /OPR\//.test(s) ? 'Opera' : /Firefox\/|FxiOS/.test(s) ? 'Firefox'
    : /Chrome\/|CriOS/.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : 'other';
  return { type, browser };
}

// d: { root, cfg, audit }.
export function makeDemoActivity({ root, cfg, audit = () => {} }) {
  const dir = path.join(root, ACTIVITY_DIR);
  const fileOf = (day) => path.join(dir, `${day}.jsonl`);
  const fail = (e) => audit('demo-activity-failed', { error: String((e && e.message) || e).slice(0, 200) });
  const openSeen = new Map();
  let today = null;   // { day, total, per: Map<id, n>, capped }: counted from the file once per day
  let pruned = '';

  function readText(day) {
    try { return fs.readFileSync(fileOf(day), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return ''; throw e; }
  }
  function readLines(day, text = readText(day)) {
    const out = [];
    for (const line of text.split('\n')) {
      if (!line) continue;
      try { const v = JSON.parse(line); if (v && typeof v === 'object' && ID_RE.test(v.id || '') && ACTIVITY_KINDS.includes(v.k)) out.push(v); }
      catch { /* a torn line (a crash mid-append): skipped, the rest still reads */ }
    }
    return out;
  }
  function counts(day) {
    if (today && today.day === day) return today;
    const text = readText(day);
    if (text && !text.endsWith('\n')) fs.appendFileSync(fileOf(day), '\n');   // a torn last line (a crash mid-append) must not swallow the next event
    const per = new Map(), rows = readLines(day, text);
    for (const r of rows) per.set(r.id, (per.get(r.id) || 0) + 1);
    return (today = { day, total: rows.length, per, capped: false });
  }
  function prune(now) {
    const day = utcDay(now);
    if (pruned === day) return;
    const cut = utcDay(now - (Math.max(retentionDays(cfg), KEEP_MIN_DAYS) - 1) * DAY_MS);
    for (const f of fs.readdirSync(dir)) { const m = DAY_RE.exec(f); if (m && m[1] < cut) fs.rmSync(path.join(dir, f), { force: true }); }
    pruned = day;
  }
  const isApp = (id, slug) => typeof slug === 'string' && slugOk(slug) && fs.existsSync(path.join(root, `workspace-${id}`, 'apps', slug, 'index.html'));
  const openAgain = (id, slug, now) => {
    const k = `${id}/${slug}`;
    if (now - (openSeen.get(k) || 0) < OPEN_EVERY_MS) return false;
    if (openSeen.size >= OPEN_SEEN_MAX) openSeen.clear();
    openSeen.set(k, now); return true;
  };

  // One action. o: { app, ip, req, now }. req (a visit, a sign-in) adds place and device and is also
  // how the owner's test requests are recognised when no ip is given.
  function add(id, k, { app = '', ip, req, now = Date.now() } = {}) {
    try {
      const net = ip !== undefined ? ip : req ? quotaIp(cfg, req.headers || {}, req.socket && req.socket.remoteAddress) : undefined;
      if (net === TEST_IP || !ID_RE.test(id || '') || !ACTIVITY_KINDS.includes(k)) return;
      const slug = app && isApp(id, app) ? app : '';
      if (k === 'open' && (!slug || !openAgain(id, slug, now))) return;
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      try { prune(now); } catch (e) { fail(e); /* old days stay until a later sweep; this event still goes in */ }
      const c = counts(utcDay(now));
      if (c.total >= activityCap(cfg, 'per_day') || (c.per.get(id) || 0) >= activityCap(cfg, 'per_person_per_day')) {
        if (!c.capped) { c.capped = true; audit('demo-activity-capped', { day: c.day }); }
        return;
      }
      const ev = { t: now, id, k };
      if (slug) ev.app = slug;
      if (req && STARTS.has(k)) {
        const place = placeOf(cfg, req.headers);
        if (place) ev.place = place;
        ev.dev = deviceOf(req.headers && req.headers['user-agent']);
      }
      try { fs.appendFileSync(fileOf(c.day), JSON.stringify(ev) + '\n', { mode: 0o600 }); }
      catch (e) { today = null; throw e; /* a part-written line: the next event re-reads the day and repairs it first */ }
      c.total += 1; c.per.set(id, (c.per.get(id) || 0) + 1);
    } catch (e) { fail(e); /* analytics only: the visitor's request goes on */ }
  }

  // Delete my account: every event of that person goes, from every kept day, and so does any torn line
  // (a crash mid-append) that may hold their id. A day that cannot be read or rewritten THROWS, so the
  // delete is refused and can be retried. → how many lines naming them were removed.
  function dropUser(id) {
    let removed = 0;
    if (!fs.existsSync(dir)) return 0;
    for (const f of fs.readdirSync(dir)) {
      const m = DAY_RE.exec(f); if (!m) continue;
      const text = readText(m[1]), lines = text.split('\n').filter(Boolean), keep = readLines(m[1], text).filter((r) => r.id !== id);
      if (keep.length === lines.length) continue;
      removed += lines.filter((l) => l.includes(id)).length;
      writeFileAtomic(fileOf(m[1]), keep.map((r) => JSON.stringify(r) + '\n').join(''));
    }
    today = null;
    for (const k of openSeen.keys()) if (k.startsWith(`${id}/`)) openSeen.delete(k);
    return removed;
  }

  // The last `days` days as visits, newest first (see visitsOf). Reads today backwards and stops past
  // READ_ROWS_MAX events, so a long span of capped days cannot exhaust the node's memory.
  function visits({ days, users, now = Date.now() }) {
    const rows = [];
    for (let i = 0; i < days && rows.length < READ_ROWS_MAX; i++) for (const r of readLines(utcDay(now - i * DAY_MS))) rows.push(r);   // no spread: a big day must not blow the stack
    return visitsOf(rows, users);
  }
  // One UTC day's visits, all of them, oldest first (the owner's daily report, lib/demo-report.mjs). An unreadable day THROWS.
  const dayVisits = (day, users) => visitsOf(readLines(day), users, Infinity).reverse();
  return { add, dropUser, visits, dayVisits };
}

// Events → visits: per person, time order; a visit or sign-in, or a pause of VISIT_GAP_MS, starts a new
// one. Back-to-back repeats of one action on one app merge into one row { t, t2, k, app, n }.
// Past VISIT_EVENTS_MAX rows a visit is cut (nothing later merges into an earlier row). A member first seen
// through the owner's test check (users' `test`) is left out, as in the daily report.
// users: lib/demo.mjs makeDemoUsers (name and email of a signed-in visitor; a guest has none).
export function visitsOf(rows, users, max = VISITS_MAX) {
  const byId = new Map();
  for (const r of rows) (byId.get(r.id) || byId.set(r.id, []).get(r.id)).push(r);
  const known = new Map((users ? users.all() : []).map((u) => [u.id, u]));
  const out = [];
  for (const [id, list] of byId) {
    if (known.has(id) && known.get(id).test) continue;
    list.sort((a, b) => a.t - b.t);
    const u = known.get(id) || {}, who = { id, signed: id.startsWith('sb-'), name: u.name || '', email: u.email || '' };
    let v = null;
    for (const r of list) {
      if (!v || STARTS.has(r.k) || r.t - v.end > VISIT_GAP_MS) out.push(v = { ...who, start: r.t, end: r.t, place: null, dev: null, events: [] });
      v.end = r.t;
      if (r.place && !v.place) v.place = r.place;
      if (r.dev && !v.dev) v.dev = r.dev;
      if (v.cut) continue;
      const last = v.events[v.events.length - 1];
      if (last && last.k === r.k && (last.app || '') === (r.app || '') && !STARTS.has(r.k)) { last.t2 = r.t; last.n += 1; continue; }
      if (v.events.length < VISIT_EVENTS_MAX) v.events.push({ t: r.t, k: r.k, app: r.app || '', n: 1 }); else v.cut = true;
    }
  }
  return out.sort((a, b) => b.end - a.end).slice(0, max);
}

// The usage counter with the timeline beside it: every counted action (lib/demo-usage.mjs track) is also
// one timeline event, and Delete my account clears both. A deleted account that had events leaves ONE
// 'delete' row under a NEW random id (never theirs: a later sign-in with the same account would put the
// name back on it), so the owner sees that someone left, and when, but not who.
const TEED = Symbol('with-activity');
export function withActivity(usage, activity) {
  if (usage[TEED]) return usage;
  return { ...usage, [TEED]: true,
    track(id, o) { usage.track(id, o); activity.add(id, o.kind, { app: o.app, ip: o.ip, now: o.now }); },
    dropUser(id) { usage.dropUser(id); if (activity.dropUser(id)) activity.add(`sb-${crypto.randomBytes(8).toString('hex')}`, 'delete'); } };
}

// lib/demo-routes.mjs: the node's usage counter (web.mjs may pass its own) and timeline, teed once.
export function activityUsage(d) {
  d.usage ||= makeDemoUsage({ root: d.root, cfg: d.cfg, audit: d.audit });
  d.activity ||= makeDemoActivity({ root: d.root, cfg: d.cfg, audit: d.audit });
  return withActivity(d.usage, d.activity);
}
