// 夜间审查的接线 · The nightly review's wiring to the node (docs/adr/0046): which programs run, how.
// web.mjs hands in its own runners; this file decides the arguments, so the read-only rules live here once.
import path from 'node:path';
import { runCodex } from '../codex.mjs';
import { nodeOwnerId } from '../owner.mjs';
import { selfpubRoot, selfpubOptions } from '../selfpub/routes.mjs';
import { nightlyReviewJobs } from './job.mjs';
import { NIGHTLY_ORIGIN } from '../selfpub/state.mjs';
import { runSelfpubFix, selfpubFixStatus, dropLeftoverFix, publishNightly } from './fix.mjs';
import { applyAgent } from './fix-apply.mjs';

// The verify pass: Claude with the read-only file tools only, no MCP, and NO settings from the reviewed
// repo (--setting-sources= : a repo's .claude/settings.json hooks would otherwise run commands on the node).
// `=` forms: --tools and --disallowedTools take a list and would swallow the next flag.
export const VERIFY_ARGS = Object.freeze(['--setting-sources=', '--strict-mcp-config', '--tools=Read,Grep,Glob',
  '--disallowedTools=Bash,Write,Edit,MultiEdit,NotebookEdit,WebFetch,WebSearch', '--permission-mode', 'default', '--no-session-persistence']);

// A queue gate for the job's model turns: the check of the deadline runs when the turn LEAVES the agent queue, not when it
// joins it, so a turn still waiting at the deadline never starts and holds no slot the owner's chat waits for (R19;
// nightly review 2026-12-17: phase A queues up to fix_parallel turns at once). Its answer is what a failed agent gives
// (lib/selfpub/chat.mjs coreDeps: r.ok false), so the lane changes nothing and the try reads "ran out of time".
export const LATE_TURN = Object.freeze({ ok: false, text: 'not started: the run deadline was reached' });
export const byDeadlineGate = (enqueue, deadline, now = Date.now) => (fn) => enqueue(() => (now() >= deadline ? LATE_TURN : fn()));

// Where the fix's own checkouts (slot-N, combine) and its diff files live: INSIDE the selfpub root, so the owner's
// unrestricted chat may not edit them (lib/agent-origin.mjs ownerCodeDenies denies Edit under the whole selfpub root).
// Anywhere else, a chat edit made during a slot's turn would ride into the diff and be published unattended (nightly
// review 2026-12-17, round 2). It sits beside the lane's own repo/ (lib/selfpub/checkout.mjs repoDir), never in it.
export const FIX_WORK_DIR = 'nightly';
export const fixWorkDir = (cfg) => path.join(selfpubRoot(cfg), FIX_WORK_DIR);

// w: { cfg, root, audit, enqueue, runClaude, coreTurn(owner, request, convoId, startedBy, over: { cfg, runAgent, enqueue }) → { ok, text, selfpub }, trashConvo(owner, id, only), version, codex?, fetchFn? }
// Every setting (selfpub root, publish options, the token) is read at use time from the live cfg: no restart.
export function nightlyJobs(w) {
  const owner = () => w.cfg.users.find((u) => u.id === nodeOwnerId(w.cfg.users)) || null;
  const sroot = () => selfpubRoot(w.cfg);
  const ownerOrThrow = () => { const o = owner(); if (!o) throw new Error('no node owner'); return o; };
  // One core-lane turn as the job, in the lane at root ('' = no conversation: the job's record is its briefing). A model
  // turn waits in the agent queue through the deadline gate; a put-together turn (patches) is server code, no queue.
  const laneTurn = (o, root, a) => (request) => w.coreTurn(o, request, '', NIGHTLY_ORIGIN,
    { cfg: { ...w.cfg, selfpub_root: root }, ...(a.patches ? { runAgent: applyAgent(a.patches, a.diffs) } : { enqueue: byDeadlineGate(w.enqueue, a.deadline) }) });
  return nightlyReviewJobs({
    cfg: w.cfg, audit: w.audit,
    // promptOnly: the reviewed diff is untrusted and sits in the prompt; Codex's own file tools read outside the
    // checkout on macOS and cannot start in the Linux container anyway (lib/codex.mjs, GPT review 2026-12-06).
    codex: ({ cmd, prompt, cwd, timeoutMs }) => (w.codex || runCodex)({ codexCmd: cmd, prompt, cwd, timeoutMs, promptOnly: true }),
    verify: ({ prompt, cwd, timeoutMs }) => w.enqueue(() => w.runClaude({ claudeCmd: w.cfg.claude_cmd, extraArgs: [...VERIFY_ARGS], cwd, prompt, timeoutMs })),
    // docs/adr/0063 phase A: one finding's fix in its own checkout (a.slot, a selfpub root of its own: its own clone, lock
    // and records), through the same lane and checks; publish null, so it stops at a checked change and returns its diff.
    // a.patches: put those diffs together instead of a model turn (fix-apply.mjs), to check them together.
    tryFix: (a) => runSelfpubFix(a, { sroot: a.slot, cfg: { ...w.cfg, selfpub_root: a.slot }, audit: w.audit, publish: null, options: selfpubOptions(w.cfg, w.root),
      runTurn: laneTurn(ownerOrThrow(), a.slot, a) }),
    // Phase B: the night's ONE publish for a repo, in the node's own lane. Its only turn puts a.patches together (no model
    // turn ever touches the combined change: what is published is exactly what was checked and credited).
    startFix: (a) => {
      if (!Array.isArray(a.patches) || !a.patches.length) throw new Error('the publish has no checked fix to put together');   // fail closed
      const o = ownerOrThrow();
      return runSelfpubFix({ ...a, retries: 0 }, { sroot: sroot(), cfg: w.cfg, audit: w.audit, runTurn: laneTurn(o, sroot(), a),
        publish: (id) => publishNightly({ sroot: sroot(), options: selfpubOptions(w.cfg, w.root), ownerId: o.id, fetchFn: w.fetchFn }, id) });
    },
    fixWork: () => fixWorkDir(w.cfg),
    fixStatus: (id) => selfpubFixStatus(sroot(), id, w.version()),
    dropFix: (id) => dropLeftoverFix({ sroot: sroot(), cfg: w.cfg, owner: owner(), trashConvo: w.trashConvo }, id),
  });
}
