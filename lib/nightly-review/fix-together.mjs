// 合在一起发布 · Phase B of the nightly fix (docs/adr/0063): the fixes that passed alone (fix-each.mjs, phase A) become ONE
// change per repo, published once (one CI run, one deploy).
//   combine   in finding order, each next diff is put on top of the ones kept so far, in a checkout of its own
//             (work/combine) through the same lane and checks as any change (fix-apply.mjs stands in for the model);
//             one that does not apply ('conflict') or fails the checks together ('clash') is left out ALONE, with its
//             reason; the first one passed alone in phase A, so it is kept without a second check
//   publish   the kept diffs, put together once more in the node's own lane, go through startFix: the same jail
//             backstop, checks, test-edit guard, publish gate and CI as a single change. Its result is every kept
//             finding's result. Refused there: nothing is published for the repo, and each kept finding says so
//             ('combined', with the reason beside it); a CI follow-up turn is a model turn on that change (ci_retries)
//   deadline  checked before each step; a combine step is cut off at it; the publish waits at most until it (fix.mjs)
//             and opens nothing on GitHub once it has passed
import path from 'node:path';
import { fixPlan } from './prompt.mjs';
import { failedReason } from './fix-words.mjs';
import { resultOf, byDeadline, short, tryEach } from './fix-each.mjs';

const MIN = 60000;

// A finding left out of the combined change, with its own reason.
function leftOut(x, r) {
  const why = short((r && (r.why || r.text)) || 'no result', 200), hit = failedReason(why);
  const reason = hit === 'deadline' || hit === 'conflict' ? hit : 'clash';
  return { ...x, state: 'failed', reason, why, text: short(r && r.text) || why, patch: undefined };
}

// The fix request and the named tests of the findings kept (the change record's request, and a CI follow-up's).
const planOf = (findings, kept, date) => fixPlan(kept.map((i) => findings[i]), date);

async function combine(findings, out, passed, ctx) {
  const kept = [passed[0]], slot = path.join(ctx.work, 'combine');
  for (const i of passed.slice(1)) {
    if (ctx.now() >= ctx.deadline) { out[i] = leftOut(out[i], { why: 'the run deadline was reached' }); continue; }
    const { request, named } = planOf(findings, [...kept, i], ctx.date);
    const r = await byDeadline(() => ctx.tryFix({ request, named, retries: 0, ciRetries: 0, waitMs: 0, deadline: ctx.deadline, slot,
      patches: [...kept, i].map((k) => out[k].patch), diffs: path.join(ctx.work, 'diffs') }), ctx);
    if (r && r.state === 'ready' && String(r.patch || '').trim()) kept.push(i); else out[i] = leftOut(out[i], r);
  }
  return kept;
}

// One kept finding's record after the publish: the combined change's result, its own phase-A attempts kept.
function afterPublish(x, f, r) {
  const y = resultOf(x.n, f, r);
  const own = { log: x.log, tries: x.tries, testEdits: x.testEdits };
  if (y.state !== 'failed' || y.merged || y.reason === 'deadline') return { ...y, ...own };
  return { ...y, ...own, reason: 'combined', inner: y.reason };
}

// Phase B over phase A's records (changed in place). Returns the publish's log (the project's "Fix attempts").
export async function together(findings, out, ctx) {
  const passed = out.map((x, i) => (x && x.state === 'ready' ? i : -1)).filter((i) => i >= 0);
  if (!passed.length) return [];
  const kept = await combine(findings, out, passed, ctx);
  if (ctx.now() >= ctx.deadline) { for (const i of kept) out[i] = leftOut(out[i], { why: 'the run deadline was reached' }); return []; }
  const { request, named } = planOf(findings, kept, ctx.date);
  const r = await Promise.resolve().then(() => ctx.startFix({ request, named, retries: 0, ciRetries: ctx.s.ci_retries, waitMs: ctx.s.publish_wait_min * MIN,
    deadline: ctx.deadline, patches: kept.map((i) => out[i].patch), diffs: path.join(ctx.work, 'diffs') }))
    .catch((e) => ({ state: 'not-started', text: `not started: ${short(e && e.message ? e.message : e, 200)}` }));   // said in the briefing (R5)
  for (const i of kept) out[i] = afterPublish(out[i], findings[i], r);
  return (r && Array.isArray(r.log)) ? r.log : [];
}

// The whole fix of one repo: phase A, then phase B. ctx: fix-each.mjs tryEach's, plus startFix.
// Returns { fixes, log } for fix-each.mjs fixRecord.
export async function fixAll(findings, ctx) {
  const fixes = await tryEach(findings, ctx);
  const log = await together(findings, fixes, ctx);
  return { fixes, log };
}
