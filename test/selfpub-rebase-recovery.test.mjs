// 跟上新版本，中途出错 · A waiting core change whose update or follow-up is cut short (docs/adr/0050, R13 + GPT
// review of fix/selfpub-stale-base). The record must always agree with the tree: a throw in the checks, a restart
// before the record was saved, a failed follow-up turn, GitHub unreachable, a new .gitignore hiding a pending file,
// a follow-up that undoes everything, a redo that fails its checks. Throwaway checkout + local bare remote.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { selfpubFixture, advanceMain as advance } from './helpers-selfpub.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { skipIf } from './helpers-skip.mjs';
import { treeHash, git, changedPaths, snapshotCommit } from '../lib/selfpub/checkout.mjs';
import { rebaseChange, rescueRef, checkedOutBranch } from '../lib/selfpub/rebase.mjs';
import { runCoreChange, updateChange, CURRENT_TEXT } from '../lib/selfpub/lane.mjs';
import { getChange } from '../lib/selfpub/state.mjs';
const POSIX_ONLY = skipIf(process.platform === 'win32', 'posix-only', 'the core lane runs on Linux/macOS nodes (docs/adr/0044)');

const OWNER = { id: 'owner', role: 'owner' };
const okRender = async () => ({ ok: true, shots: ['x.png'] });
const writer = (rel, text) => async ({ cwd }) => { fs.writeFileSync(path.join(cwd, rel), text);
  return { reply: 'changed ' + rel, toolCalls: [{ name: 'Write', input: { file_path: path.join(cwd, rel) } }] }; };
const change = (fx, runAgent, message = 'change', render = okRender) => runCoreChange({ user: OWNER, origin: { fromApp: false }, message, convo: 'c', root: fx.root, cloneUrl: fx.bare, runAgent, cfg: {}, render });
const repo = (fx) => path.join(fx.root, 'repo');
const head = (dir) => git(dir, ['rev-parse', 'HEAD']).trim();
const agrees = (fx, id) => { const c = getChange(fx.root, id), dir = repo(fx);
  assert.equal(head(dir), c.base, 'HEAD is the record\'s base'); assert.equal(git(dir, ['rev-parse', 'origin/main']).trim(), c.base, 'and so is origin/main'); };

test('Update cut short during its checks: the record already has the new base; the next Update checks again', { skip: POSIX_ONLY }, async () => {
  const fx = selfpubFixture();
  try {
    const a = await change(fx, writer('web/extra.css', 'p{}\n'));
    const to = advance(fx, { 'docs/later.md': 'x\n' });
    // The render is minutes long: what a restart during it would leave on disk is the record as it is NOW.
    let mid = null;
    const dying = async () => { mid = getChange(fx.root, a.id); agrees(fx, a.id); return { ok: false, shots: [] }; };
    assert.equal((await updateChange({ root: fx.root, id: a.id, user: OWNER, render: dying })).ready, false);
    assert.equal(mid.base, to); assert.equal(mid.state, 'unverified', 'its old checks were of another base'); assert.equal(mid.verifiedHash, '');
    const r = await updateChange({ root: fx.root, id: a.id, user: OWNER, render: okRender });
    assert.equal(r.updated, true, 'checked again, never "already current" with stale checks'); assert.notEqual(r.text, CURRENT_TEXT);
    const c = getChange(fx.root, a.id);
    assert.equal(c.state, 'ready'); assert.equal(c.verifiedHash, treeHash(repo(fx)), 'publishable as checked');
    const b = await change(fx, writer('web/more.css', 'a{}\n'), 'a bit more');
    assert.ok(b.id, 'a follow-up works too'); assert.equal(getChange(fx.root, b.id).base, to);
  } finally { rmTemp(fx.d); }
});

test('a restart after the rebase but before the record was saved: the next Update puts the tree back from the rescue ref and updates', { skip: POSIX_ONLY }, async () => {
  const fx = selfpubFixture();
  try {
    const a = await change(fx, writer('web/extra.css', 'p{}\n'));
    const to = advance(fx, { 'docs/later.md': 'x\n' }), dir = repo(fx);
    assert.equal(rebaseChange(dir, getChange(fx.root, a.id)).moved, true);   // ...and the process dies here: no record written
    assert.equal(getChange(fx.root, a.id).base !== head(dir), true, 'the stranded state the review found');
    const r = await updateChange({ root: fx.root, id: a.id, user: OWNER, render: okRender });
    assert.equal(r.updated, true); assert.equal(getChange(fx.root, a.id).base, to); agrees(fx, a.id);
    assert.equal(git(dir, ['for-each-ref', rescueRef(a)]).trim(), '', 'no rescue ref left');
    assert.deepEqual(changedPaths(dir).map((c) => c.path), ['web/extra.css']);
  } finally { rmTemp(fx.d); }
});

test('a follow-up that rebases cleanly, then its turn throws: record and tree agree, unverified, and Update checks again', { skip: POSIX_ONLY }, async () => {
  const fx = selfpubFixture();
  try {
    const a = await change(fx, writer('web/home.css', 'body{color:#222}\n'));
    const to = advance(fx, { 'docs/later.md': 'x\n' });
    await assert.rejects(change(fx, async () => { throw Object.assign(new Error('timeout'), { code: 'AGENT_FAILED' }); }, 'more'), { code: 'AGENT_FAILED' });
    const c = getChange(fx.root, a.id);
    assert.equal(c.base, to); assert.equal(c.state, 'unverified', 'never "ready" on checks of the old base'); agrees(fx, a.id);
    assert.equal(fs.readFileSync(path.join(repo(fx), 'web', 'home.css'), 'utf8'), 'body{color:#222}\n', 'the earlier edit kept');
    const r = await updateChange({ root: fx.root, id: a.id, user: OWNER, render: okRender });
    assert.equal(r.updated, true); assert.equal(getChange(fx.root, a.id).state, 'ready');
  } finally { rmTemp(fx.d); }
});

test('a follow-up with GitHub unreachable works on its own base, as before', { skip: POSIX_ONLY }, async () => {
  const fx = selfpubFixture();
  try {
    const a = await change(fx, writer('web/home.css', 'body{color:#222}\n'));
    fs.renameSync(fx.bare, fx.bare + '.gone');
    const b = await change(fx, writer('web/extra.css', 'p{}\n'), 'a bit more');
    assert.ok(b.id, 'no GIT_FAILED'); assert.equal(getChange(fx.root, b.id).base, getChange(fx.root, a.id).base, 'on its own base');
    assert.equal(getChange(fx.root, a.id).state, 'superseded');
  } finally { rmTemp(fx.d); }
});

test('rebaseChange: a pending file the new main ignores is not dropped silently: not updated, the file named, the tree back', { skip: POSIX_ONLY }, async () => {
  const fx = selfpubFixture();
  try {
    const a = await change(fx, writer('web/new.css', 'p{}\n')), dir = repo(fx), h = treeHash(dir);
    advance(fx, { '.gitignore': 'web/new.css\n' });
    const r = rebaseChange(dir, getChange(fx.root, a.id));
    assert.equal(r.ok, false); assert.deepEqual(r.conflicts, ['web/new.css']);
    assert.equal(treeHash(dir), h, 'every edit kept, on the old base'); agrees(fx, a.id);
    assert.equal(git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).trim(), a.branch, 'on the branch, never detached');
  } finally { rmTemp(fx.d); }
});

test('a follow-up whose turn undoes every edit: the earlier change is put back, still open', { skip: POSIX_ONLY }, async () => {
  const fx = selfpubFixture();
  try {
    const a = await change(fx, writer('web/home.css', 'body{color:#222}\n')), dir = repo(fx), h = treeHash(dir);
    const b = await change(fx, writer('web/home.css', 'body{color:#111}\n'), 'undo that');
    assert.equal(b.id, null);
    assert.equal(git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).trim(), a.branch); assert.equal(treeHash(dir), h);
    assert.equal(getChange(fx.root, a.id).state, 'ready', 'never a pending record with no branch');
  } finally { rmTemp(fx.d); }
});

test('a redo that fails its checks keeps the old branch (the one copy of the original)', { skip: POSIX_ONLY }, async () => {
  const fx = selfpubFixture();
  try {
    const a = await change(fx, writer('web/home.css', 'body{color:#222}\n')), dir = repo(fx);
    advance(fx, { 'web/home.css': 'body{color:#999}\n' });
    const b = await change(fx, writer('web/home.css', 'body{color:#999;margin:0}\n'), 'redo', async () => ({ ok: false, shots: [] }));
    assert.ok(b.id); assert.equal(b.ready, false);
    assert.notEqual(git(dir, ['branch', '--list', a.branch]).trim(), '', 'the old branch is kept');
    assert.match(git(dir, ['show', `${a.branch}:web/home.css`]), /#222/, 'with the original edit in its snapshot');
  } finally { rmTemp(fx.d); }
});

// Nightly review 2026-11-29: the two restart windows inside rebaseChange itself.
const killedMidRebase = (dir, c, to) => {   // what a kill during the replay leaves: a rebase stopped on a conflict, HEAD detached
  git(dir, ['update-ref', rescueRef(c), snapshotCommit(dir)]);
  assert.throws(() => git(dir, ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'rebase', '-q', '--onto', to, c.base]));
};

test('a restart mid-rebase (HEAD detached, rebase stopped): Update reaches recovery, the tree goes back, the conflict is named', { skip: POSIX_ONLY }, async () => {
  const fx = selfpubFixture();
  try {
    const a = await change(fx, writer('web/home.css', 'body{color:#222}\n')), dir = repo(fx), h = treeHash(dir);
    const to = advance(fx, { 'web/home.css': 'body{color:#999}\n' });
    git(dir, ['fetch', '-q', 'origin', `+refs/heads/main:refs/selfpub/latest`]);
    killedMidRebase(dir, getChange(fx.root, a.id), to);
    assert.equal(git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).trim(), 'HEAD', 'the stranded state the review found');
    const r = await updateChange({ root: fx.root, id: a.id, user: OWNER, render: okRender });
    assert.equal(r.updated, false); assert.deepEqual(r.conflicts, ['web/home.css']);
    assert.equal(git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).trim(), a.branch, 'back on the branch');
    assert.equal(treeHash(dir), h, 'every edit kept'); agrees(fx, a.id);
    assert.ok(!fs.existsSync(path.join(dir, '.git', 'rebase-merge')), 'no rebase left half done');
  } finally { rmTemp(fx.d); }
});

test('a restart after the snapshot commit but before its rescue ref: Update undoes the snapshot and updates', { skip: POSIX_ONLY }, async () => {
  const fx = selfpubFixture();
  try {
    const a = await change(fx, writer('web/extra.css', 'p{}\n')), dir = repo(fx);
    const to = advance(fx, { 'docs/later.md': 'x\n' });
    snapshotCommit(dir);   // ...and the process dies here: HEAD on the snapshot, no rescue ref
    assert.notEqual(head(dir), getChange(fx.root, a.id).base);
    const r = await updateChange({ root: fx.root, id: a.id, user: OWNER, render: okRender });
    assert.equal(r.updated, true); assert.equal(getChange(fx.root, a.id).base, to); agrees(fx, a.id);
    assert.deepEqual(changedPaths(dir).map((c) => c.path), ['web/extra.css'], 'the edit kept, uncommitted');
  } finally { rmTemp(fx.d); }
});

test('checkedOutBranch: an attached HEAD wins over a rebase folder left behind (never another branch named by it)', { skip: POSIX_ONLY }, async () => {
  const fx = selfpubFixture();
  try {
    const a = await change(fx, writer('web/extra.css', 'p{}\n')), dir = repo(fx), r = path.join(dir, '.git', 'rebase-merge');
    fs.mkdirSync(r); fs.writeFileSync(path.join(r, 'head-name'), 'refs/heads/self/other\n');   // a failed abort's leftover: HEAD is back on a branch
    assert.equal(checkedOutBranch(dir), a.branch);
  } finally { rmTemp(fx.d); }
});
