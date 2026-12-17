# ADR 0062: The nightly fix takes one finding at a time

Date: 2026-12-16 · Status: accepted (owner, "fix one by one"); its order (one finding after another, one release a night) is superseded by docs/adr/0063 (parallel tries, one publish per repo); its per-finding isolation stands

## Context

ADR 0046 (amendment 2026-11-29) lets the nightly review fix its confirmed superelf findings unattended, as ONE core-lane
change (lib/nightly-review/job.mjs `startFix` → `fixPlan(confirmed)` → fix.mjs `runSelfpubFix`). Any refusal of any
part of that change, after `fix_retries` redos, discarded the whole change. The eight morning briefings from
2026-12-09 to 2026-12-16 held 37 findings and 0 automatic fixes. Reasons: 5 nights the test-edit guard
(check-guard.mjs, ADR 0058: "it weakens the checks that approve it"), 2 nights "Not ready to publish yet" with 4 and 8
files changed, 1 night the jail backstop (lib/selfpub/lane.mjs `lanePathProblems`, ADR 0044: "Change undone: it
touched files outside the checkout"), 1 night "the CI follow-up changed nothing". One bad finding sank the good ones.

## Decision

1. **One change per finding** (lib/nightly-review/fix-each.mjs `fixEach`). Each confirmed finding gets its own
   request (`fixPlan([finding])`) and its own `runSelfpubFix` call: the same jail backstop, test-edit guard, Try-it
   gate exemption, publish gate (caps, deny list, privacy scan), CI and merge, per change. Nothing in the loop checks,
   exempts or relaxes any of them; it only reads their results.
2. **A clean start each time.** `runSelfpubFix` discards a stray change of the job's own, and the lane starts every
   new change with `startBranch` (fetch, a new branch off `origin/main`); a failed try is discarded. So a refused
   finding leaves nothing behind, and an accepted (merged) one is under the next.
3. **A finding about a test itself** (its file is a `test/*.test.mjs`) is not tried unattended: it goes straight to
   the dev session hand-off. ADR 0058's in-place test edit is therefore no longer used by the nightly job; its guard
   code is unchanged and still refuses the same edits.
4. **Stops.** The lane closed (the owner's own change open) or held (this night's fix still in GitHub CI, or a throw
   before the start): the rest are "not fixed yet" with that reason, a Needs-you item as before. Over `fix_max` or
   past the deadline: the rest are handed to the dev session with that reason.
5. **One fail-closed deadline (R19).** The whole run, fixes included, stays inside `deadline_min` (60 min by default),
   the same limit the run had before this ADR (amendment "one deadline" below). The fix phase runs after every repo is
   reviewed and after the plain-words pass, in the time left. Each try checks it (fix.mjs, unchanged); a finding cut
   off is discarded, and it and every finding not tried are reported "ran out of time" and handed to the dev session.
6. **Marked reviewed after its fixes.** A repo with fixes to make is written to `state.json` only when its fix phase
   ends, so a night cut off (a node restart, e.g. the self-deploy of the night's own first fix) is reviewed again the
   next night: the findings not yet fixed come back.
7. **The briefing says per finding** (fix-words.mjs, 中文 first): fixed and released (the version), sent and waiting
   for CI (the PR), or not fixed and why, in plain words: touched files outside its checkout, would weaken the tests
   that approve it, did not pass the checks before publishing, failed its tests, too large to publish, CI failed, the
   CI retry changed nothing, no file changed, ran out of time, over the night's number, about a test itself, the
   owner's change open, the earlier fix in CI, could not start, no result. An empty or unknown result is "not fixed"
   (R14). The technical details list each finding's attempts and test edits.

Settings (config read at every run, ADR 0046): `fix_retries` (tries per finding, unchanged), `fix_max` (default 5,
0–20). The default is guessed, not measured: about 5 findings a night, each up to 1 + `fix_retries` agent turns and one
CI wait; `deadline_min` caps the night whatever `fix_max` says.

## Consequences

- A guard refusal now costs one finding, not the night. The guards are exactly as strict as before: the change to
  lib/ is the loop, the words and the settings; check-guard.mjs, named-test-edit.mjs, lib/selfpub/* are untouched,
  and their tests run unchanged.
- Fixes are serial: each waits for its CI and merge (`publish_wait_min`) before the next starts. A fix still in CI
  when its wait ends holds the lane, so the rest of that night's findings wait for the next night.
- One release a night (amendment below): the deploy restart can no longer land in the fix phase of the run that
  released.
- Known limit: `state.json` tracks one fix id per repo (the last one with an id); earlier fixes of the same night were
  reported as released in that night's briefing and are not reported again.

## Amendment 2026-12-16: the fixing ends after the night's first release

Review of this ADR (read in the code, not run on a node): a released fix is deployed by the self-deploy timer, every 10
minutes (lib/selfpub/run.mjs `DEPLOY_WAIT_MS`), which restarts the node. A run still fixing later findings then is
killed: `state.json` is not written (no `lastSha`, no `fixId`), no briefing is sent, and the run is not marked done
(lib/jobruns.mjs marks after success only), so the same-day catch-up (lib/schedule.mjs `dueJobs`) reviews the same range
again, fixes and releases the next finding, restarts again, and so on. `MAX_CONSECUTIVE_JOB_FAILURES` never sees a
killed run, and the fail-closed deadline starts again in each new process.

Decision: after a finding's fix is released, `fixEach` tries nothing more that night, in that repo or a later one (job.mjs
passes `released`). Every finding left is handed to the dev session with its own reason (fix-words.mjs `deploy`, 中文
first: 今晚已发布了一个修复，节点要重启来部署它，所以这个交给开发会话). The run then writes `state.json` and returns its
briefing at once, the same timing the single-change design had. A failed or refused finding still never stops the next
one. No guard changes: the loop only stops earlier.

Rejected for now: saving per-finding progress before each fix and resuming after the restart. It fixes more findings a
night but needs the night's deadline, its projects and its plain-words pass saved too, so the briefing can be sent by a
later process; noted in docs/TODO.md.

Also: a publish refused by the deny list (`PATH_REFUSED`, lib/selfpub/run.mjs `refuseStart`) has its own reason
`refused` ("the change has files that are never published"); before, it was reported as "too large".

## Amendment (2026-12-16, R13): a fix merged with no release ends the night's fixing too

A fix can merge and still cut no release (lib/selfpub/run.mjs `finishSelf`: `NO_RELEASE`, or an error at the release
step); the change is then `merged` and its code is on main. Before, `runSelfpubFix` reported it like any failure (no id,
reason "other") and `fixEach` went on, so the next finding's release also shipped the first one's code while the briefing
said it was not fixed, and the next night's "merged but not released" line never appeared.

Decision: `runSelfpubFix` returns such a change as `failed` with `merged: true` and its id (so `state.json` `fixId`
carries it). `fixEach` gives it its own reason (`merged`, 中文 first: 已合并但没有发布新版本，交给开发会话发布) and,
as after a release, tries nothing more that night in that repo; the rest are handed to the dev session (`afterMerge`).
No guard changes: the loop only stops earlier.

## Amendment (2026-12-16, GPT review round 3): one night-wide stop, one deadline

Two faults, read in the code:

1. **The merged stop held only inside one repo.** job.mjs carried only "released" from one repo's fixes to the next, so
   after a fix merged with no release in repo A, repo B's fix started on a main holding A's code and its release
   shipped it unannounced. Decision: fix-each.mjs `nightStop(fixes)` gives the night-wide stop (`deploy` after a
   release, `afterMerge` after a merge with no release); job.mjs passes it into `fixEach` for every later repo, whose
   findings are then handed to the dev session with that reason. Test: test/nightly-review-night-stop.test.mjs, two
   repos over the real lane and a fake GitHub that runs the real publish gate and release step.
2. **The fix phase held the scheduler tick for about 3.5 hours.** web.mjs runs `jobsTick` once a minute and awaits
   it, so reminders and other jobs wait behind this run; `deadline_min + fix_budget_min` (60 + 150) let it run that
   long. Decision, by simplifying: `fix_budget_min` is removed. The whole run, fixes included, ends inside
   `deadline_min`, the limit the scheduler already lived with before this ADR. A finding that does not fit in the time
   left is reported unfixed, "ran out of time" (fix-words.mjs `deadline`, 中文 first: 时间用完了), and handed to the
   dev session. No detached runner: fewer findings may be tried on a night with a long review, and that is the cost.
   A `fix_budget_min` left in a node's config is ignored.

No guard changes (check-guard.mjs, named-test-edit.mjs, lib/selfpub untouched): the loop only stops earlier.

## Amendment (2026-12-17, nightly review): `fix_max` counts the whole night

Fault, read in the code: `fixEach` counted its tries from 0 in every call, and job.mjs calls it once per repo, so a
night with two fixing repos could start 2 x `fix_max` fixes. Decision: job.mjs makes one counter (`count`) per run and
passes it into every `fixEach` call; a finding over the night's number is reported with the same reason as before
(fix-words.mjs `max`). Test: test/nightly-review-night-stop.test.mjs, two repos through `runNightlyReview`.

## Amendment (2026-12-17, nightly review): a fix still in CI stops every later repo too

Fault, read in the code: a fix whose CI outlasts `publish_wait_min` is reported `in-ci` and its publish goes on in the
process. `fixEach` stopped only the rest of that repo; `nightStop` knew only `deploy` and `afterMerge`, so the next
repo called the lane again. While the publish runs the lane refuses the start, but once it ends (merged, released) the
lane accepts one: a second fix then starts on a main holding the first, with the first one's deploy restart on its way
and the briefing still saying "waiting for CI". Decision: `nightStop` also returns `busy` for a fix in CI; every
finding of a later repo is then "not fixed yet" with the existing reason (fix-words.mjs `busy`, 中文 first:
上一个自动修复还在 GitHub CI 里), a Needs-you item as inside one repo. No guard changes: the loop only stops earlier.
Left as it is: a lane closed by the owner's own change or a throw (`owner`, `error`) is asked again by the next repo; the lane itself
refuses again while the owner's change is open, and nothing of the job's is pending. Test:
test/nightly-review-night-stop.test.mjs.
