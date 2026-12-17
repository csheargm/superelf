// 逐个修复 · The nightly fix, one finding at a time (docs/adr/0062, owner 2026-12-16: "fix one by one"). The real core
// lane (lib/selfpub) over a throwaway checkout, a local bare remote and a FAKE GitHub that merges what the PR holds; the
// agent is a stand-in that answers each finding. The jail backstop (lanePathProblems), the test-edit guard
// (checkProblems), the publish gate (startSelf's caps) and the fake CI are the real ones, called once per change.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { rmTemp } from './helpers-tmp.mjs';
import { startFakeGitHub } from './helpers-fake-github.mjs';
import { tgit } from './helpers-selfpub.mjs';
import { loadState, PENDING } from '../lib/selfpub/state.mjs';
import { forgetTries } from '../lib/selfpub/try.mjs';
import { runSelfpubFix } from '../lib/nightly-review/fix.mjs';
import { runNightlyReview, readState } from '../lib/nightly-review/job.mjs';
import { fixEach, resultOf, fixDeadline } from '../lib/nightly-review/fix-each.mjs';
import { nightlySetting } from '../lib/nightly-review/config.mjs';
import { renderEmail } from '../lib/nightly-review/digest.mjs';
import { POSIX_ONLY, NOTES, GUARD, setup, cfgOf, deps, fresh } from './helpers-nightly-autofix.mjs';

beforeEach(() => forgetTries());
const PRIVACY_TEST = 'test/public-privacy.test.mjs';
const BIG = `${'x'.repeat(79)}\n`.repeat(3200);   // ~256 KB: over the publish gate's full-preview cap (lib/selfpub/run.mjs)
const CASES = ['case-guard', 'case-jail', 'case-big', 'case-good-one', 'case-good-five'];
const finding = (claim, file = 'web/home.css') => ({ file, line: 1, severity: 'medium', claim, evidence: 'e' });

// What a real GitHub merge does: main gets exactly the PR's files (gh.files reads the PR's tree from the fake).
function applyPr(fx, gh, pr) {
  tgit(fx.work, 'fetch', '-q', 'origin'); tgit(fx.work, 'checkout', '-q', '-B', 'main', 'origin/main'); tgit(fx.work, 'checkout', '-qb', 'selfbranch');
  for (const [rel, buf] of Object.entries(gh.files(pr))) if (buf) { fs.mkdirSync(path.dirname(path.join(fx.work, rel)), { recursive: true }); fs.writeFileSync(path.join(fx.work, rel), buf); }
  tgit(fx.work, 'add', '-A'); tgit(fx.work, 'commit', '-qm', 'feat(self): change'); tgit(fx.work, 'checkout', '-q', 'main');
  tgit(fx.work, 'merge', '-q', '--no-ff', 'selfbranch', '-m', pr.mergeTitle); tgit(fx.work, 'push', '-q', 'origin', 'main'); tgit(fx.work, 'branch', '-qD', 'selfbranch');
}

// The stand-in agent: what it does depends on the ONE finding its request holds. Every message it got is kept.
function agent() {
  const seen = [];
  const runAgent = async ({ cwd, message }) => {
    seen.push(message);
    const notes = path.join(cwd, NOTES), edit = (p) => [{ name: 'Edit', input: { file_path: p } }];
    if (/case-guard/.test(message)) {   // changes an existing line of a test already on main: the test-edit guard refuses it
      const p = path.join(cwd, PRIVACY_TEST);
      fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace('boom in', 'bang in'));
      return { reply: `I changed ${PRIVACY_TEST}.`, toolCalls: edit(p) };
    }
    if (/case-jail/.test(message)) return { reply: 'I read a file.', toolCalls: [{ name: 'Read', input: { file_path: path.join(cwd, '..', '..', 'outside.txt') } }] };
    if (/case-big/.test(message)) { fs.writeFileSync(notes, BIG); return { reply: `I changed ${NOTES}.`, toolCalls: edit(notes) }; }
    if (/case-good-one|case-good-five|case-test-ok/.test(message)) {
      const before = fs.existsSync(notes) ? fs.readFileSync(notes, 'utf8') : '';
      fs.writeFileSync(notes, `${before}${/case-good-five/.test(message) ? 'fix five' : 'fix one'}\n`);
      return { reply: `I changed ${NOTES}.`, toolCalls: edit(notes) };
    }
    return { reply: 'nothing', toolCalls: [] };
  };
  return { seen, runAgent };
}

// The night as the node runs it: review (fake Codex + verify), then the per-finding fixes through the real lane.
function night(fx, gh, dir, runAgent, findings, extra = {}) {
  const lane = deps(fx, gh, runAgent).d;
  let codexCalls = 0;
  return { cfg: { ...cfgOf(fx, gh), nightly_review: { enabled: true, dir, repos: [{ name: 'superelf', url: fx.bare, fix: 'selfpub' }], fix_retries: 1, ...extra } },
    env: {}, now: Date.now, audit: () => {},
    codex: async () => ({ ok: true, text: codexCalls++ ? '[]' : JSON.stringify(findings) }),   // the findings once, whatever the chunk count
    verify: async (a) => (/does not code/.test(a.prompt) ? { ok: false, text: 'plain-words pass off in this test' } : { ok: true, text: 'CONFIRMED\nchecked the line' }),
    startFix: (a) => runSelfpubFix(a, lane) };
}
const pendingLeft = (fx) => Object.values(loadState(fx.root).changes).filter((c) => PENDING.includes(c.state));

test('a night of 5: #1 guard, #2 jail, #3 too big each unfixed with its own reason; #4 released; #5 waits for the dev session (the deploy restart)', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); let gh; gh = await startFakeGitHub({ onMerge: (pr) => applyPr(fx, gh, pr) });
  try {
    const { seen, runAgent } = agent(), dir = path.join(fx.d, 'nr');
    const out = await runNightlyReview(night(fx, gh, dir, runAgent, CASES.map((c) => finding(c))));
    const st = readState(dir).repos.superelf;
    for (const m of seen) assert.equal(CASES.filter((c) => m.includes(c)).length, 1, 'each request holds exactly one finding');
    assert.ok(!seen.some((m) => m.includes('case-good-five')), 'nothing is tried after the release');
    const [top, details] = out.body.split('技术细节 · Technical details');
    assert.match(details, /Fix per finding:/);
    const lines = details.split('\n').filter((l) => /^- [1-5]\. web\/home\.css:1: /.test(l));
    assert.equal(lines.length, 5, details);
    assert.match(lines[0], /没有自动修好：改动会削弱审批它的测试.* · not fixed automatically: the change would weaken the tests/);
    assert.match(lines[1], /改动碰了代码副本以外的文件，已撤销 · not fixed automatically: the change touched files outside its checkout/);
    assert.match(lines[2], /改动太大，不能自动发布 · not fixed automatically: the change was too large/);
    assert.match(lines[3], /已修复并发布 v5\.\d+\.\d+.* · fixed and released v5\.\d+\.\d+/);
    assert.match(lines[4], /今晚已发布了一个修复，节点要重启来部署它，所以这个交给开发会话 · not fixed automatically: a fix was already released tonight/);
    assert.match(details, /weakens the checks that approve it/, 'the real test-edit guard refused #1');
    assert.match(details, /outside the checkout/, 'the real jail backstop refused #2');
    assert.match(details, /DIFF_TOO_BIG/, 'the real publish gate refused #3');
    assert.equal((top.match(/已修复并发布/g) || []).length, 1, 'the fix is said above the divider');
    assert.match(top, /4 of 5 problems in superelf were not fixed automatically/);
    assert.match(out.subject, /fixed/); assert.match(out.subject, /fix failed/);
    const merged = gh.st.pulls.filter((p) => p.merged);
    assert.equal(merged.length, 1, 'only #4 reached a merge');
    assert.equal(gh.st.pulls.length, 1, '#1, #2 and #3 never opened a PR');
    const four = gh.files(merged[0]);
    assert.equal(String(four[NOTES]), 'fix one\n', '#4 was made on a clean main: the refused tries left nothing');
    assert.equal(four[PRIVACY_TEST], undefined, 'the refused test edit of #1 left nothing behind');
    assert.equal(tgit(fx.bare, 'show', `main:${PRIVACY_TEST}`), GUARD, 'the test on main is unchanged');
    assert.equal(pendingLeft(fx).length, 0, 'nothing left open in the checkout');
    assert.equal(st.lastSha.length, 40, 'marked reviewed after its fixes'); assert.ok(st.fixId, 'the released fix is tracked');
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('a finding about a test itself is handed to the dev session: no unattended try; the next finding still runs', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); let gh; gh = await startFakeGitHub({ onMerge: (pr) => applyPr(fx, gh, pr) });
  try {
    const { seen, runAgent } = agent();
    const s = nightlySetting({ nightly_review: { enabled: true, fix_retries: 1 } }, {});
    const findings = [finding('case-test-only: the test can pass without checking', 'test/public-privacy.test.mjs'), finding('case-test-ok')];
    const fixes = await fixEach(findings, { date: '2026-12-16', s, deadline: Date.now() + 120000, now: Date.now, startFix: (a) => runSelfpubFix(a, deps(fx, gh, runAgent).d) });
    assert.deepEqual(fixes.map((f) => [f.state, f.reason || '']), [['handoff', 'test'], ['released', '']]);
    assert.equal(seen.length, 1); assert.doesNotMatch(seen[0], /case-test-only/, 'the test finding never reached the agent');
    const body = renderEmail([{ name: 'superelf', status: 'reviewed', base: 'a', tip: 'b', commits: ['b'], confirmed: findings, rejected: [], unverified: [], fixes }], { date: 'd' }).body;
    assert.match(body, /这是测试本身的问题，不自动修，直接交给开发会话 · not fixed automatically: it is about a test itself/);
    assert.match(body, /handed to the dev session/);
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('the night\'s deadline stops cleanly: the finding that ran out is reported unfixed, the rest are not tried, nothing is left open', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); const gh = await startFakeGitHub();
  try {
    let clock = Date.now();
    const now = () => clock, inner = agent(), seen = [];
    const runAgent = async (a) => { seen.push(a.message); clock += 3 * 3600000; return inner.runAgent(a); };   // the turn runs past the deadline
    const s = nightlySetting({ nightly_review: { enabled: true } }, {});
    const deadline = fixDeadline(s, clock, clock + 999 * 3600000);
    assert.equal(deadline, clock + s.fix_budget_min * 60000, 'the fix phase gets fix_budget_min');
    assert.equal(fixDeadline(s, clock, clock + 1000), clock + 1000, 'never past the night\'s end');
    const fixes = await fixEach([finding('case-good-one'), finding('case-good-five'), finding('case-big')], { date: 'd', s, deadline, now,
      startFix: (a) => runSelfpubFix(a, deps(fx, gh, runAgent, { now }).d) });
    assert.deepEqual(fixes.map((f) => [f.state, f.reason]), [['failed', 'deadline'], ['failed', 'deadline'], ['failed', 'deadline']]);
    assert.equal(seen.length, 1, 'no try after the deadline'); assert.equal(gh.st.pulls.length, 0, 'nothing opened after the deadline');
    assert.equal(pendingLeft(fx).length, 0, 'the cut-off try was discarded');
    assert.equal((await fresh(fx)).ready, true, 'the lane is free for the next change');
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('the owner\'s own open change: no finding is tried, each says why, and it is a Needs-you item', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); const gh = await startFakeGitHub();
  try {
    await fresh(fx, '改 superelf：mine');
    const { seen, runAgent } = agent();
    const s = nightlySetting({ nightly_review: { enabled: true } }, {});
    const findings = [finding('case-good-one'), finding('case-good-five')];
    const fixes = await fixEach(findings, { date: 'd', s, deadline: Date.now() + 120000, now: Date.now, startFix: (a) => runSelfpubFix(a, deps(fx, gh, runAgent).d) });
    assert.deepEqual(fixes.map((f) => [f.state, f.reason]), [['not-started', 'owner'], ['not-started', 'owner']]);
    assert.equal(seen.length, 0);
    const body = renderEmail([{ name: 'superelf', status: 'reviewed', base: 'a', tip: 'b', commits: ['b'], confirmed: findings, rejected: [], unverified: [], fixes }], { date: 'd' }).body;
    assert.match(body, /需要你 · Needs you[\s\S]*2 problems in superelf were not fixed: your own superelf change was still open/);
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('fix_max and the lane held by a fix still in CI: the rest are not tried; settings are read and checked', async () => {
  const calls = [];
  const s = nightlySetting({ nightly_review: { enabled: true, fix_max: 2 } }, {});
  const run = (reply) => fixEach([1, 2, 3].map((i) => finding(`f${i}`)), { date: 'd', s, deadline: Date.now() + 60000, now: Date.now,
    startFix: async (a) => { calls.push(a.request); return reply; } });
  const max = await run({ state: 'failed', why: 'Checks failed', text: 'Could not fix' });
  assert.deepEqual(max.map((f) => [f.state, f.reason || '']), [['failed', 'checks'], ['failed', 'checks'], ['failed', 'max']]);
  assert.equal(calls.length, 2); assert.ok(calls.every((r) => (r.match(/\n\d+\. /g) || []).length === 1), 'one finding per request');
  calls.length = 0;
  const ci = await run({ state: 'in-ci', id: 'bbbb2222', pr: 'https://github.com/o/r/pull/3', text: 'sent' });
  assert.deepEqual(ci.map((f) => [f.state, f.reason || '']), [['in-ci', ''], ['not-started', 'busy'], ['not-started', 'busy']]);
  assert.equal(calls.length, 1);
  assert.equal(nightlySetting({}, {}).fix_max, 5); assert.equal(nightlySetting({}, {}).fix_budget_min, 150);
  for (const bad of [-1, 1.5, 21, '2']) assert.throws(() => nightlySetting({ nightly_review: { fix_max: bad } }, {}), /fix_max/, String(bad));
  for (const bad of [0, -5, 'x']) assert.throws(() => nightlySetting({ nightly_review: { fix_budget_min: bad } }, {}), /fix_budget_min/, String(bad));
});

test('R14: an empty, unknown or thrown fix result is never "fixed"', async () => {
  const f = finding('x');
  for (const r of [undefined, null, {}, { state: 'done' }, { state: '', text: '' }]) {
    const x = resultOf(1, f, r);
    assert.equal(x.state, 'failed', JSON.stringify(r)); assert.notEqual(x.reason, undefined);
  }
  const s = nightlySetting({ nightly_review: { enabled: true } }, {});
  const thrown = await fixEach([f, finding('y')], { date: 'd', s, deadline: Date.now() + 60000, now: Date.now, startFix: async () => { throw new Error('no node owner'); } });
  assert.deepEqual(thrown.map((x) => [x.state, x.reason]), [['not-started', 'error'], ['not-started', 'error']]);
  assert.match(thrown[0].text, /no node owner/, 'the error is said, not swallowed');
});

// ADR 0062 amendment: a released fix is deployed by the self-deploy timer (~10 min), which restarts the node. A run still
// fixing then is killed: no state.json, no briefing, and the same-day catch-up would review and release again, all day.
// The stand-in lane enforces that restart: any call after a release is the killed run going on.
test('a release ends the night\'s fixing, in every repo: state and the briefing are out before the deploy restart; the catch-up run reviews and releases nothing again', { skip: POSIX_ONLY }, async () => {
  const fx = setup();
  try {
    const dir = path.join(fx.d, 'nr'), reviewed = new Set(), calls = [];
    let codexCalls = 0, restarted = false, afterRestart = 0;
    const findings = [finding('case-good-one'), finding('case-good-five'), finding('case-big')];
    const d = () => ({ cfg: { nightly_review: { enabled: true, dir, repos: [{ name: 'superelf', url: fx.bare, fix: 'selfpub' }, { name: 'superelf-two', url: fx.bare, fix: 'selfpub' }] } },
      env: {}, now: Date.now, audit: () => {},
      codex: async ({ cwd }) => { codexCalls++; const first = !reviewed.has(cwd); reviewed.add(cwd); return { ok: true, text: first ? JSON.stringify(findings) : '[]' }; },
      verify: async (a) => (/does not code/.test(a.prompt) ? { ok: false, text: 'plain-words pass off in this test' } : { ok: true, text: 'CONFIRMED\nchecked the line' }),
      startFix: async (a) => {
        if (restarted) { afterRestart++; throw new Error('the node restarted to deploy the release: this run is gone'); }
        calls.push(a.request); restarted = true;
        return { state: 'released', id: 'aaaa1111', version: 'v5.99.0', pr: 'https://github.com/o/r/pull/1', log: [], tries: 1, text: 'Fixed: merged and released v5.99.0' };
      } });
    const out = await runNightlyReview(d());
    assert.equal(calls.length, 1, 'one release, then no more fixing'); assert.equal(afterRestart, 0, 'no fix was started after the release'); assert.match(calls[0], /case-good-one/);
    assert.ok(out && out.body, 'the briefing is returned (sent) right after the release');
    const lines = out.body.split('\n').filter((l) => /^- [1-3]\. web\/home\.css:1: /.test(l));
    assert.equal(lines.length, 6, out.body);
    assert.match(lines[0], /已修复并发布 v5\.99\.0/);
    for (const l of lines.slice(1)) assert.match(l, /今晚已发布了一个修复，节点要重启来部署它，所以这个交给开发会话 · not fixed automatically: a fix was already released tonight/);
    const st = readState(dir).repos;
    assert.equal(st.superelf.lastSha.length, 40); assert.equal(st.superelf.fixId, 'aaaa1111', 'the released fix is stored for the next night\'s line');
    assert.equal(st['superelf-two'].lastSha.length, 40, 'the second repo is marked reviewed too');
    const before = codexCalls;
    assert.equal(await runNightlyReview(d()), null, 'the catch-up run after the restart: nothing new, no briefing');
    assert.equal(codexCalls, before, 'it does not review the same range again');
    assert.equal(calls.length, 1, 'it does not release again');
  } finally { rmTemp(fx.d); }
});

test('PATH_REFUSED is the deny list, not size: its own reason, 中文 first', () => {
  const r = resultOf(1, finding('x'), { state: 'failed', why: 'publish PATH_REFUSED: 含不允许发布的文件 · Has files that are never published: .env（secret）', text: 'Could not fix' });
  assert.equal(r.reason, 'refused');
  for (const why of ['publish DIFF_TOO_BIG: too long', 'publish TOO_MANY_FILES: 40']) assert.equal(resultOf(1, finding('x'), { state: 'failed', why }).reason, 'tooBig', why);
  const body = renderEmail([{ name: 'superelf', status: 'reviewed', base: 'a', tip: 'b', commits: ['b'], confirmed: [finding('x')], rejected: [], unverified: [], fixes: [r] }], { date: 'd' }).body;
  assert.match(body, /没有自动修好：改动含有永远不会自动发布的文件 · not fixed automatically: the change has files that are never published/);
  assert.doesNotMatch(body, /too large/);
});

// R13 2026-12-16: a fix that merged but cut no release (finishSelf NO_RELEASE) has its code on main. It is not "fixed",
// but neither may a later finding's release ship it unannounced: the night's fixing ends there and its id is kept.
// The fake GitHub merges without touching main here, so the real release step finds nothing to cut (NO_RELEASE).
test('a fix merged with no release ends the night\'s fixing: own reason, 中文 first; its id is kept; the next finding is not tried', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); const gh = await startFakeGitHub();
  try {
    const { seen, runAgent } = agent(), dir = path.join(fx.d, 'nr');
    const out = await runNightlyReview(night(fx, gh, dir, runAgent, [finding('case-good-one'), finding('case-good-five')]));
    assert.equal(seen.length, 1, 'only the first finding was tried'); assert.match(seen[0], /case-good-one/);
    assert.ok(!seen.some((m) => m.includes('case-good-five')), 'the second finding never reached the agent');
    assert.equal(gh.st.pulls.length, 1); assert.equal(gh.st.pulls[0].merged, true, 'the first fix merged');
    const changes = Object.values(loadState(fx.root).changes);
    const merged = changes.find((c) => c.state === 'merged');
    assert.ok(merged, JSON.stringify(changes.map((c) => c.state)));
    assert.equal(merged.publish.code, 'NO_RELEASE', 'the real release step found nothing to cut');
    assert.equal(readState(dir).repos.superelf.fixId, merged.id, 'state.json keeps the merged change for the next night');
    const lines = out.body.split('技术细节 · Technical details')[1].split('\n').filter((l) => /^- [12]\. web\/home\.css:1: /.test(l));
    assert.equal(lines.length, 2, out.body);
    assert.match(lines[0], /已合并但没有发布新版本.* · .*merged but no release was cut/);
    assert.match(lines[1], /今晚有一个修复已合并但没有发布新版本.* · .*a fix tonight was merged but not released/);
    assert.doesNotMatch(out.body, /自动修复没成功（见技术细节）/, 'never the catch-all reason');
  } finally { await gh.close(); rmTemp(fx.d); }
});
