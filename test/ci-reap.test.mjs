// The self-hosted runner's process reaper · 自托管运行器的进程清理 (.github/ci-reap.sh, docs/adr/0059)
//
// The WebKit job on the Mac mini runs .github/ci-reap.sh before and after its tests, so a server or browser left by
// a cancelled job cannot starve the next one. It must stop every process that carries the job mark and nothing else.
// The test uses a fake mark of its own (CI_REAP_MARK), so it can never touch a real CI job's processes. macOS only:
// the script reads other processes' environment with BSD `ps -E`, and only the mini runs it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { skipIf } from './helpers-skip.mjs';

const REAP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.github', 'ci-reap.sh');
const notMac = skipIf(process.platform !== 'darwin', 'darwin-only', 'ci-reap.sh reads process environments with BSD ps -E');
// A node child, not /bin/sleep: macOS hides the environment of its own platform binaries from `ps -E` (a known limit
// of the reaper, written down in the script); the leftovers that matter, web.mjs servers and Playwright's WebKit, show it.
const IDLE = ['-e', 'setTimeout(() => {}, 60_000)'];
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('ci-reap stops every marked process and leaves an unmarked one running', { skip: notMac, timeout: 30_000 }, async () => {
  const mark = `pa-reap-test-${process.pid}-${Date.now()}`;
  const env = { ...process.env, RUNNER_TRACKING_ID: mark };
  const marked = spawn(process.execPath, IDLE, { env, stdio: 'ignore' });
  const plain = { ...process.env }; delete plain.RUNNER_TRACKING_ID;
  const decoy = spawn(process.execPath, IDLE, { env: plain, stdio: 'ignore' });
  const markedExit = new Promise((r) => marked.on('exit', (code, signal) => r(signal)));
  try {
    await new Promise((r) => setTimeout(r, 200));   // guessed: time for both to exec
    assert.ok(alive(marked.pid) && alive(decoy.pid), 'CONTROL: both are running before the reap');
    const r = spawnSync('bash', [REAP], { env: { ...env, CI_REAP_MARK: mark }, encoding: 'utf8', timeout: 20_000 });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, new RegExp(`stopping\\s+${marked.pid} \\S*node -e setTimeout`), 'it names what it stopped');
    assert.equal(await markedExit, 'SIGTERM', 'the marked process was stopped');
    assert.ok(alive(decoy.pid), 'the unmarked process (the owner\'s, in real use) still runs');
    const again = spawnSync('bash', [REAP], { env: { ...env, CI_REAP_MARK: mark }, encoding: 'utf8', timeout: 20_000 });
    assert.match(again.stdout, /no leftover job processes/, 'a second reap finds nothing');
  } finally { marked.kill('SIGKILL'); decoy.kill('SIGKILL'); }
});

test('ci-reap fails when the runner does not mark processes, so cleanup is never a silent no-op', { skip: notMac }, () => {
  const env = { ...process.env }; delete env.RUNNER_TRACKING_ID;
  const r = spawnSync('bash', [REAP], { env, encoding: 'utf8', timeout: 20_000 });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /RUNNER_TRACKING_ID is not set/);
});
