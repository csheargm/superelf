// 整晚的停止与时限 · Night-wide rules of the nightly fix (docs/adr/0062 GPT review round 3, kept by docs/adr/0063, where each
// repo's fixes go out as ONE publish):
//   1. a publish merged with no release stops the fixing in EVERY later repo (job.mjs nightStop), so a later repo's release
//      never ships that code unannounced. The real wiring and core lane (lib/selfpub) and a FAKE GitHub that runs the real
//      publish gate, CI wait and release step; it merges without touching main, so no release is cut.
//   2. the whole run, fixes included, stays inside deadline_min (the scheduler tick waits for it): no separate fix budget.
//   3. fix_max counts the whole night; a publish still in CI stops every later repo (no second publish beside it).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { rmTemp } from './helpers-tmp.mjs';
import { startFakeGitHub } from './helpers-fake-github.mjs';
import { loadState } from '../lib/selfpub/state.mjs';
import { forgetTries } from '../lib/selfpub/try.mjs';
import { runNightlyReview, readState } from '../lib/nightly-review/job.mjs';
import { nightlySetting } from '../lib/nightly-review/config.mjs';
import { POSIX_ONLY, NOTES, setup, wiredNight } from './helpers-nightly-autofix.mjs';

beforeEach(() => forgetTries());
const MIN = 60000;
const finding = (claim) => ({ file: 'web/home.css', line: 1, severity: 'medium', claim, evidence: 'e' });
const REPOS = (fx) => [{ name: 'superelf', url: fx.bare, fix: 'selfpub' }, { name: 'superelf-two', url: fx.bare, fix: 'selfpub' }];
const verify = async (a) => (/does not code/.test(a.prompt) ? { ok: false, text: 'plain-words pass off in this test' } : { ok: true, text: 'CONFIRMED\nchecked the line' });
// Each repo's clone gets its own findings once (the folder is repos/<slug>); a later chunk or night finds none.
function codexOf(byRepo) {
  const done = new Set();
  return async ({ cwd }) => {
    const name = path.basename(cwd), first = !done.has(name); done.add(name);
    return { ok: true, text: first ? JSON.stringify(byRepo[name] || []) : '[]' };
  };
}
const lineOf = (body, n) => body.split('技术细节 · Technical details')[1].split('\n').filter((l) => new RegExp(`^- ${n}\\. web/home\\.css:1: `).test(l));

test('a fix merged with no release in the first repo stops the fixing in the second repo too: its finding is never tried', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); const gh = await startFakeGitHub();
  try {
    const seen = [], dir = path.join(fx.d, 'nr');   // wiredNight's folder
    const runAgent = async ({ cwd, message }) => {
      seen.push(message);
      const notes = path.join(cwd, NOTES), before = fs.existsSync(notes) ? fs.readFileSync(notes, 'utf8') : '';
      fs.writeFileSync(notes, `${before}${/case-two/.test(message) ? 'fix two' : 'fix one'}\n`);
      return { reply: `I changed ${NOTES}.`, toolCalls: [{ name: 'Edit', input: { file_path: notes } }] };
    };
    const out = await wiredNight(fx, gh, runAgent, { superelf: [finding('case-one')], 'superelf-two': [finding('case-two')] }, { repos: REPOS(fx) }).run();
    assert.equal(seen.length, 1, 'only the first repo\'s finding reached the agent'); assert.match(seen[0], /case-one/);
    assert.equal(gh.st.pulls.length, 1, 'the second repo opened no PR'); assert.equal(gh.st.pulls[0].merged, true);
    const merged = Object.values(loadState(fx.root).changes).find((c) => c.state === 'merged');
    assert.ok(merged); assert.equal(merged.publish.code, 'NO_RELEASE', 'the real release step cut nothing');
    const ones = lineOf(out.body, 1);
    assert.equal(ones.length, 2, out.body);
    assert.match(ones[0], /已合并但没有发布新版本.* · .*merged but no release was cut/);
    assert.match(ones[1], /今晚有一个修复已合并但没有发布新版本.* · .*a fix tonight was merged but not released/);
    const st = readState(dir).repos;
    assert.equal(st.superelf.fixId, merged.id, 'the merged change is kept for the next night\'s line');
    assert.equal(st['superelf-two'].lastSha.length, 40, 'the second repo is still marked reviewed');
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('the whole run, fixes included, ends inside deadline_min: no separate fix budget; a finding with no time left is "ran out of time", 中文 first', { skip: POSIX_ONLY }, async () => {
  const s = nightlySetting({}, {});
  const fx = setup(), dir = path.join(fx.d, 'nr');
  try {
    let clock = Date.now();
    const start = clock, deadlines = [];
    const findings = [finding('case-a'), finding('case-b'), finding('case-c')];
    // fix_parallel 1: one try at a time, so "nothing after the deadline" is seen (in parallel, all three start before it).
    const out = await runNightlyReview({ cfg: { nightly_review: { enabled: true, dir, repos: REPOS(fx).slice(0, 1), fix_parallel: 1 } },
      env: {}, now: () => clock, audit: () => {}, verify, codex: codexOf({ superelf: findings }), fixWork: () => '/w',
      // The first fix runs to the run's deadline and is cut off there (fix.mjs: "the run deadline was reached").
      tryFix: async (a) => { deadlines.push(a.deadline); clock = a.deadline + 1; return { state: 'failed', why: 'the run deadline was reached', text: 'Could not fix', log: [], tries: 1 }; },
      startFix: async () => assert.fail('nothing passed, so nothing is published') });
    assert.equal(deadlines.length, 1, 'nothing is tried after the deadline');
    assert.ok(deadlines[0] <= start + s.deadline_min * MIN, `the fix deadline ${(deadlines[0] - start) / MIN} min is inside deadline_min`);
    const lines = [1, 2, 3].map((n) => lineOf(out.body, n)[0]);
    for (const l of lines) assert.match(l, /时间用完了.* · not fixed automatically: ran out of time/, out.body);
    assert.match(out.body, /handed to the dev session/);
    assert.equal(readState(dir).repos.superelf.lastSha.length, 40, 'the briefing and state are still written');
    assert.equal(s.deadline_min, 60, 'the scheduler\'s limit is unchanged'); assert.equal('fix_budget_min' in s, false, 'no fix budget setting');
  } finally { rmTemp(fx.d); }
});

// The night as job.mjs runs it over two selfpub repos, with a stand-in lane (tryFix, startFix); every call is counted.
async function twoRepoNight(fx, byRepo, { tryFix, startFix }, nightly = {}) {
  const dir = path.join(fx.d, 'nr');
  const out = await runNightlyReview({ cfg: { nightly_review: { enabled: true, dir, repos: REPOS(fx), ...nightly } },
    env: {}, now: Date.now, audit: () => {}, verify, codex: codexOf(byRepo), tryFix, startFix, fixWork: () => '/w' });
  return { out, dir };
}

test('fix_max counts the whole night: two repos together start no more fixes than fix_max; the rest are "over the night\'s number"', { skip: POSIX_ONLY }, async () => {
  const fx = setup();
  try {
    const fixMax = 2, calls = [];
    const { out, dir } = await twoRepoNight(fx, { superelf: [finding('case-a'), finding('case-b')], 'superelf-two': [finding('case-c'), finding('case-d')] },
      { tryFix: async (a) => { calls.push(a.request); return { state: 'failed', why: 'Checks failed', text: 'Could not fix', log: [], tries: 1 }; },
        startFix: async () => assert.fail('nothing passed, so nothing is published') }, { fix_max: fixMax });
    assert.equal(calls.length, fixMax, 'the night starts fix_max fixes in all, not fix_max per repo');
    for (const n of [1, 2]) {
      const [first, second] = lineOf(out.body, n);
      assert.match(first, /改动没通过测试/, out.body);
      assert.match(second, /超过了每晚自动修复的数量.* · .*over the night's number of automatic fixes/, out.body);
    }
    assert.equal(readState(dir).repos['superelf-two'].lastSha.length, 40, 'the second repo is still marked reviewed');
  } finally { rmTemp(fx.d); }
});

test('a fix still in CI in the first repo stops the fixing in the second repo too: nothing starts beside it, and the briefing says why', { skip: POSIX_ONLY }, async () => {
  const fx = setup();
  try {
    const calls = [], tried = [], PR = 'https://github.com/csheargm/superelf/pull/7';
    // The lane as fix.mjs answers: the first publish is sent and its CI outlasts the wait ('in-ci'). That publish goes on in
    // the process and can end at any moment, after which the real lane accepts a new start; so the stand-in accepts every
    // later start, and only the night-wide stop keeps one from being made.
    const tryFix = async (a) => { tried.push(a.request); return { state: 'ready', patch: 'diff\n', log: [], tries: 1 }; };
    const startFix = async (a) => {
      calls.push(a.request);
      return calls.length === 1 ? { id: 'c1', state: 'in-ci', pr: PR, log: [], tries: 1, text: `Fix sent to GitHub (${PR}); CI was still running when the review ended.` }
        : { id: `c${calls.length}`, state: 'released', version: 'v9.9.9', pr: PR, log: [], tries: 1, text: 'Fixed: merged and released v9.9.9' };
    };
    const { out, dir } = await twoRepoNight(fx, { superelf: [finding('case-one')], 'superelf-two': [finding('case-two'), finding('case-three')] }, { tryFix, startFix });
    assert.equal(calls.length, 1, 'no publish starts in a later repo while the earlier one is still in CI'); assert.match(calls[0], /case-one/);
    assert.equal(tried.length, 1, 'nothing of the later repo is even tried');
    const [first, second] = lineOf(out.body, 1);
    assert.match(first, /修复已发到 GitHub，等 CI · fix sent, waiting for GitHub CI/, out.body);
    for (const l of [second, lineOf(out.body, 2)[0]]) assert.match(l, /还没修：上一个自动修复还在 GitHub CI 里 · not fixed yet: the earlier automatic fix was still in GitHub CI/, out.body);
    assert.doesNotMatch(out.body, /v9\.9\.9/, 'nothing is reported released');
    assert.match(out.body, /in superelf-two were not fixed: the earlier automatic fix was still in GitHub CI/, 'the not-started findings are a Needs-you item with the true reason');
    const st = readState(dir).repos;
    assert.equal(st.superelf.fixId, 'c1', 'the fix in CI is kept for the next night\'s line'); assert.equal(st['superelf-two'].fixId, undefined);
  } finally { rmTemp(fx.d); }
});
