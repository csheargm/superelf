# ADR 0046 — 夜间代码审查 · Nightly review: GPT reviews the day's commits

Status: accepted, stage 1 built (2026-11-26); the superelf fix runs in the background and publishes itself (amendment 2026-11-29). Stage 2 (auto-fix for other repos) is in docs/TODO.md.

## Context

Every change should get a second-opinion review (GPT), but running it by hand on each merge was slow, and
changes made from the node itself (ADR 0044) had nobody to review them. The private node already has the
Codex CLI signed in to the owner's ChatGPT subscription and the Claude CLI.

## Decision

1. **A built-in owner-only job** `nightly-review` (lib/nightly-review/), type digest, the same pattern as
   the model review (ADR 0017): its settings are read at every tick. Off unless set: `nightly_review` in
   config.json, or, when that key is absent, the `SUPERELF_NIGHTLY_REVIEW` env var (JSON) from a private
   node's compose file. Settings: `enabled`, `time`, `dir`, `codex_cmd`, `deadline_min`, `call_min`,
   `chunk_kb`, `max_verify`, `window_h`, `repos: [{ name, url, branch, fix: "selfpub"|"none" }]`.
2. **Read-only clones.** Each repo is an anonymous https clone under `<dir>/repos/<name>` through the core
   lane's ONE git helper (hooks off, scrubbed env, timeout). No token is ever given, and the push URL is
   set to an unreachable address. The reviewed superelf code is a fresh fetch of `origin/main`, never the
   core lane's working branch.
3. **Range.** `<dir>/state.json` keeps each repo's last reviewed commit. Range = that commit..the branch
   tip; the first run (or rewritten history) = the commits of the last `window_h` hours. No new commits =
   the project is one "No new commits" line; with nothing else to say, no briefing at all.
4. **Review.** Codex (`runCodex`: `--sandbox read-only`, timeout), cwd = the clone at the tip, one call per
   diff chunk (split on file boundaries; a file over the cap is cut and the email says so). The reply must
   be a JSON array; `[]` is the only "no findings". After each call the clone must still be clean.
5. **Verify.** Each finding (up to `max_verify`) goes to Claude with the read-only file tools only, no MCP,
   and `--setting-sources=` so the reviewed repo's `.claude/settings.json` (and its hooks) never load.
   The first line must be CONFIRMED or REJECTED; anything else is "unverified" and listed as such.
6. **Fix (superelf only).** `fix: "selfpub"`: the confirmed findings become ONE core-lane change (ADR 0044)
   run as the owner's composer turn: jail, server checks and privacy scan unchanged. It is saved as an
   owner chat "夜间审查修复 <date> · Nightly review fixes" whose reply carries 发布 · Publish. Nothing is
   published until the owner taps it (the ADR 0044 rule). A change already in flight = "not started".
   Later nights report its state once more until it is final ("Live vX", discarded).
7. **Failure is loud (R14).** A codex error, timeout, empty or unparsable reply, a dirty clone or the
   run deadline = "REVIEW FAILED: <why>" for that project, its range NOT marked reviewed (tried again
   the next night), and an audit line. One overall deadline caps the run.
8. **One email.** The job's briefing goes through the normal path (lib/notify.mjs, the owner's
   briefingEmail, plain text). Its subject is the job's own (`subject` in the job result):
   "Nightly review <date>: <n> confirmed[, <k> failed]". A sent briefing email is audited
   (`briefing-email-sent`, never the content).

## Consequences

- A `fix: "none"` repo gets findings only. Auto-fix for it needs its own deploy key and a
  redeploy step: stage 2, in docs/TODO.md.
- A private repo cannot be cloned anonymously; the fallback (a host timer that drops a `git bundle` into
  the node's data folder) is in docs/TODO.md, not built.
- The scheduler tick waits for the job (as for the model review): reminders due during the run wait too.
- Codex reads AGENTS.md in the reviewed repo as instructions (prompt injection can only steer its words:
  the sandbox is read-only, and Codex runs a project's hooks only after a saved trust, which is never given).

## Amendment 2026-11-26 — the morning email leads with the answer

The owner on the first real email ("12 confirmed, 1 failed", a file:line list): "a data dump … show me what's
more critical, and what's the action taken on it". The email is now built once (lib/nightly-review/digest.mjs
`digestView`) and drawn as text (the briefing) and as Gmail-safe HTML (digest-html.mjs, ADR 0020 rules):

1. Subject = the answer: "all clear", "N need you, M found", "fix live", "<project> failed", or "FAILED for …".
2. First line: one-sentence verdict. Then 需要你 · Needs you (each item: plain impact + the one action, a link to
   the node when public_base_url is set), 发现的问题 · What was found (high/medium, at most 5, each with what
   happened to it; low only counted), 没能审查 · Could not review (plain reason, retries tonight or stuck on a
   setting). File, line, ranges, rejected and unverified lists only below "技术细节 · Technical details".
3. Plain words come from ONE extra read-only pass (the verify runner, `plainPrompt`/`parsePlain` in prompt.mjs,
   PLAIN_WORDS_RULE reused). Strict parse; any failure falls back to the technical claim and says so in the
   details: a finding is never dropped (R14).

## Amendment 2026-11-29 — the fix runs in the background and publishes itself

The owner: "The nightly GPT review information is on the main chat. This was not like this before. The nightly
review should run in the background, preferably on the VM, and directly and automatically fix them." Until now §6
saved the fix as an owner chat "夜间审查修复 <date> · Nightly review fixes" that waited for Try it + Publish; when
its checks failed, the briefing said "open the chat and ask it to try again, or discard", and the open change
blocked every other self-change. §6 is replaced by (lib/nightly-review/fix.mjs):

1. **No chat.** The job (on the node, the VM, from its scheduler) runs the core lane with no conversation
   (`convo: ''`). The record of what happened — each agent turn's headline, each publish, the change ids — is the
   job's own briefing ("Fix attempts:" under 技术细节 · Technical details), shown in 简报 · Briefings and emailed.
   Briefings were never in the chat list (web/index.html `#secBriefs` beside `#secChats`).
2. **Published by the job.** A change that passes the server checks is published through the same `previewSelf`
   hash, `startSelf` and `publishGate` the owner's tap uses: PR → required CI green → merge → release → the normal
   self-deploy. The walls stay: the node never runs agent-written server code, publish = PR, merge only on green.
   The ONE difference is the Try-first exemption (ADR 0049 amendment): the change record carries
   `startedBy: "nightly-review"` (lib/selfpub/state.mjs `NIGHTLY_ORIGIN`), written only by the lane under its lock on
   the job's own turn; the lane never builds the job's turn and the owner's on each other (ADR 0049 amendment).
3. **Retries.** Checks failed (or no file changed, or the lane refused): redo with the failure report fed back
   (`retryRequest`), up to `fix_retries` (default 2). Red CI: a follow-up turn on the same change, up to
   `ci_retries` (default 1); the next publish replaces the red PR (same branch). `publish_wait_min` (default 30)
   caps the wait for CI + merge + release; past it the briefing says "in CI" and the publish goes on in the process.
   All three are `nightly_review` settings, read at every run (0–5 for the counts).
4. **All tries failed** → the job's newest change is discarded (it never blocks the next self-change), also when the
   last try made no change (it put the earlier one back); a red PR stays open for reference. The briefing says
   "discarded" only when something was. Only then does the briefing name the owner ("did not work after N tries: <why>"), with no chat to open.
5. **Not ours, not touched.** An owner's own open change on the checkout → "not started" (the job never builds on
   it, so it is never published without Try it). A stray of the job's own (a crash) is discarded first.
6. **Leftovers are cleaned by the next run.** A stored `fixId` whose change still waits (`ready`/`unverified`: a crash,
   or the old tap flow, like the live 2026-11-29 change in "checks failed") is discarded, and the chat the old flow
   saved it in moves to the conversation trash. That chat is found ONLY through the change record of the stored
   fixId (its `convo` field) and removed only when one of its messages holds that change id; never by title.
7. **Morning words.** "fixed and released vX.Y.Z" (live after the next deploy; the next night says "Live vX"),
   "fix sent, waiting for GitHub CI", "could not be fixed automatically". Nothing asks to open a chat or tap Publish.

Consequences: the owner no longer sees a nightly change before it merges; the guard is the server checks, the
privacy scan and green CI, as for any PR, plus the next night's review of that merge. A restart while the job's
publish waits on CI leaves that change "publishing" with nothing to finish it: startSelf holds the lane lock until the
merge ends, so the next run, finding it "publishing" UNDER the lock, sets it aside (discarded, publish code
INTERRUPTED, the PR left open on GitHub) and says so in the briefing; while a publish still holds the lock, the job
does not start ("the earlier nightly fix is still being published"). The CI poll is not resumed (docs/TODO.md).

## Amendment 2026-12-01 — the fix may add tests; a failed fix is not the owner's job

The guard of 2026-11-29 refused any fix that touched a test file already on main, so nearly every real fix (each
needs a regression test, usually beside the old ones) was discarded, and the briefing put that under 需要你 · Needs you
while saying "Nothing is waiting for you". Now (lib/nightly-review/check-guard.mjs):

1. **Tests may be added, never weakened.** Allowed: new files under test/, and new lines at the END of a `*.test.mjs`
   already on main (plus single-line imports, which ESM hoists, before any backtick), checked line by line against origin/main, not by
   git diff. Lines put between existing ones are refused: they can wrap or cut off a test (`/* */`, `if (0) {`). Refused: any removed or changed line of such a file, its
   delete or rename, a change to a test helper or fixture already on main, anything under `.github/` (CI, MIN_TESTS),
   `package.json`/`package-lock.json` (the test script), and an added line in a test on main carrying a
   skip/only/todo marker, `process.exit` or a reassigned/mocked `assert`. Line-based, with known limits; the PR still needs green CI and the next
   night's review. A refusal is fed back as a retry (within `fix_retries`) so the agent can redo it as added lines.
2. **A failed fix goes to the dev session.** It is said under 发现的问题 · What was found as "自动修复未完成，已转交开发会话 ·
   Auto-fix didn't finish; handed to the dev session." and is never a Needs-you item (nor is a serious finding whose
   fix failed). Needs you holds only what the owner can act on (a stuck setting, an own open change, a report-only
   serious finding, a fix that failed after the email went out).

## Amendment 2026-12-16 — one change per finding

The fix no longer bundles every finding into one change: each confirmed finding is its own change through the same
lane and guards, and a finding about a test itself goes straight to the dev session. See docs/adr/0062.
