// 改 superelf · The owner's core-change turn (docs/adr/0043 §1–4), host-agnostic: web.mjs gives it the
// agent runner. Order: role gate (server-side, fail closed) → lock → sync checkout + new branch →
// agent turn jailed to the checkout (lib/agent-origin.mjs coreJailArgs) → backstop on its file tool
// calls → server-run tests + render → a pending change the owner may Publish. The reply's first
// lines are a server template: it says "可以发布 · Ready to publish" or "未通过检查 · Checks failed",
// never "done" or "fixed" (nothing is live until Publish + deploy).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { agentConfined, coreJailArgs } from '../agent-origin.mjs';
import { PublishError } from '../publish/collect.mjs';
import { acquireLock, lockOptions } from './lock.mjs';
import { ensureCheckout, startBranch, discardBranch, changedPaths, git, treeHash, diffText, branchFor, repoDir, snapshotCommit } from './checkout.mjs';
import { verifyChange, verifyHeadline } from './verify.mjs';
import { putChange, getChange, loadState, PENDING, NIGHTLY_ORIGIN, startedByNightly } from './state.mjs';
import { rebaseChange, setOriginMain, clearRescue, checkedOutBranch, rebaseInProgress, hasRescue, recover } from './rebase.mjs';

export const CORE_TAG_PREFIX = 'self:';   // the core conversation's tag: no composer or app turn can resume it
const FILE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Read', 'Glob', 'Grep']);

// Only the owner, from the composer (never an app, never a member or guest, never the demo).
export function coreLaneAllowed(user, origin, { demo = false } = {}) {
  return !demo && !!user && user.role === 'owner' && agentConfined(user, origin) === false;
}

const within = (dir, abs) => { const r = path.relative(dir, abs); return !r.startsWith('..') && !path.isAbsolute(r); };
const badSeg = (rel) => rel.split(/[\\/]/).some((s) => s.startsWith('.'));
// Where the path really lands: the deepest existing ancestor resolved through symlinks (a link in
// the checkout pointing out must not pass a spelling check).
function realTarget(abs) {
  let cur = abs, rest = '';
  for (;;) {
    try { return path.join(fs.realpathSync(cur), rest); }
    catch { const up = path.dirname(cur); if (up === cur) return abs; rest = path.join(path.basename(cur), rest); cur = up; }
  }
}

// Every file tool call the agent made (even a denied one, reads too) must name a path in the
// checkout — by its real destination — and no dot-path.
export function lanePathProblems(dir, toolCalls = []) {
  const out = [];
  for (const c of toolCalls) {
    if (!c || !FILE_TOOLS.has(c.name)) continue;
    const p = c.input && (c.input.file_path || c.input.notebook_path || c.input.path);
    if (typeof p !== 'string') continue;
    const abs = path.resolve(dir, p), rel = path.relative(dir, abs);
    const real = realTarget(abs), realDir = realTarget(dir);
    if (!within(dir, abs) || badSeg(rel) || !within(realDir, real) || badSeg(path.relative(realDir, real))) out.push(p);
  }
  return out;
}

// Owner decision (2026-11-25): the node never runs code the agent wrote. Data-only changes (.css, .md)
// get the trusted tests run here; anything else is tested by GitHub CI only, and Publish merges only on green.
export const DATA_ONLY_RE = /\.(css|md)$/;
export const hasCode = (changed) => changed.some((c) => c.kind === 'delete' || !DATA_ONLY_RE.test(c.path));
export const CI_NOTE = '这个改动含代码：本节点不运行它，由 GitHub CI 测试，CI 通过才会合并 · This change has code: the node does not run it; GitHub CI tests it and Publish merges only on green';

export const CORE_PROMPT = [
  '你在 superelf 源代码的 git 副本里工作 · You are working in a git checkout of superelf\'s own source.',
  'Write only inside this folder. Never under /data/superelf (the running node). You cannot run commands:',
  'the server runs the affected tests and renders the page after you. Keep files <=300 lines and functions <=50;',
  'user-facing strings are 中文 first, then English. Never say "done" or "fixed": say what you changed.',
  // The 2026-11-28 skins change registered web/skin.js in lib/shellhtml.mjs, so Try it never drew it (docs/adr/0050).
  'A new shell part (a web/*.js or web/*.css inlined into the shell) is registered as DATA: one { marker, file, why } line in',
  'web/shell-parts.json plus its marker in web/index.html. Never add parts in lib/shellhtml.mjs (it reads that file).',
  '试用 · Try it and the iPhone check show only web/ changes: server code (web.mjs, lib/) does not run until published.',
].join('\n');

// The reply must match the diff (owner 2026-11-26: a card that shows one file while the reply names three).
// Every repo path the reply names (web/…, lib/…, test/…, docs/…, ops/…, tools/…, or a root .mjs/.json file) that is NOT in the
// real diff vs origin/main. A path named as NOT changed is no claim: the 2026-11-28 skins redo said "没碰
// `lib/shellhtml.mjs`" (as CORE_PROMPT tells it) and was blocked for it. Known limits: a regex over prose — only a
// negation BOUND to the path excuses it: a not-verb right before it (没碰/没改/未改/不在/而不是, didn't touch/change,
// instead of, a bare "not"), "unchanged"/"没改" right after it, or a list continuing an excused path ("没碰 a、b").
// A negation elsewhere in the sentence ("未读数", "no flicker", "No tests ran and I edited x") excuses nothing (R13,
// GPT review). A path named only as context ("I read web/x.js") still counts, which errs on the safe side (not
// ready; Try it is still offered); an unnamed file is not seen.
const CLAIM_RE = /(?<![\w./-])((?:web|lib|test|docs|ops|tools)\/[\w./-]*\w\.[a-z0-9]+|[\w-]+\.(?:mjs|json))(?![\w/-])/gi;   // + root files: web.mjs, package.json, version-notes.json (GPT review)
const OPEN_Q = /[\s`'"“‘「『（(]*$/, CLOSE_Q = /^[ \t`'"”’」』）)\]]*/;
const EN_VERB = '(?:touch(?:ed|ing)?|chang(?:e|ed|ing)|edit(?:ed|ing)?|modif(?:y|ied|ying))(?:\\s+the(?:\\s+file)?)?';
const NEG_BEFORE = new RegExp(`(?:\\b(?:not|nor|instead of|rather than)|\\b(?:didn['’]t|did not|don['’]t|do not|doesn['’]t|does not|won['’]t|will not|never|not|without|no need to)\\s+${EN_VERB}`
  + '|(?:没有?|未|不|无需|不用|不必|不需要?)(?:碰|改|动|修改|改动|涉及|编辑)(?:过|了)?|而不是|而非|并非|不是|不在)$', 'i');
const NEG_AFTER = /^[ \t]*[(（]?[ \t]*(?:(?:is|was|stays|remains)[ \t]+)?(?:untouched|unchanged|not changed|没改|没动|没碰|未改|未动|不变|保持不变|原样)/i;
const LIST_SEP = /^[ \t]*(?:、|,|，|\band\b|\bor\b|\bnor\b|和|或|及|与)$/i;
const NEG_WINDOW = 40, AFTER_WINDOW = 20;
// prev: the mention just before this one, with its verdict — a list continues its negation ("没碰 a、b").
export function negatedMention(text, m, prev = null) {
  const before = text.slice(Math.max(0, m.index - NEG_WINDOW), m.index).replace(OPEN_Q, '');
  if (NEG_BEFORE.test(before)) return true;
  if (prev && prev.negated) {
    const gap = text.slice(prev.m.index + prev.m[0].length, m.index);
    if (LIST_SEP.test(gap.replace(CLOSE_Q, '').replace(OPEN_Q, ''))) return true;
  }
  const end = m.index + m[0].length, after = text.slice(end, end + AFTER_WINDOW);
  return NEG_AFTER.test(after.slice(after.match(CLOSE_Q)[0].length));
}
export function claimedNotChanged(reply, changed) {
  const have = new Set(changed.map((c) => c.path)), text = String(reply || '');
  let prev = null; const named = [];
  for (const m of text.matchAll(CLAIM_RE)) { prev = { m, negated: negatedMention(text, m, prev) }; if (!prev.negated) named.push(m[1]); }   // any one plain mention is a claim
  return [...new Set(named)].filter((p) => !have.has(p)).sort();
}
export const claimsNote = (missing) => `回复说改了 ${missing.join('、')}，但改动里没有，不能发布 · The reply names ${missing.join(', ')}, which the change does not contain: cannot publish`;

// runAgent({ cwd, args, prompt, message }) → { reply, toolCalls: [{ name, input }] }
// startedBy: NIGHTLY_ORIGIN only on the nightly review job's own turn (lib/nightly-review/wire.mjs); never from a request.
export async function runCoreChange({ user, origin, demo, message, convo, cfg = {}, root, cloneUrl, baseArgs = [], runAgent, render, exec, startedBy }) {
  if (!coreLaneAllowed(user, origin, { demo })) throw Object.assign(new Error('只有主人可以修改 superelf 本身 · Only the owner can change superelf itself'), { status: 403, code: 'edit_superelf_owner_only' });
  if (startedBy !== undefined && startedBy !== NIGHTLY_ORIGIN) throw new Error(`runCoreChange: unknown startedBy ${JSON.stringify(startedBy)}`);
  const release = acquireLock(root, lockOptions(cfg));
  try {
    const dir = fs.realpathSync(ensureCheckout({ root, cloneUrl }));
    const id = crypto.randomBytes(5).toString('hex');
    const prev = openChange(root, dir, user, startedBy);
    if (prev) return await continueChange({ prev, dir, id, user, convo, message, cfg, root, baseArgs, runAgent, render, exec, startedBy });
    const branch = startFresh(root, dir, id, { maxMb: Number(cfg.selfpub_max_mb) || undefined });
    const base = git(dir, ['rev-parse', 'origin/main']).trim();
    try {
      return await turnAndVerify({ dir, id, branch, base, user, convo, message, cfg, root, baseArgs, runAgent, render, exec, startedBy });
    } catch (e) { discardBranch(dir); throw e; }   // a failed turn never leaves a dirty branch behind (CHANGE_OPEN with no id)
  } finally { release(); }
}

// The open (unpublished) change on the checked-out branch, when it is this owner's: a follow-up request
// ("a bit more", "fix that error") builds on it from ANY conversation instead of being refused — the owner
// hit a dead end when "fix it" came from a new chat (2026-11-26). Only one change is ever open (one checkout),
// so this is never ambiguous. A change mid-publish (state 'publishing'/'merged'/...) stays CHANGE_OPEN.
// The nightly job's change and the owner's never build on each other (both run as the owner): the owner is told to wait
// while the job holds its change; the job's turn on an owner change falls to startFresh's CHANGE_OPEN (R13 2026-11-29).
export const NIGHTLY_BUSY_TEXT = '夜间审查正在修复 superelf，请几分钟后再试 · The nightly review is fixing superelf right now: try again in a few minutes';
function openChange(root, dir, user, startedBy) {
  const cur = checkedOutBranch(dir);
  const c = Object.values(loadState(root).changes).find((x) => x.branch === cur && PENDING.includes(x.state));
  if (!c || c.who !== user.id) return null;
  if (startedByNightly(c) && startedBy !== NIGHTLY_ORIGIN) throw new PublishError('CHANGE_OPEN', NIGHTLY_BUSY_TEXT);
  return startedByNightly(c) === (startedBy === NIGHTLY_ORIGIN) ? c : null;
}

// One change from two requests: the earlier edits are kept in a local snapshot commit while the agent works,
// so a failed follow-up puts them back exactly (never the earlier change lost). The new id supersedes the old.
async function continueChange({ prev, dir, id, ...rest }) {
  // A follow-up builds on today's superelf (GitHub unreachable: on its own base, as before), not the one it was made on.
  const up = rebaseChange(dir, prev, { stayOffline: true });
  if (!up.ok) return redoChange({ prev, dir, id, to: up.to, ...rest });
  markMoved(rest.root, dir, prev, up);
  const base = up.base, snap = snapshotCommit(dir);
  const unsnap = () => git(dir, ['reset', '-q', '--mixed', base]);   // HEAD back on the base; every edit stays in the tree
  const restore = () => { git(dir, ['checkout', '-q', '-f', '-B', prev.branch, snap]); git(dir, ['clean', '-qfdx']); unsnap(); };
  let out;
  try { unsnap(); out = await turnAndVerify({ dir, id, branch: prev.branch, base, ...rest, onEmpty: restore, request: `${prev.request}\n${rest.message}` }); }
  catch (e) { restore(); throw e; }
  if (out.id) putChange(rest.root, prev.id, { state: 'superseded', by: out.id });
  return out;   // no id: the turn undid every edit, and the earlier change was put back as it was (GPT review)
}

// A moved change's record follows the tree AT ONCE, before any turn or check: its old checks were of another base, so
// it is unverified until checked again; a restart or a throw after this never strands it (R13, GPT review).
function markMoved(root, dir, change, up) {
  if (!up.moved) return;
  putChange(root, change.id, { base: up.base, state: 'unverified', verifiedHash: '' });
  clearRescue(dir, change);
}

// A dirty self/* branch that no saved change owns is a crash leftover (no id to discard it by):
// thrown away. One a saved change owns is still CHANGE_OPEN.
function startFresh(root, dir, id, opts) {
  try { return startBranch(dir, id, opts); }
  catch (e) {
    if (e.code !== 'CHANGE_OPEN') throw e;
    const cur = checkedOutBranch(dir);   // never "HEAD" mid-rebase: a saved change's branch is never thrown away
    if (Object.values(loadState(root).changes).some((c) => c.branch === cur)) throw e;
    discardBranch(dir);
    return startBranch(dir, id, opts);
  }
}

// Tests the server may run: tracked at origin/main and not changed by this turn.
function trustedTests(dir, changed) {
  const mine = new Set(changed.map((c) => c.path));
  return new Set(git(dir, ['ls-tree', '-r', '-z', '--name-only', 'origin/main', '--', 'test/']).split('\0').filter((f) => f && !mine.has(f)));
}

async function turnAndVerify({ dir, id, branch, base, user, convo, message, request, cfg, root, baseArgs, runAgent, render, exec, startedBy, onEmpty = discardBranch }) {
  const turn = await runAgent({ cwd: dir, args: coreJailArgs(baseArgs, dir), prompt: CORE_PROMPT, message });
  const bad = lanePathProblems(dir, turn.toolCalls);
  if (bad.length) throw new PublishError('JAIL_BREACH', `改动已撤销：试图碰副本以外的文件 · Change undone: it touched files outside the checkout (${bad.length})`);
  if (!changedPaths(dir).length) { onEmpty(dir); return { id: null, ready: false, headline: '没有改动任何文件 · No file was changed', reply: turn.reply || '' }; }
  const { v, changed, before } = await checkChange({ dir, id, cfg, render, exec, missing: (ch) => claimedNotChanged(turn.reply, ch) });
  putChange(root, id, { who: user.id, convo: convo || '', branch, base, verifiedHash: before, state: v.ready ? 'ready' : 'unverified', files: changed,
    verify: { ready: v.ready, tests: v.tests, render: v.render, claims: v.claims || null }, request: String(request || message).slice(0, 300), ...(startedBy ? { startedBy } : {}) });
  return { id, branch, ready: v.ready, headline: verifyHeadline(v, changed.length), reply: turn.reply || '', changed, shots: v.render.shots };
}

// The server's checks of the tree as it is now: tests (trusted, data-only) or CI, the render, the reply's claims.
// missing(changed) → the paths the reply named that the change lacks.
async function checkChange({ dir, id, cfg, render, exec, missing }) {
  const changed = changedPaths(dir);
  // An ignored file is never in `changed` but a trusted test could still load it: CI only.
  const ignored = git(dir, ['ls-files', '--others', '--ignored', '--exclude-standard', '-z']).split('\0').filter(Boolean);
  const ciOnly = hasCode(changed) || ignored.length > 0;
  const before = treeHash(dir);
  const v = await verifyChange(dir, changed.map((c) => c.path), { render: render ? (d, pages) => render(d, pages, id) : null, exec, ciOnly: ciOnly ? CI_NOTE : '',
    onlyTests: trustedTests(dir, changed), timeoutMs: Number(cfg.selfpub_test_ms) || undefined });
  if (treeHash(dir) !== before) Object.assign(v, { ready: false, render: { ...v.render, changedDuring: true, note: '检查期间文件被改动 · Files changed during the checks' } });   // the checks must be of the bytes that get published
  const miss = missing(changed);
  if (miss.length) Object.assign(v, { ready: false, claims: { missing: miss, note: claimsNote(miss) } });
  return { v, changed, before };
}

// 冲突时重做 · A follow-up on a change that no longer applies to today's main: the agent makes it again on the
// current code, guided by the old diff. The old edits are kept in a snapshot commit on the old branch until the
// redo has produced a change; a redo that fails (or changes nothing) puts the old change back as it was.
export const DEFAULT_REDO_DIFF_KB = 48;
export const REDONE_TEXT = '旧改动和新版本冲突，已在新版本上重做 · The old change conflicted with the new version: redone on the current version';
export function redoMessage(request, oldDiff, message, maxKb = DEFAULT_REDO_DIFF_KB) {
  const cap = maxKb * 1024, cut = oldDiff.length > cap;
  return ['这个改动是在旧版本上做的，已经套不上现在的代码。请在这个文件夹里的当前代码上重新做同样的改动（先读文件，不要照抄旧行）。',
    'This change was made on an older superelf and no longer applies. Make the same change again on the CURRENT code in this folder (read the files first; do not copy the old lines blindly).',
    `The owner's request: ${request}`, `Now they say: ${message}`, `The old diff${cut ? ` (first ${maxKb} KB)` : ''}:`, oldDiff.slice(0, cap)].join('\n');
}
async function redoChange({ prev, dir, id, to, ...rest }) {
  const old = diffText(dir, prev.base);   // against the commit it was made on: what the change WAS
  snapshotCommit(dir);
  const branch = branchFor(id), maxKb = Number(rest.cfg.selfpub_redo_diff_kb) || DEFAULT_REDO_DIFF_KB;
  const putBack = () => { git(dir, ['checkout', '-q', '-f', prev.branch]); git(dir, ['clean', '-qfdx']); git(dir, ['reset', '-q', '--mixed', prev.base]); setOriginMain(dir, prev.base);
    if (git(dir, ['branch', '--list', branch]).trim()) git(dir, ['branch', '-q', '-D', branch]); };   // a turn that changed nothing already dropped it
  setOriginMain(dir, to); git(dir, ['checkout', '-q', '-B', branch, to]); git(dir, ['clean', '-qfdx']);   // -x: no ignored leftover of the old change in the redo
  const base = to;
  let out;
  try { out = await turnAndVerify({ dir, id, branch, base, ...rest, message: redoMessage(prev.request, old, rest.message, maxKb),
    request: `${prev.request}\n${rest.message}` }); }
  catch (e) { putBack(); throw e; }
  if (!out.id) { putBack(); return out; }   // nothing redone: the old change is still the open one
  // The old branch (its snapshot commit) is dropped only when the redo passed its checks from the WHOLE old diff;
  // a failed or capped redo keeps it, the one copy of the original (GPT review).
  if (out.ready && old.length <= maxKb * 1024) git(dir, ['branch', '-q', '-D', prev.branch]);
  putChange(rest.root, prev.id, { state: 'superseded', by: out.id });
  return { ...out, headline: `${REDONE_TEXT}\n${out.headline}` };
}

// 更新 · The Publish sheet's Update: the waiting change replayed onto today's main, then its checks and iPhone
// shots again (same id: the sheet reopens on it; an open Try it ends, its record time moved). Never an agent turn.
export const UPDATED_TEXT = '已更新到最新版本，并重新检查 · Updated to the latest version and checked again';
export const CURRENT_TEXT = '已经是最新版本 · Already on the latest version';
export const CONFLICT_TEXT = '这个改动和新版本冲突，没有更新。说「改 superelf：重做」，会在新版本上重做 · This change conflicts with the new version; nothing was updated. Say "change superelf: redo" to redo it on the new version';
export async function updateChange({ root, id, user, cfg = {}, render, exec }) {
  const release = acquireLock(root, lockOptions(cfg));
  try {
    const dir = fs.realpathSync(repoDir(root)), c = getChange(root, id);
    const head = checkedOutBranch(dir);   // mid-rebase (a restart) HEAD is detached: still this change, recovered below
    if (!c || c.who !== user.id || !PENDING.includes(c.state) || head !== c.branch) throw new PublishError('NOT_PENDING', '这个改动不在等待发布，不能更新 · This change is not waiting to publish, so it cannot be updated');
    const up = rebaseChange(dir, c);
    if (!up.ok) return { updated: false, conflicts: up.conflicts, text: CONFLICT_TEXT };
    markMoved(root, dir, c, up);
    // Not moved and still as checked: nothing to do. Not moved but unverified (an earlier Update or follow-up cut
    // short after the move): checked again here, never "already current" with stale checks (R13).
    if (!up.moved && c.state === 'ready' && treeHash(dir) === c.verifiedHash) return { updated: false, current: true, text: CURRENT_TEXT };
    const prior = (c.verify && c.verify.claims && c.verify.claims.missing) || [];
    const { v, changed, before } = await checkChange({ dir, id, cfg, render, exec, missing: (ch) => prior.filter((p) => !ch.some((x) => x.path === p)) });
    putChange(root, id, { verifiedHash: before, state: v.ready ? 'ready' : 'unverified', files: changed,
      verify: { ready: v.ready, tests: v.tests, render: v.render, claims: v.claims || null } });
    return { updated: true, ready: v.ready, text: `${UPDATED_TEXT}\n${verifyHeadline(v, changed.length)}` };
  } finally { release(); }
}

// A restart mid-Update leaves a rebase in progress (HEAD detached), or a finished one whose record was never saved
// (the rescue ref still there): the sheet's preview refuses both, so it puts the change back on its branch and base
// first, and the sheet can offer Update (GPT review 2026-11-29). The look is lock-free; the lock only when needed.
export function recoverStranded(root, id, cfg = {}) {
  const dir = repoDir(root), c0 = getChange(root, id);
  if (!c0 || !fs.existsSync(dir) || (!rebaseInProgress(dir) && !hasRescue(dir, c0))) return;
  const release = acquireLock(root, lockOptions(cfg));
  try { const c = getChange(root, id); if (c && PENDING.includes(c.state) && checkedOutBranch(dir) === c.branch) recover(fs.realpathSync(dir), c); }
  finally { release(); }
}
