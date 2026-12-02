// 睡眠间隔 · Nightly 2026-12-02: performance.now() can pause while the device sleeps, so the wall clock
// (Date.now()) is a second witness: a tick after a wall-clock gap is a late tick and ends the stay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SRC = fs.readFileSync(new URL('../web/usage.js', import.meta.url), 'utf8') + '\n;globalThis.PAUsage=PAUsage;';

test('a sleep only the wall clock sees ends the stay at the last tick', () => {
  const posts = [];
  let mono = 1000, wall = Date.UTC(2026, 11, 2, 1), tick = null;
  const ctx = {
    ROLE: 'owner', T: 'tok', UID: 'owner', API_BASE: '', window: { addEventListener: () => {} },
    document: { visibilityState: 'visible', addEventListener: () => {} },
    Date: { now: () => wall }, performance: { now: () => mono }, setInterval: (f) => { tick = f; return 1; },
    setTimeout: () => 1, clearTimeout: () => {}, esc: (x) => String(x),
    fetch: (_u, o) => { posts.push(JSON.parse(o.body)); return Promise.resolve(); }, frameSlug: () => '', frameUid: () => '',
  };
  vm.createContext(ctx); vm.runInContext(SRC, ctx);
  const P = ctx.PAUsage;
  P.start(); P.at('hello');
  for (let i = 0; i < 2; i++) { mono += P.TICK_MS; wall += P.TICK_MS; tick(); }
  wall += 8 * 3_600_000; mono += P.TICK_MS;   // slept 8 h: the monotonic clock only moved one tick
  tick();
  const s = posts.filter((b) => b.k === 'time').reduce((a, b) => a + b.s, 0);
  assert.ok(posts.some((b) => b.k === 'time'), 'the late tick ended the stay');
  assert.ok(s <= 90, `counted ${s}s`);
});
