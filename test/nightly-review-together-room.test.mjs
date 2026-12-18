// 请求放不下的发现不进合并发布 · A finding the combined request has no room for is left out, not published unrecorded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { together } from '../lib/nightly-review/fix-together.mjs';

test('a finding that does not fit the fix request is left out of the combined publish', async () => {
  const big = 'x'.repeat(3000);
  const findings = ['a', 'b'].map((f) => ({ file: `lib/${f}.mjs`, line: 1, severity: 'low', claim: big, reason: 'r' }));
  const out = findings.map((_, n) => ({ n, state: 'ready', patch: `diff${n}`, base: 'b', log: [], tries: 1, testEdits: [] }));
  let published = null;
  const ctx = { date: 'd', s: { publish_wait_min: 1 }, deadline: Date.now() + 60000, now: Date.now, work: '/w',
    tryFix: async () => ({ state: 'ready', patch: 'p' }),
    startFix: async (o) => { published = o; return { state: 'ready', log: [] }; } };
  await together(findings, out, ctx);
  assert.equal(published.patches.length, 1);
  assert.equal(out[1].state, 'failed');
});
