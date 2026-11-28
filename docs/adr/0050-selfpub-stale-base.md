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
   for byte on the old base; the sheet shows one bilingual line that offers a redo. A pending file that the new
   main's .gitignore would hide counts as a conflict (it would drop out of checks and Publish). The snapshot sits in
   `refs/selfpub/rescue/<id>` until the record has the new base; the record is written right after the rebase,
   as `unverified`, before the minutes-long checks. A restart in between is repaired on the next Update or follow-up
   from the record. An Update on a change that is current but unverified checks it again.
2. **Follow-ups rebase first** (lane.mjs `continueChange`). A follow-up on a change that conflicts with main is
   **redone**: the agent gets the request, the owner's new words and the old diff against its own base (capped
   by `selfpub_redo_diff_kb`, default 48), and works on a fresh branch from origin/main. The old edits are kept
   in a snapshot commit on the old branch until the redo has produced a change. A failed redo, or one that
   changes nothing, puts the old change back as it was. The old branch is deleted only when the redo passed its
   checks from the whole (uncapped) old diff. A follow-up with GitHub unreachable works on its own base, as before.
   A follow-up whose turn undoes every edit puts the earlier change back.
3. **The sheet says so** (`preview.stale`): `behind` comes from a lock-free, asynchronous fetch (it never blocks
   the node) into its own `refs/selfpub/peek` (`--refmap=`, so origin/main, which the diffs use, never moves under
   a running turn; `--no-write-fetch-head`, so it never races the Update's fetch into `refs/selfpub/latest`); `oldShell` is a local
   test (no web/shell-parts.json, or a part added to the code list). Since ADR 0049 §5 (try first, then Publish)
   a stale change's 试用 · Try it opens this Update step FIRST, not the preview. `oldShell` hides Try it and Publish (and the server refuses both: 409 `OLD_SHELL`, ADR 0049 §5)
   and puts "这个改动基于旧版本，先更新 · Built on an older version — update it first" at the top of the step.
   `behind` alone keeps Try it beside Update (and Publish, once tried): GitHub refuses a real conflict at merge.
   A clean Update goes straight on into the preview on the new base.
4. **The agent is told** (CORE_PROMPT): new shell parts go in web/shell-parts.json plus a marker in
   web/index.html, never in lib/shellhtml.mjs; Try it and the iPhone check show only web/ changes.
5. **The deny rules carry their reason**, shown beside each refused file. `web/theme-tokens.css` (design tokens)
   is the one named exception to the "token" rule (`DESIGN_TOKEN_FILES`); any other "token" name, a stylesheet
   included, is still refused.

## Consequences
- The rebase itself runs only git (hooks off, scrubbed env). The checks after it are the lane's usual ones
  (ADR 0043/0044): the node's trusted tests for a data-only change, CI only for code, and the iPhone render, which
  loads the changed web page in the same headless Chromium as the first check of every change. No agent-written
  code runs in Node on the node.
- The change's hash covers its base (origin/main), so checks made on an older base never match the tree on a newer
  one: an update's hash, checks and shots are new, and Publish and Try it accept only those.
- Known limit: `behind` is unknown (null) when GitHub cannot be reached. The sheet then shows the old-shell
  note only.
