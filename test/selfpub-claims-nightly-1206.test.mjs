// Nightly review 2026-12-06: a later command reference was read as an edit, and an intro phrase hid a listed file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claimedNotChanged } from '../lib/selfpub/claims.mjs';

const ch = (...p) => p.map((x) => ({ path: x, kind: 'write' }));

test('claims: a command after "and ran" is no edit claim even when a change verb came earlier', () => {
  assert.deepEqual(claimedNotChanged('I updated test/a.test.mjs and ran scripts/check.sh', ch('test/a.test.mjs')), []);
  assert.deepEqual(claimedNotChanged('I updated test/a.test.mjs and scripts/check.sh', ch('test/a.test.mjs')), ['scripts/check.sh']);
});

test('claims: an intro "based on the review both" does not hide the first file of a passive change list', () => {
  assert.deepEqual(claimedNotChanged('Based on the review both lib/x.mjs and test/a.test.mjs were updated', ch('test/a.test.mjs')), ['lib/x.mjs']);
});
