import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('unchecking the image include box refreshes Deep availability · 取消附图后刷新深度模型开关', () => {
  const src = fs.readFileSync(new URL('../web/elf-memory.js', import.meta.url), 'utf8');
  assert.match(src, /if \(!include\.checked\) \{ update\(\); return; \}/);
});
