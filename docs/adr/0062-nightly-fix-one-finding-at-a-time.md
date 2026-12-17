# ADR 0062: The nightly fix takes one finding at a time

Date: 2026-12-16 · Status: accepted (owner, "fix one by one")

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
5. **One fail-closed deadline (R19).** The review keeps `deadline_min`. The fix phase runs after every repo is
   reviewed and after the plain-words pass, within `fix_budget_min` from its start, and never past
   `deadline_min + fix_budget_min` from the night's start. Each try checks it (fix.mjs, unchanged); a finding cut
   off is discarded and reported "ran out of time"; the rest are not tried.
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
0–20), `fix_budget_min` (default 150). Both new defaults are guessed, not measured: about 5 findings a night, each up
to 1 + `fix_retries` agent turns and one CI wait.

## Consequences

- A guard refusal now costs one finding, not the night. The guards are exactly as strict as before: the change to
  lib/ is the loop, the words and the settings; check-guard.mjs, named-test-edit.mjs, lib/selfpub/* are untouched,
  and their tests run unchanged.
- Fixes are serial: each waits for its CI and merge (`publish_wait_min`) before the next starts. A fix still in CI
  when its wait ends holds the lane, so the rest of that night's findings wait for the next night.
- Known limit: a release made by the first fix may be deployed (the node restarts) while later findings are being
  fixed. That night's briefing is then never sent; the next night reviews the range again (item 6) and its
  previous-fix line reports the last tracked fix. Not measured on the owner's node.
- Known limit: `state.json` tracks one fix id per repo (the last one with an id); earlier fixes of the same night were
  reported as released in that night's briefing and are not reported again.
