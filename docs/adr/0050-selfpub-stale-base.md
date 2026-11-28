# ADR 0050 — 跟上新版本 · A waiting core change is brought up to date before it is tried or published

Status: accepted (2026-11-28)

## Context
A core change (ADR 0044) is the agent's uncommitted edits on the commit it was made on (`change.base`). It can
wait for days while main moves on. On 2026-11-28 the owner's skins change, made on v5.38.12, listed its new
part `web/skin.js` in the old code list (`SHELL_PARTS` in lib/shellhtml.mjs). The node then ran v5.39.0, where
the list is data (`web/shell-parts.json`, ADR 0049). Try it read the copy, found no data file, used the frozen
legacy list and never drew `skin.js`: the owner saw no new skin and nothing said why.

The same sheet refused `web/theme-tokens.css` as "never published": the deny rule `/token/i` (meant for secret
files such as lib/claude-token.mjs) matched "design tokens".

## Decision
1. **Update** (lib/selfpub/rebase.mjs, lane.mjs `updateChange`, POST /api/selfpub/<id>/update, owner only,
   under the lane's lock): the edits are committed to a local snapshot, rebased onto origin/main, and put back
   uncommitted on the new base. On a clean rebase the checks and the iPhone shots run again (same id; an open
   Try it ends because the record changed). On a conflict the rebase is aborted and the tree is restored byte
   for byte on the old base; the sheet shows one bilingual line that offers a redo.
2. **Follow-ups rebase first** (lane.mjs `continueChange`). A follow-up on a change that conflicts with main is
   **redone**: the agent gets the request, the owner's new words and the old diff against its own base (capped
   by `selfpub_redo_diff_kb`, default 48), and works on a fresh branch from origin/main. The old edits are kept
   in a snapshot commit on the old branch until the redo has produced a change. A failed redo, or one that
   changes nothing, puts the old change back as it was.
3. **The sheet says so** (`preview.stale`): `behind` comes from a lock-free fetch into `refs/selfpub/latest`
   (`--refmap=`, so origin/main, which the diffs use, never moves under a running turn); `oldShell` is a local
   test (no web/shell-parts.json, or a part added to the code list). `oldShell` hides Publish and puts
   "这个改动基于旧版本，先更新 · Built on an older version — update it first" at the top of the sheet and in the
   Try it banner. `behind` alone keeps Publish: GitHub refuses a real conflict at merge.
4. **The agent is told** (CORE_PROMPT): new shell parts go in web/shell-parts.json plus a marker in
   web/index.html, never in lib/shellhtml.mjs; Try it and the iPhone check show only web/ changes.
5. **The deny rules carry their reason**, shown beside each refused file. A stylesheet directly under web/ may
   have "token" in its name (design tokens; every browser gets the file anyway). Any other "token" name is
   still refused.

## Consequences
- Only git runs on the node for an update (hooks off, scrubbed env). No agent-written code runs (lane.mjs rule).
- An update rewrites the change's bytes, so its hash, its checks and its shots are new. Publish accepts only those.
- Known limit: `behind` is unknown (null) when GitHub cannot be reached. The sheet then shows the old-shell
  note only.
