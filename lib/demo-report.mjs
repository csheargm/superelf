// Demo activity report · 演示活动报告 (ADR 0045 amendment 2026-11-30, docs/demo-node.md "Demo admin").
// Two emails to the owner from the DEMO node, through the node's ONE email channel (lib/notify.mjs
// notifyBriefingEmail + the AgentMail client web.mjs builds; no new channel):
//   daily   the previous UTC day: who signed in (name, email), new sign-ups, per-app opens / AI / builds /
//           edits, new waiting-list entries, visits and new visitors, and each visit's timeline (who, when,
//           where, device, apps and actions: lib/demo-activity.mjs). A day with none of these sends
//           nothing (audited `demo-report-skipped`): an empty email every quiet day is noise.
//   notice  a NEW member's first sign-in (name, email), batched: at most one email per notice_min minutes,
//           listing everyone who signed up since the last one, so a burst cannot spam.
// Counts only, the same rules as the demo admin page: never message text, prompts, searches, IPs or a
// waiting-list note. The owner's own checks (TEST_IP) are not counted: their visits and turns never reach
// the rollup (lib/demo-usage.mjs), and a member first seen through one carries `test` (lib/demo.mjs).
// Settings: config.json demo.report, read at every tick (no restart). State: <root>/REPORT_STATE_FILE.
import path from 'node:path';
import { writeJsonFile } from './atomicwrite.mjs';
import { readJsonState, FILE_OK, FILE_ABSENT } from './readjson.mjs';
import { notifyBriefingEmail } from './notify.mjs';
import { emailOk } from './users.mjs';
import { adminEmails, readWaitlist } from './demo-admin.mjs';
import { utcDay, USAGE_KINDS } from './demo-usage.mjs';
import { VISIT_EVENTS_MAX } from './demo-activity.mjs';

export const REPORT_STATE_FILE = 'demo-report.json';
export const REPORT_JOB = 'demo-report';
export const NOTICE_JOB = 'demo-signup';
export const REPORT_DEFAULTS = Object.freeze({ time: '15:00', notice_min: 10 });   // 15:00 UTC = 07:00 Pacific (standard time)
export const NOTICE_LIST_MAX = 20;      // names in one notice; the rest are counted (all are in the daily report)
const MIN = 60_000;
const DAY_MS = 86_400_000;
const NOTICE_MIN_MAX = 1440;
const RETRY_MS = 30 * MIN;              // a failed daily send is tried again after this, until the next day replaces it
const SEND_DEADLINE_MS = 2 * MIN;       // a mail request still open after this counts as failed (the tick goes on)
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DELETED = '(deleted their account · 已删除账户)';
export const TIMELINE_VISITS_MAX = 100;   // visits listed in one daily email; the rest are counted (all are on the admin page)
const EVENT_TEXT = Object.freeze({ visit: 'visited', signin: 'signed in', open: 'opened', ai: 'AI turn', build: 'built', edit: 'changed',
  waitlist: 'joined the waiting list', share: 'shared', delete: 'deleted their account' });

// → { enabled:false, why } | { enabled:true, email, time, noticeMs }. The recipient is demo.report.email,
// else the first demo.admin_emails entry (the owner already listed there); never a value in the repo.
export function reportSetting(cfg) {
  const r = cfg && cfg.demo && typeof cfg.demo === 'object' ? cfg.demo.report : undefined;
  if (!r || typeof r !== 'object' || r.enabled !== true) return { enabled: false, why: 'demo.report.enabled is not true' };
  const own = typeof r.email === 'string' ? r.email.trim() : '';
  const email = own || [...adminEmails(cfg)][0] || '';
  if (!emailOk(email)) return { enabled: false, why: 'no recipient (demo.report.email or demo.admin_emails)' };
  const n = r.notice_min;
  return { enabled: true, email, time: TIME_RE.test(r.time || '') ? r.time : REPORT_DEFAULTS.time,
    noticeMs: (Number.isInteger(n) && n >= 0 && n <= NOTICE_MIN_MAX ? n : REPORT_DEFAULTS.notice_min) * MIN };
}

const who = (u) => (u && u.email ? `${u.name || '-'} <${u.email}>` : DELETED);

// One UTC day's activity from the rollup, demo-users.json and the waiting list. Pure reads.
export function dayReport({ day, usage, users, root, activity }) {
  const roll = usage.dayStrict(day);
  const all = users.all(), byId = new Map(all.map((u) => [u.id, u])), test = new Set(all.filter((u) => u.test).map((u) => u.id));
  const ids = Object.keys(roll.users).filter((id) => !test.has(id));
  const apps = {};
  let ai = 0;
  for (const id of ids) {
    const u = roll.users[id];
    ai += u.ai || 0;
    for (const [slug, c] of Object.entries(u.apps || {})) {
      const a = Object.hasOwn(apps, slug) ? apps[slug] : (apps[slug] = { open: 0, ai: 0, build: 0, edit: 0, people: 0 });
      for (const k of USAGE_KINDS) a[k] += c[k] || 0;
      a.people += 1;
    }
  }
  return {
    day, visits: roll.visits || 0, newVisitors: roll.new || 0, ai,
    signedIn: ids.filter((id) => id.startsWith('sb-')).map((id) => who(byId.get(id))),
    guests: ids.filter((id) => id.startsWith('anon-')).length,
    signups: all.filter((u) => u.signed && !u.test && u.created && utcDay(u.created) === day).map(who),
    apps: Object.entries(apps).sort((a, b) => b[1].open + b[1].ai - a[1].open - a[1].ai),
    waitlist: readWaitlist(root, Infinity).filter((w) => String(w.t).startsWith(day)).map((w) => `${w.name || '-'} <${w.email}>`),
    timeline: activity ? activity.dayVisits(day, users) : [],   // oldest first, like a diary; test members left out there
  };
}
export const reportEmpty = (r) => !r.visits && !r.signedIn.length && !r.guests && !r.signups.length && !r.waitlist.length && !r.apps.length && !r.ai && !r.timeline.length;

// One visit as one email line: who, when (UTC), where, device, then each action with its time. Never what they wrote.
const hhmm = (t) => new Date(t).toISOString().slice(11, 16);
export function visitLine(v) {
  const who = v.signed ? (v.email ? `${v.name || '-'} <${v.email}>` : DELETED) : `guest #${v.id.slice(-6)}`;
  const where = v.place ? [v.place.city, v.place.region, v.place.country].filter(Boolean).join(', ') : 'place unknown';
  const dev = v.dev ? `${v.dev.type} ${v.dev.browser}` : 'device unknown';
  const acts = v.events.slice(0, VISIT_EVENTS_MAX).map((e) => `${hhmm(e.t)}${e.n > 1 ? `-${hhmm(e.t2)}` : ''} ${EVENT_TEXT[e.k] || e.k}${e.app ? ` ${e.app}` : ''}${e.n > 1 ? ` x${e.n}` : ''}`);
  return `${who}, ${hhmm(v.start)} UTC, ${where}, ${dev}: ${acts.join('; ')}`;
}

const list = (rows) => (rows.length ? rows.map((x) => `- ${x}`) : ['- 无 · none']);
export function renderReport(r) {
  const title = `演示日报 · Demo ${r.day}: ${r.signedIn.length} members active, ${r.signups.length} new, ${r.visits} visits`;
  const body = [
    `${r.day} (UTC)`,
    `访问 · Visits: ${r.visits} (新访客 · new visitors ${r.newVisitors}); AI turns: ${r.ai}; active guests: ${r.guests}`,
    '', `来过的会员 · Signed-in members active (${r.signedIn.length}):`, ...list(r.signedIn),
    '', `新注册 · New sign-ups (${r.signups.length}):`, ...list(r.signups),
    '', '应用 · Apps (people / opens / AI / builds / edits):',
    ...list(r.apps.map(([slug, a]) => `${slug}: ${a.people} / ${a.open} / ${a.ai} / ${a.build} / ${a.edit}`)),
    '', `等候名单 · Waiting list (${r.waitlist.length} new):`, ...list(r.waitlist),
    '', `动态 · Timeline, each visit (${r.timeline.length}):`, ...list(r.timeline.slice(0, TIMELINE_VISITS_MAX).map(visitLine)),
    ...(r.timeline.length > TIMELINE_VISITS_MAX ? [`+${r.timeline.length - TIMELINE_VISITS_MAX} more visits · 另有 ${r.timeline.length - TIMELINE_VISITS_MAX} 次访问 (Demo admin → 动态 · Activity)`] : []),
  ].join('\n');
  return { job: REPORT_JOB, id: `${REPORT_JOB}-${r.day}`, title, body };
}
export function renderNotice(fresh, now) {
  const shown = fresh.slice(0, NOTICE_LIST_MAX);
  const title = fresh.length === 1 ? `演示新用户 · New demo sign-in: ${who(fresh[0])}` : `演示新用户 · ${fresh.length} new demo sign-ins`;
  const rows = shown.map((u) => `${who(u)}, ${new Date(u.created).toISOString().slice(0, 16).replace('T', ' ')} UTC`);
  const more = fresh.length > shown.length ? [`+${fresh.length - shown.length} more · 另有 ${fresh.length - shown.length} 人 (in tomorrow's daily report)`] : [];
  return { job: NOTICE_JOB, id: `${NOTICE_JOB}-${now}`, title, body: [...list(rows), ...more].join('\n') };
}

// d: { cfg, root, users (lib/demo.mjs), usage (lib/demo-usage.mjs), activity (lib/demo-activity.mjs, optional), mail (AgentMail | null), audit }.
// tick(now) runs once a minute from web.mjs's schedule tick on a demo node; it never rejects.
export function makeDemoReport(d) {
  const file = path.join(d.root, REPORT_STATE_FILE);
  const offSaid = new Set();
  let running = false;
  const off = (why) => { if (!offSaid.has(why)) { offSaid.add(why); d.audit('demo-report-off', { why }); } };
  function readState() {
    const r = readJsonState(file);
    if (r.state === FILE_OK && r.value && typeof r.value === 'object') return r.value;
    if (r.state !== FILE_ABSENT) d.audit('demo-report-failed', { error: `${REPORT_STATE_FILE}: ${r.error || 'damaged'}; started over` });
    return {};
  }
  const save = (st) => writeJsonFile(file, st);
  // Notices off (or the report): the cursor is dropped, so switching them on again starts from then, even after a restart.
  function forgetCursor(st) { if (Number.isFinite(st.through)) { delete st.through; delete st.throughIds; save(st); } }
  // The cursor is a time plus the ids already noticed AT that time: a sign-up sharing the last one's
  // millisecond but saved after the notice went out is still new (nightly 2026-12-01).
  function setCursor(st, t, ids) {
    const keep = st.through === t && Array.isArray(st.throughIds) ? st.throughIds : [];
    st.through = t; st.throughIds = [...new Set([...keep, ...ids])];
  }
  const signedAt = (t) => d.users.all().filter((u) => u.created === t).map((u) => u.id);
  // Backstop: a stalled mail request must not hold the tick forever; past SEND_DEADLINE_MS it counts as failed.
  async function send(s, briefing) {
    let timer;
    const late = new Promise((res) => { timer = setTimeout(() => { d.audit('briefing-email-failed', { job: briefing.job, error: 'send timed out' }); res({ sent: false }); }, SEND_DEADLINE_MS); timer.unref(); });
    const r = await Promise.race([notifyBriefingEmail({ mail: d.mail, email: s.email, user: null, briefing: { ...briefing, plain: true }, audit: d.audit }), late])
      .finally(() => clearTimeout(timer));
    if (r.sent) d.audit('briefing-email-sent', { job: briefing.job, briefing: briefing.id });   // proof it was sent, never the content
    return r.sent;
  }
  async function notices(s, st, now) {
    if (!s.noticeMs) return forgetCursor(st);
    if (!Number.isFinite(st.through)) { setCursor(st, now, signedAt(now)); save(st); return; }   // switched on: no backlog of everyone before
    // A cursor saved before throughIds existed is a time only, and that code noticed everyone created up to and AT
    // it: they all count as seen, so the upgrade resends nothing (nightly 2026-12-02).
    if (!Array.isArray(st.throughIds)) { st.throughIds = signedAt(st.through); save(st); }
    if (st.through < now - DAY_MS) setCursor(st, now - DAY_MS, []);   // a long outage: at most a day back (the rest is in the daily reports)
    if (now - (st.lastNotice || 0) < s.noticeMs) return;
    const seen = new Set(st.throughIds);
    const fresh = d.users.all().filter((u) => u.signed && !u.test && u.created <= now
      && (u.created > st.through || (u.created === st.through && !seen.has(u.id)))).sort((a, b) => a.created - b.created);
    if (!fresh.length) return;
    st.lastNotice = now;   // the rate limit counts attempts: a failing channel is tried once per window, not every minute
    if (await send(s, renderNotice(fresh, now))) {
      const last = fresh[fresh.length - 1].created;
      setCursor(st, last, fresh.filter((u) => u.created === last).map((u) => u.id));
    }
    save(st);
  }
  async function daily(st, now) {
    const s = reportSetting(d.cfg);   // again: the notice send may have awaited past a settings change
    if (!s.enabled) return;
    const day = utcDay(now - DAY_MS);
    if ((st.day || '') >= day || new Date(now).toISOString().slice(11, 16) < s.time || now < (st.retryAt || 0)) return;
    let rep;
    try { rep = dayReport({ day, usage: d.usage, users: d.users, root: d.root, activity: d.activity }); }
    catch (e) { st.retryAt = now + RETRY_MS; save(st); throw e; /* an unreadable day is never "quiet": audited by tick, tried again later */ }
    if (reportEmpty(rep)) { d.audit('demo-report-skipped', { day, why: 'no activity' }); Object.assign(st, { day, retryAt: 0 }); save(st); return; }
    if (await send(s, renderReport(rep))) Object.assign(st, { day, retryAt: 0 });
    else st.retryAt = now + RETRY_MS;   // the next day's report replaces a day that never went out
    save(st);
  }
  async function tick(now = Date.now()) {
    if (running) return;
    running = true;
    try {
      const s = reportSetting(d.cfg);
      if (!s.enabled || !d.mail) { forgetCursor(readState()); return off(s.enabled ? 'no email channel (agentmail_key, read at start)' : s.why); }
      offSaid.clear();
      const st = readState();
      await notices(s, st, now);
      await daily(st, now);
    } catch (e) { d.audit('demo-report-failed', { error: String((e && e.message) || e).slice(0, 200) }); /* audited; tried again next tick */ }
    finally { running = false; }
  }
  return { tick };
}
