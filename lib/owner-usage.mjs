// 使用记录 · The owner's usage counter (docs/adr/0052). superelf's goal is the owner's health and
// longevity; to judge whether a change helps, we need to know how the owner actually uses superelf.
//
// COUNTS ONLY, per day of the node's local time, per app: opens, seconds in the foreground, chat turns;
// plus the home page's visits, seconds and chat turns. Never message text, a URL, a verse, a note.
// One rollup per day: <owner workspace>/usage/YYYY-MM-DD.json (lib/day-rollup.mjs, the same
// mechanism as the demo's statistics), kept USAGE_KEEP_DAYS days. Shape, and nothing else:
//   { home: { visits, seconds, chat }, apps: { <slug>: { open, seconds, chat } } }
// Every write is best effort: a failure is audited (owner-usage-failed) and the request goes on.
import path from 'node:path';
import { makeDayRollup, LOCAL_CLOCK } from './day-rollup.mjs';
import { slugOk } from './webutil.mjs';

export const USAGE_DIR = 'usage';
export const USAGE_KEEP_DAYS = 90;
export const USAGE_VIEW_DAYS = 30;
export const USAGE_WEEK_DAYS = 7;
export const USAGE_FLUSH_SECONDS = 300;   // the shell reports a long stay this often (web/usage.js FLUSH_MS; a test pins they match)
export const MAX_BEACON_SECONDS = USAGE_FLUSH_SECONDS + 300;   // one report is one flush period, plus slack: a slept device cannot add hours
export const DAY_SECONDS = 86_400;   // a day never holds more: two tabs or devices in front at once cannot push past it
export const TOP_APPS = 5;
export const HOME_KEYS = Object.freeze(['visits', 'seconds', 'chat']);
export const APP_KEYS = Object.freeze(['open', 'seconds', 'chat']);
const OPEN_EVERY_MS = 60_000;   // one open (or home visit) per app per minute: reloads and flapping tabs count once
const OPEN_SEEN_MAX = 1000;

const emptyDay = () => ({ home: { visits: 0, seconds: 0, chat: 0 }, apps: {} });
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isDay = (v) => isObj(v) && isObj(v.home) && isObj(v.apps);
const appRow = (apps, slug) => (Object.hasOwn(apps, slug) && isObj(apps[slug]) ? apps[slug] : (apps[slug] = { open: 0, seconds: 0, chat: 0 }));   // a bad row (null) holds no counts: started over
const num = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
const daySeconds = (v) => num(v.home.seconds) + Object.values(v.apps).reduce((a, x) => a + num(x && x.seconds), 0);

// Seconds as reported → a whole number in [0, MAX_BEACON_SECONDS]; anything else is 0.
export function cappedSeconds(s) {
  const n = Math.floor(Number(s));
  return Number.isFinite(n) && n > 0 ? Math.min(n, MAX_BEACON_SECONDS) : 0;
}

// d: { ws (the owner's workspace), audit }. slug '' = the home page. The caller has already checked
// that a non-empty slug is a real app (lib/usage-routes.mjs); a bad name is never written as a key.
export function makeOwnerUsage({ ws, audit = () => {} }) {
  const fail = (e) => audit('owner-usage-failed', { error: String((e && e.message) || e).slice(0, 200) });
  const roll = makeDayRollup({ dir: path.join(ws, USAGE_DIR), clock: LOCAL_CLOCK, keepDays: () => USAGE_KEEP_DAYS, isDay, emptyDay, fail });
  const openSeen = new Map();
  const okSlug = (slug) => slug === '' || slugOk(slug);
  function open(slug, now = Date.now()) {
    if (!okSlug(slug) || now - (openSeen.get(slug) || 0) < OPEN_EVERY_MS) return false;
    if (openSeen.size >= OPEN_SEEN_MAX) openSeen.clear();
    openSeen.set(slug, now);
    roll.change((v) => { if (slug) appRow(v.apps, slug).open += 1; else v.home.visits += 1; }, now);
    return true;
  }
  function time(slug, seconds, now = Date.now()) {
    const s = cappedSeconds(seconds);
    if (!okSlug(slug) || !s) return 0;
    let added = 0;
    roll.change((v) => {
      added = Math.min(s, Math.max(0, DAY_SECONDS - daySeconds(v)));
      if (slug) appRow(v.apps, slug).seconds += added; else v.home.seconds += added;
    }, now);
    return added;
  }
  function chat(slug, now = Date.now()) {
    roll.change((v) => { if (slug && slugOk(slug)) appRow(v.apps, slug).chat += 1; else v.home.chat += 1; }, now);
  }
  return { open, time, chat, days: roll.days, dayStrict: roll.dayStrict, fileOf: roll.fileOf, sweep: roll.sweep };
}

// Days (oldest first, as roll.days gives them) → what the owner's view shows.
// A bad app row (null, a number) is skipped and its day listed in `damaged`: one bad row never fails the view.
const appEntries = (d) => Object.entries(isObj(d.apps) ? d.apps : {}).filter(([, a]) => isObj(a));
const dayDamaged = (d) => !isObj(d.home) || !isObj(d.apps) || Object.values(d.apps).some((a) => !isObj(a));
export function summarizeUsage(days) {
  const rows = days.map((d) => {
    const apps = appEntries(d).map(([, a]) => a);
    const home = isObj(d.home) ? d.home : {};
    const seconds = num(home.seconds) + apps.reduce((a, x) => a + num(x.seconds), 0);
    const chat = num(home.chat) + apps.reduce((a, x) => a + num(x.chat), 0);
    return { day: d.day, minutes: Math.round(seconds / 60), seconds, chat, visits: num(home.visits) };
  });
  const span = (k) => {
    const part = rows.slice(-k), seconds = part.reduce((a, r) => a + r.seconds, 0);
    return { days: part.length, minutes: Math.round(seconds / 60), perDay: part.length ? Math.round(seconds / 60 / part.length) : 0, chat: part.reduce((a, r) => a + r.chat, 0) };
  };
  const per = new Map();
  for (const d of days) for (const [slug, a] of appEntries(d)) {
    const t = per.get(slug) || { slug, seconds: 0, open: 0, chat: 0 };
    t.seconds += num(a.seconds); t.open += num(a.open); t.chat += num(a.chat); per.set(slug, t);
  }
  const top = [...per.values()].sort((a, b) => b.seconds - a.seconds || b.open - a.open).slice(0, TOP_APPS)
    .map((t) => ({ slug: t.slug, minutes: Math.round(t.seconds / 60), open: t.open, chat: t.chat }));
  return { days: rows.map((r) => ({ day: r.day, minutes: r.minutes, chat: r.chat, visits: r.visits })), week: span(USAGE_WEEK_DAYS), month: span(USAGE_VIEW_DAYS), top,
    damaged: days.filter(dayDamaged).map((d) => d.day) };
}
