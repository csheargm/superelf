// 同一版本号、不同文字的冲突 · A conflict of two texts under ONE version id settles against a retry (web/ink-merge.js imMergeText).
// Nightly review 2026-12-19: the page that stayed marked the lost copy by its version only, which is the page's own
// version too, so the mark said nothing; the loser sent again (a retried save whose answer never arrived) was a NEW
// conflict every time, and a Conflict copy the user had deleted came back.
// INVARIANTS: a re-send of exactly the lost text is older than the page in both merge orders (no `lost`, the page's text
// and version stay); a DIFFERENT text under the same version is still a conflict and is answered as `lost` (never dropped).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { imMergePageCopy } from '../lib/page-store.mjs';

const pg = (pageHtml, hv, hh = []) => ({ id: 'p0', created: 1, updated: 1, strokes: [], images: [], pageHtml, hv, hh });
const merge = (a, b) => imMergePageCopy(a, b, { copyText: true });
const A = pg('<p>aaa</p>', 'v1'), B = pg('<p>bbb</p>', 'v1'), C = pg('<p>ccc</p>', 'v1');

for (const [name, cur, mine] of [['node holds A, B arrives', A, B], ['node holds B, A arrives', B, A]]) {
  test(`one version, two texts (${name}): the loser sent again is not a new conflict`, () => {
    const first = merge(cur, mine);
    assert.ok(first.lost, 'CONTROL: the first meeting is a conflict, one text goes to a copy');
    const kept = first.page, retry = first.lost.pageHtml === A.pageHtml ? A : B;
    assert.notEqual(kept.pageHtml, retry.pageHtml, 'CONTROL: the retry carries the text that did not stay');
    for (const [x, y] of [[kept, retry], [retry, kept]]) {
      const again = merge(x, y);
      assert.equal(again.lost, null, 'the retry is older than the page');
      assert.equal(again.page.pageHtml, kept.pageHtml); assert.equal(again.page.hv, kept.hv);
      assert.equal(merge(again.page, retry).lost, null, 'and stays older after that merge');
    }
  });
}

test('one version, a THIRD text: still a conflict, its text is answered as lost (never dropped as a retry)', () => {
  const kept = merge(A, B).page;
  for (const [x, y] of [[kept, C], [C, kept]]) {
    const r = merge(x, y);
    assert.ok(r.lost, 'a text the page never settled is a new conflict');
    assert.deepEqual([r.page.pageHtml, r.lost.pageHtml].sort(), [kept.pageHtml, C.pageHtml].sort(), 'both texts are kept: one on the page, one for a copy');
  }
});
