// 同版本号不同文本的冲突可与重试安置 · a conflict of two texts sharing one version id settles against a retry
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync(new URL('../web/ink-merge.js', import.meta.url), 'utf8');
const ctx = vm.createContext({ Date, Math, JSON });
vm.runInContext(src + '\nthis.imMergePageCopy=imMergePageCopy;', ctx);
const merge = (a, b) => ctx.imMergePageCopy(a, b, { copyText: true });

test('same hv, different text: a retry of the loser is not a new conflict', () => {
  const A = { pageHtml: '<p>aaa</p>', hv: 'v1', hh: [] };
  const B = { pageHtml: '<p>bbb</p>', hv: 'v1', hh: [] };
  const first = merge(A, B);
  assert.ok(first.lost, 'the first merge reports a lost copy');
  const kept = first.page;
  const retry = first.lost.pageHtml === A.pageHtml ? A : B;
  assert.equal(merge(kept, retry).lost, null, 'retry (kept first)');
  assert.equal(merge(retry, kept).lost, null, 'retry (retry first)');
  assert.equal(merge(kept, retry).page.pageHtml, kept.pageHtml);
});
