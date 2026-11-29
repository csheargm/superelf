// 中途重启之后 · After a restart mid-Update, on the real routes (GPT review of the 2026-11-29 nightly fixes): a rebase
// left in progress (HEAD detached) never strands the change. The sheet's preview puts the tree back on the branch, so
// it can offer Update; Discard ends the rebase, so the next change can start; and a Try it asked for one verified tree
// never gets a link for another (an Update in another tab gave the change a new one). Throwaway checkout, fake GitHub.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { selfpubFixture, advanceMain } from './helpers-selfpub.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { startFakeGitHub, FAKE_TOKEN } from './helpers-fake-github.mjs';
import { runCoreChange } from '../lib/selfpub/lane.mjs';
import { handleSelfpubRoute } from '../lib/selfpub/routes.mjs';
import { getChange } from '../lib/selfpub/state.mjs';
import { git, treeHash, snapshotCommit } from '../lib/selfpub/checkout.mjs';
import { rescueRef, rebaseChange } from '../lib/selfpub/rebase.mjs';
import { forgetTries } from '../lib/selfpub/try.mjs';
import { skipIf } from './helpers-skip.mjs';
const POSIX_ONLY = skipIf(process.platform === 'win32', 'posix-only', 'the core lane runs on Linux/macOS nodes (docs/adr/0044)');

const OWNER = { id: 'owner', role: 'owner' };
const agent = (rel, text) => async ({ cwd }) => { fs.writeFileSync(path.join(cwd, rel), text); return { reply: 'ok', toolCalls: [{ name: 'Edit', input: { file_path: path.join(cwd, rel) } }] }; };
const okRender = async () => ({ ok: true, shots: ['x.png'] });
const change = (fx, write) => runCoreChange({ user: OWNER, origin: { fromApp: false }, message: '改 superelf：x', convo: 'c1', root: fx.root, cloneUrl: fx.bare, runAgent: write, render: okRender, cfg: {} });
function routes(fx, gh) {
  const cfg = { selfpub_root: fx.root, github_publish_token: FAKE_TOKEN, github_api_url: gh.url, publish_repo: 'csheargm/superelf', publish_remote_url: fx.bare, privacy_terms_root: fx.terms };
  return async (method, p, body = {}) => { let out; await handleSelfpubRoute({ method }, {}, p, { user: OWNER, cfg, root: fx.terms, readBody: async () => body, audit: () => {}, render: okRender,
    send: (res, code, type, b) => { out = { code, body: JSON.parse(b) }; } }); return out; };
}
const repo = (fx) => path.join(fx.root, 'repo');
const branchOf = (dir) => git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
const rebasing = (dir) => fs.existsSync(path.join(dir, '.git', 'rebase-merge'));
// What a kill during Update's replay leaves: the rescue ref, a rebase stopped on a conflict, HEAD detached.
function killedMidRebase(fx, id) {
  const dir = repo(fx), c = getChange(fx.root, id), to = advanceMain(fx, { 'web/home.css': 'body{color:#999}\n' });
  git(dir, ['fetch', '-q', 'origin', '+refs/heads/main:refs/selfpub/latest']);
  git(dir, ['update-ref', rescueRef(c), snapshotCommit(dir)]);
  assert.throws(() => git(dir, ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'rebase', '-q', '--onto', to, c.base]));
  assert.equal(branchOf(dir), 'HEAD'); assert.ok(rebasing(dir));
}

beforeEach(() => forgetTries());

test('a restart mid-rebase: the sheet\'s preview puts the change back on its branch, unchanged, and offers Update', { skip: POSIX_ONLY }, async () => {
  const fx = selfpubFixture({ web: true }); const gh = await startFakeGitHub();
  try {
    const r = await change(fx, agent('web/home.css', 'body{color:#222}\n')), dir = repo(fx), h = treeHash(dir);
    killedMidRebase(fx, r.id);
    const pv = await routes(fx, gh)('POST', `/api/selfpub/${r.id}/preview`);
    assert.equal(pv.code, 200, JSON.stringify(pv.body));
    assert.equal(pv.body.preview.stale.behind, true, 'the sheet offers Update');
    assert.equal(branchOf(dir), r.branch); assert.equal(treeHash(dir), h, 'every edit kept'); assert.ok(!rebasing(dir));
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('a restart after a clean rebase but before the record was saved: the preview puts it back, and offers Update', { skip: POSIX_ONLY }, async () => {
  const fx = selfpubFixture({ web: true }); const gh = await startFakeGitHub();
  try {
    const r = await change(fx, agent('web/home.css', 'body{color:#222}\n')), dir = repo(fx), h = treeHash(dir);
    advanceMain(fx, { 'docs/later.md': 'x\n' });
    assert.equal(rebaseChange(dir, getChange(fx.root, r.id)).moved, true);   // ...and the process dies here: no record written
    const pv = await routes(fx, gh)('POST', `/api/selfpub/${r.id}/preview`);
    assert.equal(pv.code, 200, JSON.stringify(pv.body)); assert.equal(pv.body.preview.stale.behind, true);
    assert.equal(treeHash(dir), h, 'the tree its checks saw'); assert.equal(git(dir, ['for-each-ref', rescueRef(r)]).trim(), '');
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('a restart mid-rebase, then Discard: the rebase ends, the branch goes, and the next change starts', { skip: POSIX_ONLY }, async () => {
  const fx = selfpubFixture({ web: true }); const gh = await startFakeGitHub();
  try {
    const r = await change(fx, agent('web/home.css', 'body{color:#222}\n')), dir = repo(fx);
    killedMidRebase(fx, r.id);
    assert.equal((await routes(fx, gh)('POST', `/api/selfpub/${r.id}/discard`)).code, 200);
    assert.ok(!rebasing(dir), 'no rebase left'); assert.equal(git(dir, ['branch', '--list', r.branch]).trim(), '', 'the discarded branch is gone');
    const next = await change(fx, agent('web/extra.css', 'p{}\n'));
    assert.ok(next.id, next.headline);
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('Try it names the verified tree it is for: another tree is refused, never a link for it', { skip: POSIX_ONLY }, async () => {
  const fx = selfpubFixture({ web: true }); const gh = await startFakeGitHub();
  try {
    const r = await change(fx, agent('web/home.css', 'body{color:#222}\n')), call = routes(fx, gh);
    const stale = await call('POST', `/api/selfpub/${r.id}/try`, { tree: 'a-tree-from-before-an-update' });
    assert.equal(stale.code, 409); assert.equal(stale.body.code, 'SNAPSHOT_CHANGED'); assert.equal(stale.body.url, undefined);
    assert.equal((await call('POST', `/api/selfpub/${r.id}/try`, { tree: getChange(fx.root, r.id).verifiedHash })).code, 200);
  } finally { await gh.close(); rmTemp(fx.d); }
});
