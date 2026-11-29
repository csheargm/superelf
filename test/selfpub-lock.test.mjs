// The core lane's one-change-at-a-time lock (lib/selfpub/lock.mjs, docs/adr/0044 §1).
// SCAR (2026-11-27): in the container the lock file said "1"; PID 1 is always alive there (it is the
// node itself after a restart), so the old pid-only rule never reclaimed it and it was removed by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { acquireLock, lockVerdict, lockOptions, hostIdentity, DEFAULT_LOCK_MAX_MS, MIN_LOCK_MAX_MS, REAP_STALE_MS } from '../lib/selfpub/lock.mjs';
import { rmTemp } from './helpers-tmp.mjs';

// A file:// URL, not a path: on Windows `import 'D:\\...'` is read as a URL with scheme d: (CI 2026-11-27).
const LOCK_MODULE = new URL('../lib/selfpub/lock.mjs', import.meta.url).href;
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'selfpub-lock-')));
const lockFile = (d) => path.join(d, '.lock');
const writeRec = (d, rec) => fs.writeFileSync(lockFile(d), JSON.stringify(rec));
const backdate = (d, ms) => { const t = new Date(Date.now() - ms); fs.utimesSync(lockFile(d), t, t); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A child node process that takes the lock and holds it (heartbeating) until killed.
async function holder(d, maxAgeMs) {
  const src = `import { acquireLock } from ${JSON.stringify(LOCK_MODULE)};
    acquireLock(${JSON.stringify(d)}, { maxAgeMs: ${maxAgeMs} }); process.stdout.write('held\\n'); setInterval(() => {}, 1000);`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', src], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => { child.stdout.once('data', resolve); child.once('exit', (c) => reject(new Error(`holder exited ${c}`))); });
  return child;
}
const stop = (child) => new Promise((r) => { child.once('exit', r); child.kill('SIGKILL'); });

test('PID-1 lock left by a previous container run is reclaimed (the 2026-11-27 incident)', () => {
  const d = tmp();
  try {
    // The new node is PID 1 again: same pid, same host, same boot — but a different process.
    writeRec(d, { pid: process.pid, proc: 'previous-container-run', ...hostIdentity(), at: Date.now() });
    acquireLock(d)();
    // The literal incident file: the old format, just "1".
    fs.writeFileSync(lockFile(d), '1');
    acquireLock(d)();
  } finally { rmTemp(d); }
});

test('PID 1 alive but started at a different time (another process owns pid 1 now): stale', () => {
  const rec = { pid: 1, proc: 'old', host: 'h', boot: 'b', start: '100' };
  const env = { proc: 'new', pid: 7, host: 'h', boot: 'b', alive: () => true, startOf: () => '999', held: () => false };
  assert.equal(lockVerdict(rec, 0, 60000, env), 'pid-reused');
  assert.equal(lockVerdict(rec, 0, 60000, { ...env, startOf: () => '100' }), '', 'CONTROL: the same start identity is the live owner');
  assert.equal(lockVerdict(rec, 0, 60000, { ...env, boot: 'other' }), 'rebooted');
  assert.equal(lockVerdict(rec, 0, 60000, { ...env, alive: () => false }), 'dead');
  assert.equal(lockVerdict({ ...rec, host: 'elsewhere' }, 0, 60000, env), '', 'an owner on another host cannot be checked: only age reclaims it');
  assert.equal(lockVerdict({ ...rec, host: 'elsewhere' }, 60001, 60000, env), 'expired');
});

test('a live lock is respected: in this process and held by another running process', async () => {
  const d = tmp();
  let child;
  try {
    const rel = acquireLock(d);
    assert.throws(() => acquireLock(d), { code: 'IN_FLIGHT' });
    rel();
    child = await holder(d, DEFAULT_LOCK_MAX_MS);
    assert.throws(() => acquireLock(d), { code: 'IN_FLIGHT' }, 'a running publish in another process keeps its lock');
    await stop(child); child = null;
    acquireLock(d)();   // its process is gone: reclaimed
  } finally { if (child) await stop(child); rmTemp(d); }
});

test('a held lock heartbeats: past max age, a live holder is never stolen', async () => {
  const d = tmp();
  // 1.5 s, not 0.4 s: a Windows runner can stall the holder's ~66 ms beat timer past 400 ms (CI 46206708788).
  const maxAgeMs = 1500;
  let child;
  try {
    child = await holder(d, maxAgeMs);
    await sleep(maxAgeMs * 2);
    assert.throws(() => acquireLock(d, { maxAgeMs }), { code: 'IN_FLIGHT' });
    const own = tmp();
    const rel = acquireLock(own, { maxAgeMs });
    backdate(own, maxAgeMs * 10);
    await sleep(maxAgeMs);
    assert.ok(Date.now() - fs.statSync(lockFile(own)).mtimeMs < maxAgeMs, 'this process beats its own lock too');
    rel(); rmTemp(own);
  } finally { if (child) await stop(child); rmTemp(d); }
});

test('our own held lock is never stolen, even when a blocked heartbeat lets it look older than max age', () => {
  const d = tmp();
  try {
    const rel = acquireLock(d, { maxAgeMs: 60000 });
    backdate(d, 60001 * 10);   // sync git calls blocked the beat timer
    assert.throws(() => acquireLock(d, { maxAgeMs: 60000 }), { code: 'IN_FLIGHT' }, 'a running publish in this process keeps its lock');
    rel();
    acquireLock(d, { maxAgeMs: 60000 })();
  } finally { rmTemp(d); }
  const env = { proc: 'me', pid: 7, host: 'h', boot: 'b', alive: () => true, startOf: () => null, held: () => false };
  assert.equal(lockVerdict({ pid: 7, proc: 'me', owner: 'gone', host: 'h' }, 0, 60000, env), 'released', 'ours but no longer held: stale');
});

test('age-based expiry: an owner that stopped beating past max age is reclaimed', () => {
  const d = tmp();
  try {
    // An owner on another host (a shared volume): liveness cannot be checked, so only age decides.
    writeRec(d, { pid: 4242, proc: 'other', host: 'other-host', boot: 'x', at: Date.now() });
    assert.throws(() => acquireLock(d, { maxAgeMs: 60000 }), { code: 'IN_FLIGHT' }, 'CONTROL: young, it is respected');
    backdate(d, 60001);
    acquireLock(d, { maxAgeMs: 60000 })();
  } finally { rmTemp(d); }
});

test('release removes only its own lock, never one that replaced it', () => {
  const d = tmp();
  try {
    const rel = acquireLock(d);
    writeRec(d, { pid: 4242, proc: 'other', host: 'other-host', at: Date.now() });   // reclaimed and re-taken elsewhere
    rel();
    assert.ok(fs.existsSync(lockFile(d)), 'the newer owner keeps its lock');
  } finally { rmTemp(d); }
});

test('max lock age is config read at use time, with a floor', () => {
  assert.equal(lockOptions({}).maxAgeMs, DEFAULT_LOCK_MAX_MS);
  assert.equal(lockOptions({ selfpub_lock_max_ms: 3600000 }).maxAgeMs, 3600000);
  assert.equal(lockOptions({ selfpub_lock_max_ms: 1 }).maxAgeMs, MIN_LOCK_MAX_MS, 'a tiny value cannot let a slow git call lose its lock');
  assert.equal(lockOptions({ selfpub_lock_max_ms: 'x' }).maxAgeMs, DEFAULT_LOCK_MAX_MS);
});

// Children that each wait for the same instant, then try to take the lock and hold it (alive) until killed.
// Each child pauses before it unlinks the lock (child i by i * PAUSE_MS): the scheduler pause between "judged
// stale" and "unlinked" that the race needs, made certain instead of left to luck. No hook in lock.mjs: the
// child wraps fs.rmSync, which lock.mjs looks up on the shared fs object at each call. The start is a barrier,
// not a clock: every child says "ready" and spins until the go file exists, so a slow start under load can
// never spread them out past the overlap (R13 review 2026-11-28).
const PAUSE_MS = 40;
const lines = (c) => { const q = [], waiting = []; let buf = '';
  c.stdout.on('data', (b) => { buf += b; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); (waiting.shift() || ((x) => q.push(x)))(l); } });
  return () => (q.length ? Promise.resolve(q.shift()) : new Promise((r, j) => { waiting.push(r); c.once('exit', (code) => j(new Error(`reclaimer exited ${code}`))); })); };
async function reclaimers(d, count, maxAgeMs) {
  const go = path.join(path.dirname(d), `${path.basename(d)}.go`);
  const kids = Array.from({ length: count }, (_, i) => spawn(process.execPath, ['--input-type=module', '-e', `
    import fs from 'node:fs';
    import { acquireLock } from ${JSON.stringify(LOCK_MODULE)};
    const rm = fs.rmSync;
    fs.rmSync = (p, o) => { if (String(p).endsWith('.lock')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${i * PAUSE_MS}); return rm(p, o); };
    process.stdout.write('ready\\n');
    while (!fs.existsSync(${JSON.stringify(go)})) {}
    let out; try { acquireLock(${JSON.stringify(d)}, { maxAgeMs: ${maxAgeMs} }); out = 'won'; } catch (e) { out = e.code || String(e); }
    process.stdout.write(out + '\\n'); setInterval(() => {}, 1000);`], { stdio: ['ignore', 'pipe', 'inherit'] }));
  const next = kids.map(lines);
  try {
    assert.deepEqual(await Promise.all(next.map((n) => n())), kids.map(() => 'ready'));
    fs.writeFileSync(go, '');
    return await Promise.all(next.map((n) => n()));
  } finally { fs.rmSync(go, { force: true }); await Promise.all(kids.map(stop)); }
}

// GPT review 2026-11-28: reclaim was check-then-unlink, so a second process that judged the SAME stale lock
// stale unlinked the first one's NEW lock and took it too: two publishes in one checkout at once.
test('concurrent reclaimers of one stale lock: exactly one wins', async () => {
  const ROUNDS = 3, KIDS = 4, maxAgeMs = 60000;
  for (let round = 0; round < ROUNDS; round++) {
    const d = tmp();
    try {
      writeRec(d, { pid: 4242, proc: 'other', owner: `stale-${round}`, host: 'other-host', at: Date.now() });
      backdate(d, maxAgeMs * 2);
      const said = await reclaimers(d, KIDS, maxAgeMs);
      assert.equal(said.filter((s) => s === 'won').length, 1, `round ${round}: ${said.join(',')}`);
      assert.ok(said.every((s) => s === 'won' || s === 'IN_FLIGHT'), said.join(','));
    } finally { rmTemp(d); }
  }
});

test('reap marker: one in progress defers, one left by a crashed reaper is passed over, none is left behind', () => {
  const d = tmp();
  const maxAgeMs = 60000;
  const marker = path.join(d, '.lock.reap-gone-0');
  try {
    writeRec(d, { pid: 4242, proc: 'other', owner: 'gone', host: 'other-host', at: Date.now() });
    backdate(d, maxAgeMs * 2);
    fs.writeFileSync(marker, '');
    assert.throws(() => acquireLock(d, { maxAgeMs }), { code: 'IN_FLIGHT' }, 'another process is reaping it right now');
    const t = new Date(Date.now() - REAP_STALE_MS - 1000); fs.utimesSync(marker, t, t);
    acquireLock(d, { maxAgeMs })();
    assert.deepEqual(fs.readdirSync(d), [], 'lock, markers and temp files are all gone');
  } finally { rmTemp(d); }
});

// R13 review 2026-11-28: a reaper that crashed after removing the lock but before its marker left the marker
// for good (its lock id never comes back). The next holder sweeps old markers; a fresh one (a reaper at work) stays.
test('a marker left by a reaper that crashed after its unlink is swept by the next holder', () => {
  const d = tmp();
  try {
    const old = path.join(d, '.lock.reap-crashed-0'), fresh = path.join(d, '.lock.reap-busy-0');
    fs.writeFileSync(old, ''); fs.writeFileSync(fresh, '');
    const t = new Date(Date.now() - REAP_STALE_MS - 1000); fs.utimesSync(old, t, t);
    const rel = acquireLock(d);
    assert.ok(!fs.existsSync(old), 'the orphan marker is gone');
    assert.ok(fs.existsSync(fresh), 'CONTROL: a marker a reaper may still hold is left alone');
    rel(); fs.rmSync(fresh);
    assert.deepEqual(fs.readdirSync(d), []);
  } finally { rmTemp(d); }
});
