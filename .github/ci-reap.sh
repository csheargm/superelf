#!/bin/bash
# Reap what CI jobs started · 清理 CI 任务留下的进程 (docs/adr/0059-webkit-ci-on-the-mini.md)
#
# The self-hosted Mac mini is a persistent machine: a job that was cancelled or timed out can leave a web.mjs server
# or a WebKit browser running, and the next job then shares the CPU (the Journal's wall-clock gesture tests fail
# when the machine is starved) and the test port pool. The runner marks every step's process with
# RUNNER_TRACKING_ID=github_<id>, and every child inherits it, so the mark names exactly the processes a job
# started; the owner's own programs on the mini never carry it. One runner takes one job at a time, so every
# marked process other than this script's own ancestors belongs to this job or to an earlier one.
#
# ci.yml runs this before the tests (an earlier job's leftovers) and after them, even on failure (this job's).
# It prints what it killed (pid and command, never the environment) and fails when the runner stops marking
# processes or the process list cannot be read, so the cleanup can never turn into a silent no-op (R5).
# Known limits: macOS hides the environment of its own platform binaries (/bin/sleep, /bin/bash) from `ps -E`, so
# a leftover of those is not seen; the leftovers that matter, node (web.mjs, the test runner) and Playwright's
# WebKit, show it. The runner's own end-of-job orphan cleanup, which uses the same mark, is the other net.
set -u
# The mark to reap. Only the unit test (test/ci-reap.test.mjs) changes it, so it can reap a fake mark of its own.
mark="RUNNER_TRACKING_ID=${CI_REAP_MARK:-github_}"

if [ -z "${RUNNER_TRACKING_ID:-}" ]; then
  echo "ci-reap: RUNNER_TRACKING_ID is not set, so job processes cannot be told apart from the owner's" >&2
  exit 1
fi

# Our own chain (this script, the step's shell, up to launchd) carries the mark too and must survive.
keep=" $$ "
p=$PPID
while [ "${p:-0}" -gt 1 ]; do
  keep="$keep$p "
  # A parent that cannot be read would leave this chain short, and the reap would stop its own shell.
  p=$(ps -o ppid= -p "$p") || { echo "ci-reap: could not list the running processes (ps failed), so nothing was cleaned up" >&2; exit 1; }
  p=${p// /}
done

# -E appends each process's environment to its command (own user only); -ww stops it being cut short.
# A `ps` that fails or lists nothing (it always lists this script) found no leftovers because it could not look:
# that is an error, never "no leftover job processes" (nightly review 2026-12-15, R5).
if ! list=$(ps -axwwE -o pid=,command=) || [ -z "$list" ]; then
  echo "ci-reap: could not list the running processes (ps failed), so nothing was cleaned up" >&2
  exit 1
fi
victims=""
while read -r pid rest; do
  case "$keep" in *" $pid "*) continue ;; esac
  case "$rest" in *"$mark"*) victims="$victims $pid" ;; esac
done <<< "$list"

# The `ps` above ran in a subshell that carried the mark and has exited; kill only what is still alive.
alive=""
for pid in $victims; do
  if line=$(ps -o pid=,command= -p "$pid" 2>/dev/null); then
    alive="$alive $pid"
    echo "ci-reap: stopping ${line:0:200}"
  fi
done
if [ -z "$alive" ]; then
  echo "ci-reap: no leftover job processes"
  exit 0
fi
# shellcheck disable=SC2086 # word splitting of the pid list is intended
kill -TERM $alive 2>/dev/null
sleep 3   # guessed: long enough for a web.mjs server and WebKit to exit on SIGTERM; survivors get SIGKILL
# shellcheck disable=SC2086
kill -KILL $alive 2>/dev/null
exit 0
