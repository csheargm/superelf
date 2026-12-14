#!/bin/bash
# Where the WebKit suites run · WebKit 测试在哪台机器上跑 (docs/adr/0059-webkit-ci-on-the-mini.md)
#
# The ONE place that decides it (R3). ci.yml's changes job runs this and the WebKit shard job reads its machine,
# shard list, concurrency and test floor from the JSON it prints (as "webkit=<json>", a GITHUB_OUTPUT line).
#   push to main     the owner's Mac mini (self-hosted runner, labels self-hosted + mini): only commits already on
#                    main, which only the owner and his agents can push, ever run there.
#   everything else  macos-latest (GitHub-hosted). A pull request (a fork's code) never targets the mini.
#   switch back      gh variable set WEBKIT_RUNNER --body macos-latest -R csheargm/superelf
#                    (read at run time, no commit; gh variable delete WEBKIT_RUNNER returns to the mini)
#
# On the mini: ONE job, every WebKit file, 3 files at a time. The runner takes one job at a time, so three shards
# would run one after another and pay the setup three times. Measured 2026-12-14 on the mini, node --test only:
#   1 at a time 1290 s / 1300 s (1 fail in run 2); 3 at a time 445 s / 444 s (no fail);
#   4 at a time 345 s / 342 s (1 fail in each run, ink-paint-e2e). 3 is the fastest with no failure in two runs.
# On macos-latest: 3 shards on 3 runners, 1 file at a time each (3 cores, see ci.yml's WebKit suites step).
# min_tests is per job: 15 per third of the files, so 45 when one job runs them all (the same floor for the list).
#
# Inputs (env): EVENT (github.event_name), REF (github.ref), SWITCH (vars.WEBKIT_RUNNER, may be empty).
set -eu

if [ "${EVENT:-}" = push ] && [ "${REF:-}" = refs/heads/main ] && [ "${SWITCH:-}" != macos-latest ]; then
  echo 'webkit={"mini":true,"runs_on":["self-hosted","mini"],"shards":[1],"total":1,"concurrency":3,"min_tests":45}'
else
  echo 'webkit={"mini":false,"runs_on":"macos-latest","shards":[1,2,3],"total":3,"concurrency":1,"min_tests":15}'
fi
