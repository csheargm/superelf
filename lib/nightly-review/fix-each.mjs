// 并行修复 · The nightly fix (docs/adr/0063, owner 2026-12-17: "should these bugs be fixed together instead of one by one if
// they can be fixed in parallel?"). Supersedes ADR 0062's one-after-another order; keeps its per-finding isolation.
//   phase A (here)    every finding is tried at once, up to fix_parallel at a time, each in its OWN checkout (a selfpub root
//                     of its own under the job's dir) through the SAME runSelfpubFix: the jail backstop, the server's
//                     checks, the claims check and the test-edit guard, each change alone. It stops at a checked change
//                     and hands back its diff; nothing goes to GitHub. A refused finding costs only itself.
//   phase B           fix-together.mjs: the passing diffs put together, one at a time in finding order; then ONE publish
//                     per repo through the node's own lane, the same path and guards a single change has
//   a test finding    (its file is a test/*.test.mjs) → handed to the dev session, never tried unattended
//   night-wide stop   after a repo's publish released, merged with no release, or is still in CI, no later repo starts
//                     anything (job.mjs: nightStop): one publish at a time, at most one per repo per night
//   fix_max, deadline fix_max counts the findings tried in the whole night; the deadline is the run's own deadline_min,
//                     and every phase-A try is cut off at it (byDeadline): the finding is "ran out of time"
import path from 'node:path';
import { fixPlan, NAMED_TEST } from './prompt.mjs';
import { failedReason, notStartedReason, fixTally } from './fix-words.mjs';

const STATES = ['released', 'in-ci', 'failed', 'not-started'];
// The rest of the night after a release: the deploy restarts the node, so the run ends now and its briefing goes out.
const AFTER_RELEASE = Object.freeze({ state: 'handoff', reason: 'deploy' });
// After a fix that merged but cut no release: its code is on main, so a later release would ship it unannounced.
const AFTER_MERGE = Object.freeze({ state: 'handoff', reason: 'afterMerge' });
// After a publish still in CI when its wait ended: it goes on in this process and can merge and release at any moment,
// so nothing starts beside it; the rest wait for the next night (not started, the true reason: busy).
const IN_CI = Object.freeze({ state: 'not-started', reason: 'busy', busy: true });
export const short = (t, n = 300) => String(t || '').slice(0, n);
export const whereOf = (f) => `${f.file}${f.line ? `:${f.line}` : ''}`;
// What a try that ran past the night's deadline reads as (fix-words.mjs 'deadline').
export const CUT_OFF = Object.freeze({ state: 'failed', why: 'the run deadline was reached', text: 'Cut off: the run deadline was reached' });

// One finding's fix result (whatever the lane gave back) → the record the briefing reads. Empty or unknown = failed (R14).
export function resultOf(n, f, r) {
  const where = whereOf(f);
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

// The night-wide stop after a repo's fixes: 'deploy' (released), 'afterMerge' (merged, no release) or 'busy' (still in
// CI), else null. job.mjs carries it into every later repo (GPT review 2026-12-16; in CI: nightly review 2026-12-17).
const STOP_BY = Object.freeze({ deploy: AFTER_RELEASE, afterMerge: AFTER_MERGE, busy: IN_CI });
export const nightStop = (fixes) => (fixes.some((f) => f.state === 'released') ? 'deploy' : fixes.some((f) => f.merged) ? 'afterMerge'
  : fixes.some((f) => f.state === 'in-ci') ? 'busy' : null);

// The lane call, never a throw (a throw is "could not start", R5) and never past the deadline: a try still running then
// is reported cut off and left to end by itself in its own checkout (fix.mjs checks the deadline after its turn and
// discards it; the next night's run discards any stray of the job's own).
export function byDeadline(call, { deadline, now }) {
  const run = Promise.resolve().then(call)
    .catch((e) => ({ state: 'not-started', text: `not started: ${short(e && e.message ? e.message : e, 200)}` }));
  let timer;
  const late = new Promise((res) => { timer = setTimeout(() => res(CUT_OFF), Math.max(0, deadline - now())); });
  return Promise.race([run, late]).finally(() => clearTimeout(timer));
}

// Phase A for one finding in the checkout at slot.
async function tryOne(f, n, slot, ctx) {
  if (ctx.now() >= ctx.deadline) return { n, where: whereOf(f), state: 'failed', reason: 'deadline' };
  const { request, named } = fixPlan([f], ctx.date);
  const r = await byDeadline(() => ctx.tryFix({ request, named, retries: ctx.s.fix_retries, waitMs: 0, deadline: ctx.deadline, slot }), ctx);
  if (r && r.state === 'ready' && String(r.patch || '').trim()) {
    return { n, where: whereOf(f), state: 'ready', patch: r.patch, base: r.base || '', text: short(r.text), log: r.log || [], tries: r.tries || 0, testEdits: r.testEdits || [] };
  }
  return resultOf(n, f, r && r.state === 'ready' ? { ...r, state: 'failed', why: 'No file was changed' } : r);   // an empty diff is no fix (R14)
}

// Phase A: a pool of fix_parallel workers, each with its own checkout (slot-1, slot-2, ...), taking findings in order.
async function tryAll(findings, todo, ctx, out) {
  let next = 0;
  const worker = async (slot) => {
    while (next < todo.length) { const i = todo[next++]; out[i] = await tryOne(findings[i], i + 1, slot, ctx); }
  };
  const k = Math.max(1, Math.min(ctx.s.fix_parallel, todo.length));
  await Promise.all(Array.from({ length: k }, (_, j) => worker(path.join(ctx.work, `slot-${j + 1}`))));
}

// Phase A over the confirmed findings, in order. ctx: { date, s, deadline, now, tryFix, stopped, count, work }.
// stopped: an earlier repo's nightStop this night: nothing is tried. count: { n }, the findings tried this night (one
// object for every repo). work: the folder the phase-A checkouts live in. Returns one record per finding, in the same
// order (the briefing pairs them by index); a finding that passed alone is { state: 'ready', patch } for phase B.
export async function tryEach(findings, ctx) {
  const out = new Array(findings.length), todo = [];
  const stop = ctx.stopped ? STOP_BY[ctx.stopped] || AFTER_MERGE : null;   // an unknown code still stops (fail closed)
  for (const [i, f] of findings.entries()) {
    const n = i + 1, where = whereOf(f);
    if (NAMED_TEST.test(f.file)) out[i] = { n, where, state: 'handoff', reason: 'test' };
    else if (stop) out[i] = { n, where, ...stop };
    else if (ctx.count.n >= ctx.s.fix_max) out[i] = { n, where, state: 'failed', reason: 'max' };
    else { ctx.count.n++; todo.push(i); }
  }
  if (todo.length) await tryAll(findings, todo, ctx, out);
  return out;
}

// The technical "Fix:" line of several findings, from the tally only: "went out" only when something did (nightly review
// 2026-12-17: it said so even when nothing passed or the one change was refused). Merged = on main with no release.
function tallyLine(t) {
  const merged = t.handedOff.filter((f) => f.merged).length, sent = t.released.length + t.inCi.length + merged;
  const rest = `${t.handedOff.length - merged} handed to the dev session, ${t.blocked.length} not started`;
  if (!sent) return `nothing was published: ${rest}`;
  return `${sent} went out as one change (${t.released.length} released, ${t.inCi.length} in CI, ${merged} merged with no release); ${rest}`;
}

// The project's fix fields. fix: the technical one-liner; fixLog: the combined change's turns and publish; fixId: the
// change a later night reports on (runSelfpubFix gives an id only to a change that went out: released, in CI, merged).
export function fixRecord({ fixes, log = [] }) {
  const t = fixTally(fixes);
  const last = [...fixes].reverse().find((f) => f.id);
  const fix = fixes.length === 1 && fixes[0].text ? fixes[0].text : tallyLine(t);
  return { fixes, fix, fixId: last ? last.id : null, ...(log.length ? { fixLog: log } : {}) };
}
