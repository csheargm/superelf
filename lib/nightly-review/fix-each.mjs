// 逐个修复 · The nightly fix, one finding at a time (docs/adr/0062, owner 2026-12-16: "fix one by one"). Until then
// every confirmed finding went into ONE change, and any refused part discarded all of them (37 findings, 0 fixed,
// 2026-12-09..16). Now each finding is its own change through the SAME runSelfpubFix (lib/nightly-review/fix.mjs):
// the same jail backstop, test-edit guard, publish gate and CI, per change; nothing here checks or exempts anything.
//   a test finding    (its file is a test/*.test.mjs) → handed to the dev session, never tried unattended
//   one at a time     each starts on a clean checkout of today's main (startBranch: fetch + a new branch off
//                     origin/main), so an accepted fix is under the next one and a discarded try leaves nothing
//   a refused finding is reported with its own reason; the next one still runs
//   the lane blocked  (the owner's own change open, or this night's fix still in CI): the rest wait for the next night
//   after a release   the rest go to the dev session: the self-deploy restarts the node within ~10 min, and a run cut off
//                     by it sends no briefing and writes no state (ADR 0062 amendment); the release returns at once
//   merged, no release the rest go to the dev session too: that code is on main, and a later release would ship it unsaid
//   night-wide       a release, such a merge or a fix still in CI in one repo stops the fixing in every later repo too
//                     (job.mjs: nightStop)
//   fix_max, deadline the rest are handed off; fix_max counts the whole night, every repo together (job.mjs: count);
//                     the deadline is the run's own deadline_min (job.mjs), fixes included
import { fixPlan, NAMED_TEST } from './prompt.mjs';
import { failedReason, notStartedReason, fixTally } from './fix-words.mjs';

const MIN = 60000;
const STATES = ['released', 'in-ci', 'failed', 'not-started'];
// The rest of the night after a release: the deploy restarts the node, so the run ends now and its briefing goes out.
const AFTER_RELEASE = Object.freeze({ state: 'handoff', reason: 'deploy' });
// After a fix that merged but cut no release: its code is on main, so a later finding's release would ship it unannounced.
const AFTER_MERGE = Object.freeze({ state: 'handoff', reason: 'afterMerge' });
// After a fix still in CI when its wait ended: its publish goes on in this process and can merge and release at any
// moment, so nothing starts beside it; the rest wait for the next night (not started, the true reason: busy).
const IN_CI = Object.freeze({ state: 'not-started', reason: 'busy', busy: true });
const short = (t, n = 300) => String(t || '').slice(0, n);

// One finding's fix result (whatever startFix gave back) → the record the briefing reads. Empty or unknown = failed (R14).
export function resultOf(n, f, r) {
  const where = `${f.file}${f.line ? `:${f.line}` : ''}`;
  if (!r || typeof r !== 'object' || !STATES.includes(r.state)) {
    const text = r && typeof r === 'object' ? short(r.text) : '';
    return { n, where, state: 'failed', reason: failedReason(text), text: text || 'the fix gave no result', id: (r && r.id) || null, log: [], tries: 0, testEdits: [] };
  }
  const base = { n, where, state: r.state, text: short(r.text), id: r.id || null, log: r.log || [], tries: r.tries || 0, testEdits: r.testEdits || [], pr: r.pr || '' };
  if (r.state === 'released') return { ...base, version: r.version || '' };
  if (r.state === 'in-ci') return base;
  if (r.state === 'not-started') return { ...base, reason: notStartedReason(r.text), busy: !!r.busy };
  if (r.merged) return { ...base, reason: 'merged', why: short(r.why, 200), merged: true, discarded: false };
  return { ...base, reason: failedReason(r.why || r.text), why: short(r.why, 200), discarded: !!r.discarded };
}

// The night-wide stop after a repo's fixes: 'deploy' (a fix was released), 'afterMerge' (merged, no release) or 'busy'
// (a fix still in CI), else null. job.mjs carries it into every later repo, so no stop holds only inside the repo that
// set it (GPT review 2026-12-16; in CI: nightly review 2026-12-17).
const STOP_BY = Object.freeze({ deploy: AFTER_RELEASE, afterMerge: AFTER_MERGE, busy: IN_CI });
export const nightStop = (fixes) => (fixes.some((f) => f.state === 'released') ? 'deploy' : fixes.some((f) => f.merged) ? 'afterMerge'
  : fixes.some((f) => f.state === 'in-ci') ? 'busy' : null);

// findings: the confirmed ones, in order. ctx: { date, s (settings), deadline (ms), now, startFix, stopped }.
// stopped: an earlier repo's nightStop this night ('deploy' | 'afterMerge' | 'busy'): nothing more is tried.
// count: { n }, the fixes started this night; job.mjs shares ONE across its repos, so fix_max is the night's number.
// Returns one record per finding, in the same order (the briefing pairs them by index).
export async function fixEach(findings, { date, s, deadline, now, startFix, stopped = null, count = { n: 0 } }) {
  const out = [];
  let stop = stopped ? STOP_BY[stopped] || AFTER_MERGE : null;   // an unknown code still stops (fail closed)
  for (const [i, f] of findings.entries()) {
    const n = i + 1, where = `${f.file}${f.line ? `:${f.line}` : ''}`;
    if (NAMED_TEST.test(f.file)) { out.push({ n, where, state: 'handoff', reason: 'test' }); continue; }
    if (stop) { out.push({ n, where, ...stop }); continue; }
    if (count.n >= s.fix_max) { out.push({ n, where, state: 'failed', reason: 'max' }); continue; }
    if (now() >= deadline) { out.push({ n, where, state: 'failed', reason: 'deadline' }); continue; }
    count.n++;
    let r;
    try {
      const plan = fixPlan([f], date);
      r = await startFix({ request: plan.request, named: plan.named, retries: s.fix_retries, ciRetries: s.ci_retries, waitMs: s.publish_wait_min * MIN, deadline });
    } catch (e) { r = { state: 'not-started', text: `not started: ${short(e && e.message ? e.message : e, 200)}` }; }   // shown in the briefing (R5)
    const x = resultOf(n, f, r);
    out.push(x);
    // The lane is held (this fix still in CI) or closed (the owner's change, a node without a lane): nothing else can start.
    if (x.state === 'released') stop = AFTER_RELEASE;
    else if (x.merged) stop = AFTER_MERGE;
    else if (x.state === 'in-ci') stop = IN_CI;
    else if (x.state === 'not-started') stop = { state: 'not-started', reason: x.reason, busy: x.busy };
  }
  return out;
}

// The project's fix fields from its per-finding records. fix: the technical one-liner; fixId: the change a later night
// reports on (the last one with an id: runSelfpubFix gives one only to a fix that went out: released, still in CI, or
// merged with no release cut).
export function fixRecord(fixes) {
  const t = fixTally(fixes);
  const last = [...fixes].reverse().find((f) => f.id);
  const fix = fixes.length === 1 && fixes[0].text ? fixes[0].text
    : `one change per finding: ${t.released.length} released, ${t.inCi.length} in CI, ${t.handedOff.length} handed to the dev session, ${t.blocked.length} not started`;
  return { fixes, fix, fixId: last ? last.id : null };
}
