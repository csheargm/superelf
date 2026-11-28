// 跟上新版本 · A waiting core change brought up to date (docs/adr/0050). 2026-11-28: the skins change was made on
// v5.38.12, before web/shell-parts.json, and Try it on v5.39.0 drew nothing new. Throwaway checkout + local bare
// remote (never the live node): rebase clean and in conflict, the follow-up redo, Update, the old-shell test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { selfpubFixture, tgit } from './helpers-selfpub.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { skipIf } from './helpers-skip.mjs';
import { ensureCheckout, startBranch, changedPaths, treeHash, git, deniedPath, deniedWhy, collectChange } from '../lib/selfpub/checkout.mjs';
import { latestMain, rebaseChange, builtOnOldShell, staleness } from '../lib/selfpub/rebase.mjs';
import { runCoreChange, updateChange, CONFLICT_TEXT, REDONE_TEXT, CURRENT_TEXT, CORE_PROMPT, redoMessage } from '../lib/selfpub/lane.mjs';
import { getChange } from '../lib/selfpub/state.mjs';
const POSIX_ONLY = skipIf(process.platform === 'win32', 'posix-only', 'the core lane runs on Linux/macOS nodes (docs/adr/0044)');

const OWNER = { id: 'owner', role: 'owner' };
// main moves on: a commit pushed to the bare remote, as a release would.
function advance(fx, files) {
  tgit(fx.work, 'fetch', '-q', 'origin'); tgit(fx.work, 'checkout', '-q', '-B', 'main', 'origin/main');
  for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(fx.work, rel)), { recursive: true }); fs.writeFileSync(path.join(fx.work, rel), text); }
  tgit(fx.work, 'add', '-A'); tgit(fx.work, 'commit', '-qm', 'main moves'); tgit(fx.work, 'push', '-q', 'origin', 'main');
  return tgit(fx.work, 'rev-parse', 'HEAD').trim();
}
function openBranch(fx) {
  const dir = ensureCheckout({ root: fx.root, cloneUrl: fx.bare });
  startBranch(dir, 'abcd1234');
  return { dir, base: git(dir, ['rev-parse', 'origin/main']).trim() };
}

test('rebaseChange, clean: the edits move onto the new main, still uncommitted, nothing else changes', { skip: POSIX_ONLY }, () => {
  const fx = selfpubFixture();
  try {
    const { dir, base } = openBranch(fx);
    fs.writeFileSync(path.join(dir, 'web', 'home.css'), 'body{color:#222}\n'); fs.writeFileSync(path.join(dir, 'web', 'new.css'), 'p{}\n');
    const before = changedPaths(dir);
    const to = advance(fx, { 'docs/later.md': 'a release\n' });
    assert.equal(latestMain(dir), to, 'the lock-free look sees the new main');
    assert.equal(git(dir, ['rev-parse', 'origin/main']).trim(), base, 'and leaves origin/main (what the diffs use) alone');
    assert.equal(staleness(dir, { base }).behind, true);
    const r = rebaseChange(dir, { base });
    assert.deepEqual(r, { ok: true, base: to, moved: true });
    assert.equal(git(dir, ['rev-parse', 'HEAD']).trim(), to, 'HEAD on the new base');
    assert.deepEqual(changedPaths(dir), before, 'the same change, nothing committed');
    assert.equal(fs.readFileSync(path.join(dir, 'web', 'home.css'), 'utf8'), 'body{color:#222}\n');
    assert.ok(fs.existsSync(path.join(dir, 'docs', 'later.md')), 'main\'s new file is there');
    assert.deepEqual(rebaseChange(dir, { base: to }), { ok: true, base: to, moved: false }, 'already current: nothing to do');
  } finally { rmTemp(fx.d); }
});

test('rebaseChange, conflict: aborted, the tree back byte for byte on the old base, the files named', { skip: POSIX_ONLY }, () => {
  const fx = selfpubFixture();
  try {
    const { dir, base } = openBranch(fx);
    fs.writeFileSync(path.join(dir, 'web', 'home.css'), 'body{color:#222}\n'); fs.writeFileSync(path.join(dir, 'web', 'new.css'), 'p{}\n');
    const hash = treeHash(dir), status = git(dir, ['status', '--porcelain']);
    const to = advance(fx, { 'web/home.css': 'body{color:#999}\n' });
    const r = rebaseChange(dir, { base });
    assert.equal(r.ok, false); assert.equal(r.to, to); assert.deepEqual(r.conflicts, ['web/home.css']);
    assert.equal(git(dir, ['rev-parse', 'HEAD']).trim(), base, 'HEAD still on the old base');
    assert.equal(treeHash(dir), hash, 'every edit kept, exactly'); assert.equal(git(dir, ['status', '--porcelain']), status);
    assert.equal(git(dir, ['rev-parse', 'origin/main']).trim(), base, 'origin/main stays the base: the diff never shows main\'s new commits reverted');
    assert.match(git(dir, ['diff', 'origin/main', '--', 'web/home.css']), /-body\{color:#111\}/, 'the change is still against its own base');
    assert.ok(!fs.existsSync(path.join(dir, '.git', 'rebase-merge')) && !fs.existsSync(path.join(dir, '.git', 'rebase-apply')), 'no rebase left half done');
    assert.throws(() => rebaseChange(dir, { base: to }), { code: 'SNAPSHOT_CHANGED' }, 'a record whose base is not HEAD is refused, never guessed');
  } finally { rmTemp(fx.d); }
});

test('builtOnOldShell: no web/shell-parts.json, or a part added to the code list in lib/shellhtml.mjs', { skip: POSIX_ONLY }, () => {
  const fx = selfpubFixture();
  try {
    const { dir } = openBranch(fx);
    assert.equal(builtOnOldShell(dir), true, 'a copy without the data file');
    fs.writeFileSync(path.join(dir, 'web', 'shell-parts.json'), '[]\n');
    assert.equal(builtOnOldShell(dir), false);
    fs.mkdirSync(path.join(dir, 'lib')); fs.writeFileSync(path.join(dir, 'lib', 'shellhtml.mjs'), "export const SHELL_PARTS = [\n];\n");
    git(dir, ['add', '-A']); git(dir, ['-c', 'user.name=t', '-c', 'user.email=t@x', 'commit', '-qm', 'x']); git(dir, ['update-ref', 'refs/remotes/origin/main', 'HEAD']);
    fs.writeFileSync(path.join(dir, 'lib', 'shellhtml.mjs'), "export const SHELL_PARTS = [\n  ['/* PA_SKIN_JS */', 'skin.js'],\n];\n");
    assert.equal(builtOnOldShell(dir), true, 'the live skins change: a part in the code list');
  } finally { rmTemp(fx.d); }
});

test('deniedPath: web/theme-tokens.css (design tokens) is publishable; secret-ish names still refused, with the reason', { skip: POSIX_ONLY }, () => {
  assert.equal(deniedPath('web/theme-tokens.css'), false, 'the live skins change was refused for its file name');
  for (const p of ['lib/claude-token.mjs', 'web/token.js', 'web/sub/tokens.css', 'tokens.txt']) assert.match(deniedWhy(p), /token/, p);
  assert.match(deniedWhy('.github/workflows/ci.yml'), /CI/); assert.match(deniedWhy('package.json'), /CI/);
  const fx = selfpubFixture();
  try {
    const { dir } = openBranch(fx);
    fs.writeFileSync(path.join(dir, 'web', 'theme-tokens.css'), ':root{--a:#000}\n'); fs.writeFileSync(path.join(dir, 'web', 'gh-token.js'), 'x\n');
    const { files, refused } = collectChange(dir);
    assert.ok(files.some((f) => f.path === 'web/theme-tokens.css'));
    assert.deepEqual(refused.map((r) => r.file), ['web/gh-token.js']); assert.match(refused[0].why, /可能是密钥 · .*may hold a secret/, 'said in plain words, both languages');
  } finally { rmTemp(fx.d); }
});

test('CORE_PROMPT teaches: parts go in web/shell-parts.json, not lib/shellhtml.mjs; Try it shows only web/', () => {
  assert.match(CORE_PROMPT, /web\/shell-parts\.json/); assert.match(CORE_PROMPT, /Never add parts in lib\/shellhtml\.mjs/);
  assert.match(CORE_PROMPT, /Try it .*only web\//);
  const m = redoMessage('add skins', 'x'.repeat(3000), 'redo', 1);
  assert.match(m, /older superelf/); assert.match(m, /first 1 KB/); assert.ok(m.length < 2000, 'the old diff is capped');
});

// The lane, end to end on a throwaway checkout: a writer agent; render stubbed (the real one: the e2e).
const okRender = async () => ({ ok: true, shots: ['x.png'] });
const writer = (rel, text, seen = []) => async ({ cwd, message }) => { seen.push(message); fs.writeFileSync(path.join(cwd, rel), text);
  return { reply: 'changed ' + rel, toolCalls: [{ name: 'Write', input: { file_path: path.join(cwd, rel) } }] }; };
const change = (fx, runAgent, message = 'change') => runCoreChange({ user: OWNER, origin: { fromApp: false }, message, convo: 'c', root: fx.root, cloneUrl: fx.bare, runAgent, cfg: {}, render: okRender });

test('follow-up on a change behind main: rebased first (clean), its base record follows', { skip: POSIX_ONLY }, async () => {
  const fx = selfpubFixture();
  try {
    const a = await change(fx, writer('web/home.css', 'body{color:#222}\n'));
    const to = advance(fx, { 'docs/later.md': 'x\n' });
    const b = await change(fx, writer('web/extra.css', 'p{}\n'), 'a bit more');
    assert.equal(getChange(fx.root, b.id).base, to, 'the follow-up is on today\'s main');
    assert.deepEqual(b.changed.map((c) => c.path), ['web/extra.css', 'web/home.css'], 'both requests\' edits, nothing of main\'s');
    assert.equal(getChange(fx.root, a.id).state, 'superseded');
  } finally { rmTemp(fx.d); }
});

test('follow-up on a change that conflicts with main: redone on the current base from the old diff; a failed redo puts the old change back', { skip: POSIX_ONLY }, async () => {
  const fx = selfpubFixture();
  try {
    const a = await change(fx, writer('web/home.css', 'body{color:#222}\n'));
    const dir = path.join(fx.root, 'repo'), oldHash = treeHash(dir);
    const to = advance(fx, { 'web/home.css': 'body{color:#999}\n' });
    // A redo whose agent fails: the old change is open again, exactly.
    await assert.rejects(change(fx, async () => { throw Object.assign(new Error('agent down'), { code: 'AGENT_FAILED' }); }, 'redo'), { code: 'AGENT_FAILED' });
    assert.equal(git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).trim(), a.branch); assert.equal(treeHash(dir), oldHash);
    assert.equal(getChange(fx.root, a.id).state, 'ready');
    assert.equal(git(dir, ['rev-parse', 'origin/main']).trim(), getChange(fx.root, a.id).base, 'and its diff is against its own base again');
    assert.equal(treeHash(dir), getChange(fx.root, a.id).verifiedHash, 'still publishable as checked');
    const seen = [], b = await change(fx, writer('web/home.css', 'body{color:#999;margin:0}\n', seen), 'redo');
    assert.match(seen[0], /older superelf/); assert.match(seen[0], /-body\{color:#111\}\n\+body\{color:#222\}/, 'the agent gets the old diff');
    assert.ok(b.headline.startsWith(REDONE_TEXT), 'the reply says it was redone');
    assert.notEqual(b.branch, a.branch); assert.equal(getChange(fx.root, b.id).base, to);
    assert.equal(getChange(fx.root, a.id).state, 'superseded');
    assert.equal(git(dir, ['branch', '--list', a.branch]).trim(), '', 'the old branch is gone once the redo stands');
  } finally { rmTemp(fx.d); }
});

test('updateChange (the sheet\'s Update): clean → rebased and checked again; current → says so; conflict → the bilingual line, tree untouched', { skip: POSIX_ONLY }, async () => {
  const fx = selfpubFixture();
  try {
    const a = await change(fx, writer('web/extra.css', 'p{}\n'));
    let renders = 0; const render = async () => { renders++; return { ok: true, shots: ['y.png'] }; };
    assert.deepEqual(await updateChange({ root: fx.root, id: a.id, user: OWNER, render }), { updated: false, current: true, text: CURRENT_TEXT });
    const to = advance(fx, { 'docs/later.md': 'x\n' });
    const r = await updateChange({ root: fx.root, id: a.id, user: OWNER, render });
    assert.equal(r.updated, true); assert.equal(r.ready, true); assert.equal(renders, 1, 'the iPhone check ran again');
    const c = getChange(fx.root, a.id);
    assert.equal(c.base, to); assert.equal(c.verifiedHash, treeHash(path.join(fx.root, 'repo')), 'Publish will accept the updated bytes');
    await assert.rejects(updateChange({ root: fx.root, id: a.id, user: { id: 'kid', role: 'member' }, render }), { code: 'NOT_PENDING' }, 'only its owner');
    advance(fx, { 'web/extra.css': 'q{}\n' });
    const dir = path.join(fx.root, 'repo'), h = treeHash(dir);
    const k = await updateChange({ root: fx.root, id: a.id, user: OWNER, render });
    assert.equal(k.updated, false); assert.equal(k.text, CONFLICT_TEXT); assert.deepEqual(k.conflicts, ['web/extra.css']);
    assert.match(CONFLICT_TEXT, /重做 · .*redo/); assert.equal(treeHash(dir), h); assert.equal(getChange(fx.root, a.id).state, 'ready');
    assert.equal(treeHash(dir), getChange(fx.root, a.id).verifiedHash, 'still publishable as it was checked (no bogus "files changed")');
  } finally { rmTemp(fx.d); }
});
