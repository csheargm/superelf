// 并行修复，合在一起发布 · The nightly fix in parallel, published once (docs/adr/0063). Phase A tries every finding at once
// (at most fix_parallel at a time), each in its own checkout; phase B puts the passing ones together in finding order and
// publishes ONE change per repo. Real-lane tests go through the real wiring (lib/nightly-review/wire.mjs), the real core
// lane, its guards, the publish gate and a FAKE GitHub that enforces CI; stand-in lanes test the pool and the deadline.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { rmTemp } from './helpers-tmp.mjs';
import { startFakeGitHub } from './helpers-fake-github.mjs';
import { loadState, PENDING } from '../lib/selfpub/state.mjs';
import { forgetTries } from '../lib/selfpub/try.mjs';
import { fixAll } from '../lib/nightly-review/fix-together.mjs';
import { fixStatusWords } from '../lib/nightly-review/fix-words.mjs';
import { nightlySetting } from '../lib/nightly-review/config.mjs';
import { POSIX_ONLY, setup, wiredNight, applyPr } from './helpers-nightly-autofix.mjs';

beforeEach(() => forgetTries());
const finding = (claim, file = 'web/home.css') => ({ file, line: 1, severity: 'medium', claim, evidence: 'e' });
const S = (o = {}) => nightlySetting({ nightly_review: { enabled: true, ...o } }, {});
const lineOf = (body) => body.split('技术细节 · Technical details')[1].split('\n').filter((l) => /^- \d\. web\/home\.css:1: /.test(l));
const pendingLeft = (root) => Object.values(loadState(root).changes).filter((c) => PENDING.includes(c.state));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Each finding's fix: case-<name> writes web/notes-<name>.md; case-home-<x> rewrites web/home.css (two of those conflict).
// It waits a little, so tries that run at once overlap; the most at once is counted.
function agent() {
  const seen = [], at = { now: 0, most: 0 };
  const runAgent = async ({ cwd, message }) => {
    seen.push(message); at.most = Math.max(at.most, ++at.now);
    try {
      await wait(150);
      const home = /case-home-(\w+)/.exec(message), m = /case-([\w-]+)/.exec(message);
      const rel = home ? 'web/home.css' : `web/notes-${m[1]}.md`, p = path.join(cwd, rel);
      fs.writeFileSync(p, home ? `body{color:#${home[1]}}\n` : `fix ${m[1]}\n`);
      return { reply: `I changed ${rel}.`, toolCalls: [{ name: 'Edit', input: { file_path: p } }] };
    } finally { at.now--; }
  };
  return { seen, at, runAgent };
}

test('the pool: four findings with fix_parallel 2 run two at a time in two checkouts; all four ship as ONE change, one PR, one release', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); let gh; gh = await startFakeGitHub({ onMerge: (pr) => applyPr(fx, gh, pr) });
  try {
    const { seen, at, runAgent } = agent();
    const w = wiredNight(fx, gh, runAgent, ['a', 'b', 'c', 'd'].map((x) => finding(`case-${x}`)), { fix_parallel: 2 });
    const out = await w.run();
    assert.equal(seen.length, 4); assert.equal(at.most, 2, 'never more than fix_parallel at once, and they did overlap');
    assert.deepEqual(fs.readdirSync(path.join(w.dir, 'fix')).filter((n) => n.startsWith('slot-')).sort(), ['slot-1', 'slot-2'], 'one checkout per pool place');
    assert.equal(gh.st.pulls.length, 1, 'one PR'); assert.equal(gh.st.pulls[0].merged, true);
    const files = gh.files(gh.st.pulls[0]);
    for (const x of ['a', 'b', 'c', 'd']) assert.equal(String(files[`web/notes-${x}.md`]), `fix ${x}\n`);
    const lines = lineOf(out.body), version = /fixed and released (v5\.\d+\.\d+)/.exec(lines[0])[1];
    for (const l of lines) assert.match(l, new RegExp(`已修复并发布 ${version.replace(/\./g, '\\.')}`), 'the same one release for all four');
    assert.equal(pendingLeft(fx.root).length, 0);
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('a conflict: two fixes of the same line each pass alone; the first is kept, the second is left out ALONE with its reason, and the rest still ship', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); let gh; gh = await startFakeGitHub({ onMerge: (pr) => applyPr(fx, gh, pr) });
  try {
    const { runAgent } = agent();
    const out = await wiredNight(fx, gh, runAgent, [finding('case-home-222'), finding('case-home-333'), finding('case-ok')]).run();
    const lines = lineOf(out.body);
    assert.match(lines[0], /已修复并发布/);
    assert.match(lines[1], /没有自动修好：和今晚另一个已通过的修复冲突，没放进合并的改动 · not fixed automatically: it conflicted with another fix that passed tonight/);
    assert.match(lines[2], /已修复并发布/);
    assert.match(out.body, /PATCH_CONFLICT/, 'the technical details say what git refused');
    assert.equal(gh.st.pulls.length, 1);
    const files = gh.files(gh.st.pulls[0]);
    assert.equal(String(files['web/home.css']), 'body{color:#222}\n', 'the first fix of the line, in finding order');
    assert.equal(String(files['web/notes-ok.md']), 'fix ok\n');
    assert.equal(pendingLeft(path.join(fx.d, 'nr', 'fix', 'combine')).length, 0, 'the combine checkout is clean');
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('the combined change refused (CI red, no follow-up): nothing is merged or released for the repo, and each finding says so with the reason', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); const gh = await startFakeGitHub();
  try {
    gh.st.checks = 'failure';
    const { runAgent } = agent();
    const out = await wiredNight(fx, gh, runAgent, [finding('case-a'), finding('case-b')], { ci_retries: 0 }).run();
    for (const l of lineOf(out.body)) {
      assert.match(l, /没有自动修好：今晚单独通过检查的修复合在一起后被拒绝，这个仓库今晚什么都没发布（GitHub CI 没通过） · not fixed automatically: tonight's fixes that passed alone were refused together, so nothing was published for this repo tonight \(GitHub CI failed on it\)/, out.body);
    }
    assert.equal(gh.st.pulls.length, 1, 'one PR was opened for the combined change'); assert.equal(gh.st.pulls[0].merged, undefined, 'never merged');
    assert.equal(pendingLeft(fx.root).length, 0, 'the refused change was discarded');
    assert.doesNotMatch(out.subject, /\bfixed\b/);
  } finally { await gh.close(); rmTemp(fx.d); }
});

// Stand-in lanes: phase A gives each finding a diff named after it; the publish records what it was given.
const lane = ({ tryFix, startFix } = {}) => {
  const published = [], tried = [];
  return { published, tried,
    tryFix: tryFix || (async (a) => { tried.push(a); return { state: 'ready', patch: `diff ${a.request.slice(-12)}\n`, log: [], tries: 1 }; }),
    startFix: startFix || (async (a) => { published.push(a); return { state: 'released', id: 'r1', version: 'v9.0.0', log: [{ turn: 1, head: 'publish: deploying v9.0.0' }] }; }) };
};

test('the deadline in phase A: a try still running then is cut off ("ran out of time"), nothing is published, and fixAll returns at the deadline', async () => {
  let slowEnded = false;
  const l = lane({ tryFix: async (a) => (/f1/.test(a.request) ? { state: 'ready', patch: 'x\n' } : (await wait(1500), slowEnded = true, { state: 'ready', patch: 'y\n' })) });
  const start = Date.now();
  const out = await fixAll([finding('f1'), finding('f2')], { date: 'd', s: S(), deadline: Date.now() + 200, now: Date.now, count: { n: 0 }, work: '/w', ...l });
  assert.ok(Date.now() - start < 1200, 'it did not wait for the slow try'); assert.equal(slowEnded, false);
  assert.deepEqual(out.fixes.map((f) => [f.state, f.reason]), [['failed', 'deadline'], ['failed', 'deadline']], 'the kept one has no time left to publish either');
  assert.equal(l.published.length, 0, 'nothing published, nothing half-published');
  assert.match(fixStatusWords(out.fixes[1]), /时间用完了.* · not fixed automatically: ran out of time/);
  await wait(1400);   // the cut-off try ends by itself (in its own checkout, discarded by the lane)
});

test('the deadline in phase B: a combine step that ends past it leaves every fix unpublished, each "ran out of time"; no publish starts', async () => {
  let clock = 1000;
  const deadline = 5000;
  const l = lane();
  const tryFix = async (a) => { if (a.patches) { clock = deadline + 1; return { state: 'ready', patch: 'z\n' }; } return l.tryFix(a); };
  const out = await fixAll([finding('f1'), finding('f2'), finding('f3')], { date: 'd', s: S(), deadline, now: () => clock, count: { n: 0 }, work: '/w', tryFix, startFix: l.startFix });
  assert.deepEqual(out.fixes.map((f) => [f.state, f.reason]), [['failed', 'deadline'], ['failed', 'deadline'], ['failed', 'deadline']]);
  assert.equal(l.published.length, 0, 'no publish once the deadline passed');
});

test('one publish per repo: the passing fixes go out in ONE startFix call, in finding order, with the combined request; the failed one is not in it', async () => {
  const l = lane();
  const tryFix = async (a) => (/f2/.test(a.request) && !a.patches ? { state: 'failed', why: 'Checks failed', text: 'Could not fix' } : l.tryFix(a));
  const out = await fixAll([finding('f1'), finding('f2'), finding('f3')], { date: 'd', s: S(), deadline: Date.now() + 60000, now: Date.now, count: { n: 0 }, work: '/w', tryFix, startFix: l.startFix });
  assert.equal(l.published.length, 1);
  const [p] = l.published;
  assert.equal(p.patches.length, 2); assert.match(p.request, /1\. web\/home\.css:1 \[medium\] f1/); assert.match(p.request, /2\. web\/home\.css:1 \[medium\] f3/);
  assert.equal(p.retries, 0, 'the combined change is never re-made by a model; a CI follow-up still may be (ci_retries)'); assert.equal(p.ciRetries, S().ci_retries);
  assert.deepEqual(out.fixes.map((f) => [f.state, f.reason || f.version]), [['released', 'v9.0.0'], ['failed', 'checks'], ['released', 'v9.0.0']]);
  assert.deepEqual(out.log, [{ turn: 1, head: 'publish: deploying v9.0.0' }], 'the publish\'s attempts, once for the project');
  assert.equal(l.tried.filter((a) => a.patches).length, 1, 'one combine check: f3 on top of f1 (f1 passed alone)');
});
