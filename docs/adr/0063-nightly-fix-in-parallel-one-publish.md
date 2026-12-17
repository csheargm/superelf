# ADR 0063: The nightly fix tries every finding at once and publishes them together

Date: 2026-12-17 · Status: accepted (owner: "should these bugs be fixed together instead of one by one if they can be
fixed in parallel?", then "can you make them effective now") · Supersedes the order of ADR 0062 (one finding after
another, the night stopped after the first release); keeps its per-finding isolation.

## Context

ADR 0062 made each confirmed finding its own change, so one refused fix no longer sank the others. But the changes ran
strictly one after another, each with its own publish, CI wait and release, and the night stopped fixing after the
first one released or merged (the self-deploy restarts the node). So a night fixed at most one finding, and the rest
went to the dev session as "a fix was already released tonight".

## Decision

1. **Phase A: every finding at once, each alone** (lib/nightly-review/fix-each.mjs `tryEach`). Up to `fix_parallel`
   findings are tried at the same time, each in its OWN checkout: a selfpub root of its own INSIDE the node's selfpub root
   (`<selfpub_root>/nightly/slot-1`, `slot-2`, ...: its own clone, lock and change records), never the node's own lane.
   Inside it, because the owner's unrestricted chat is denied Edit under the whole selfpub root (ADR 0044
   `ownerCodeDenies`); anywhere else a chat edit made during a slot's turn would ride into the diff (round 2). Each goes
   through the SAME `runSelfpubFix` (fix.mjs) and core lane as before: the jail backstop, the server's checks, the claims
   check, the test-edit guard (check-guard.mjs), with `fix_retries` redos. It stops at a checked change: the publish
   gate's own preview of that change alone (deny list, size caps, privacy scan; lib/selfpub/run.mjs `previewSelf`) is
   read, then its diff is kept and the change discarded (fix.mjs `readyFix`). Nothing goes to GitHub in phase A. A
   refused finding costs only itself. The owner's own open change does not block phase A (it is in the node's lane).
2. **Phase B: put together in a fixed order** (fix-together.mjs). In finding order, each next diff is put on top of the
   ones kept so far, in a checkout of its own (`<selfpub_root>/nightly/combine`), through the same lane and checks. The turn's "agent"
   is server code that applies the diffs (fix-apply.mjs, `git apply`, atomic), each only where it was made: every
   file it touches must be exactly as on the diff's base commit (no earlier diff touched it, main did not change it),
   because git otherwise moves a hunk to another place with the same context (round 2); it names every file it wrote as a tool
   call, so the jail backstop reads them, and its reply's "Changed files:" list is the real diff. A diff touching a file an
   earlier diff touched is left out alone (`conflict`); one that fails the checks together is left out alone (`clash`), each with its
   reason; a step that could not start or gave nothing says that instead (`busy`, `owner`, `error`, `empty`). The first
   passed alone, so it is kept without a second check. A diff whose files main changed
   since its base (`PATCH_STALE`) stops the repo's fixing: nothing is put together or published, and each
   finding says main changed (`stale`), fail closed.
3. **One publish per repo per night.** The kept diffs are put together once more in the node's own lane and go through
   `startFix` → `runSelfpubFix` exactly as a single change did: jail backstop, checks, test-edit guard, publish gate (Try
   it exemption, caps, deny list, privacy scan), CI, merge, release. That one result is every kept finding's result
   (fixed and released / sent, waiting for CI / merged but not released). No model turn ever touches the combined
   change: no redo (`retries` 0) and no CI follow-up (review round 1, 2026-12-17: a follow-up turn could drop one
   finding's diff to get CI green while that finding was still reported fixed). So what is published is exactly the
   kept diffs each finding is credited with. The CI follow-up (`ci_retries`) is removed from the nightly fix altogether.
4. **Refused together: nothing published.** If the combined change is refused (a guard, the gate, red CI), nothing is
   published for that repo, and each kept finding says so plainly, with the reason beside it (`combined`, 中文 first:
   今晚这个仓库的那一个改动被拒绝，这个仓库今晚什么都没发布（GitHub CI 没通过）). The technical `Fix:` line is worded
   from the tally: "went out as one change" only when something did, else "nothing was published".
5. **What replaces the one-by-one stop.** Inside a repo there is nothing to stop: it has one publish. Across repos the
   ADR 0062 night-wide stop is kept as it was (fix-each.mjs `nightStop`, now read from the one publish): after a repo's
   publish released (the deploy restarts the node), merged with no release, or is still in CI, no later repo tries or
   publishes anything. So: at most one publish per repo per night, and no second repo starts while an earlier publish is
   still being checked.
6. **One fail-closed deadline (R19).** The run's own `deadline_min`, fixes included. Every phase-A try and combine step
   is raced against it (`byDeadline`): one still running then is reported "ran out of time" and left to end by itself in
   its own checkout (fix.mjs checks the deadline after the turn and discards it; the next run discards any stray). No
   step starts after it: a model turn still WAITING in the agent queue at the deadline never starts, because the check
   runs when it leaves the queue (wire.mjs `byDeadlineGate`, passed as `over.enqueue` to web.mjs `coreTurn`), so it
   holds no slot the owner's chat waits for. No publish starts once it has passed (fix-together.mjs, and fix.mjs opens nothing on GitHub
   after it). The publish's CI wait ends at it ("in CI", as before). Nothing is published twice or in part.
7. **Kept from ADR 0062:** a finding about a test itself is handed to the dev session untried; `fix_max` counts the
   findings tried in the whole night; an empty, unknown or thrown result is "not fixed" (R14), and so is a "ready"
   result with no diff; a repo is marked reviewed only after its fixes. Only `fix: "selfpub"` repos are fixed.

No guard changes: check-guard.mjs, named-test-edit.mjs, lib/selfpub/* and CI are untouched; their tests run unchanged.
The publish gate is read once more per finding (phase A), never relaxed. Wiring: web.mjs `coreTurn` takes an
`over: { cfg, runAgent, enqueue }` so the job can name the checkout (another `selfpub_root`), the put-together turn,
and the deadline-gated way into the agent queue.

## Settings (config `nightly_review`, read at every run)

- `fix_parallel` (new): findings tried at the same time, default 3, 1–5. Guessed, not measured: 3 matches the node's
  agent queue (`max_concurrent`, default 3), which every session waits in anyway; each place is one clone on disk.
- `fix_max`: findings tried per night, default 5 (0–20), unchanged.
- `fix_retries` (default 2, phase A only), `publish_wait_min` (default 30): unchanged meaning.
- `ci_retries`: removed (see point 3). A node config that still sets it is not refused; the value is ignored.
- `deadline_min`: default 60, the whole run, unchanged; its comment now says it is a guess.

## Consequences and known limits

- A night can now fix and release every finding that passes, in one release.
- Phase A's sessions share the agent queue with the owner's own chat: at the run's time the owner's turn may wait.
  Each try also renders its page in headless Chromium, up to `fix_parallel` at once.
- A combined change refused at the publish (red CI, a merge refusal) costs every finding in it that night: the owner's
  accepted cost of one publish. For a code (non-data) fix the lane's own tests are CI-only, so "checked alone" in phase A
  means the static guards and the gate preview; CI runs once, on the combined change, and one bad code fix makes it red
  for all. Bisecting on red CI is not built (it would publish more than once a night).
- A turn that STARTED before the deadline still runs to its own timeout in its checkout: at most min(`fix_parallel`,
  `max_concurrent`) such turns, where the one-at-a-time flow had one.
- A put-together diff that edits `.gitignore` could hide another fix's new file from the published change while that
  finding is credited. Not seen; phase A's own checks would usually catch a fix that edits `.gitignore`.
- The tries start at about the same time but each fetches main itself, so their bases can differ if main moves during
  phase A; a diff that then does not apply on today's main stops the repo's publish for the night (`stale`).
- Phase A and the publish share the one deadline; a long phase A leaves less time to publish.
- Each phase-A checkout keeps its change records (discarded) in its own state.json; they are not pruned.
