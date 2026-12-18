// 请求放不下的发现不进合并发布 · A finding the combined fix request has no room for is left out of the combined change
// with its own reason, never published without being in the change's recorded request (nightly review 2026-12-18).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { together } from '../lib/nightly-review/fix-together.mjs';
import { fixPlan } from '../lib/nightly-review/prompt.mjs';
import { fixStatusWords, failedReason, NO_ROOM } from '../lib/nightly-review/fix-words.mjs';

const finding = (f, claim) => ({ file: `lib/${f}.mjs`, line: 1, severity: 'low', claim, reason: 'r' });
const ready = (n) => ({ n, state: 'ready', patch: `diff${n}`, base: 'b', log: [], tries: 1, testEdits: [] });
function night(findings) {
  const seen = { tried: 0, published: null };
  const ctx = { date: 'd', s: { publish_wait_min: 1 }, deadline: Date.now() + 60000, now: Date.now, work: '/w',
    tryFix: async () => { seen.tried++; return { state: 'ready', patch: 'p' }; },
    startFix: async (o) => { seen.published = o; return { state: 'ready', log: [] }; } };
  return { seen, ctx, out: findings.map((_, n) => ready(n)) };
}

test('two findings whose request holds only one: the second is left out, said why, and not in the published diffs', async () => {
  const findings = ['a', 'b'].map((f) => finding(f, 'x'.repeat(3000)));
  assert.equal(fixPlan(findings, 'd').count, 1, 'CONTROL: the request really has no room for the second');
  const { seen, ctx, out } = night(findings);
  await together(findings, out, ctx);
  assert.equal(seen.tried, 0, 'no put-together step ran for it');
  assert.equal(seen.published.patches.length, 1, 'only the recorded finding is published');
  assert.match(seen.published.request, /lib\/a\.mjs/); assert.doesNotMatch(seen.published.request, /lib\/b\.mjs/);
  assert.equal(out[1].state, 'failed'); assert.equal(out[1].reason, 'noRoom');
  assert.equal(failedReason(NO_ROOM), 'noRoom');
  assert.equal(failedReason('PATCH_STALE: main changed NO_ROOM.txt'), 'stale', 'only the reason line itself, never a file name inside another failure');
  assert.match(fixStatusWords(out[1]), /^没有自动修好：合并改动的修复请求放不下这一条.* · not fixed automatically: the combined fix request had no room for it/);
});

test('CONTROL: two short findings both fit, are put together and published as two diffs', async () => {
  const findings = ['a', 'b'].map((f) => finding(f, 'short'));
  const { seen, ctx, out } = night(findings);
  await together(findings, out, ctx);
  assert.equal(seen.tried, 1); assert.equal(seen.published.patches.length, 2);
  assert.match(seen.published.request, /lib\/b\.mjs/); assert.notEqual(out[1].reason, 'noRoom');
});
