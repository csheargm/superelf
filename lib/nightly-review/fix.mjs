// 夜间审查的自动修复 · The nightly review's superelf fix (docs/adr/0046, amended 2026-11-29: "the nightly review
// should run in the background … and directly and automatically fix them"). A background job, never a chat: no
// conversation is saved; the attempts are kept in the job's own briefing. Through the core lane (lib/selfpub,
// ADR 0044) and NOTHING else — the jailed agent edits the checkout, the server checks it, the node never runs the
// agent's server code — then the job publishes it itself: PR → green CI → merge → release → the normal deploy.
//   checks failed  → redo with the failure fed back, up to fix_retries times (also when check-guard.mjs refuses a test edit)
//   CI red         → one follow-up (ci_retries), the PR replaced by the next publish
//   all failed     → the change is discarded (it never blocks the next self-change); the PR, if any, is left open
//   cut off in CI  → a node restart mid-publish: the next run sets it aside (discarded, its PR left open)
// Only a change this job made carries the startedBy flag that skips Try it first (lib/selfpub/state.mjs): the lane
// sets it under its lock on the job's own turn and never builds the job's turn and the owner's on each other.
import { getChange, putChange, loadState, PENDING, NIGHTLY_ORIGIN, startedByNightly } from '../selfpub/state.mjs';
import { liveStatus, previewSelf, startSelf } from '../selfpub/run.mjs';
import { discardPending, publishGate } from '../selfpub/routes.mjs';
import { repoDir, discardBranch, diffText } from '../selfpub/checkout.mjs';
import { checkedOutBranch } from '../selfpub/rebase.mjs';
import { acquireLock, lockOptions } from '../selfpub/lock.mjs';
import { PublishError } from '../publish/collect.mjs';
import { retryRequest } from './prompt.mjs';
import { checkProblems, checkRefusal } from './check-guard.mjs';
import fs from 'node:fs';

const FINAL = ['discarded', 'superseded', 'live', 'released', 'merged'];
const firstLine = (t) => String(t || '').split('\n')[0].slice(0, 200);
// The title the old flow saved its chat under (before 2026-11-29): a chat the owner renamed is kept.
const OLD_FLOW_TITLE = /^夜间审查修复 \d{4}-\d{2}-\d{2} · Nightly review fixes$/;
const fail = (e) => ({ state: 'failed', code: e.code || 'ERROR', error: String(e.message || e).slice(0, 300) });

// The change the checkout is on, when it is not finished: the lane would build on it (or refuse with CHANGE_OPEN).
function openOnCheckout(sroot) {
  const dir = repoDir(sroot);
  if (!fs.existsSync(dir)) return null;
  const head = checkedOutBranch(dir);   // mid-rebase (a restart) HEAD is detached: still that change
  return Object.values(loadState(sroot).changes).find((c) => c.branch === head && !FINAL.includes(c.state)) || null;
}

// The lane's new change is the job's only when the lane flagged it (startedBy, set under the lane lock on the job's
// turn). Never set here: a check after the turn could be raced by an owner change made in between (R13 2026-11-29).
const isMine = (sroot, id) => startedByNightly(getChange(sroot, id));

// A job change still 'publishing' with no publish running: startSelf holds the lane lock until the merge ends, so one
// found UNDER the lock was cut off (a node restart; its in-process CI wait is gone and nothing resumes it). It is set
// aside (discarded, its PR left open on GitHub) so it blocks no self-change. Returns the record, or null when a publish
// still holds the lock or it is not such a change.
function setAsideInterrupted(sroot, id, cfg) {
  let release;
  try { release = acquireLock(sroot, lockOptions(cfg)); }
  catch (e) { if (e.code === 'IN_FLIGHT') return null; throw e; }   // still running: that publish owns the record
  try {
    const c = getChange(sroot, id);
    if (!c || c.state !== 'publishing' || !startedByNightly(c)) return null;
    const dir = repoDir(sroot);
    if (fs.existsSync(dir) && checkedOutBranch(dir) === c.branch) discardBranch(dir);
    putChange(sroot, id, { state: 'discarded', publish: { ...(c.publish || {}), state: 'failed', code: 'INTERRUPTED', error: 'the node restarted while GitHub CI ran', at: Date.now() } });
    return c;
  } finally { release(); }
}

// The job's own Publish: the same preview hash, gate (with its one exemption) and startSelf the owner's tap uses.
export async function publishNightly({ sroot, options, ownerId, fetchFn }, id) {
  try {
    const pv = previewSelf({ root: sroot, id, options });
    return await startSelf({ root: sroot, id, options, expectHash: pv.hash, fetchFn, gate: publishGate(sroot, ownerId) });
  } catch (e) {
    if (!(e instanceof PublishError)) throw e;
    const s = fail(e); return { status: s, done: Promise.resolve(s) };
  }
}

// The publish's end, or { timedOut } after waitMs: the merge goes on in this process (the next night reports it).
async function awaitPublish(pub, waitMs) {
  const { status, done } = pub;
  if (status.state === 'failed' || status.state === 'blocked') return status;
  let timer;
  const late = new Promise((r) => { timer = setTimeout(() => r({ ...status, timedOut: true }), waitMs); });
  try { return await Promise.race([done.catch(fail), late]); } finally { clearTimeout(timer); }
}

// What the publish gate would refuse in this change alone, read from its own preview (previewSelf: the deny list, the
// size caps, the privacy scan), so a fix that could never be published is left out before it is put with others
// (docs/adr/0063). '' = nothing. The gate itself still runs in full on the combined change (startSelf).
function gateSaysNo(sroot, id, options) {
  if (!options) throw new Error('no publish options: the gate cannot look at this change');   // fail closed, never "ready"
  try {
    const pv = previewSelf({ root: sroot, id, options });
    if (pv.refused.length) return `publish PATH_REFUSED: ${pv.refused.map((r) => `${r.file} (${r.why})`).join(', ')}`;
    if (pv.truncated) return 'publish DIFF_TOO_BIG: the change is too long to preview in full';
    return pv.hits.length ? 'publish SCAN_HIT: the privacy scan found something' : '';
  } catch (e) { if (e instanceof PublishError) return `publish ${e.code}: ${e.message}`; throw e; }
}

// A change that passed every check in a phase-A checkout (docs/adr/0063): its diff against the base it was made on, then
// discarded, so the checkout is clean for the next finding. An empty diff is never "ready" (R14). id null: the change is
// gone, and no later night may look it up in the main lane.
function readyFix(sroot, cfg, options, id, rest) {
  let patch = '', why = '';
  try { why = gateSaysNo(sroot, id, options); patch = why ? '' : diffText(repoDir(sroot)); }
  finally { discardPending(sroot, id, cfg); }
  if (why) return { id: null, state: 'failed', why, discarded: true, text: `Could not fix: ${why}`, ...rest };
  if (!patch.trim()) return { id: null, state: 'failed', why: 'No file was changed', text: 'Could not fix: the checked change held no diff', ...rest };
  return { id: null, state: 'ready', patch, text: 'Passed its checks alone', ...rest };
}

// TODO(R4): over 50 lines; split on the publish step (guard → publish → CI follow-up) into its own function.
// deps: { sroot, cfg, runTurn(request) → { ok, text, selfpub }, publish(id) → { status, done }, audit, now }
// publish null: stop at a checked change and return { state: 'ready', patch } (readyFix); nothing goes to GitHub.
// options (with publish null): the publish options, for the gate's own preview of the change alone (gateSaysNo).
// opts: { request, named, retries, ciRetries, waitMs, deadline } (named: the test files the findings name, check-guard.mjs). Returns { id, state, text, log, tries }.
export async function runSelfpubFix(opts, deps) {
  const { sroot, cfg, audit = () => {}, now = Date.now } = deps;
  const open = openOnCheckout(sroot);
  if (open && !startedByNightly(open)) return { id: null, state: 'not-started', log: [], text: `not started: your own superelf change ${open.id} is ${PENDING.includes(open.state) ? 'still open' : open.state}` };
  if (open && open.state === 'publishing' && !setAsideInterrupted(sroot, open.id, cfg)) return { id: null, state: 'not-started', busy: true, log: [], text: `not started: the earlier nightly fix ${open.id} is still being published` };
  if (open && PENDING.includes(open.state)) discardPending(sroot, open.id, cfg);   // a stray of this job's own (a crashed run): never built on
  const log = [];
  // lastId: the job's newest change. A later turn with no id (nothing changed, a failed agent) put it back as it was,
  // so it is still the open one and is what gets discarded when every try fails (R13 2026-11-29).
  let msg = opts.request, redo = 0, ci = 0, id = null, lastId = null, why = '', sentHash = null, testEdits = [];
  for (let turn = 1; ; turn++) {
    if (now() > opts.deadline) { why = why || 'the run deadline was reached'; break; }
    const sp = await deps.runTurn(msg);
    id = sp.selfpub && sp.selfpub.id;
    log.push({ turn, head: firstLine(sp.text), ...(id ? { id } : {}) });
    if (id && !isMine(sroot, id)) return { id: null, state: 'not-started', log, text: 'not started: it built on your own open superelf change (left as it is)' };
    if (id) lastId = id;
    if (!id || !sp.selfpub.ready) {
      why = firstLine(sp.text) || 'the agent gave no answer';
      if (redo >= opts.retries) break;
      redo++; msg = retryRequest(opts.request, sp.text, { attempt: turn + 1 }); continue;
    }
    // The turn can run past the deadline (agent queue + its own timeout): nothing is opened on GitHub after it (GPT review 2026-11-29).
    if (now() > opts.deadline) { why = 'the run deadline was reached before it could be published'; break; }
    // Tests may be added, never weakened (check-guard.mjs): a refusal is fed back like failed checks, so the next
    // turn can move its test edit into added lines or a new file.
    const edits = [], guarded = checkProblems(sroot, null, { named: opts.named || [], edits });
    if (guarded.length) {
      why = checkRefusal(guarded);
      if (redo >= opts.retries) break;
      redo++; msg = retryRequest(opts.request, `The publish guard refused it: ${why}.`, { attempt: turn + 1 }); continue;
    }
    // No publish step (docs/adr/0063 phase A, its own checkout): the change passed the same checks; hand back its diff.
    if (!deps.publish) return readyFix(sroot, cfg, deps.options, id, { log, tries: turn, testEdits: edits });
    const hash = (getChange(sroot, id) || {}).verifiedHash;   // a CI follow-up with no new edit is the same red tree
    if (ci && hash && hash === sentHash) { why = 'the CI follow-up changed nothing'; break; }
    sentHash = hash; testEdits = edits;
    const end = await awaitPublish(await deps.publish(id), Math.max(0, Math.min(opts.waitMs, opts.deadline - now())));
    audit('self-publish', { who: NIGHTLY_ORIGIN, id, state: end.state, ...(end.error ? { error: end.error } : {}) });
    log.push({ turn, head: `publish: ${end.timedOut ? 'still in CI' : end.state}${end.version ? ` ${end.version}` : ''}${end.error ? ` (${end.error})` : ''}`, ...(end.pr ? { pr: end.pr } : {}) });
    if (end.state === 'deploying') return { id, state: 'released', version: end.version, pr: end.pr, log, tries: turn, testEdits,
      text: `Fixed: merged and released ${end.version}; it goes live with the next deploy (about 10 minutes). PR: ${end.pr}` };
    if (end.timedOut) return { id, state: 'in-ci', pr: end.pr, log, tries: turn, testEdits, text: `Fix sent to GitHub (${end.pr}); CI was still running when the review ended. The next review says whether it went live.` };
    why = `publish ${end.code || end.state}: ${end.error || ''}`.trim();
    // Merged but no release (finishSelf: NO_RELEASE, or a release-step error): its code IS on main. Never discarded;
    // its id is kept (the next night's selfpubFixStatus line), and fix-each.mjs ends the night's fixing so a later
    // finding's release does not carry it unannounced (R13 2026-12-16).
    if ((getChange(sroot, id) || {}).state === 'merged') return { id, state: 'failed', merged: true, pr: end.pr || '', log, tries: turn, testEdits, why,
      text: `Merged but no new release was cut: ${why}.${end.pr ? ` PR: ${end.pr}` : ''}` };
    const pending = PENDING.includes((getChange(sroot, id) || {}).state);
    if (end.code !== 'CI_RED' || ci >= opts.ciRetries || !pending) break;
    ci++; msg = retryRequest(opts.request, `${end.error} ${end.pr || ''}`, { attempt: turn + 1, ci: true });
  }
  const left = lastId && PENDING.includes((getChange(sroot, lastId) || {}).state) ? discardPending(sroot, lastId, cfg) : false;
  const tries = log.filter((l) => !l.head.startsWith('publish:')).length;
  const pr = [...log].reverse().find((l) => l.pr);
  return { id: null, state: 'failed', log, tries, why, discarded: left,
    text: `Could not fix after ${tries} ${tries === 1 ? 'try' : 'tries'}: ${why}.${left ? ' The change was discarded.' : ''}${pr ? ` The last PR stays open for reference: ${pr.pr}` : ''}` };
}

// A fix from an earlier night, in one line. final: it will not change any more (stop reporting it).
// pending: it still waits in the checkout (never by this job's design: a crash, or the old Publish-tap flow).
export function selfpubFixStatus(sroot, id, version) {
  const c = getChange(sroot, id);
  if (!c) return { text: `change ${id} is gone`, final: true };
  const p = liveStatus(sroot, id, version) || {};
  if (p.state === 'live') return { text: `Live ${p.version}`, final: true, live: true };
  if (c.state === 'discarded' || c.state === 'superseded') return { text: `change ${id} ${c.state}`, final: true };
  // publishFailed: its publish ended (red CI, a refused merge) after the briefing that sent it was out (GPT review 2026-11-29).
  // Merged but no release cut (finishSelf: state merged, publish failed): said once, it will not change by itself.
  if (c.state === 'merged' && c.publish && c.publish.state === 'failed')
    return { text: `merged but not released (${c.publish.code || 'ERROR'}: ${c.publish.error || ''})${c.publish.pr ? `. PR: ${c.publish.pr}` : ''}`, final: true, publishFailed: true };
  if (PENDING.includes(c.state)) return { text: `change ${id} ${c.state}`, final: false, pending: true, ...(c.publish && c.publish.state === 'failed' ? { publishFailed: true } : {}) };
  const stuck = c.state === 'publishing' && startedByNightly(c);   // maybe cut off by a restart: dropLeftoverFix checks under the lock
  if (p.state) return { text: `publish ${p.state}${p.version ? ` ${p.version}` : ''}${p.error ? ` (${p.error})` : ''}`, final: false, ...(stuck ? { stuck } : {}) };
  return { text: `change ${c.state}`, final: false, ...(stuck ? { stuck } : {}) };
}

// 清理 · An unfinished fix of an earlier night is cleaned up by the next run: the change discarded (so it blocks no
// other self-change) and the chat the old flow saved it in moved to the trash. That chat is found ONLY through the
// change record of the fixId this job stored (its convo field), and removed only when it holds that change.
export function dropLeftoverFix({ sroot, cfg, owner, trashConvo }, id) {
  const c = getChange(sroot, id);
  if (c && c.state === 'publishing') {
    const cut = setAsideInterrupted(sroot, id, cfg), pr = cut && cut.publish && cut.publish.pr;
    return cut ? `the fix from an earlier night (change ${id}) was cut off by a node restart while GitHub CI ran; it was set aside so it blocks nothing${pr ? `. Its PR stays open on GitHub: ${pr}` : ''}` : null;
  }
  if (!c || !PENDING.includes(c.state)) return null;
  // The old flow ran as the owner's composer turn and could build on their own open change (that record superseded
  // by this one): discarding it would throw their edits away. Left as it is; it is theirs now (GPT review 2026-11-29).
  const builtOn = !startedByNightly(c) && Object.values(loadState(sroot).changes).some((x) => x.by === id);
  if (builtOn) return `the unfinished fix from an earlier night (change ${id}, ${c.state}) was left as it is: it also holds your own earlier edits. Publish or discard it from its chat`;
  const gone = discardPending(sroot, id, cfg);
  // Only the old flow's own chat as it saved it (the request, the reply holding this change): one the owner went on in stays.
  const holds = (convo) => !!convo && OLD_FLOW_TITLE.test(String(convo.title || '')) && Array.isArray(convo.messages) && convo.messages.length === 2 && convo.messages[0].role === 'me'
    && !!convo.messages[1] && !!convo.messages[1].selfpub && convo.messages[1].selfpub.id === id;
  const chat = gone && c.convo && owner && trashConvo ? trashConvo(owner, c.convo, holds) : false;
  const p = c.publish && c.publish.state === 'failed' ? c.publish : null;
  const after = p ? ` after its publish failed (${p.code || 'ERROR'}: ${p.error || ''})${p.pr ? `. Its PR stays open on GitHub: ${p.pr}` : ''}` : '';
  return `the unfinished fix from an earlier night (change ${id}, ${c.state}) was ${gone ? 'discarded' : 'left: it changed meanwhile'}${chat ? ' and its chat removed' : ''}${after}`;
}
