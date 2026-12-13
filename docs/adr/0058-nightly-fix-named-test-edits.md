# ADR 0058: The nightly fix may edit a test that a finding names

Date: 2026-12-13 · Status: accepted (owner, "go gate")

## Context

ADR 0046 (amendments 2026-11-29 and 2026-12-01) lets the nightly review publish its own fix unattended, so the
publish guard (`lib/nightly-review/check-guard.mjs`) refuses any fix that could weaken the checks that approve it.
For a test file already on main it allowed only added lines at the end. Many confirmed findings are about the
tests themselves ("test X can pass without doing Y"). The only fix for such a finding is to change the test's
existing lines, so the guard refused it every time, and the whole fix (app fixes included) was discarded. The
morning emails from 2026-12-03 to 2026-12-12 show "fix failed" every night but one; on 2026-12-12 the reason was
"test/scope-name-clash.test.mjs: an existing test line was changed or removed", for a finding that named that file.

## Decision

A test file MAY be edited in place only when ALL of these hold (`lib/nightly-review/named-test-edit.mjs`):

1. A confirmed finding of this run names that exact file (`test/<name>.test.mjs`), and the fix request holds that
   finding whole (`fixPlan` returns `named`). The edit stays inside that file; helpers and fixtures stay refused.
2. No skip, only or todo is added (the existing scans run on every added or changed line, raw), and no test case
   is removed: the count of `test(` / `it(` / `t.test(` calls in code (comments, strings, templates and regexes
   taken out) may not go down, and at every nesting depth the tests at that depth or shallower may not go down
   (so wrapping a test in `if (0) {` is refused).
3. The assertion count may not go down, and no added line asserts a constant (`assert.ok(true)`,
   `assert.equal(2, 2)`): an edit that makes a test pass trivially is refused.
4. The edited test still runs and passes: the fix is a PR that merges only on green CI, as before.
5. Every changed line is listed in the morning email's technical details under "Test lines changed:".

Everything else is as strict as before: a test no finding names keeps the add-only rule; `.github/`,
`package.json`, deletes and renames stay refused. Text the scanner cannot split exactly fails closed.

"Where the finding is about an app bug, a test fails on the code before the fix": the node never runs the agent's
code (ADR 0044), so this cannot be checked here. The relaxation is therefore limited to findings whose file IS the
test (findings about the test); a test edited for an app-code finding still keeps the add-only rule.

## Consequences

- Test-quality findings can now be fixed unattended; the fix no longer fails as a whole because of them.
- Known limits (static counts): a test body emptied while its assert calls stay (moved into a function never
  called, or after an early `return`) is not seen. It shows in "Test lines changed" and is reviewed the next night.
- The other failure seen on 2026-12-08 and 2026-12-12, "Change undone: it touched files outside the checkout",
  is the jail backstop (`lanePathProblems`): any file tool call on a path outside the checkout or with a dot
  segment (`.github/...`) undoes the turn. It is unchanged here; it cost one of three tries, not the night.
