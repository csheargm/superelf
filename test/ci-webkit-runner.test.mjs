// Where the WebKit suites run · WebKit 测试在哪台机器上跑 (docs/adr/0059-webkit-ci-on-the-mini.md)
//
// Pushes to main run the WebKit job on the owner's self-hosted Mac mini; everything else, above all a pull request
// (a fork's code), runs on GitHub's macos-latest. This runs the decision script ci.yml's changes job runs, under each trigger, and pins
// that no other job can reach the self-hosted runner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { skipIf } from './helpers-skip.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const WF = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
const noBash = skipIf(process.platform === 'win32', 'posix-only', 'runs the decision script with bash');

const WHERE = path.join(ROOT, '.github/ci-webkit-where.sh');

// Runs the decision script as ci.yml's changes job does, with the env the workflow step passes it.
function decide(env) {
  const r = spawnSync('bash', [WHERE], { env: { PATH: process.env.PATH, SWITCH: '', ...env }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split('\n');
  assert.equal(lines.length, 1, `CONTROL: one output line: ${r.stdout}`);
  assert.match(lines[0], /^webkit=\{/);
  return JSON.parse(lines[0].slice('webkit='.length));
}

test('a push to main runs WebKit on the mini; a pull request never does', { skip: noBash }, () => {
  const main = decide({ EVENT: 'push', REF: 'refs/heads/main' });
  assert.deepEqual(main.runs_on, ['self-hosted', 'mini']);
  assert.equal(main.mini, true);
  assert.deepEqual(main.shards, Array.from({ length: main.total }, (_, i) => i + 1), 'the shard list matches the total');
  assert.ok(Number.isInteger(main.concurrency) && main.concurrency >= 1, `a concurrency is set: ${main.concurrency}`);
  for (const env of [
    { EVENT: 'pull_request', REF: 'refs/pull/7/merge' },
    { EVENT: 'pull_request', REF: 'refs/heads/main' },        // whatever a fork names its branch
    { EVENT: 'push', REF: 'refs/heads/feature' },
    { EVENT: 'workflow_dispatch', REF: 'refs/heads/main' },
    { EVENT: 'push', REF: 'refs/heads/main', SWITCH: 'macos-latest' },   // the owner's switch back (ADR 0059)
  ]) {
    const w = decide(env);
    assert.equal(w.runs_on, 'macos-latest', JSON.stringify(env));
    assert.equal(w.mini, false);
    assert.deepEqual([w.shards, w.total, w.concurrency], [[1, 2, 3], 3, 1], 'the GitHub-hosted shape is unchanged');
  }
});

test('the floor per file is the same in both shapes, and no gate is weaker (R14)', { skip: noBash }, () => {
  const mini = decide({ EVENT: 'push', REF: 'refs/heads/main' });
  const hosted = decide({ EVENT: 'pull_request', REF: 'refs/pull/7/merge' });
  // A job runs 1/total of the files, so min_tests * total is the floor for the whole list: equal in both shapes.
  assert.equal(mini.min_tests * mini.total, hosted.min_tests * hosted.total, 'the same floor for the whole WebKit list');
  assert.ok(hosted.min_tests >= 15, 'the hosted shard floor is not lowered');
});

test('only the WebKit shard job can reach the self-hosted runner, and it reads the decision', () => {
  const code = (txt) => txt.split('\n').filter((l) => !/^\s*#/.test(l));
  assert.deepEqual(code(WF).filter((l) => /self-hosted/.test(l)), [], 'ci.yml itself never names the self-hosted runner');
  assert.equal(code(fs.readFileSync(WHERE, 'utf8')).filter((l) => /self-hosted/.test(l)).length, 1, 'only the decision names it, once');
  const changes = WF.split('\n  changes:\n')[1].split(/\n {2}[a-z][\w-]*:\n/)[0];
  assert.match(changes, /webkit: \$\{\{ steps\.w\.outputs\.webkit \}\}/, 'the changes job exports the decision');
  assert.match(changes, /SWITCH: \$\{\{ vars\.WEBKIT_RUNNER \}\}\n\s+run: bash \.github\/ci-webkit-where\.sh \| tee -a "\$GITHUB_OUTPUT"/,
    'from the script, with the run-time switch');
  const job = WF.split('\n  e2e-webkit-shard:\n')[1].split(/\n {2}[a-z][\w-]*:\n/)[0];
  assert.match(job, /runs-on: \$\{\{ fromJSON\(needs\.changes\.outputs\.webkit\)\.runs_on \}\}/);
  assert.match(job, /shard: \$\{\{ fromJSON\(needs\.changes\.outputs\.webkit\)\.shards \}\}/);
  assert.match(job, /--test-shard=\$\{\{ matrix\.shard \}\}\/\$SHARD_TOTAL/);
  assert.match(job, /--test-concurrency=\$TEST_CONCURRENCY/);
  assert.match(job, /timeout-minutes: \d+/, 'a job-level time cap');
  assert.match(job, /PLAYWRIGHT_VERSION: \d+\.\d+\.\d+/, 'Playwright stays pinned');
  assert.equal((job.match(/bash \.github\/ci-reap\.sh/g) || []).length, 2, 'the reaper runs before and after the tests');
  assert.match(job, /if: always\(\) && fromJSON\(needs\.changes\.outputs\.webkit\)\.mini\n\s+shell: bash\n\s+run: bash \.github\/ci-reap\.sh/,
    'the after-reap runs even when the tests failed');
  assert.match(job, /if: \$\{\{ !fromJSON\(needs\.changes\.outputs\.webkit\)\.mini \}\}\n\s+uses: actions\/cache@/, 'no cache step on the mini');
  const otherRunsOn = [...WF.matchAll(/^ {4}runs-on: (.+)$/gm)].map((m) => m[1]).filter((v) => /fromJSON|self-hosted|mini/.test(v));
  assert.equal(otherRunsOn.length, 1, `only one job picks its machine at run time: ${otherRunsOn}`);
});
