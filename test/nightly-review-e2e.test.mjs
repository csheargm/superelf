// Nightly review on a throwaway node (docs/adr/0046, amended 2026-11-29; R6): the real web.mjs, two throwaway
// "remotes" (a local superelf fixture and a findings-only repo), a FAKE codex that keeps the real CLI's read-only rule
// (no `--sandbox read-only` = it refuses), a FAKE claude that keeps the real CLI's permission model (its first fix
// fails the server's checks, the redo passes), and a FAKE GitHub with CI. Run now from the owner's Jobs: findings
// verified; last night's leftover fix (change + the chat the old flow saved) cleaned up; the fix retried, then
// published BY THE JOB (no Try it, no tap) and released; no conversation created; the findings-only remote
// untouched; an owner's own change still gets TRY_FIRST; a member cannot run it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freePort, mkWebRoot, startWeb, stopWeb, waitReady, api, OWNER_TOKEN } from './helpers-web.mjs';
import { writeFakeCli } from './helpers-platform.mjs';
import { FAKE_PERMS_SRC } from './helpers-fake-claude-perms.mjs';
import { selfpubFixture, tgit, advanceMain } from './helpers-selfpub.mjs';
import { startFakeGitHub, FAKE_TOKEN } from './helpers-fake-github.mjs';
import { runCoreChange } from '../lib/selfpub/lane.mjs';
import { getChange, putChange, loadState, NIGHTLY_ORIGIN } from '../lib/selfpub/state.mjs';
import { localDateStr } from '../lib/schedule.mjs';
import { FIX_WORK_DIR } from '../lib/nightly-review/wire.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { skipIf } from './helpers-skip.mjs';
const POSIX_ONLY = skipIf(process.platform === 'win32', 'posix-only', 'the core lane and its fake CLIs are POSIX (docs/adr/0044)');

const KID = 'kid-token-nightly-abcdef';
const FAKE_CODEX = `#!/usr/bin/env node
const fs = process.getBuiltinModule('node:fs');
const a = process.argv.slice(2), i = a.indexOf('--sandbox');
if (a[0] !== 'exec' || i < 0 || a[i + 1] !== 'read-only') { process.stderr.write('fake codex: refusing, sandbox is not read-only'); process.exit(2); }
let s = ''; process.stdin.on('data', (d) => s += d).on('end', () => {
  const path = process.getBuiltinModule('node:path');   // the log sits beside fakebin/: codex gets a scrubbed env, so no env var can carry its path
  fs.appendFileSync(path.join(path.dirname(process.argv[1]), '..', 'codex.log'), JSON.stringify({ cwd: process.cwd(), argv: a, secret: process.env.NIGHTLY_FAKE_SECRET || null, home: !!process.env.HOME }) + '\\n');
  const out = a[a.indexOf('-o') + 1];
  const finding = /Repository: superelf/.test(s) ? [{ file: 'web/home.css', line: 1, severity: 'medium', claim: 'body colour is hard-coded', evidence: 'body{color:#111}' }]
    : [{ file: 'a.mjs', line: 1, severity: 'low', claim: 'a is a magic number', evidence: 'export const a = 1' }];
  fs.writeFileSync(out, JSON.stringify(finding));
});
`;
const FAKE_CLAUDE = `#!/usr/bin/env node
${FAKE_PERMS_SRC}
let s = ''; process.stdin.on('data', (d) => s += d).on('end', () => {
  const path = process.getBuiltinModule('node:path');
  const argv = process.argv.slice(2), sys = argv.join(' '), p = perms(argv), tools = [];
  let say;
  if (/git checkout of superelf/.test(sys)) {   // the first try trips the trusted test; the redo (its failure fed back) passes
    const f = 'web/notes.md', redo = /attempt 2\\. The server's checks on this change failed/.test(s);
    tools.push({ type: 'tool_use', name: 'Edit', input: { file_path: path.join(process.cwd(), f) } });
    say = p.write(f, redo ? 'ink colour noted\\n' : 'BOOM\\n') ? 'I changed web/notes.md.' : 'I could not write web/notes.md.';
  } else if (/Another reviewer claims/.test(s)) {
    if (!argv.includes('--setting-sources=')) say = 'UNSAFE: repo settings would load';
    else say = p.read(/web\\/home\\.css/.test(s) ? 'web/home.css' : 'a.mjs') !== null ? 'CONFIRMED\\nthe line is there' : 'REJECTED\\nno such file';
  } else say = 'ok';
  process.stdout.write(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sid-n' }) + '\\n');
  process.stdout.write(JSON.stringify({ type: 'assistant', message: { content: [...tools, { type: 'text', text: say }] } }) + '\\n');
  p.text(say);
  process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', result: say, session_id: 'sid-n' }) + '\\n');
});
`;

const GUARD = "import { test } from 'node:test';\nimport fs from 'node:fs';\ntest('ok', () => { for (const f of ['web/home.css', 'web/notes.md']) if (fs.existsSync(f) && fs.readFileSync(f, 'utf8').includes('BOOM')) throw new Error('boom'); });\n";
const OWNER = { id: 'owner', role: 'owner' };
const LEFT_CONVO = 'aaaa0000bbbb1111', DECOY = 'cccc2222dddd3333';
const writeNotes = (text) => async ({ cwd }) => { fs.writeFileSync(path.join(cwd, 'web', 'notes.md'), text); return { reply: 'I changed web/notes.md.', toolCalls: [{ name: 'Edit', input: { file_path: path.join(cwd, 'web', 'notes.md') } }] }; };

let port, root, web, fx, gh, hgBare, hgRefs, log, nrDir, leftover, tip;
before(async () => {
  fx = selfpubFixture({ web: true });
  const first = tgit(fx.bare, 'rev-parse', 'main').trim();
  tip = advanceMain(fx, { 'test/public-privacy.test.mjs': GUARD });   // the night's new commit to review
  gh = await startFakeGitHub({ onMerge: (pr) => fx.doMerge(pr) });
  gh.st.commits.set(tgit(fx.bare, 'rev-parse', 'main').trim(), { tree: { sha: 'basetree' }, parents: [] });
  const hw = path.join(fx.d, 'hg-work'); fs.mkdirSync(hw); tgit(hw, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(hw, 'a.mjs'), 'export const a = 1;\n'); tgit(hw, 'add', '.'); tgit(hw, 'commit', '-qm', 'hg first');
  hgBare = path.join(fx.d, 'hg.git'); tgit(fx.d, 'clone', '-q', '--bare', hw, hgBare);
  hgRefs = tgit(hgBare, 'for-each-ref').trim();
  port = await freePort();
  nrDir = path.join(fx.d, 'nightly');
  root = mkWebRoot({ port, extraConfig: { task_timeout_minutes: 1, selfpub_root: fx.root, selfpub_clone_url: fx.bare,
    github_publish_token: FAKE_TOKEN, github_api_url: gh.url, publish_repo: 'csheargm/superelf', publish_remote_url: fx.bare, publish_poll_ms: 5, publish_max_polls: 3, publish_terms_root: fx.terms,
    nightly_review: { enabled: true, time: '23:59', dir: nrDir, repos: [{ name: 'superelf', url: fx.bare, fix: 'selfpub' }, { name: 'Other Repo', url: hgBare }] },
    users: [{ id: 'owner', name: 'Owner', role: 'owner', token: OWNER_TOKEN, workspace: 'workspace' },
      { id: 'kid', name: 'Kid', role: 'member', token: KID, workspace: 'ws-kid' }] } });
  // Last night's leftover, as the old flow left it (2026-11-29 live): a fix that failed its checks, saved in an owner chat.
  leftover = await runCoreChange({ user: OWNER, origin: { fromApp: false }, message: 'Nightly review fixes 2026-11-28', convo: LEFT_CONVO, root: fx.root, cloneUrl: fx.bare, runAgent: writeNotes('BOOM\n'), cfg: {} });
  const convos = path.join(root, 'workspace', 'conversations'); fs.mkdirSync(convos, { recursive: true });
  const title = '夜间审查修复 2026-11-28 · Nightly review fixes';
  fs.writeFileSync(path.join(convos, `${LEFT_CONVO}.json`), JSON.stringify({ id: LEFT_CONVO, title, messages: [{ role: 'me', text: 'x' }, { role: 'md', text: 'Checks failed', selfpub: { id: leftover.id, ready: false } }], updated: 1 }));
  fs.writeFileSync(path.join(convos, `${DECOY}.json`), JSON.stringify({ id: DECOY, title, messages: [{ role: 'me', text: 'my own chat with the same title' }], updated: 2 }));
  fs.mkdirSync(nrDir, { recursive: true });
  fs.writeFileSync(path.join(nrDir, 'state.json'), JSON.stringify({ repos: { superelf: { lastSha: first, reviewedAt: 1, fixId: leftover.id } } }));
  fs.writeFileSync(path.join(root, 'workspace', 'job-runs.json'), JSON.stringify({ 'model-check': localDateStr(new Date()), 'nightly-review': localDateStr(new Date()) }));
  const cfgPath = path.join(root, 'config.json'), cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  const bin = path.join(root, 'fakebin'); fs.mkdirSync(bin);
  cfg.claude_cmd = writeFakeCli(bin, 'claude', FAKE_CLAUDE);
  cfg.nightly_review.codex_cmd = writeFakeCli(bin, 'codex', FAKE_CODEX);
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  log = path.join(root, 'codex.log');
  process.env.NIGHTLY_FAKE_SECRET = 'not-for-codex';   // web.mjs inherits it; codex must not (lib/codex.mjs codexEnv)
  web = startWeb(root);
  await waitReady(port);
});
after(async () => { if (web) await stopWeb(web); if (gh) await gh.close(); if (fx) rmTemp(fx.d); if (root) rmTemp(root); });

const run = (token) => api(port, '/api/jobs/nightly-review/run', { method: 'POST', body: '{}', ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}) });

test('a member cannot run the nightly review', { skip: POSIX_ONLY }, async () => {
  const r = await run(KID);   // the job is not on a member's list: 404 'unknown job', not any failure (nightly review 2026-11-26)
  assert.equal(r.status, 404);
  assert.equal((await r.json()).error, 'unknown job');
});

test('Run now: leftover cleaned, the fix retried and published by the job itself, no chat; the findings-only repo untouched', { skip: POSIX_ONLY, timeout: 240000 }, async () => {
  const r = await run();
  const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  const text = j.body;
  assert.match(text, /web\/home\.css:1 \[medium\] body colour is hard-coded/);
  assert.match(text, /a\.mjs:1 \[low\] a is a magic number/);
  assert.match(text, /Fix: Fixed: merged and released v5\.1\.0/, text);
  // docs/adr/0063: the finding's own tries (the redo) ran in its own checkout; the combined change was made and published once.
  assert.match(text, /Fix attempts:\n- 1\. 可以发布 · Ready to publish[^\n]*\n- 1\. publish: deploying v5\.1\.0[\s\S]*Fix attempts:\n- 1\. 未通过检查 · Checks failed[^\n]*\n- 2\. 可以发布 · Ready to publish/, text);
  assert.match(text, new RegExp(`Previous fix: the unfinished fix from an earlier night \\(change ${leftover.id}, unverified\\) was discarded and its chat removed`));
  assert.match(text, /Fix: none \(findings only\)/);
  assert.doesNotMatch(text, /open the chat|tap 发布|Publish tap|ask it to try again/i, 'nothing asks the owner to open a chat');
  const calls = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(calls.length, 2);
  assert.ok(calls.every((c) => c.argv.includes('read-only') && c.cwd.startsWith(fs.realpathSync(nrDir))));
  assert.ok(calls.every((c) => c.argv.includes('--ignore-user-config') && c.argv.includes('shell_tool')), 'the untrusted diff\'s reviewer runs prompt-only (lib/codex.mjs)');
  assert.ok(calls.every((c) => c.secret === null && c.home), 'codex runs with a scrubbed env: the node\'s other variables never reach it, HOME (its sign-in) does');
  assert.equal(tgit(hgBare, 'for-each-ref').trim(), hgRefs, 'the findings-only remote is unchanged');
  // The job's change: flagged server-side, in no conversation, published (one PR, merged, released).
  const st = JSON.parse(fs.readFileSync(path.join(nrDir, 'state.json'), 'utf8'));
  const mine = getChange(fx.root, st.repos.superelf.fixId);
  assert.equal(mine.startedBy, NIGHTLY_ORIGIN); assert.equal(mine.convo, ''); assert.equal(mine.state, 'released');
  assert.equal(gh.st.pulls.length, 1); assert.equal(gh.st.pulls[0].merged, true);
  assert.equal(tgit(fx.bare, 'log', '-1', '--format=%s', 'main').trim(), 'release: v5.1.0');
  assert.equal(getChange(fx.root, leftover.id).state, 'discarded', 'the leftover no longer blocks the lane');
  const tries = Object.values(loadState(path.join(fx.root, FIX_WORK_DIR, 'slot-1')).changes);
  assert.ok(tries.some((c) => c.state === 'superseded' && tries.some((x) => x.id === c.by && x.state === 'discarded')), 'the failed first try was redone in its own checkout, then handed back as a diff');
  // No owner conversation for the fix; the leftover chat is in the trash; a same-titled chat of the owner stays.
  const dir = path.join(root, 'workspace', 'conversations');
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.json')), [`${DECOY}.json`]);
  assert.ok(fs.readdirSync(path.join(dir, '.trash')).some((f) => f.endsWith(`-${LEFT_CONVO}.json`)));
  const list = await (await api(port, '/api/convos')).json();
  assert.deepEqual(list.map((c) => c.id), [DECOY], 'the chat list holds no nightly fix');
  assert.equal(st.repos.superelf.lastSha, tip, 'reviewed up to the tip it fetched (the merge and release came after)');
  assert.equal(st.repos['Other Repo'].lastSha, tgit(hgBare, 'rev-parse', 'main').trim());
});

test('an owner\'s own change is still Try it first over HTTP (a body cannot claim the job flag)', { skip: POSIX_ONLY }, async () => {
  const own = await runCoreChange({ user: OWNER, origin: { fromApp: false }, message: '改 superelf：mine', convo: 'c1', root: fx.root, cloneUrl: fx.bare,
    runAgent: writeNotes('mine\n'), render: async () => ({ ok: true, shots: ['x.png'] }), cfg: {} });
  assert.equal(own.ready, true, own.headline);
  const pv = await (await api(port, `/api/selfpub/${own.id}/preview`, { method: 'POST', body: '{}' })).json();
  const r = await api(port, `/api/selfpub/${own.id}/publish`, { method: 'POST', body: JSON.stringify({ hash: pv.preview.hash, startedBy: NIGHTLY_ORIGIN }) });
  assert.equal(r.status, 409); assert.equal((await r.json()).code, 'TRY_FIRST');
  assert.equal(getChange(fx.root, own.id).startedBy, undefined);
  assert.equal(gh.st.pulls.length, 1, 'nothing more reached GitHub');
});

test('a fix cut off mid-CI by a node restart: the next Run now sets it aside (PR left open) and says so; the lane is free', { skip: POSIX_ONLY, timeout: 120000 }, async () => {
  const open = Object.values(loadState(fx.root).changes).find((c) => c.state === 'ready');
  if (open) assert.equal((await api(port, `/api/selfpub/${open.id}/discard`, { method: 'POST', body: '{}' })).status, 200);   // the previous test's owner change
  const cut = await runCoreChange({ user: OWNER, origin: { fromApp: false }, message: 'Nightly review fixes 2026-11-30', convo: '', startedBy: NIGHTLY_ORIGIN, root: fx.root, cloneUrl: fx.bare,
    runAgent: writeNotes('cut off\n'), render: async () => ({ ok: true, shots: ['x.png'] }), cfg: {} });
  const PR = 'https://github.com/csheargm/superelf/pull/9';
  putChange(fx.root, cut.id, { state: 'publishing', publish: { state: 'checking', step: 'checks', pr: PR, at: 1 } });   // what startSelf left when the node restarted
  const sp = path.join(nrDir, 'state.json'), st = JSON.parse(fs.readFileSync(sp, 'utf8'));
  st.repos.superelf.fixId = cut.id; fs.writeFileSync(sp, JSON.stringify(st));
  const r = await run(); const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  assert.match(j.body, new RegExp(`the fix from an earlier night \\(change ${cut.id}\\) was cut off by a node restart while GitHub CI ran; it was set aside so it blocks nothing\\. Its PR stays open on GitHub: ${PR.replace(/[./]/g, '\\$&')}`), j.body);
  assert.equal(getChange(fx.root, cut.id).state, 'discarded'); assert.equal(getChange(fx.root, cut.id).publish.code, 'INTERRUPTED');
  const own = await runCoreChange({ user: OWNER, origin: { fromApp: false }, message: '改 superelf：after', convo: 'c2', root: fx.root, cloneUrl: fx.bare,
    runAgent: writeNotes('after\n'), render: async () => ({ ok: true, shots: ['x.png'] }), cfg: {} });
  assert.equal(own.ready, true, 'the owner\'s next change starts fresh');
  assert.doesNotMatch(getChange(fx.root, own.id).request, /Nightly review/);
});
