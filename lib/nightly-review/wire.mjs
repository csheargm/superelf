// 夜间审查的接线 · The nightly review's wiring to the node (docs/adr/0046): which programs run, how.
// web.mjs hands in its own runners; this file decides the arguments, so the read-only rules live here once.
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

// w: { cfg, root, audit, enqueue, runClaude, coreTurn(owner, request, convoId, startedBy, over: { cfg, runAgent }) → { ok, text, selfpub }, trashConvo(owner, id, only), version, codex?, fetchFn? }
// Every setting (selfpub root, publish options, the token) is read at use time from the live cfg: no restart.
export function nightlyJobs(w) {
  const owner = () => w.cfg.users.find((u) => u.id === nodeOwnerId(w.cfg.users)) || null;
  const sroot = () => selfpubRoot(w.cfg);
  const ownerOrThrow = () => { const o = owner(); if (!o) throw new Error('no node owner'); return o; };
  // One core-lane turn as the job, in the lane at root ('' = no conversation: the job's record is its briefing).
  const laneTurn = (o, root, patches, diffs) => (request) => w.coreTurn(o, request, '', NIGHTLY_ORIGIN,
    { cfg: { ...w.cfg, selfpub_root: root }, ...(patches ? { runAgent: applyAgent(patches, diffs) } : {}) });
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
      runTurn: laneTurn(ownerOrThrow(), a.slot, a.patches, a.diffs) }),
    // Phase B: the night's ONE publish for a repo, in the node's own lane. Its first turn puts a.patches together; a CI
    // follow-up turn (ci_retries) is a model turn on that change, as for any nightly fix.
    startFix: (a) => {
      const o = ownerOrThrow();
      let first = a.patches || null;
      const runTurn = (request) => { const p = first; first = null; return laneTurn(o, sroot(), p, a.diffs)(request); };
      return runSelfpubFix(a, { sroot: sroot(), cfg: w.cfg, audit: w.audit, runTurn,
        publish: (id) => publishNightly({ sroot: sroot(), options: selfpubOptions(w.cfg, w.root), ownerId: o.id, fetchFn: w.fetchFn }, id) });
    },
    fixStatus: (id) => selfpubFixStatus(sroot(), id, w.version()),
    dropFix: (id) => dropLeftoverFix({ sroot: sroot(), cfg: w.cfg, owner: owner(), trashConvo: w.trashConvo }, id),
  });
}
