// Demo activity report · 演示活动报告 (lib/demo-report.mjs, ADR 0045 amendment 2026-11-30).
// The user flow on the real stores (demo-users.json, the usage rollups, the waiting list) with the same
// calls the sign-in route makes (lib/demo-routes.mjs startSigned: ensure → profile → visit) and a clock:
// a new member signs in → one notice to the owner; a burst → one batched email per window; the owner's
// test member → nothing; the UTC day rolls over → one daily report at the set time; a quiet day → none;
// a failed send → tried again later, never marked sent (R14). The mail channel is a recording stub.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeDemoUsers } from '../lib/demo.mjs';
import { makeDemoUsage } from '../lib/demo-usage.mjs';
import { makeDemoActivity, withActivity } from '../lib/demo-activity.mjs';
import { WAITLIST_FILE } from '../lib/demo-waitlist.mjs';
import { TEST_IP } from '../lib/demo-quota.mjs';
import { makeDemoReport, reportSetting, REPORT_DEFAULTS, NOTICE_LIST_MAX, REPORT_STATE_FILE } from '../lib/demo-report.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { freePort, mkWebRoot, startWeb, stopWeb, waitReady } from './helpers-web.mjs';
import { startStubSupabase } from './helpers-demo-sb.mjs';
import { AUTH_HEADER, sbUserId } from '../lib/demo-auth.mjs';
import { DEMO_START_PATH, DEMO_USERS_FILE } from '../lib/demo.mjs';
import { USAGE_DIR, utcDay } from '../lib/demo-usage.mjs';
import { TEST_HEADER } from '../lib/demo-quota.mjs';
import { fileURLToPath } from 'node:url';

const MIN = 60_000, DAY = 86_400_000;
const D1 = Date.UTC(2026, 10, 29, 9);          // 2026-11-29 09:00 UTC
const D2_MORNING = Date.UTC(2026, 10, 30, 15, 1);
const OWNER = 'owner@example.org';
const id = (n) => `sb-${String(n).padStart(16, '0')}`;

function node({ report = { enabled: true }, failMail = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-report-'));
  const cfg = { demo: { enabled: true, behind_cloudflare: true, admin_emails: [OWNER], report } };
  const audits = [], sent = [];
  const audit = (event, data) => audits.push({ event, ...data });
  const mail = { sendEmail: async (m) => { if (failMail) throw new Error('agentmail down'); sent.push(m); } };
  const users = makeDemoUsers(root), raw = makeDemoUsage({ root, cfg, audit }), activity = makeDemoActivity({ root, cfg, audit });
  const usage = withActivity(raw, activity);   // as lib/demo-routes.mjs: every counted action is also a timeline event
  const rep = makeDemoReport({ cfg, root, users, usage: raw, activity, mail, audit });
  // What lib/demo-routes.mjs startSigned does for a signed-in visitor.
  const signIn = (n, { name, email, now, ip = '198.51.100.9' }) => {
    users.ensure(id(n), now, { test: ip === TEST_IP });
    users.profile(id(n), { email, name }, now);
    usage.visit({ salt: () => 'salt', ip, isNew: true, userId: id(n), now });
  };
  return { root, cfg, audits, sent, users, usage, activity, rep, signIn, mail };
}

test('settings: off unless enabled; recipient = demo.report.email, else the first admin email; defaults', () => {
  assert.equal(reportSetting({}).enabled, false);
  assert.equal(reportSetting({ demo: { report: { enabled: 'yes' }, admin_emails: [OWNER] } }).enabled, false);
  assert.match(reportSetting({ demo: { report: { enabled: true } } }).why, /no recipient/);
  const s = reportSetting({ demo: { admin_emails: [OWNER], report: { enabled: true, time: '25:00', notice_min: -1 } } });
  assert.deepEqual(s, { enabled: true, email: OWNER, time: REPORT_DEFAULTS.time, noticeMs: REPORT_DEFAULTS.notice_min * MIN });
  const t = reportSetting({ demo: { admin_emails: [OWNER], report: { enabled: true, email: 'me@example.com', time: '06:30', notice_min: 0 } } });
  assert.equal(t.email, 'me@example.com'); assert.equal(t.time, '06:30'); assert.equal(t.noticeMs, 0);
});

test('sign-in → one notice with the name and email; a burst → one batched email per window; test member never', async () => {
  const n = node();
  try {
    await n.rep.tick(D1);                                                // switched on: remembers "now", no backlog
    n.signIn(1, { name: 'Ruth Reader', email: 'ruth@example.org', now: D1 + MIN });
    n.signIn(2, { name: 'Owner Test', email: 'test@example.org', now: D1 + MIN, ip: TEST_IP });
    await n.rep.tick(D1 + 2 * MIN);
    assert.equal(n.sent.length, 1);
    assert.equal(n.sent[0].to, OWNER);
    assert.match(n.sent[0].subject, /New demo sign-in: Ruth Reader <ruth@example\.org>/);
    assert.ok(!JSON.stringify(n.sent).includes('test@example.org'), 'the owner\'s test member is not reported');
    // A burst of 30 within the window: nothing until the window ends, then ONE email for all of them.
    for (let i = 10; i < 40; i++) n.signIn(i, { name: `P${i}`, email: `p${i}@example.org`, now: D1 + 3 * MIN });
    await n.rep.tick(D1 + 4 * MIN);
    assert.equal(n.sent.length, 1, 'inside the 10-minute window: batched, not sent');
    await n.rep.tick(D1 + 13 * MIN);
    assert.equal(n.sent.length, 2);
    assert.match(n.sent[1].subject, /30 new demo sign-ins/);
    assert.equal((n.sent[1].text.match(/@example\.org/g) || []).length, NOTICE_LIST_MAX);
    assert.match(n.sent[1].text, /\+10 more/);
    await n.rep.tick(D1 + 30 * MIN);
    assert.equal(n.sent.length, 2, 'nobody new: no email');
    // A returning member is not new.
    n.signIn(1, { name: 'Ruth Reader', email: 'ruth@example.org', now: D1 + 40 * MIN });
    await n.rep.tick(D1 + 41 * MIN);
    assert.equal(n.sent.length, 2);
    assert.ok(n.audits.some((a) => a.event === 'briefing-email-sent' && a.job === 'demo-signup'));
  } finally { rmTemp(n.root); }
});

test('day rollover → the previous UTC day\'s report at the set time: people, sign-ups, apps, waiting list, visits', async () => {
  const n = node();
  try {
    const slug = 'notes', ws = path.join(n.root, `workspace-${id(1)}`, 'apps', slug);
    fs.mkdirSync(ws, { recursive: true }); fs.writeFileSync(path.join(ws, 'index.html'), '<p>x');
    n.signIn(1, { name: 'Ruth Reader', email: 'ruth@example.org', now: D1 });
    n.activity.add(id(1), 'signin', { now: D1, req: { headers: { 'cf-ipcountry': 'DE', 'cf-ipcity': 'Berlin', 'user-agent': 'iPhone Mobile Safari/1' } } });   // startSigned
    n.usage.track(id(1), { kind: 'open', app: slug, now: D1 + MIN });
    n.usage.track(id(1), { kind: 'ai', app: slug, now: D1 + 2 * MIN });
    n.usage.track(id(1), { kind: 'build', app: slug, now: D1 + 3 * MIN });
    n.usage.visit({ salt: () => 'salt', ip: '203.0.113.4', isNew: true, now: D1 });   // a guest
    fs.appendFileSync(path.join(n.root, WAITLIST_FILE), JSON.stringify({ t: new Date(D1).toISOString(), email: 'wait@example.org', name: 'Wa It', note: 'PRIVATE-NOTE' }) + '\n');
    n.sent.length = 0;
    await n.rep.tick(Date.UTC(2026, 10, 30, 14, 59));
    assert.equal(n.sent.filter((m) => /Demo 2026-11-29/.test(m.subject)).length, 0, 'before the set time: nothing');
    await n.rep.tick(D2_MORNING);
    const m = n.sent.find((x) => /Demo 2026-11-29/.test(x.subject));
    assert.ok(m, 'the daily report went out');
    assert.match(m.subject, /1 members active, 1 new, 2 visits/);
    assert.match(m.text, /Ruth Reader <ruth@example\.org>/);
    assert.match(m.text, /notes: 1 \/ 1 \/ 1 \/ 1 \/ 0/);
    assert.match(m.text, /Wa It <wait@example\.org>/);
    assert.ok(!m.text.includes('PRIVATE-NOTE'), 'no waiting-list note, no text');
    // Each person's timeline: who, when, where, device, then each action with its time (UTC).
    assert.match(m.text, /Ruth Reader <ruth@example\.org>, 09:00 UTC, Berlin, DE, phone Safari: 09:00 signed in; 09:01 opened notes; 09:02 AI turn notes; 09:03 built notes/);
    await n.rep.tick(D2_MORNING + 5 * MIN);
    assert.equal(n.sent.filter((x) => /Demo 2026-11-29/.test(x.subject)).length, 1, 'once per day');
    assert.equal(JSON.parse(fs.readFileSync(path.join(n.root, REPORT_STATE_FILE), 'utf8')).day, '2026-11-29');
  } finally { rmTemp(n.root); }
});

test('a quiet day sends nothing and says so in the audit; a failed send is retried, never marked sent', async () => {
  const q = node({ report: { enabled: true, notice_min: 0 } });
  try {
    await q.rep.tick(D2_MORNING);
    assert.equal(q.sent.length, 0);
    assert.ok(q.audits.some((a) => a.event === 'demo-report-skipped' && a.day === '2026-11-29'));
  } finally { rmTemp(q.root); }
  const f = node({ failMail: true });
  try {
    f.signIn(1, { name: 'Ruth Reader', email: 'ruth@example.org', now: D1 });
    await f.rep.tick(D2_MORNING);
    assert.ok(f.audits.some((a) => a.event === 'briefing-email-failed'));
    const st = () => JSON.parse(fs.readFileSync(path.join(f.root, REPORT_STATE_FILE), 'utf8'));
    assert.equal(st().day, undefined, 'a failed send is not a sent report');
    const fails = () => f.audits.filter((a) => a.event === 'briefing-email-failed').length, before = fails();
    await f.rep.tick(D2_MORNING + 5 * MIN);
    assert.equal(fails(), before, 'not retried every minute');
    f.mail.sendEmail = async (m) => { f.sent.push(m); };
    await f.rep.tick(D2_MORNING + 31 * MIN);
    assert.equal(f.sent.filter((m) => /Demo 2026-11-29/.test(m.subject)).length, 1, 'retried after the wait, then sent');
    assert.equal(st().day, '2026-11-29');
  } finally { rmTemp(f.root); }
});

test('off: not enabled or no mail channel → audited once, nothing sent, no state written', async () => {
  const n = node({ report: { enabled: false } });
  try {
    n.signIn(1, { name: 'A', email: 'a@example.org', now: D1 });
    await n.rep.tick(D2_MORNING); await n.rep.tick(D2_MORNING + MIN);
    assert.equal(n.sent.length, 0);
    assert.equal(n.audits.filter((a) => a.event === 'demo-report-off').length, 1);
    assert.equal(fs.existsSync(path.join(n.root, REPORT_STATE_FILE)), false);
    const noMail = makeDemoReport({ cfg: { demo: { admin_emails: [OWNER], report: { enabled: true } } }, root: n.root, users: n.users, usage: n.usage, mail: null, audit: (e, d) => n.audits.push({ event: e, ...d }) });
    await noMail.tick(D2_MORNING);
    assert.ok(n.audits.some((a) => a.event === 'demo-report-off' && /agentmail_key/.test(a.why)));
  } finally { rmTemp(n.root); }
});

// R6: the real sign-in route feeds the report: a member's sign-in is in that day's rollup (who signed in),
// and a member first seen through the owner's own check carries `test` and is not in the rollup.
const BYPASS = 'unit-test-bypass-token-0123456789';   // a fixture, never a deployed value
let live;
after(async () => { if (live) { await stopWeb(live.web); live.sb.srv.close(); rmTemp(live.root); } });
test('real sign-in route: the member is in the day\'s rollup; the owner\'s test member is marked and left out', async () => {
  const sb = await startStubSupabase(), port = await freePort();
  const root = mkWebRoot({ port, extraConfig: { users: [], demo: { enabled: true, behind_cloudflare: true, test_bypass_token: BYPASS, admin_emails: [OWNER],
    report: { enabled: true }, auth: { supabase_url: sb.url, supabase_anon_key: 'public-anon', required: true } } } });
  fs.cpSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'workspace.example'), path.join(root, 'workspace.example'), { recursive: true });
  live = { sb, root, web: startWeb(root) }; await waitReady(port);
  const start = (sub, email, extra = {}) => fetch(`http://127.0.0.1:${port}${DEMO_START_PATH}`, { method: 'POST',
    headers: { 'cf-connecting-ip': '198.51.100.20', [AUTH_HEADER]: sb.jwt({ sub, email, user_metadata: { full_name: sub } }), ...extra } });
  assert.equal((await start('member-a', 'a@example.org')).status, 200);
  assert.equal((await start('tester', 'test@example.org', { [TEST_HEADER]: BYPASS })).status, 200);
  const users = JSON.parse(fs.readFileSync(path.join(root, DEMO_USERS_FILE), 'utf8')).users;
  assert.equal(users[sbUserId('tester')].test, true);
  assert.equal(users[sbUserId('member-a')].test, undefined);
  assert.equal(users[sbUserId('member-a')].email, 'a@example.org');
  const day = JSON.parse(fs.readFileSync(path.join(root, USAGE_DIR, `${utcDay(Date.now())}.json`), 'utf8'));
  assert.ok(Object.hasOwn(day.users, sbUserId('member-a')), 'who signed in today');
  assert.ok(!Object.hasOwn(day.users, sbUserId('tester')), 'the owner\'s check is not counted');
});

// Nightly 2026-12-01: the cursor was the last notice's timestamp only, so a sign-up saved after that
// notice but with the SAME millisecond was skipped for good. The cursor now carries the ids at that time.
test('a sign-up sharing the last noticed one\'s timestamp is still noticed, and nobody twice', async () => {
  const n = node();
  try {
    await n.rep.tick(D1);
    n.signIn(1, { name: 'Ruth Reader', email: 'ruth@example.org', now: D1 + MIN });
    await n.rep.tick(D1 + 2 * MIN);
    assert.equal(n.sent.length, 1);
    n.signIn(2, { name: 'Same Ms', email: 'same@example.org', now: D1 + MIN });   // saved late, same created ms
    await n.rep.tick(D1 + 13 * MIN);
    assert.equal(n.sent.length, 2);
    assert.match(n.sent[1].subject, /New demo sign-in: Same Ms <same@example\.org>/);
    await n.rep.tick(D1 + 30 * MIN);
    assert.equal(n.sent.length, 2, 'neither is noticed again');
  } finally { rmTemp(n.root); }
});

test('notices switched off then on again: no backlog of the sign-ups while they were off', async () => {
  const n = node();
  try {
    await n.rep.tick(D1);
    n.cfg.demo.report.notice_min = 0;
    await n.rep.tick(D1 + MIN);
    n.signIn(1, { name: 'While Off', email: 'off@example.org', now: D1 + 2 * MIN });
    n.cfg.demo.report.notice_min = 10;   // read at the next tick, no restart
    await n.rep.tick(D1 + 3 * MIN);
    n.signIn(2, { name: 'After On', email: 'on@example.org', now: D1 + 4 * MIN });
    await n.rep.tick(D1 + 5 * MIN);
    assert.equal(n.sent.length, 1);
    assert.match(n.sent[0].subject, /After On/);
    assert.ok(!n.sent[0].text.includes('off@example.org'));
  } finally { rmTemp(n.root); }
});

test('an email with underscores arrives intact; a damaged rollup is never a quiet day; off clears the cursor across restarts', async () => {
  const n = node();
  try {
    await n.rep.tick(D1);
    n.signIn(1, { name: 'Ann_Lee', email: 'demo_team_east@example.org', now: D1 + MIN });
    await n.rep.tick(D1 + 2 * MIN);
    assert.match(n.sent[0].subject, /Ann_Lee <demo_team_east@example\.org>/);
    // Damaged rollup for yesterday: no "skipped", no report marked sent; audited and tried again later.
    fs.writeFileSync(path.join(n.root, 'demo-usage', '2026-11-29.json'), '{not json');
    await n.rep.tick(D2_MORNING);
    assert.ok(!n.audits.some((a) => a.event === 'demo-report-skipped'));
    assert.ok(n.audits.some((a) => a.event === 'demo-report-failed' && /2026-11-29/.test(a.error)));
    const st = () => JSON.parse(fs.readFileSync(path.join(n.root, REPORT_STATE_FILE), 'utf8'));
    assert.equal(st().day, undefined);
    // Notices off: the cursor goes, so a NEW process switched on later starts from then (no replay).
    n.cfg.demo.report.notice_min = 0;
    await n.rep.tick(D2_MORNING + MIN);
    assert.equal(st().through, undefined);
    n.signIn(2, { name: 'While Off', email: 'off@example.org', now: D2_MORNING + 2 * MIN });
    n.cfg.demo.report.notice_min = 10;
    const restarted = makeDemoReport({ cfg: n.cfg, root: n.root, users: n.users, usage: n.usage, mail: n.mail, audit: () => {} });
    const before = n.sent.length;
    await restarted.tick(D2_MORNING + 3 * MIN); await restarted.tick(D2_MORNING + 20 * MIN);
    assert.ok(!n.sent.slice(before).some((m) => m.text.includes('off@example.org')));
  } finally { rmTemp(n.root); }
});

test('a stalled mail request counts as failed after the deadline; the tick is not held', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const n = node();
  try {
    n.mail.sendEmail = () => new Promise(() => {});   // never answers
    n.signIn(1, { name: 'A', email: 'a@example.org', now: D1 });
    const p = n.rep.tick(D2_MORNING);
    await new Promise((r) => setImmediate(r));
    t.mock.timers.tick(2 * MIN + 1);
    await p;
    assert.ok(n.audits.some((a) => a.event === 'briefing-email-failed' && /timed out/.test(a.error)));
    assert.equal(JSON.parse(fs.readFileSync(path.join(n.root, REPORT_STATE_FILE), 'utf8')).day, undefined);
  } finally { rmTemp(n.root); }
});

// Nightly 2026-12-02: a cursor saved before throughIds existed is a time only. That code had noticed everyone
// created up to and at that time, so the upgrade must not resend their notice; a later sign-up still gets one.
test('an old time-only cursor: the sign-up at that time is not noticed again; a later one is', async () => {
  const n = node();
  try {
    n.signIn(1, { name: 'Already Told', email: 'told@example.org', now: D1 + MIN });
    fs.writeFileSync(path.join(n.root, REPORT_STATE_FILE), JSON.stringify({ through: D1 + MIN }));   // the old shape
    await n.rep.tick(D1 + 5 * MIN);
    assert.equal(n.sent.length, 0, 'already noticed by the old code');
    n.signIn(2, { name: 'New One', email: 'new@example.org', now: D1 + 6 * MIN });
    await n.rep.tick(D1 + 7 * MIN);
    assert.equal(n.sent.length, 1, 'control: a sign-up after the cursor is still noticed');
    assert.match(n.sent[0].subject, /New One/);
    assert.ok(!n.sent[0].text.includes('told@example.org'));
  } finally { rmTemp(n.root); }
});
