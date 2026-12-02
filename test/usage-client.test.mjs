// 使用记录 · The shell's half of the usage counter (web/usage.js), run with a fake clock: a stay is reported
// every flush period, a slept device does not report the sleep (R13 B1), and a family member's app is not
// counted (R13 note 4). The flush period matches the server's cap (R3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { USAGE_FLUSH_SECONDS, MAX_BEACON_SECONDS } from '../lib/owner-usage.mjs';

const SRC = fs.readFileSync(new URL('../web/usage.js', import.meta.url), 'utf8') + '\n;globalThis.PAUsage=PAUsage;';
const HOUR_MS = 3_600_000;

function load() {
  const posts = [], listeners = {}, timers = [];
  let now = Date.UTC(2026, 10, 30, 12), skew = 0, tick = null;   // now: the monotonic clock; skew: the wall clock set off it
  const ctx = {
    ROLE: 'owner', T: 'tok', UID: 'owner', API_BASE: '', window: { addEventListener: () => {} },
    document: { visibilityState: 'visible', addEventListener: (k, f) => { listeners[k] = f; } },
    Date: { now: () => now + skew }, performance: { now: () => now }, setInterval: (f) => { tick = f; return 1; },
    setTimeout: (f) => { timers.push(f); return timers.length; }, clearTimeout: () => {}, esc: (x) => String(x),
    fetch: (_u, o) => { posts.push(JSON.parse(o.body)); return Promise.resolve(); },
    frameSlug: () => '', frameUid: () => '',
  };
  vm.createContext(ctx); vm.runInContext(SRC, ctx);
  const P = ctx.PAUsage;
  const run = (ms) => { for (let t = 0; t < ms; t += P.TICK_MS) { now += P.TICK_MS; tick(); } };
  return { P, ctx, posts, timers, run, sleep: (ms) => { now += ms; }, clockBack: (ms) => { skew -= ms; }, tick: () => tick(), time: () => posts.filter((b) => b.k === 'time') };
}

test('a long stay is reported once per flush period, the same period the server caps', () => {
  const c = load();
  c.P.start();
  assert.deepEqual(c.posts, [{ k: 'open', app: '' }]);
  c.run(USAGE_FLUSH_SECONDS * 1000);
  assert.deepEqual(c.time(), [{ k: 'time', app: '', s: USAGE_FLUSH_SECONDS }]);
  assert.ok(MAX_BEACON_SECONDS >= USAGE_FLUSH_SECONDS + c.P.TICK_MS / 1000, 'a report is never cut by the cap');
});

test('a night asleep is not counted: the late tick reports only the time awake', () => {
  const c = load();
  c.P.start(); c.P.at('hello');
  c.run(60_000);
  c.sleep(8 * HOUR_MS);
  c.tick();
  const s = c.time().reduce((a, b) => a + b.s, 0);
  assert.ok(s >= 60 && s <= 60 + c.P.TICK_MS / 1000, `counted ${s}s`);
  c.run(USAGE_FLUSH_SECONDS * 1000);   // awake again: counting goes on from the wake
  assert.deepEqual(c.time().slice(1).map((b) => b.s), [USAGE_FLUSH_SECONDS]);
});

test('waking straight into another app: the switch reports the time awake, not the sleep', () => {
  const c = load();
  c.P.start(); c.P.at('hello');
  c.run(90_000);
  c.sleep(5 * HOUR_MS);
  c.P.at('');   // the tap comes before any tick
  const [r] = c.time();
  assert.equal(r.app, 'hello');
  assert.ok(r.s <= 90 + c.P.TICK_MS / 1000, `counted ${r.s}s`);
});

test("a family member's app is not counted; the owner's and the shelf's are", () => {
  const c = load();
  c.P.start();
  assert.equal(c.P.countedSlug('owner', 'hello'), 'hello');
  assert.equal(c.P.countedSlug('shared', 'hello'), 'hello');
  assert.equal(c.P.countedSlug('kid', 'hello'), null);
  c.P.at(c.P.countedSlug('kid', 'hello'));
  const before = c.posts.length;
  c.run(USAGE_FLUSH_SECONDS * 1000 * 2);
  assert.equal(c.posts.length - before, 0, 'no reports while in a member app');
});

// Nightly 2026-12-01: elapsed time came from Date.now(), so setting the system clock back made the
// stay negative and it was dropped. It now comes from the monotonic clock (performance.now()).
test('a system clock set back does not drop the stay', () => {
  const c = load();
  c.P.start(); c.P.at('hello');
  c.run(120_000);
  c.clockBack(HOUR_MS);
  c.run(60_000);
  c.P.at('');
  assert.deepEqual(c.time(), [{ k: 'time', app: 'hello', s: 180 }]);
});

// Nightly 2026-12-01: a stalled usage request held the Activity log closed. The usage block now gives up
// after USAGE_LOAD_MS and says so (web/activity-log.js no longer waits on it at all).
test('a stalled usage request ends as "could not load usage", it never hangs', async () => {
  const c = load();
  c.ctx.api = () => new Promise(() => {});   // never answers
  const p = c.ctx.usageViewHtml();
  assert.equal(c.timers.length, 1, 'a deadline is set');
  c.timers[0]();
  assert.match(await p, /无法加载使用记录 · Could not load usage/);
});

// Nightly 2026-12-02: on some devices performance.now() pauses while asleep, so the monotonic clock alone
// missed the sleep and the time around it was one stay. The wall clock is the second witness.
test('a sleep only the wall clock sees ends the stay at the last tick awake', () => {
  const c = load();
  c.P.start(); c.P.at('hello');
  c.run(60_000);
  c.clockBack(-8 * HOUR_MS);   // asleep 8 h: the wall clock jumped, the monotonic clock did not move
  c.run(c.P.TICK_MS);
  const [r] = c.time();
  assert.ok(r && r.app === 'hello' && r.s >= 60 && r.s <= 60 + c.P.TICK_MS / 1000, JSON.stringify(c.time()));
  c.run(USAGE_FLUSH_SECONDS * 1000);   // awake again: counting goes on from the wake
  assert.deepEqual(c.time().slice(1).map((b) => b.s), [USAGE_FLUSH_SECONDS]);
});

test('control: a sleep only the wall clock sees never counts more than the monotonic clock saw', () => {
  const c = load();
  c.P.start(); c.P.at('hello');
  c.run(90_000);
  c.sleep(1000); c.clockBack(-5 * HOUR_MS);   // 1 s awake, then asleep 5 h with the monotonic clock paused
  c.P.at('');   // the tap comes before any tick
  assert.deepEqual(c.time(), [{ k: 'time', app: 'hello', s: 91 }]);
});
