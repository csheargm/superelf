# ADR 0061: Chromium shards run browser files only, dealt by measured time; a deadline per test file

Date: 2026-12-15 · Status: proposed (branch chore/ci-speed)

## Context

CI timing report for main, 2026-12-12 to 2026-12-16 (60 runs, 79 attempts; GitHub job and step timestamps):

- A green first attempt takes 11.0 min (median). The slowest Chromium shard sets it (3/4: ~9.6 min), with WebKit on
  the mini next (~8.3 min). Setup (checkout, Node, Playwright) is under 30 s per job.
- Every Chromium shard ran the WHOLE suite, `node --test --test-shard=i/4 "test/*.test.mjs"`: about 450 files with
  no browser in them ran in the unit job AND in a Chromium shard, and each unit failure was reported twice.
- `--test-shard` deals files by name, not by time. In green run 49686392403 the shards took 7.1 / 6.3 / 9.5 / 9.4 min
  of tests.
- A hung browser test held its shard until the job timeout (25 min) and the job died with no test summary.
- On main, a second push cancelled the first push's run (`concurrency: ci-<ref>`, cancel-in-progress), so parallel
  release workflows had to wait for each other's CI.
- 7 of 36 red first attempts were deterministic unit failures (a stale generated file or pin) that nothing ran
  before the push; each cost a red run, a fix commit and a new release (~25 min).
- The repo is public (checked 2026-12-15), so a standard Linux runner costs no money.

## Decision

1. `.github/ci-shard.mjs` is the one place that says which test files can launch a browser: a file that reads a
   Playwright or e2e switch in code, itself or through any local import (test/ helpers, lib/ modules). The Chromium
   shards run only those files (225 of 679 on 2026-12-15).
2. The files are dealt over 5 Chromium shards by time (longest first, each to the least loaded shard), from
   `.github/ci-times.json`. A file with no time weighs the median. The first times are ESTIMATED from run 49686392403;
   each shard now prints `ci-file-ms <ms> <file>` per file (`.github/ci-file-clock.mjs`, loaded with `--import`), and
   `tools/gen-ci-times.mjs` turns a run's log into new times. Node sorts the files it is given, so the order inside a
   shard cannot be chosen; only the split can.
3. Backstop for the selection (R14): the unit job writes the list and passes it to the e2e gate as
   `PA_BROWSER_FILES`. A file that reaches the gate without being on the list fails in the unit job.
4. `--test-timeout=900000` on both browser jobs. With `node --test` this is a deadline per FILE (measured on Node
   22.18: the file is reported cancelled by name and its process is killed). 15 min is about 7x the slowest file seen.
5. On main the concurrency group is the commit SHA: each release commit keeps its own run. Branches still cancel the
   older run.
6. `tools/pre-push.sh`, on a push to main, runs `tools/pre-push-tests.mjs`: the guards that went red on main before
   (builtin app hashes, shelf manifests, CI pins), every changed test file, and every test file that names a changed
   file. Browser files run when `PA_PLAYWRIGHT` is set, else they skip and CI runs them.

Not changed: the WebKit job's file list, machine and concurrency (ADR 0059; 4 at a time waits for the ink-paint fix);
the unit job; Playwright caching (setup is under 30 s); no test is skipped or retried.

## Consequences

- Expected (estimate, not yet measured in CI): ~4.5 min of tests per Chromium shard, ~5 min per shard job, so WebKit
  on the mini (~8.3 min) becomes the critical path and a green attempt drops from ~11 to ~9 min.
- A hang costs at most 15 min for that shard and names the file, instead of 25 min and no summary.
- Two release pushes no longer cancel each other; the mini runs their WebKit jobs one after the other.
- When a new kind of browser launch appears that the scan does not see, the unit job fails and names the file; fix
  the scan, not the test.
- Shard balance drifts as tests change: regenerate the times from a green run when one shard runs ~2 min longer.
