// 跟上新版本 · Bring a waiting core change up to date (docs/adr/0050). A change is the agent's edits, uncommitted,
// on the commit it was made on (change.base). When main has moved since (a release, a new data file such as
// web/shell-parts.json), its checks and its Try it were of an old superelf: the 2026-11-28 skins change was made
// on v5.38.12, registered its part in the old code list, and Try it on v5.39.0 drew nothing new.
//   latestMain   — a lock-free look at GitHub's main, into a private ref (origin/main, which the diffs use, is untouched);
//   rebaseChange — under the lane's lock: the edits replayed onto GitHub's main. A conflict puts the tree back byte
//                  for byte on the old base and names the files; nothing is half-applied.
// origin/main is what every diff of the open change is taken against (lib/selfpub/checkout.mjs changedPaths), so it
// is kept EQUAL to the change's base: it moves only when the change moves (a clean rebase, a redo), never on a look.
//   builtOnOldShell — the copy still has no web/shell-parts.json, or registers a part in lib/shellhtml.mjs code.
// Only git runs here (hooks off, scrubbed env: lib/selfpub/checkout.mjs git); no agent-written code ever runs.
import fs from 'node:fs';
import path from 'node:path';
import { PublishError } from '../publish/collect.mjs';
import { git, GIT_TIMEOUT_MS } from './checkout.mjs';
import { PARTS_FILE } from '../shell-parts.mjs';

export const LATEST_REF = 'refs/selfpub/latest';
export const DEFAULT_LATEST_MS = 15000;   // the sheet waits on this look: a slow GitHub costs seconds, not the 120 s of a lane git call
const SNAP_ID = ['-c', 'user.name=superelf', '-c', 'user.email=superelf@invalid'];
const nulList = (s) => s.split('\0').filter(Boolean);

// GitHub's main now, without moving origin/main (--refmap= turns off the update of the tracking ref).
export function latestMain(dir, { timeoutMs = DEFAULT_LATEST_MS } = {}) {
  git(dir, ['fetch', '-q', '--no-tags', '--refmap=', 'origin', `+refs/heads/main:${LATEST_REF}`], { timeout: timeoutMs });
  return git(dir, ['rev-parse', LATEST_REF]).trim();
}

// A shell-parts entry added in CODE ('[ \'/* PA_X */\', …'), the list as it was before web/shell-parts.json.
const CODE_PART_RE = /^\+\s*\[\s*'(?:\/\*|<!--)\s*PA_[A-Z0-9_]+/m;
export function builtOnOldShell(dir) {
  if (!fs.existsSync(path.join(dir, 'web', PARTS_FILE))) return true;
  return CODE_PART_RE.test(git(dir, ['diff', '--no-color', 'origin/main', '--', 'lib/shellhtml.mjs']));
}

// What the Publish sheet shows: is main ahead (null = could not ask GitHub), and is this an old-shell copy.
export function staleness(dir, change, { timeoutMs } = {}) {
  let behind = null;
  try { behind = latestMain(dir, { timeoutMs }) !== change.base; }
  catch { behind = null; /* offline or a fetch racing another: unknown; the old-shell test below is local and still says it */ }
  return { behind, oldShell: builtOnOldShell(dir) };
}

export const setOriginMain = (dir, sha) => git(dir, ['update-ref', 'refs/remotes/origin/main', sha]);

// → { ok: true, base, moved } or { ok: false, base, to, conflicts }. The caller holds the lane's lock.
export function rebaseChange(dir, change) {
  if (git(dir, ['rev-parse', 'HEAD']).trim() !== change.base) throw new PublishError('SNAPSHOT_CHANGED', '代码副本不在这个改动的基础版本上 · The checkout is not on this change\'s base');
  const to = latestMain(dir, { timeoutMs: GIT_TIMEOUT_MS });
  if (to === change.base) return { ok: true, base: to, moved: false };
  git(dir, ['add', '-A']);
  git(dir, [...SNAP_ID, 'commit', '-q', '--no-verify', '--allow-empty', '-m', 'snapshot']);
  const snap = git(dir, ['rev-parse', 'HEAD']).trim();
  try { git(dir, [...SNAP_ID, 'rebase', '-q', '--onto', to, change.base]); }
  catch {   // a conflict (or a rebase git would not start): reported to the owner as not updated, the tree restored below
    let conflicts = [];
    try { conflicts = nulList(git(dir, ['diff', '--name-only', '--diff-filter=U', '-z'])); } catch { conflicts = []; /* the list is a courtesy; the restore below is what matters */ }
    try { git(dir, ['rebase', '--abort']); } catch { /* no rebase left to abort (it failed before starting): the hard reset restores the tree */ }
    git(dir, ['reset', '-q', '--hard', snap]);
    git(dir, ['reset', '-q', '--mixed', change.base]);
    return { ok: false, base: change.base, to, conflicts };   // origin/main untouched: the change's diff is still against its own base
  }
  setOriginMain(dir, to);
  git(dir, ['reset', '-q', '--mixed', to]);   // the edits stay in the tree, uncommitted, on the new base: as the lane left them
  return { ok: true, base: to, moved: true };
}
