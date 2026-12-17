// 每个修复单独检查 · Phase A of the nightly fix (docs/adr/0063, superseding ADR 0062's order, keeping its isolation): every
// finding is its own change in its OWN checkout, checked alone by the real guards, so one refused fix never costs another.
// The real wiring (lib/nightly-review/wire.mjs), the real core lane (lib/selfpub) over a throwaway checkout, a local bare
// remote and a FAKE GitHub that merges what the PR holds; only the agent is a stand-in that answers each finding. The jail
// backstop (lanePathProblems), the test-edit guard (checkProblems), the publish gate (its preview, then startSelf) and the
// fake CI are the real ones.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { rmTemp } from './helpers-tmp.mjs';
import { startFakeGitHub } from './helpers-fake-github.mjs';
import { tgit } from './helpers-selfpub.mjs';
import { loadState, PENDING } from '../lib/selfpub/state.mjs';
import { forgetTries } from '../lib/selfpub/try.mjs';
import { runNightlyReview, readState } from '../lib/nightly-review/job.mjs';
import { resultOf } from '../lib/nightly-review/fix-each.mjs';
import { fixAll } from '../lib/nightly-review/fix-together.mjs';
import { nightlySetting } from '../lib/nightly-review/config.mjs';
import { FIX_WORK_DIR } from '../lib/nightly-review/wire.mjs';
import { renderEmail } from '../lib/nightly-review/digest.mjs';
import { POSIX_ONLY, GUARD, setup, fresh, wiredNight, applyPr } from './helpers-nightly-autofix.mjs';

beforeEach(() => forgetTries());
const PRIVACY_TEST = 'test/public-privacy.test.mjs';
const BIG = `${'x'.repeat(79)}\n`.repeat(3200);   // ~256 KB: over the publish gate's full-preview cap (lib/selfpub/run.mjs)
const CASES = ['case-guard', 'case-jail', 'case-big', 'case-good-one', 'case-good-five'];
const finding = (claim, file = 'web/home.css') => ({ file, line: 1, severity: 'medium', claim, evidence: 'e' });
const lineOf = (body) => body.split('技术细节 · Technical details')[1].split('\n').filter((l) => /^- \d\. (web|test)\/[\w.-]+:1: /.test(l));
const S = (o = {}) => nightlySetting({ nightly_review: { enabled: true, ...o } }, {});

// The stand-in agent: what it does depends on the ONE finding its request holds; each good one writes its own file.
function agent() {
  const seen = [];
  const runAgent = async ({ cwd, message }) => {
    seen.push(message);
    const edit = (p) => [{ name: 'Edit', input: { file_path: p } }];
    if (/case-guard/.test(message)) {   // changes an existing line of a test already on main: the test-edit guard refuses it
      const p = path.join(cwd, PRIVACY_TEST);
      fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace('boom in', 'bang in'));
      return { reply: `I changed ${PRIVACY_TEST}.`, toolCalls: edit(p) };
    }
    if (/case-jail/.test(message)) return { reply: 'I read a file.', toolCalls: [{ name: 'Read', input: { file_path: path.join(cwd, '..', '..', 'outside.txt') } }] };
    const m = /case-(big|good-one|good-five|test-ok)/.exec(message);
    if (!m) return { reply: 'nothing', toolCalls: [] };
    const rel = `web/notes-${m[1]}.md`, p = path.join(cwd, rel);
    fs.writeFileSync(p, m[1] === 'big' ? BIG : `fix ${m[1]}\n`);
    return { reply: `I changed ${rel}.`, toolCalls: edit(p) };
  };
  return { seen, runAgent };
}
const pendingLeft = (root) => Object.values(loadState(root).changes).filter((c) => PENDING.includes(c.state));

test('a night of 5 tried at once: guard, jail and too-big are each refused alone with their own reason; the two good ones ship together in ONE release', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); let gh; gh = await startFakeGitHub({ onMerge: (pr) => applyPr(fx, gh, pr) });
  try {
    const { seen, runAgent } = agent();
    const w = wiredNight(fx, gh, runAgent, CASES.map((c) => finding(c)));
    const out = await w.run();
    for (const m of seen) assert.equal(CASES.filter((c) => m.includes(c)).length, 1, 'each request holds exactly one finding');
    assert.equal(seen.length, 5, 'every finding was tried, none waited for another one\'s result');
    const lines = lineOf(out.body);
    assert.equal(lines.length, 5, out.body);
    assert.match(lines[0], /没有自动修好：改动会削弱审批它的测试.* · not fixed automatically: the change would weaken the tests/);
    assert.match(lines[1], /改动碰了代码副本以外的文件，已撤销 · not fixed automatically: the change touched files outside its checkout/);
    assert.match(lines[2], /改动太大，不能自动发布 · not fixed automatically: the change was too large/);
    for (const l of lines.slice(3)) assert.match(l, /已修复并发布 v5\.\d+\.\d+.* · fixed and released v5\.\d+\.\d+/);
    assert.match(out.body, /weakens the checks that approve it/, 'the real test-edit guard refused #1');
    assert.match(out.body, /outside the checkout/, 'the real jail backstop refused #2');
    assert.match(out.body, /DIFF_TOO_BIG/, 'the real publish gate (its preview) refused #3 alone');
    assert.equal(gh.st.pulls.length, 1, 'ONE pull request for the night'); assert.equal(gh.st.pulls[0].merged, true);
    const files = gh.files(gh.st.pulls[0]);
    assert.equal(String(files['web/notes-good-one.md']), 'fix good-one\n'); assert.equal(String(files['web/notes-good-five.md']), 'fix good-five\n');
    assert.equal(files['web/notes-big.md'], undefined, 'the refused fix is not in the combined change');
    assert.equal(tgit(fx.bare, 'show', `main:${PRIVACY_TEST}`), GUARD, 'the test on main is unchanged');
    assert.equal(pendingLeft(fx.root).length, 0, 'nothing left open in the node\'s lane');
    for (const slot of fs.readdirSync(path.join(fx.root, FIX_WORK_DIR)).filter((n) => n.startsWith('slot-'))) assert.equal(pendingLeft(path.join(fx.root, FIX_WORK_DIR, slot)).length, 0, `${slot} is clean`);
    const st = readState(w.dir).repos.superelf;
    assert.equal(st.lastSha.length, 40, 'marked reviewed after its fixes'); assert.ok(st.fixId, 'the released change is tracked');
    assert.match(out.subject, /fixed/); assert.match(out.subject, /fix failed/);
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('the owner\'s own open change: every finding is still checked in its own checkout, but nothing is published; each says why (Needs you)', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); const gh = await startFakeGitHub();
  try {
    await fresh(fx, '改 superelf：mine');
    const { seen, runAgent } = agent();
    const out = await wiredNight(fx, gh, runAgent, [finding('case-good-one'), finding('case-good-five')]).run();
    assert.equal(seen.length, 2, 'phase A never touches the node\'s lane, so the owner\'s change does not block it');
    const lines = lineOf(out.body);
    assert.equal(lines.length, 2, 'one line per finding');
    for (const l of lines) assert.match(l, /还没修：你自己的 superelf 改动还没发布或丢弃 · not fixed yet: your own superelf change was still open/);
    assert.match(out.body, /\nFix: nothing was published: 0 handed to the dev session, 2 not started\n/);
    assert.match(out.body, /需要你 · Needs you[\s\S]*2 problems in superelf were not fixed: your own superelf change was still open/);
    assert.equal(gh.st.pulls.length, 0); assert.equal(pendingLeft(fx.root).length, 1, 'the owner\'s change is left as it is');
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('a finding about a test itself is handed to the dev session: never tried; an agent that changes nothing is a failed fix (R14)', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); const gh = await startFakeGitHub();
  try {
    const { seen, runAgent } = agent();
    const findings = [finding('case-test-only: the test can pass without checking', PRIVACY_TEST), finding('case-idle: the agent changes nothing')];
    const out = await wiredNight(fx, gh, runAgent, findings).run();
    assert.equal(seen.length, 1); assert.doesNotMatch(seen[0], /case-test-only/, 'the test finding never reached the agent');
    const lines = lineOf(out.body);
    assert.match(lines[0], /这是测试本身的问题，不自动修，直接交给开发会话 · not fixed automatically: it is about a test itself/);
    assert.match(lines[1], /没有改动任何文件 · not fixed automatically: no file was changed/);
    assert.equal(gh.st.pulls.length, 0, 'nothing to publish: no PR');
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('R14: an empty, unknown, thrown or diff-less try is never "fixed" and never published', async () => {
  const f = finding('x');
  for (const r of [undefined, null, {}, { state: 'done' }, { state: '', text: '' }, { state: 'ready' }]) {
    const x = resultOf(1, f, r);
    assert.equal(x.state, 'failed', JSON.stringify(r)); assert.notEqual(x.reason, undefined);
  }
  const published = [];
  const run = (tryFix) => fixAll([f, finding('y')], { date: 'd', s: S(), deadline: Date.now() + 60000, now: Date.now, tryFix, count: { n: 0 }, work: '/w',
    startFix: async (a) => { published.push(a); return { state: 'released' }; } });
  const thrown = await run(async () => { throw new Error('no node owner'); });
  assert.deepEqual(thrown.fixes.map((x) => [x.state, x.reason]), [['not-started', 'error'], ['not-started', 'error']]);
  assert.match(thrown.fixes[0].text, /no node owner/, 'the error is said, not swallowed');
  const empty = await run(async () => ({ state: 'ready', patch: '  \n', log: [], tries: 1 }));
  assert.deepEqual(empty.fixes.map((x) => [x.state, x.reason]), [['failed', 'noChange'], ['failed', 'noChange']]);
  assert.equal(published.length, 0, 'nothing reaches the publish');
});

test('fix_max counts the findings tried; settings are read and checked (fix_max, fix_parallel)', async () => {
  const tried = [];
  const out = await fixAll([1, 2, 3].map((i) => finding(`f${i}`)), { date: 'd', s: S({ fix_max: 2 }), deadline: Date.now() + 60000, now: Date.now, count: { n: 0 }, work: '/w',
    tryFix: async (a) => { tried.push(a.request); return { state: 'failed', why: 'Checks failed', text: 'Could not fix' }; }, startFix: async () => assert.fail('nothing passed') });
  assert.deepEqual(out.fixes.map((f) => [f.state, f.reason || '']), [['failed', 'checks'], ['failed', 'checks'], ['failed', 'max']]);
  assert.equal(tried.length, 2); assert.ok(tried.every((r) => (r.match(/\n\d+\. /g) || []).length === 1), 'one finding per request');
  assert.equal(nightlySetting({}, {}).fix_max, 5); assert.equal(nightlySetting({}, {}).fix_parallel, 3);
  for (const bad of [-1, 1.5, 21, '2']) assert.throws(() => nightlySetting({ nightly_review: { fix_max: bad } }, {}), /fix_max/, String(bad));
  for (const bad of [0, 6, 2.5, '3']) assert.throws(() => nightlySetting({ nightly_review: { fix_parallel: bad } }, {}), /fix_parallel/, String(bad));
});

// ADR 0062 amendment, kept: a released fix is deployed by the self-deploy timer (~10 min), which restarts the node. A run
// still fixing then is killed: no state.json, no briefing. The stand-in lane enforces that restart: any call after a
// release is the killed run going on.
test('a release ends the night\'s fixing, in every repo: state and the briefing are out before the deploy restart; the catch-up run releases nothing again', async () => {
  const fx = setup();
  try {
    const dir = path.join(fx.d, 'nr'), reviewed = new Set(), publishes = [];
    let restarted = false, afterRestart = 0, codexCalls = 0;
    const findings = [finding('case-good-one'), finding('case-good-five'), finding('case-big')];
    const d = () => ({ cfg: { nightly_review: { enabled: true, dir, repos: [{ name: 'superelf', url: fx.bare, fix: 'selfpub' }, { name: 'superelf-two', url: fx.bare, fix: 'selfpub' }] } },
      env: {}, now: Date.now, audit: () => {},
      codex: async ({ cwd }) => { codexCalls++; const first = !reviewed.has(cwd); reviewed.add(cwd); return { ok: true, text: first ? JSON.stringify(findings) : '[]' }; },
      verify: async (a) => (/does not code/.test(a.prompt) ? { ok: false, text: 'plain-words pass off in this test' } : { ok: true, text: 'CONFIRMED\nchecked the line' }),
      tryFix: async (a) => { if (restarted) { afterRestart++; throw new Error('the node restarted: this run is gone'); } return { state: 'ready', patch: `diff ${a.request.length}\n`, log: [], tries: 1 }; },
      fixWork: () => '/w',
      startFix: async (a) => {
        if (restarted) { afterRestart++; throw new Error('the node restarted: this run is gone'); }
        publishes.push(a); restarted = true;
        return { state: 'released', id: 'aaaa1111', version: 'v5.99.0', pr: 'https://github.com/o/r/pull/1', log: [], tries: 1, text: 'Fixed: merged and released v5.99.0' };
      } });
    const out = await runNightlyReview(d());
    assert.equal(publishes.length, 1, 'ONE publish for the night'); assert.equal(publishes[0].patches.length, 3, 'it holds the three fixes'); assert.equal(afterRestart, 0);
    const [one, two] = [1, 2, 3].map((n) => out.body.split('\n').filter((l) => l.startsWith(`- ${n}. web/home.css:1: `)));
    assert.match(one[0], /已修复并发布 v5\.99\.0/); assert.match(two[0], /已修复并发布 v5\.99\.0/);
    for (const l of [one[1], two[1]]) assert.match(l, /今晚已发布了一个修复，节点要重启来部署它，所以这个交给开发会话 · not fixed automatically: a fix was already released tonight/);
    assert.match(out.body, /fixed 3 of 3 in superelf \(v5\.99\.0, live after the next deploy\)/, 'one version, said once');
    const st = readState(dir).repos;
    assert.equal(st.superelf.fixId, 'aaaa1111'); assert.equal(st['superelf-two'].lastSha.length, 40, 'the second repo is marked reviewed too');
    const before = codexCalls;
    assert.equal(await runNightlyReview(d()), null, 'the catch-up run after the restart: nothing new, no briefing');
    assert.equal(codexCalls, before); assert.equal(publishes.length, 1, 'it does not release again');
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
