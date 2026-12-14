# ADR 0059: WebKit CI on the owner's Mac mini for pushes to main, never for pull requests

Date: 2026-12-14 · Status: accepted (branch ci/webkit-on-mini, merged 2026-12-14)

## Context

The WebKit e2e suites (iPhone Safari's engine) ran as 3 shards on GitHub's `macos-latest`. A CI run took about
15-17 minutes, and the macOS shards often waited with "job was not acquired" before they started. The owner has a
Mac mini (Apple M6, 12 cores, 16 GB) registered as a self-hosted runner for this repo, labels
`self-hosted, macOS, ARM64, mini`. One runner takes one job at a time.

The repo is public. A self-hosted runner runs whatever code the job checks out, on the owner's own machine, with the
runner account's files and network. Code in a pull request from a fork is code from anyone.

## Decision

1. The `changes` job decides where the WebKit suites run, in ONE place (R3): `.github/ci-webkit-where.sh`, run by
   its step `id: w`, prints the machine, shard list, concurrency and test floor that the shard job reads:
   - a `push` to `refs/heads/main`: the mini (`runs-on: [self-hosted, mini]`);
   - everything else (every `pull_request`, pushes to other branches, `workflow_dispatch`): `macos-latest`, as before.
   Only commits already on main, which only the owner and his agents can push, run on the mini.
2. Shape on the mini: ONE job runs every WebKit file with `--test-concurrency=3`, not 3 shards. The runner takes
   one job at a time, so 3 shards would run one after another (the sum of their times, the same as one file at a
   time, plus 3 setups). Measured, see below. On `macos-latest` the shape is unchanged: 3 shards, one file at a time.
3. The job is hermetic on a persistent machine: `actions/checkout` cleans the workspace; the runner empties
   `$RUNNER_TEMP` (the pinned Playwright install, `PLAYWRIGHT_VERSION`, and now the tests' `TMPDIR`) at each job
   start; `.github/ci-reap.sh` stops every process that carries the runner's job mark (`RUNNER_TRACKING_ID=github_*`)
   before the tests (an earlier, cancelled job's leftovers) and after them (`if: always()`), so the owner's own
   programs are never touched; `timeout-minutes: 25` caps the job; the `actions/cache` step is skipped on the mini
   (its browsers stay in `~/Library/Caches/ms-playwright`, and `playwright install` fetches a missing build).
4. No gate is weaker: the vacuous-run guard runs with `CI_FORBID_SKIP=no-browser`, and `MIN_TESTS` scales with the
   share of the files a job runs (15 per third, 45 for all of them). The result job `e2e (webkit iPhone, macos)`
   still passes only when every shard job passed, for one shard or three.

## Measurement

2026-12-14, on the mini over ssh, a fresh clone of origin/main at ebd1153 under `~/ci-probe`, Node 22.24.0,
Playwright 1.58.2 (WebKit 2248), `PA_E2E_ONLY=webkit PA_E2E_ENGINE=webkit`, the same file selection as the WebKit
step in ci.yml (78 files, 272 tests, 3 skip as `[other-engine]`). The runner was idle; nothing else ran on the mini
except its usual background load (1-minute load average 1.3-3.2 at rest). Runs interleaved: 1, 3, 4, then 1, 3, 4.
Wall time of `node --test` only (no checkout or Playwright install).

| files at a time | run 1 | run 2 | failures |
|---|---|---|---|
| 1 | 1290 s | 1300 s | run 2: 1 |
| 3 | 445 s | 444 s | none |
| 4 | 345 s | 342 s | run 1: 1, run 2: 1 |

Every failure was the same test, `test/ink-paint-e2e.test.mjs:67` ("a Pencil stroke on a long chapter ..."): it
also failed once at one file at a time, so it is a flaky test, not only load. 3 is the fastest with 0 failures in
both runs. A third run at 3, with `TMPDIR` under a path as long as the runner's `$RUNNER_TEMP/tmp` (the
job sets it so on the mini): 444 s, 0 failures. That one passing run left 65 entries (68 MB) in `TMPDIR`, which
is why the job points it at `$RUNNER_TEMP`.

## Who the runner runs as, and the control

The runner on the mini runs as the owner's own login, which is an admin account on that Mac. A job on the mini can
read and change everything that login can: the owner's files, keychain items the login can unlock, ssh keys, and
the network the mini sits on. Nothing in the job's setup (step 3) is a sandbox; it only cleans up after the job.

A fork's pull request can edit `ci.yml` itself and write `runs-on: [self-hosted, mini]` in any job. The decision
step (1) does not stop that: the workflow file of the pull request is the one that runs. So the control is not in
the workflow; it is two repo settings, which together keep code from anyone but the owner off the mini:

1. `pull_request_creation_policy: collaborators_only` (owner's decision 2026-12-14: outside pull requests are OFF
   for now). Only collaborators can open a pull request; the only collaborator is the owner. Read back on
   2026-12-14 with `gh api repos/csheargm/superelf --jq .pull_request_creation_policy`.
2. Fork pull request workflows from outside collaborators: `approval_policy: all_external_contributors` ("Require
   approval for all outside collaborators"), a second wall should the first be opened. Read back on 2026-12-14 with
   `gh api repos/csheargm/superelf/actions/permissions/fork-pr-contributor-approval`.

With both, only the owner's own pushes and pull requests can run a job on the mini.

Re-enabling outside pull requests REQUIRES first moving the runner to a dedicated non-admin user on the mini (its
own login, no admin rights, no access to the owner's home folder, keychain or ssh keys), and re-reading this ADR.
An approval click is not a substitute: an approval given without reading the `ci.yml` diff runs the fork's code as
the owner's admin login. Recorded in docs/TODO.md. Only after that move, the switch back is:

    gh api -X PATCH repos/csheargm/superelf -f pull_request_creation_policy=all   # not run yet; value from the API docs

and keep `approval_policy: all_external_contributors`.

`test/ci-webkit-runner.test.mjs` pins that only the decision script names the self-hosted runner in this repo's own
workflow; it cannot pin a fork's copy, and no test reads the repo settings.

## When the mini is offline

What happens to a push (from GitHub's documented self-hosted runner limits, not tried here): the shard job stays
queued, waiting for a runner with the labels `self-hosted, mini`. `timeout-minutes` does not count queue time. If
no such runner picks the job up within 24 hours, GitHub fails it. Until then the whole CI run on main shows
"in progress", the result job `e2e (webkit iPhone, macos)` waits, and any workflow that waits for main's CI to
finish before it pushes waits too. A newer push to main cancels the queued run (`cancel-in-progress`). Pull
requests are not affected: they always run on `macos-latest`, and the automated merge waits on pull request checks.

Switch back to GitHub-hosted runners, one line, read at run time (no commit):

    gh variable set WEBKIT_RUNNER --body macos-latest -R csheargm/superelf

Then cancel the stuck run (`gh run cancel <id>`) and re-run it (`gh run rerun <id>`) or push again, so the
`changes` job decides again.
Return to the mini with `gh variable delete WEBKIT_RUNNER -R csheargm/superelf`.
