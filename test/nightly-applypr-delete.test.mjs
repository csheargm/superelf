// 假 GitHub 的合并也要删文件 · The nightly auto-fix suites' stand-in for a GitHub merge (test/helpers-nightly-autofix.mjs
// applyPr) gives main exactly the PR's tree: a file the published change deletes (a tree entry with sha null, as
// lib/publish/github.mjs sends it) goes from main too. It was skipped, so main kept the file (nightly review 2026-12-18).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyPr, POSIX_ONLY } from './helpers-nightly-autofix.mjs';
import { selfpubFixture, tgit } from './helpers-selfpub.mjs';
import { startFakeGitHub } from './helpers-fake-github.mjs';
import { rmTemp } from './helpers-tmp.mjs';

test('applyPr: a PR that changes one file and deletes another leaves main with exactly that', { skip: POSIX_ONLY }, async () => {
  const fx = selfpubFixture(), gh = await startFakeGitHub();
  try {
    const ls = () => tgit(fx.bare, 'ls-tree', '-r', '--name-only', 'main').trim().split('\n');
    assert.ok(ls().includes('test/public-privacy.test.mjs') && ls().includes('web/home.css'), 'CONTROL: both files are on main before');
    gh.st.blobs.set('b1', Buffer.from('body{color:#222}\n'));
    gh.st.trees.set('t1', { base_tree: 'basetree', tree: [{ path: 'web/home.css', mode: '100644', type: 'blob', sha: 'b1' }, { path: 'test/public-privacy.test.mjs', mode: '100644', type: 'blob', sha: null }] });
    gh.st.commits.set('c1', { tree: { sha: 't1' }, parents: [] });
    applyPr(fx, gh, { headSha: 'c1', mergeTitle: 'Merge: x' });
    assert.ok(!ls().includes('test/public-privacy.test.mjs'), 'the deleted file is gone from main');
    assert.equal(tgit(fx.bare, 'show', 'main:web/home.css'), 'body{color:#222}\n', 'CONTROL: the changed file is written');
  } finally { await gh.close(); rmTemp(fx.d); }
});
