// 夜间审查的自动修复 · The nightly review's superelf fix (docs/adr/0046, amended 2026-11-29: "the nightly review
// should run in the background … and directly and automatically fix them"). A background job, never a chat: no
// conversation is saved; the attempts are kept in the job's own briefing. Through the core lane (lib/selfpub,
// ADR 0044) and NOTHING else — the jailed agent edits the checkout, the server checks it, the node never runs the
// agent's server code — then the job publishes it itself: PR → green CI → merge → release → the normal deploy.
//   checks failed  → redo with the failure fed back, up to fix_retries times
//   CI red         → one follow-up (ci_retries), the PR replaced by the next publish
//   all failed     → the change is discarded (it never blocks the next self-change); the PR, if any, is left open
// Only a change this job made carries the startedBy flag that skips Try it first (lib/selfpub/state.mjs).
import { getChange, putChange, loadState, PENDING, NIGHTLY_ORIGIN, startedByNightly } from '../selfpub/state.mjs';
import { liveStatus, previewSelf, startSelf } from '../selfpub/run.mjs';
import { discardPending, publishGate } from '../selfpub/routes.mjs';
import { git, repoDir } from '../selfpub/checkout.mjs';
import { PublishError } from '../publish/collect.mjs';
import { retryRequest } from './prompt.mjs';
import fs from 'node:fs';

const FINAL = ['discarded', 'superseded', 'live', 'released', 'merged'];
const firstLine = (t) => String(t || '').split('\n')[0].slice(0, 200);
const fail = (e) => ({ state: 'failed', code: e.code || 'ERROR', error: String(e.message || e).slice(0, 300) });

// The change the checkout is on, when it is not finished: the lane would build on it (or refuse with CHANGE_OPEN).
function openOnCheckout(sroot) {
  const dir = repoDir(sroot);
  if (!fs.existsSync(dir)) return null;
  const head = git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  return Object.values(loadState(sroot).changes).find((c) => c.branch === head && !FINAL.includes(c.state)) || null;
}

// The lane's new change becomes the job's: only when what it built on (the record it superseded) was the job's too.
// An owner's open change continued by a race is never flagged, so it is never published without Try it.
function claim(sroot, id) {
  const prev = Object.values(loadState(sroot).changes).find((c) => c.by === id);
  if (prev && !startedByNightly(prev)) return false;
  putChange(sroot, id, { startedBy: NIGHTLY_ORIGIN });
  return true;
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

// deps: { sroot, cfg, runTurn(request) → { ok, text, selfpub }, publish(id) → { status, done }, audit, now }
// opts: { request, retries, ciRetries, waitMs, deadline }. Returns { id, state, text, log, tries }.
export async function runSelfpubFix(opts, deps) {
  const { sroot, cfg, audit = () => {}, now = Date.now } = deps;
  const open = openOnCheckout(sroot);
  if (open && !startedByNightly(open)) return { id: null, state: 'not-started', log: [], text: `not started: your own superelf change ${open.id} is ${PENDING.includes(open.state) ? 'still open' : open.state}` };
  if (open && PENDING.includes(open.state)) discardPending(sroot, open.id, cfg);   // a stray of this job's own (a crashed run): never built on
  const log = [];
  let msg = opts.request, redo = 0, ci = 0, id = null, why = '';
  for (let turn = 1; ; turn++) {
    if (now() > opts.deadline) { why = why || 'the run deadline was reached'; break; }
    const sp = await deps.runTurn(msg);
    id = sp.selfpub && sp.selfpub.id;
    log.push({ turn, head: firstLine(sp.text), ...(id ? { id } : {}) });
    if (id && !claim(sroot, id)) return { id: null, state: 'not-started', log, text: 'not started: it built on your own open superelf change (left as it is)' };
    if (!id || !sp.selfpub.ready) {
      why = firstLine(sp.text) || 'the agent gave no answer';
      if (redo >= opts.retries) break;
      redo++; msg = retryRequest(opts.request, sp.text, { attempt: turn + 1 }); continue;
    }
    const end = await awaitPublish(await deps.publish(id), Math.max(0, Math.min(opts.waitMs, opts.deadline - now())));
    audit('self-publish', { who: NIGHTLY_ORIGIN, id, state: end.state, ...(end.error ? { error: end.error } : {}) });
    log.push({ turn, head: `publish: ${end.timedOut ? 'still in CI' : end.state}${end.version ? ` ${end.version}` : ''}${end.error ? ` (${end.error})` : ''}`, ...(end.pr ? { pr: end.pr } : {}) });
    if (end.state === 'deploying') return { id, state: 'released', version: end.version, pr: end.pr, log, tries: turn,
      text: `Fixed: merged and released ${end.version}; it goes live with the next deploy (about 10 minutes). PR: ${end.pr}` };
    if (end.timedOut) return { id, state: 'in-ci', pr: end.pr, log, tries: turn, text: `Fix sent to GitHub (${end.pr}); CI was still running when the review ended. The next review says whether it went live.` };
    why = `publish ${end.code || end.state}: ${end.error || ''}`.trim();
    const pending = PENDING.includes((getChange(sroot, id) || {}).state);
    if (end.code !== 'CI_RED' || ci >= opts.ciRetries || !pending) break;
    ci++; msg = retryRequest(opts.request, `${end.error} ${end.pr || ''}`, { attempt: turn + 1, ci: true });
  }
  const left = id && PENDING.includes((getChange(sroot, id) || {}).state) ? discardPending(sroot, id, cfg) : false;
  const tries = log.filter((l) => !l.head.startsWith('publish:')).length;
  const pr = [...log].reverse().find((l) => l.pr);
  return { id: null, state: 'failed', log, tries, why,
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
  if (PENDING.includes(c.state)) return { text: `change ${id} ${c.state}`, final: false, pending: true };
  if (p.state) return { text: `publish ${p.state}${p.version ? ` ${p.version}` : ''}${p.error ? ` (${p.error})` : ''}`, final: false };
  return { text: `change ${c.state}`, final: false };
}

// 清理 · An unfinished fix of an earlier night is cleaned up by the next run: the change discarded (so it blocks no
// other self-change) and the chat the old flow saved it in moved to the trash. That chat is found ONLY through the
// change record of the fixId this job stored (its convo field), and removed only when it holds that change.
export function dropLeftoverFix({ sroot, cfg, owner, trashConvo }, id) {
  const c = getChange(sroot, id);
  if (!c || !PENDING.includes(c.state)) return null;
  const gone = discardPending(sroot, id, cfg);
  const holds = (convo) => !!convo && Array.isArray(convo.messages) && convo.messages.some((m) => m && m.selfpub && m.selfpub.id === id);
  const chat = gone && c.convo && owner && trashConvo ? trashConvo(owner, c.convo, holds) : false;
  return `the unfinished fix from an earlier night (change ${id}, ${c.state}) was ${gone ? 'discarded' : 'left: it changed meanwhile'}${chat ? ' and its chat removed' : ''}`;
}
