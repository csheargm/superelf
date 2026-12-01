// 使用记录 · The owner's usage counter (docs/adr/0052): counting, the per-report cap, pruning, local
// days, the summary, and the no-content invariant (a usage file holds only known keys and numbers).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeOwnerUsage, summarizeUsage, cappedSeconds, USAGE_DIR, USAGE_KEEP_DAYS, MAX_BEACON_SECONDS, HOME_KEYS, APP_KEYS } from '../lib/owner-usage.mjs';
import { localDay, LOCAL_CLOCK } from '../lib/day-rollup.mjs';
import { makeUsageRoutes, usageDataPath } from '../lib/usage-routes.mjs';
import { slugOk } from '../lib/webutil.mjs';
import { rmTemp } from './helpers-tmp.mjs';

const NOW = new Date(2026, 10, 30, 15, 0, 0).getTime();   // local 15:00
const mkWs = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pa-usage-'));
const read = (ws, day) => JSON.parse(fs.readFileSync(path.join(ws, USAGE_DIR, `${day}.json`), 'utf8'));

test('counts opens, seconds and chat turns per app and for home, in the local day', (t) => {
  const ws = mkWs(); t.after(() => rmTemp(ws));
  const u = makeOwnerUsage({ ws });
  assert.equal(u.open('bible', NOW), true);
  assert.equal(u.open('bible', NOW + 1000), false, 'a reload within a minute is one open');
  u.open('bible', NOW + 61_000);
  u.open('', NOW);
  u.time('bible', 125, NOW); u.time('', 30, NOW);
  u.chat('bible', NOW); u.chat('', NOW); u.chat('', NOW);
  assert.deepEqual(read(ws, localDay(NOW)), { home: { visits: 1, seconds: 30, chat: 2 }, apps: { bible: { open: 2, seconds: 125, chat: 1 } } });
});

test('seconds per report are capped; nonsense counts nothing', (t) => {
  const ws = mkWs(); t.after(() => rmTemp(ws));
  const u = makeOwnerUsage({ ws });
  assert.equal(u.time('notes', 10 * MAX_BEACON_SECONDS, NOW), MAX_BEACON_SECONDS);
  for (const bad of [-5, 0, NaN, Infinity, 'x', null]) assert.equal(cappedSeconds(bad), 0, String(bad));
  assert.equal(u.time('notes', -1, NOW), 0);
  assert.equal(u.time('../x', 10, NOW), 0, 'a bad name is never a key');
  assert.equal(read(ws, localDay(NOW)).apps.notes.seconds, MAX_BEACON_SECONDS);
});

test('days older than USAGE_KEEP_DAYS are deleted on the first write of a day', (t) => {
  const ws = mkWs(); t.after(() => rmTemp(ws));
  const dir = path.join(ws, USAGE_DIR); fs.mkdirSync(dir);
  const old = LOCAL_CLOCK.back(NOW, USAGE_KEEP_DAYS), kept = LOCAL_CLOCK.back(NOW, USAGE_KEEP_DAYS - 1);
  for (const d of [old, kept]) fs.writeFileSync(path.join(dir, `${d}.json`), JSON.stringify({ home: { visits: 1, seconds: 0, chat: 0 }, apps: {} }));
  makeOwnerUsage({ ws }).chat('', NOW);
  assert.equal(fs.existsSync(path.join(dir, `${old}.json`)), false, `${old} pruned`);
  assert.equal(fs.existsSync(path.join(dir, `${kept}.json`)), true, `${kept} kept`);
});

test('a damaged day is never overwritten; the failure is audited', (t) => {
  const ws = mkWs(); t.after(() => rmTemp(ws));
  const f = path.join(ws, USAGE_DIR, `${localDay(NOW)}.json`); fs.mkdirSync(path.dirname(f)); fs.writeFileSync(f, '{torn');
  const seen = []; makeOwnerUsage({ ws, audit: (ev) => seen.push(ev) }).chat('', NOW);
  assert.equal(fs.readFileSync(f, 'utf8'), '{torn');
  assert.deepEqual(seen, ['owner-usage-failed']);
});

test('no-content invariant: a usage file holds only known keys, app names and numbers', (t) => {
  const ws = mkWs(); t.after(() => rmTemp(ws));
  const routes = makeUsageRoutes({ audit: () => {}, isApp: (_u, s) => s === 'bible', demo: () => false });
  const owner = { id: 'o', role: 'owner', workspace: ws };
  routes.countChat(owner, { message: 'my secret prayer about John 3:16', app: 'bible' });   // extra fields are never read
  routes.countChat(owner, { message: 'what is on https://example.com/private?q=x', app: 'not-an-app' });
  const u = makeOwnerUsage({ ws }); u.open('bible'); u.time('bible', 12); u.open(''); u.time('', 3);
  for (const f of fs.readdirSync(path.join(ws, USAGE_DIR))) {
    const text = fs.readFileSync(path.join(ws, USAGE_DIR, f), 'utf8'), v = JSON.parse(text);
    assert.doesNotMatch(text, /secret|prayer|John|example\.com|https?:|not-an-app/);
    assert.deepEqual(Object.keys(v).sort(), ['apps', 'home']);
    assert.deepEqual(Object.keys(v.home).sort(), [...HOME_KEYS].sort());
    for (const n of Object.values(v.home)) assert.equal(typeof n, 'number');
    for (const [slug, a] of Object.entries(v.apps)) {
      assert.ok(slugOk(slug), slug);
      assert.deepEqual(Object.keys(a).sort(), [...APP_KEYS].sort());
      for (const n of Object.values(a)) assert.equal(typeof n, 'number');
    }
  }
});

test('chat turns: owner only, never on the demo, an unknown app counts as home', (t) => {
  const ws = mkWs(); t.after(() => rmTemp(ws));
  let demo = false;
  const routes = makeUsageRoutes({ audit: () => {}, isApp: (_u, s) => s === 'bible', demo: () => demo });
  routes.countChat({ id: 'kid', role: 'member', workspace: ws }, { app: '' });
  assert.equal(fs.existsSync(path.join(ws, USAGE_DIR)), false, 'a member counts nothing');
  routes.countChat({ id: 'o', role: 'owner', workspace: ws }, { app: 'nope' });
  demo = true; routes.countChat({ id: 'o', role: 'owner', workspace: ws }, { app: '' });
  assert.deepEqual(read(ws, localDay(Date.now())).home.chat, 1);
});

test('chat turns (R13 B2): a oneShot component call is not a turn; an edit-panel turn counts for its app', (t) => {
  const ws = mkWs(); t.after(() => rmTemp(ws));
  const routes = makeUsageRoutes({ audit: () => {}, isApp: (_u, s) => s === 'bible', demo: () => false });
  const owner = { id: 'o', role: 'owner', workspace: ws };
  routes.countChat(owner, { app: 'bible', oneShot: true });
  routes.countChat(owner, { app: '', oneShot: true });
  assert.equal(fs.existsSync(path.join(ws, USAGE_DIR)), false, 'oneShot calls count nothing');
  routes.countChat(owner, { app: 'bible', oneShot: false });   // web.mjs passes edit.slug as app for an edit turn
  const day = read(ws, localDay(Date.now()));
  assert.equal(day.apps.bible.chat, 1);
  assert.equal(day.home.chat, 0, 'not home');
});

test('summary: minutes per day, 7 and 30 day spans, top apps by minutes', () => {
  const day = (i, home, apps) => ({ day: LOCAL_CLOCK.back(NOW, i), home, apps });
  const days = [];
  for (let i = 29; i >= 0; i--) days.push(day(i, { visits: 1, seconds: 60, chat: 0 }, {}));
  days[29] = day(0, { visits: 2, seconds: 120, chat: 1 }, { bible: { open: 3, seconds: 600, chat: 2 }, notes: { open: 1, seconds: 60, chat: 0 } });
  const s = summarizeUsage(days);
  assert.equal(s.days.length, 30);
  assert.deepEqual(s.days[29], { day: LOCAL_CLOCK.back(NOW, 0), minutes: 13, chat: 3, visits: 2 });
  assert.deepEqual(s.week, { days: 7, minutes: 6 + 13, perDay: 3, chat: 3 });
  assert.deepEqual(s.month, { days: 30, minutes: 29 + 13, perDay: 1, chat: 3 });
  assert.deepEqual(s.top.map((a) => [a.slug, a.minutes]), [['bible', 10], ['notes', 1]]);
});

test('usageDataPath: the usage folder in any letter case, nothing else', () => {
  const ws = path.join(os.tmpdir(), 'ws');
  assert.equal(usageDataPath(ws, path.join(ws, 'usage', '2026-11-30.json')), true);
  assert.equal(usageDataPath(ws, path.join(ws, 'Usage', 'x.json')), true);
  assert.equal(usageDataPath(ws, path.join(ws, 'data', 'usage', 'x.json')), false);
  assert.equal(usageDataPath(ws, path.join(ws, 'usage-notes.json')), false);
});

// Nightly 2026-12-01: one null app row made summarizeUsage throw, so the whole usage view failed.
test('summary: a null app row is skipped and its day reported damaged; writes start that row over', (t) => {
  const today = LOCAL_CLOCK.back(NOW, 0), y = LOCAL_CLOCK.back(NOW, 1);
  const days = [{ day: y, home: { visits: 1, seconds: 60, chat: 0 }, apps: { bible: null, notes: { open: 1, seconds: 120, chat: 1 } } },
    { day: today, home: { visits: 1, seconds: 60, chat: 0 }, apps: { bible: { open: 1, seconds: 60, chat: 0 } } }];
  const s = summarizeUsage(days);
  assert.deepEqual(s.damaged, [y]);
  assert.deepEqual(s.days.map((d) => d.minutes), [3, 2], 'the good rows still count');
  assert.deepEqual(s.top.map((a) => a.slug), ['notes', 'bible']);
  const ws = mkWs(); t.after(() => rmTemp(ws));
  fs.mkdirSync(path.join(ws, USAGE_DIR), { recursive: true });
  fs.writeFileSync(path.join(ws, USAGE_DIR, `${localDay(NOW)}.json`), JSON.stringify({ home: { visits: 0, seconds: 0, chat: 0 }, apps: { bible: null } }));
  makeOwnerUsage({ ws }).open('bible', NOW);
  assert.deepEqual(read(ws, localDay(NOW)).apps.bible, { open: 1, seconds: 0, chat: 0 });
});
