// 一次只做一个改动 · The core lane's lock: one core change in flight per node (docs/adr/0044 §1).
// <selfpub_root>/.lock holds who owns it: { pid, proc, owner, host, boot, start, at }.
//   proc  — a random id of THIS process (its lineage); pid alone is not an identity: in a container the
//           node is PID 1 after every restart, so a dead run's "PID 1" looked alive forever (2026-11-27).
//   owner — a random id of this acquisition: release removes only its own lock.
//   start — the owner pid's start time (Linux /proc), so a reused pid is told apart.
// The holder touches the file every maxAge/HEARTBEATS_PER_AGE, so a running publish is never stolen; a lock
// whose owner is gone, or that stopped beating for maxAgeMs (selfpub_lock_max_ms, read per acquire), is reclaimed.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PublishError } from '../publish/collect.mjs';

export const DEFAULT_LOCK_MAX_MS = 30 * 60 * 1000;   // many sync git calls (120 s timeout each) can block a beat in a row
export const MIN_LOCK_MAX_MS = 5 * 60 * 1000;        // floor for the config value: above one blocked git call with room to spare
export const HEARTBEATS_PER_AGE = 6;                 // beats per max age: several may be missed before the lock expires
export const REAP_STALE_MS = 60 * 1000;              // a reaper holds its marker for a moment; one this old crashed mid-reap
const MAX_REAP_GENS = 8;                             // crashed reapers passed over for one lock before giving up
const SAFE_KEY = /^[\w-]{1,64}$/;                    // a marker name part: the owner uuid, never path syntax from the file
const PROC_ID = crypto.randomUUID();
// Owners held right now in this process. A sync git call (up to 120 s each, several in a row) blocks the
// heartbeat timer, so a lock of ours can look older than max age while its publish is still running:
// for our own process, this set — not the file's age — decides.
const HELD = new Set();

export const lockOptions = (cfg = {}) => {
  const ms = Number(cfg.selfpub_lock_max_ms);
  return { maxAgeMs: Number.isFinite(ms) && ms > 0 ? Math.max(MIN_LOCK_MAX_MS, ms) : DEFAULT_LOCK_MAX_MS };
};

const readOr = (f, fallback) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return fallback; /* not Linux, or no /proc: that check is skipped */ } };
// Field 22 of /proc/<pid>/stat (start time in ticks since boot); the comm field may hold spaces, so split after ')'.
export const startOf = (pid) => { const s = readOr(`/proc/${pid}/stat`, ''); return s ? s.slice(s.lastIndexOf(')') + 2).split(' ')[19] || null : null; };
export const hostIdentity = () => ({ host: os.hostname(), boot: readOr('/proc/sys/kernel/random/boot_id', null) });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; /* EPERM: alive, another uid */ } };
const localEnv = () => ({ proc: PROC_ID, pid: process.pid, ...hostIdentity(), alive, startOf, held: (o) => HELD.has(o) });

// Why the lock is stale ('' = respected). rec: the parsed file; ageMs: since its last beat.
export function lockVerdict(rec, ageMs, maxAgeMs, env) {
  if (rec.proc === env.proc) return env.held(rec.owner) ? '' : 'released';   // ours: held now, whatever its age
  if (ageMs > maxAgeMs) return 'expired';
  if (rec.host !== env.host) return '';                // another machine's process: cannot be checked, only age reclaims it
  if (rec.boot && env.boot && rec.boot !== env.boot) return 'rebooted';
  if (rec.pid === env.pid) return 'pid-reused';        // our pid but not our process: a previous run (the PID-1 case)
  if (!env.alive(rec.pid)) return 'dead';
  const now = rec.start ? env.startOf(rec.pid) : null;
  return now && now !== rec.start ? 'pid-reused' : '';
}

function readLock(f) {
  let text, st;
  try { text = fs.readFileSync(f, 'utf8'); st = fs.statSync(f); } catch { return null; /* no lock file: nothing to reclaim */ }
  let rec;
  try { rec = JSON.parse(text); } catch { rec = null; /* the old pid-only format, or garbage */ }
  return { rec: rec && typeof rec === 'object' && Number.isInteger(rec.pid) ? rec : null, ageMs: Date.now() - st.mtimeMs, ino: st.ino };
}
// Which lock this is: its owner id, unique per acquisition; the old format has none, so its inode.
const keyOf = (l) => (l.rec && SAFE_KEY.test(String(l.rec.owner)) ? l.rec.owner : `ino${l.ino}`);
const ageOf = (f) => { try { return Date.now() - fs.statSync(f).mtimeMs; } catch { return 0; /* gone: its reaper just finished */ } };

// Conditional unlink ("remove lock K only if it is still K"), which POSIX lacks. Removing K first takes the
// exclusive marker <f>.reap-K-<gen> (O_EXCL); only its holder re-reads and unlinks, and K is unique, so the
// re-read cannot be overtaken: no newer lock is ever removed. A marker older than REAP_STALE_MS was left by a
// reaper that died mid-reap; the next generation passes it. Returns nothing: the caller then tries to create.
function removeLockIf(f, key, stillStale) {
  for (let gen = 0; gen < MAX_REAP_GENS; gen++) {
    const marker = `${f}.reap-${key}-${gen}`;
    try { fs.writeFileSync(marker, '', { flag: 'wx', mode: 0o600 }); } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      if (ageOf(marker) <= REAP_STALE_MS) return;   // another process is removing K right now
      continue;
    }
    try { const l = readLock(f); if (l && keyOf(l) === key && stillStale(l)) fs.rmSync(f, { force: true }); }
    finally { for (let g = 0; g <= gen; g++) fs.rmSync(`${f}.reap-${key}-${g}`, { force: true }); }
    return;
  }
}

// Write-then-link: the lock appears whole or not at all, so a reader never sees it half written.
function createLock(f, rec) {
  const tmp = `${f}.${rec.owner}`;
  fs.writeFileSync(tmp, JSON.stringify(rec), { mode: 0o600 });
  try { fs.linkSync(tmp, f); return true; } catch (e) { if (e.code === 'EEXIST') return false; throw e; } finally { fs.rmSync(tmp, { force: true }); }
}

// A reaper that died after removing lock K but before its marker left .lock.reap-K-<gen>, and K never comes back
// (owner ids are unique), so no later reap clears it (R13 review). The next holder sweeps old markers of any lock
// but its own: with the lock ours, every other K is gone, and a reaper still running on K finds our lock, not K.
function sweepMarkers(root, owner) {
  try {
    for (const n of fs.readdirSync(root)) {
      const p = path.join(root, n);
      if (n.startsWith('.lock.reap-') && !n.startsWith(`.lock.reap-${owner}-`) && ageOf(p) > REAP_STALE_MS) fs.rmSync(p, { force: true });
    }
  } catch { /* housekeeping only: a marker left over is harmless (the next generation passes it) and the lock is already ours */ }
}

const ownedBy = (f, owner) => { const l = readLock(f); return !!(l && l.rec && l.rec.owner === owner); };

// Returns a release function; a held lock refuses (IN_FLIGHT). The old pid-only file predates this code
// (the node restarted to load it), so it is stale. Reclaim and release both go through removeLockIf.
export function acquireLock(root, { maxAgeMs = DEFAULT_LOCK_MAX_MS } = {}) {
  const f = path.join(root, '.lock');
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const env = localEnv();
  const stale = (l) => !l.rec || !!lockVerdict(l.rec, l.ageMs, maxAgeMs, env);
  const held = readLock(f);
  if (held && stale(held)) removeLockIf(f, keyOf(held), stale);
  const owner = crypto.randomUUID();
  const rec = { pid: env.pid, proc: env.proc, owner, host: env.host, boot: env.boot, start: startOf(env.pid), at: Date.now() };
  if (!createLock(f, rec)) throw new PublishError('IN_FLIGHT', '已有一个 superelf 改动在进行 · Another superelf change is already in progress');
  HELD.add(owner);
  sweepMarkers(root, owner);
  const beat = setInterval(() => {
    try { if (ownedBy(f, owner)) { const t = new Date(); fs.utimesSync(f, t, t); } }
    catch { /* a missed beat is safe: the lock only expires after HEARTBEATS_PER_AGE of them */ }
  }, Math.max(1, Math.floor(maxAgeMs / HEARTBEATS_PER_AGE)));
  beat.unref();
  return () => { clearInterval(beat); HELD.delete(owner); removeLockIf(f, owner, () => true); };
}
