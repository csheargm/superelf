import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';

test('title editor checks flushIndex result and stays open on failure', () => {
  const src = fs.readFileSync(path.join(ROOT, 'web/journal-design.inline.html'), 'utf8');
  assert.match(src, /const flushed=await c\.flushIndex\(\);\s*if\(!flushed\.ok\)/);
  assert.doesNotMatch(src, /await c\.flushIndex\(\);\s*\}finally\{ d\.close\(\); \}/);
});
