import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { offlineSettings } from '../lib/offline.mjs';

test('update timers above the browser timer limit are refused', () => {
  for (const k of ['update_poll_ms', 'update_ready_ms', 'update_commit_ms']) {
    assert.throws(() => offlineSettings({ [k]: 2147483648 }), new RegExp(k));
    assert.equal(offlineSettings({ [k]: 2147483647 })[k], 2147483647);
  }
});

test('the client ignores a timer value above the limit', () => {
  const src = fs.readFileSync(new URL('../web/cache-first.js', import.meta.url), 'utf8');
  assert.match(src, /const cfMs=\(v\)=>Number\.isInteger\(v\)&&v>=0&&v<=2147483647/);
});
