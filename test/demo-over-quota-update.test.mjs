// 超额访客不更新内置应用 · An over-quota returning visitor's built-in apps are not updated (nightly 2026-12-20).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('offerStarters checks the disk quota before updateVisitorApps can run', () => {
  const src = fs.readFileSync(new URL('../lib/demo-routes.mjs', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('function offerStarters'));
  const guard = body.indexOf('if (!disk(user).ok) return;');
  const update = body.indexOf('updateVisitorApps(');
  assert.ok(guard >= 0, 'offerStarters has its own disk guard');
  assert.ok(update > guard, 'the guard comes before updateVisitorApps');
});
