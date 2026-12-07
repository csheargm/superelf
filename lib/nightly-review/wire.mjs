// 夜间审查的接线 · The nightly review's wiring to the node (docs/adr/0046): which programs run, how.
// web.mjs hands in its own runners; this file decides the arguments, so the read-only rules live here once.
import { runCodex } from '../codex.mjs';
import { nodeOwnerId } from '../owner.mjs';
import { selfpubRoot, selfpubOptions } from '../selfpub/routes.mjs';
import { nightlyReviewJobs } from './job.mjs';
import { NIGHTLY_ORIGIN } from '../selfpub/state.mjs';
import { runSelfpubFix, selfpubFixStatus, dropLeftoverFix, publishNightly } from './fix.mjs';

// The verify pass: Claude with the read-only file tools only, no MCP, and NO settings from the reviewed
// repo (--setting-sources= : a repo's .claude/settings.json hooks would otherwise run commands on the node).
// `=` forms: --tools and --disallowedTools take a list and would swallow the next flag.
export const VERIFY_ARGS = Object.freeze(['--setting-sources=', '--strict-mcp-config', '--tools=Read,Grep,Glob',
  '--disallowedTools=Bash,Write,Edit,MultiEdit,NotebookEdit,WebFetch,WebSearch', '--permission-mode', 'default', '--no-session-persistence']);

// w: { cfg, root, audit, enqueue, runClaude, coreTurn(owner, request, convoId, startedBy) → { ok, text, selfpub }, trashConvo(owner, id, only), version, codex?, fetchFn? }
// Every setting (selfpub root, publish options, the token) is read at use time from the live cfg: no restart.
export function nightlyJobs(w) {
  const owner = () => w.cfg.users.find((u) => u.id === nodeOwnerId(w.cfg.users)) || null;
  const sroot = () => selfpubRoot(w.cfg);
  return nightlyReviewJobs({
    cfg: w.cfg, audit: w.audit,
    // promptOnly: the reviewed diff is untrusted and sits in the prompt; Codex's own file tools read outside the
    // checkout on macOS and cannot start in the Linux container anyway (lib/codex.mjs, GPT review 2026-12-06).
    codex: ({ cmd, prompt, cwd, timeoutMs }) => (w.codex || runCodex)({ codexCmd: cmd, prompt, cwd, timeoutMs, promptOnly: true }),
    verify: ({ prompt, cwd, timeoutMs }) => w.enqueue(() => w.runClaude({ claudeCmd: w.cfg.claude_cmd, extraArgs: [...VERIFY_ARGS], cwd, prompt, timeoutMs })),
    startFix: (a) => {
      const o = owner();
      if (!o) throw new Error('no node owner');
      return runSelfpubFix(a, { sroot: sroot(), cfg: w.cfg, audit: w.audit,
        runTurn: (request) => w.coreTurn(o, request, '', NIGHTLY_ORIGIN),   // '' = no conversation: the job's record is its briefing
        publish: (id) => publishNightly({ sroot: sroot(), options: selfpubOptions(w.cfg, w.root), ownerId: o.id, fetchFn: w.fetchFn }, id) });
    },
    fixStatus: (id) => selfpubFixStatus(sroot(), id, w.version()),
    dropFix: (id) => dropLeftoverFix({ sroot: sroot(), cfg: w.cfg, owner: owner(), trashConvo: w.trashConvo }, id),
  });
}
