// lib/demo-activity.mjs units · 演示动态单元测试: place and device parsing, caps read at use time,
// the owner's test traffic left out, torn lines, retention, delete, and visit grouping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { rmTemp } from './helpers-tmp.mjs';
import { ACTIVITY_DIR, READ_ROWS_MAX, VISIT_GAP_MS, makeDemoActivity, placeOf, deviceOf, visitsOf, withActivity } from '../lib/demo-activity.mjs';
import { TEST_IP } from '../lib/demo-quota.mjs';
import { utcDay } from '../lib/demo-usage.mjs';

const CF = { demo: { behind_cloudflare: true } };
const A = 'sb-0123456789abcdef', B = 'anon-fedcba9876543210';
const NOW = Date.UTC(2026, 10, 30, 12);
function setup(cfg = CF) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-activity-'));
  for (const id of [A, B]) { const d = path.join(root, `workspace-${id}`, 'apps', 'notes'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'index.html'), 'x'); }
  const audits = [];
  return { root, audits, act: makeDemoActivity({ root, cfg, audit: (k, v) => audits.push([k, v]) }) };
}
const allRows = (root) => fs.readdirSync(path.join(root, ACTIVITY_DIR)).flatMap((f) => fs.readFileSync(path.join(root, ACTIVITY_DIR, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
const lines = (root, now = NOW) => { try { return fs.readFileSync(path.join(root, ACTIVITY_DIR, `${utcDay(now)}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

test('placeOf reads Cloudflare location only behind Cloudflare, cleaned and short', () => {
  assert.equal(placeOf({ demo: {} }, { 'cf-ipcountry': 'DE' }), null, 'not behind Cloudflare: a visitor could send it');
  assert.deepEqual(placeOf(CF, { 'cf-ipcountry': 'de', 'cf-region': 'Bavaria', 'cf-ipcity': 'M%C3%BCnchen' }), { country: 'DE', region: 'Bavaria', city: 'München' });
  assert.equal(placeOf(CF, { 'cf-ipcountry': 'XX' }), null, 'unknown country');
  assert.equal(placeOf(CF, { 'cf-ipcity': 'a\u0000b'.padEnd(100, 'c') }).city.length, 48);
  assert.equal(placeOf(CF, { 'cf-ipcountry': 'not a code' }), null);
});

test('deviceOf keeps a coarse class and browser family only', () => {
  assert.deepEqual(deviceOf('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile/15E148 Safari/604.1'), { type: 'phone', browser: 'Safari' });
  assert.deepEqual(deviceOf('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) CriOS/120 Mobile Safari/604.1'), { type: 'tablet', browser: 'Chrome' });
  assert.deepEqual(deviceOf('Mozilla/5.0 (Linux; Android 14) Chrome/131 Safari/537.36'), { type: 'tablet', browser: 'Chrome' });
  assert.deepEqual(deviceOf('Mozilla/5.0 (Linux; Android 14; Pixel) Chrome/131 Mobile Safari/537.36'), { type: 'phone', browser: 'Chrome' });
  assert.deepEqual(deviceOf('Mozilla/5.0 (Windows NT 10.0) Chrome/131 Safari/537.36 Edg/131'), { type: 'desktop', browser: 'Edge' });
  assert.deepEqual(deviceOf(''), { type: 'desktop', browser: 'other' });
});

test('add: only real visitors, real apps and known kinds; test traffic left out; opens once a minute', () => {
  const { root, act } = setup();
  act.add(A, 'signin', { now: NOW, req: { headers: { 'cf-ipcountry': 'US', 'user-agent': 'iPhone Mobile Safari/1' } } });
  act.add(A, 'open', { app: 'notes', now: NOW + 1 });
  act.add(A, 'open', { app: 'notes', now: NOW + 2 });            // a reload inside the minute
  act.add(A, 'open', { app: 'nope', now: NOW + 3 });             // not their app
  act.add(A, 'ai', { app: '../x', now: NOW + 4 });               // counted without the made-up app
  act.add(A, 'ai', { ip: TEST_IP, now: NOW + 5 });               // the owner's check
  act.add('sb-bad', 'ai', { now: NOW + 6 });
  act.add(A, 'mystery', { now: NOW + 7 });
  const got = lines(root);
  assert.deepEqual(got.map((r) => [r.k, r.app || '']), [['signin', ''], ['open', 'notes'], ['ai', '']]);
  assert.deepEqual(got[0].place, { country: 'US' }); assert.deepEqual(got[0].dev, { type: 'phone', browser: 'Safari' });
  assert.equal(got[1].place, undefined, 'place and device only on a visit or sign-in');
  rmTemp(root);
});

test('caps per day and per person are read at use time and audited once', () => {
  const cfg = { demo: { behind_cloudflare: true, activity: { per_day: 3, per_person_per_day: 2 } } };
  const { root, act, audits } = setup(cfg);
  for (let i = 0; i < 4; i++) act.add(A, 'ai', { now: NOW + i });
  act.add(B, 'ai', { now: NOW + 10 }); act.add(B, 'ai', { now: NOW + 11 });
  assert.deepEqual(lines(root).map((r) => r.id), [A, A, B]);
  assert.equal(audits.filter(([k]) => k === 'demo-activity-capped').length, 1);
  cfg.demo.activity.per_day = 10;   // no restart
  act.add(B, 'ai', { now: NOW + 12 });
  assert.equal(lines(root).length, 4);
  rmTemp(root);
});

test('a torn line is skipped, old days are pruned, a failure is audited and never thrown', () => {
  const { root, act, audits } = setup({ demo: { behind_cloudflare: true, usage_retention_days: 2 } });
  const dir = path.join(root, ACTIVITY_DIR); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${utcDay(NOW - 5 * 86_400_000)}.jsonl`), '{}\n');
  fs.writeFileSync(path.join(dir, `${utcDay(NOW)}.jsonl`), `{"t":${NOW},"id":"${A}","k":"ai"}\n{"t":1,"id`);
  act.add(A, 'build', { app: 'notes', now: NOW + 1 });
  assert.deepEqual(fs.readdirSync(dir), [`${utcDay(NOW)}.jsonl`]);
  const vs = act.visits({ days: 1, now: NOW + 2 });
  assert.deepEqual(vs[0].events.map((e) => e.k), ['ai', 'build']);
  fs.rmSync(dir, { recursive: true }); fs.writeFileSync(dir, 'a file where the folder goes');
  assert.doesNotThrow(() => act.add(A, 'ai', { now: NOW + 3 }));
  assert.ok(audits.some(([k]) => k === 'demo-activity-failed'));
  rmTemp(root);
});

test('withActivity tees every counted action and Delete leaves one row under a new id', () => {
  const { root, act } = setup();
  const seen = [];
  const usage = withActivity({ track: (id, o) => seen.push(['track', id, o.kind]), dropUser: (id) => seen.push(['drop', id]), days: () => [] }, act);
  assert.equal(withActivity(usage, act), usage, 'teed once');
  usage.track(A, { kind: 'open', app: 'notes', now: NOW });
  usage.track(B, { kind: 'ai', now: NOW + 1 });
  usage.dropUser(A);
  assert.deepEqual(seen, [['track', A, 'open'], ['track', B, 'ai'], ['drop', A]]);
  const rows = allRows(root);
  assert.deepEqual(rows.filter((r) => r.id === A), [], 'nothing under their id');
  const del = rows.filter((r) => r.k === 'delete');
  assert.equal(del.length, 1); assert.match(del[0].id, /^sb-[0-9a-f]{16}$/); assert.notEqual(del[0].id, A);
  assert.ok(rows.some((r) => r.id === B && r.k === 'ai'));
  usage.dropUser('sb-ffffffffffffffff');   // never on the timeline: no row
  assert.ok(!allRows(root).some((r) => r.id === 'sb-ffffffffffffffff'));
  rmTemp(root);
});

test('visitsOf: a sign-in or a long pause starts a visit; repeats merge; newest first; names joined', () => {
  const users = { all: () => [{ id: A, name: 'Ann', email: 'ann@example.com' }] };
  const rows = [
    { t: NOW, id: A, k: 'signin', place: { country: 'US' }, dev: { type: 'phone', browser: 'Safari' } },
    { t: NOW + 1000, id: A, k: 'ai', app: 'notes' }, { t: NOW + 2000, id: A, k: 'ai', app: 'notes' }, { t: NOW + 3000, id: A, k: 'open', app: 'bible' },
    { t: NOW + 3000 + VISIT_GAP_MS + 1, id: A, k: 'ai' },
    { t: NOW + 500, id: B, k: 'visit' },
  ];
  const vs = visitsOf(rows, users);
  assert.equal(vs.length, 3);
  assert.deepEqual(vs.map((v) => v.id), [A, A, B]);
  assert.equal(vs[1].name, 'Ann'); assert.deepEqual(vs[1].place, { country: 'US' });
  assert.deepEqual(vs[1].events.map((e) => [e.k, e.app, e.n]), [['signin', '', 1], ['ai', 'notes', 2], ['open', 'bible', 1]]);
  assert.equal(vs[1].events[1].t2, NOW + 2000);
  assert.equal(vs[0].place, null, 'a visit split by a pause has no place of its own');
  assert.equal(vs[2].signed, false); assert.equal(vs[2].email, '');
});

test('retention 1 still keeps yesterday for the daily report; a test member is left out; a cut visit never merges', () => {
  const { root, act } = setup({ demo: { behind_cloudflare: true, usage_retention_days: 1 } });
  act.add(A, 'ai', { now: NOW - 86_400_000 });
  act.add(A, 'ai', { now: NOW });
  assert.equal(act.dayVisits(utcDay(NOW - 86_400_000)).length, 1, 'yesterday is still there');
  rmTemp(root);
  const rows = [{ t: NOW, id: A, k: 'signin' }, { t: NOW + 1, id: B, k: 'visit' }];
  assert.deepEqual(visitsOf(rows, { all: () => [{ id: A, test: true }] }).map((v) => v.id), [B]);
  const many = [{ t: NOW, id: B, k: 'visit' }];
  for (let i = 1; i < 300; i++) many.push({ t: NOW + i, id: B, k: i % 2 ? 'ai' : 'open', app: 'x' });
  many.push({ t: NOW + 400, id: B, k: 'open', app: 'x' });
  const v = visitsOf(many, null)[0];
  assert.equal(v.events.length, 200);
  assert.ok(v.events.every((e) => e.n === 1), 'nothing past the cut merged into an earlier row');
});

test('Delete also removes a torn line that names the person; a big day reads without a stack overflow', () => {
  const { root, act } = setup();
  const dir = path.join(root, ACTIVITY_DIR); fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `${utcDay(NOW)}.jsonl`);
  fs.writeFileSync(f, `{"t":${NOW},"id":"${B}","k":"visit"}\n{"t":${NOW},"id":"${A}","k":"signin","place":{"city":"Ber`);
  assert.equal(act.dropUser(A), 1);
  assert.ok(!fs.readFileSync(f, 'utf8').includes(A));
  assert.ok(fs.readFileSync(f, 'utf8').includes(B), 'others stay');
  const line = (i) => `{"t":${NOW + i},"id":"${B}","k":"ai"}`;
  fs.writeFileSync(f, Array.from({ length: 150000 }, (_, i) => line(i)).join('\n') + '\n');
  assert.equal(act.visits({ days: 1, now: NOW + 1 }).length, 1);
  // Older days past READ_ROWS_MAX are not read at all (a memory bound).
  fs.writeFileSync(path.join(dir, `${utcDay(NOW - 86_400_000)}.jsonl`), `{"t":${NOW - 86_400_000},"id":"${A}","k":"visit"}\n`);
  const few = Array.from({ length: READ_ROWS_MAX }, (_, i) => line(i)).join('\n') + '\n';
  fs.writeFileSync(f, few);
  assert.ok(!act.visits({ days: 2, now: NOW + 1 }).some((v) => v.id === A), 'yesterday not read once today fills the bound');
  rmTemp(root);
});
