// fix_max is for the whole night: a count shared across repos stops the later repo's fixes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixEach } from '../lib/nightly-review/fix-each.mjs';
import { nightlySetting } from '../lib/nightly-review/config.mjs';

const finding = (claim) => ({ file: 'web/home.css', line: 1, severity: 'medium', claim, evidence: 'e' });

test('fix_max counts the whole night, not each repo', async () => {
  const s = nightlySetting({ nightly_review: { enabled: true, fix_max: 2 } }, {});
  const count = { n: 0 }, calls = [];
  const run = () => fixEach([finding('a'), finding('b')], { date: 'd', s, deadline: Date.now() + 60000, now: Date.now, count,
    startFix: async (a) => { calls.push(a.request); return { state: 'failed', why: 'Checks failed', text: 'x' }; } });
  await run();
  const second = await run();
  assert.equal(calls.length, 2);
  assert.deepEqual(second.map((f) => f.reason), ['max', 'max']);
});
