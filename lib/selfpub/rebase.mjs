// 跟上新版本 · Bring a waiting core change up to date (docs/adr/0050). A change is the agent's edits, uncommitted,
// on the commit it was made on (change.base). When main has moved since (a release, a new data file such as
// web/shell-parts.json), its checks and its Try it were of an old superelf: the 2026-11-28 skins change was made
// on v5.38.12, registered its part in the old code list, and Try it on v5.39.0 drew nothing new.
//   latestMain   — under the lane's lock: GitHub's main, into a private ref (origin/main, which the diffs use, is untouched);
//   peekMain     — the sheet's look, lock-free and async (never blocks the node), into its OWN ref (no ref-lock race);
//   rebaseChange — under the lane's lock: the edits replayed onto GitHub's main. A conflict, or a pending file the new
//                  main's .gitignore would hide, puts the tree back byte for byte on the old base and names the files.
//                  The snapshot is kept in a per-change rescue ref until the caller has saved the new base
//                  (clearRescue): a restart or a throw in between is repaired on the next call, from the record.
// origin/main is what every diff of the open change is taken against (lib/selfpub/checkout.mjs changedPaths), so it
// is kept EQUAL to the change's base: it moves only when the change moves (a clean rebase, a redo), never on a look.
//   builtOnOldShell — the copy still has no web/shell-parts.json, or registers a part in lib/shellhtml.mjs code.
// Only git runs here (hooks off, scrubbed env: lib/selfpub/checkout.mjs git); no agent-written code ever runs.
import fs from 'node:fs';
import path from 'node:path';
import { PublishError } from '../publish/collect.mjs';
import { git, gitAsync, snapshotCommit, changedPaths, GIT_TIMEOUT_MS, SNAPSHOT_MSG, SNAPSHOT_EMAIL } from './checkout.mjs';
import { PARTS_FILE } from '../shell-parts.mjs';

export const LATEST_REF = 'refs/selfpub/latest';
export const PEEK_REF = 'refs/selfpub/peek';
export const rescueRef = (change) => `refs/selfpub/rescue/${change.id || 'change'}`;
export const DEFAULT_LATEST_MS = 15000;   // the sheet waits on this look: a slow GitHub costs seconds, not the 120 s of a lane git call
const nulList = (s) => s.split('\0').filter(Boolean);
// --refmap= : origin/main is not updated; --no-write-fetch-head: two fetches never write the same file.
const fetchArgs = (ref) => ['fetch', '-q', '--no-tags', '--no-write-fetch-head', '--refmap=', 'origin', `+refs/heads/main:${ref}`];

export function latestMain(dir, { timeoutMs = DEFAULT_LATEST_MS } = {}) {
  git(dir, fetchArgs(LATEST_REF), { timeout: timeoutMs });
  return git(dir, ['rev-parse', LATEST_REF]).trim();
}
export async function peekMain(dir, { timeoutMs = DEFAULT_LATEST_MS } = {}) {
  await gitAsync(dir, fetchArgs(PEEK_REF), { timeout: timeoutMs });
  return (await gitAsync(dir, ['rev-parse', PEEK_REF])).trim();
}

// A shell-parts entry added in CODE ('[ \'/* PA_X */\', …'), the list as it was before web/shell-parts.json.
const CODE_PART_RE = /^\+\s*\[\s*'(?:\/\*|<!--)\s*PA_[A-Z0-9_]+/m;
export function builtOnOldShell(dir) {
  if (!fs.existsSync(path.join(dir, 'web', PARTS_FILE))) return true;
  return CODE_PART_RE.test(git(dir, ['diff', '--no-color', 'origin/main', '--', 'lib/shellhtml.mjs']));
}

// What the Publish sheet shows: is main ahead (null = could not ask GitHub), and is this an old-shell copy.
export async function staleness(dir, change, { timeoutMs } = {}) {
  let behind = null;
  try { behind = (await peekMain(dir, { timeoutMs })) !== change.base; }
  catch { behind = null; /* offline or a fetch racing another look: unknown; the old-shell test below is local and still says it */ }
  return { behind, oldShell: builtOnOldShell(dir) };
}

export const setOriginMain = (dir, sha) => git(dir, ['update-ref', 'refs/remotes/origin/main', sha]);
export const clearRescue = (dir, change) => git(dir, ['update-ref', '-d', rescueRef(change)]);
const rescueOf = (dir, change) => git(dir, ['for-each-ref', '--format=%(objectname)', rescueRef(change)]).trim();
export const hasRescue = (dir, change) => !!rescueOf(dir, change);
const head = (dir) => git(dir, ['rev-parse', 'HEAD']).trim();

// Back to the snapshot, on the branch BY NAME (a failed abort never leaves HEAD detached), uncommitted on the old base.
function putBack(dir, change, branch, snap) {
  try { git(dir, ['rebase', '--abort']); } catch { /* no rebase in progress (it finished, or never started): the checkout below restores the tree */ }
  git(dir, ['checkout', '-q', '-f', '-B', branch, snap]);
  git(dir, ['reset', '-q', '--mixed', change.base]);
  setOriginMain(dir, change.base);
  clearRescue(dir, change);
}

// A restart between the snapshot commit and its rescue ref leaves HEAD on a lane snapshot right on the base: undone
// (mixed reset: the tree is the snapshot's, so every edit stays, uncommitted). Nightly review 2026-11-29.
function strandedSnapshot(dir, change) {
  const [parents, subject, email] = git(dir, ['log', '-1', '--format=%P%n%s%n%ce', 'HEAD']).trim().split('\n');
  return parents === change.base && subject === SNAPSHOT_MSG && email === SNAPSHOT_EMAIL;
}
const rebaseDir = (dir) => ['rebase-merge', 'rebase-apply'].map((d) => path.join(dir, '.git', d)).find((d) => fs.existsSync(d));
export const rebaseInProgress = (dir) => !!rebaseDir(dir);
// The branch the checkout is on, even mid-rebase (HEAD detached: the rebase's own head-name), so a restart there
// still reaches recover (lane.mjs updateChange, openChange). Nightly review 2026-11-29. An attached HEAD always wins:
// a rebase folder a failed abort left behind never names another branch (GPT review).
export function checkedOutBranch(dir) {
  const cur = git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).trim(), r = cur === 'HEAD' && rebaseDir(dir);
  const name = r && fs.existsSync(path.join(r, 'head-name')) ? fs.readFileSync(path.join(r, 'head-name'), 'utf8').trim() : '';
  return name.startsWith('refs/heads/') ? name.slice('refs/heads/'.length) : cur;
}

// An update cut short (restart, throw) before its record was saved: the record is the truth. HEAD already on the
// record's base → only the rescue ref is left over; else the tree goes back to the snapshot on the record's base.
export function recover(dir, change) {
  const snap = rescueOf(dir, change);
  if (!snap) { if (!rebaseDir(dir) && head(dir) !== change.base && strandedSnapshot(dir, change)) git(dir, ['reset', '-q', '--mixed', change.base]); return; }
  const busy = !!rebaseDir(dir);
  if (!busy && head(dir) === change.base) return clearRescue(dir, change);
  putBack(dir, change, change.branch || git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).trim(), snap);
}

// → { ok: true, base, moved } or { ok: false, base, to, conflicts }. The caller holds the lane's lock, and after a
// move saves the new base, then calls clearRescue. stayOffline: GitHub unreachable → stay on the base (a follow-up).
export function rebaseChange(dir, change, { stayOffline = false } = {}) {
  recover(dir, change);
  if (head(dir) !== change.base) throw new PublishError('SNAPSHOT_CHANGED', '代码副本不在这个改动的基础版本上 · The checkout is not on this change\'s base');
  let to;
  try { to = latestMain(dir, { timeoutMs: GIT_TIMEOUT_MS }); }
  catch (e) { if (!stayOffline) throw e; return { ok: true, base: change.base, moved: false, offline: true }; }
  if (to === change.base) return { ok: true, base: to, moved: false };
  const branch = git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).trim(), writes = changedPaths(dir).filter((c) => c.kind === 'write').map((c) => c.path);
  const snap = snapshotCommit(dir);
  git(dir, ['update-ref', rescueRef(change), snap]);
  try { git(dir, ['-c', 'user.name=superelf', '-c', `user.email=${SNAPSHOT_EMAIL}`, 'rebase', '-q', '--onto', to, change.base]); }
  catch {   // a conflict (or a rebase git would not start): reported to the owner as not updated, the tree restored
    let conflicts = [];
    try { conflicts = nulList(git(dir, ['diff', '--name-only', '--diff-filter=U', '-z'])); } catch { conflicts = []; /* the list is a courtesy; the restore is what matters */ }
    putBack(dir, change, branch, snap);
    return { ok: false, base: change.base, to, conflicts };   // origin/main back on the base: the change's diff is still against its own base
  }
  setOriginMain(dir, to);
  git(dir, ['reset', '-q', '--mixed', to]);   // the edits stay in the tree, uncommitted, on the new base: as the lane left them
  // A file the change adds that the new main's .gitignore hides would drop out of checks, preview and Publish (GPT review).
  const ignored = new Set(nulList(git(dir, ['ls-files', '--others', '--ignored', '--exclude-standard', '-z'])));
  const hidden = writes.filter((p) => ignored.has(p));
  if (hidden.length) { putBack(dir, change, branch, snap); return { ok: false, base: change.base, to, conflicts: hidden }; }
  return { ok: true, base: to, moved: true };
}
