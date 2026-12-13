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
2. No skip, only or todo is added: the added and changed lines get the old raw scans, the whole new file may hold
   no more skip/only/todo markers, loader hooks or eval/vm names than on main, every module it loads must be on
   main, and no changed line may hold a name that a skip option reads (`const SKIP = ...`).
3. No test is deleted or made trivial. Each test case is known by its name (its first argument); scanning the code
   with comments, strings and regexes taken out (`js-code-scan.mjs`, fail closed): every name keeps at least as
   many calls; a kept test keeps its nesting depth and the token before it (so `if (0) test(`, `x && test(` and
   wrapping blocks are refused); its own assertion count may not go down and it may get no new `return`, `break` or `continue`; no
   assertion that cannot fail (`assert.ok(true)`, `assert.equal(x, x)`) and no assertion that is not its own
   statement (`if (x) assert(...)`) may be added.
   GPT review rounds 2 and 3 added: same-named tests are paired one by one; a test may get no new function inside
   it (checks moved into a closure never called); the file may get no more try/catch, no more bare bindings of
   `assert`/`expect`/`test`/`it`/`describe` (a no-op shadow), no computed keys, spreads, `Object.assign`-style
   builders, `Reflect` or `Proxy` (an option object that says skip at run time); quoted skip keys are refused;
   an existing import line may not be changed or removed.
   Round 4 added: a test may get no new branch (`if`, `?:`, `&&`, `||`, a loop) that could skip its checks; the
   whole-file import scan reads only real import places, not fixture text in strings.
   Round 5 added: an existing line holding a condition, loop, return, throw or skip may not be changed or removed
   (flipping a condition could route a test into its old skip path).
   Rounds 6 and 7 added: no new `break` or `continue` in a test; a kept test's call keeps everything before its
   callback (name, options) unchanged, so an options object (even one with a `get skip()`) cannot be passed in.
   Round 8 added: no more uses of `process`, `globalThis`, `global`, `self` or `window` than on main, and
   `process['exit']` is refused everywhere (the add-only rule too).
   Round 9 added: no more non-call uses of `assert`/`expect` (aliases, property writes) than on main; bracket
   writes and Object/Reflect helpers on assert are refused everywhere.
   Round 10 added: the whole file may get no new branch (`if`, `?:`, `&&`, `||`, a loop) and no new `return`,
   `break`, `continue` or `throw` (an `if (false)` before a loop that registers tests stops them all).
   Round 11 added: a test that can skip itself at run time (`t.skip(`, a skip option) is frozen whole, strings
   included. Known limit: a file-scope value such a test reads can still change.
   Round 12 added (for the add-only rule too): an added line may load `node:assert` only as
   `import assert from 'node:assert/strict'`; a second name for the same object is refused.
   Round 13 added (both rules): any property access `.skip`, `.only` or `.todo` is refused (`t.skip?.()`,
   `t.skip.call(t)`).
   Round 14 added: no changed line may hold `skip`, `only`, `todo`, or any name a test call's head reads
   (`test('x', OPTS, ...)`, the shorthand `{ skip }`).
   Round 15 added: no new declaration, parameter or destructured name `test`, `it`, `describe`, `assert` or
   `expect` (`function test() {}` hoists over the real one).
   Round 16 added: a kept test's callback keeps its start (`async`, `function*`, parameters) unchanged.
   Round 17 added: a named edit may add no `import` or `require`; a file on main that already loads a module by
   a name (`await import(PW)`) stays editable, and the names such a load reads are frozen.
   Round 18 added: no assertion of a kept test may move into a deeper block (a moved closing brace).
   Round 19 added: every `if` / `while` / `for` / `switch` / `case` condition in the file stays exactly as on main,
   strings included, whatever lines it spans; so does every statement holding `&&`, `||` or `?:`.
   Round 20 added: no assertion of a kept test may move below one of its `return`, `break`, `continue` or `throw`.
   Round 21 added: a kept test keeps every call it makes (a helper such as `assertConfinedWhole(...)` holds checks);
   a fix may change arguments and add calls, never drop one.
   Round 22 added: the whole file is held by the same per-test rules (assertions, their depth and order, calls),
   so an assertion helper outside the tests cannot be emptied.
   Round 23 added: no more generators, `yield` or `async` in the file than on main (a helper turned generator
   never runs for a caller that drops its result).
   Round 24 added: each assertion keeps the blocks around it (by their headers: `if (...)` vs `else`), and a
   regex inside a frozen condition is compared by its text.
   Round 25 added: no changed line may hold `process`, a global object name, or `exit`/`abort`/`kill`.
   Round 26 added: `?.` and `??` count as branches (`(null)?.check()` skips the call).
   Round 27 added: calls are held by their whole callee (`validator.checkWhole`), so a stub receiver is refused.
   Round 28 added: a method definition (`name(...) {`) is not a call, and counts as a new function.
   Round 30 added: a function the tests call (or its receiver) may get no new assignment.
4. The edited test still runs and passes: the fix is a PR that merges only on green CI, as before.
5. The edit is listed in the morning email's technical details under "Test lines changed:" (old lines, then new;
   the first 40 lines per file, the PR has the rest).

Everything else is as strict as before: a test no finding names keeps the add-only rule; `.github/`,
`package.json`, deletes and renames stay refused. Text the scanner cannot split exactly fails closed.

"Where the finding is about an app bug, a test fails on the code before the fix": the node never runs the agent's
code (ADR 0044), so this cannot be checked here. The relaxation is therefore limited to findings whose file IS the
test (findings about the test); a test edited for an app-code finding still keeps the add-only rule.

## Consequences

- Test-quality findings can now be fixed unattended; the fix no longer fails as a whole because of them.
- Known limits (static): an assertion moved into a helper the test never calls, or a check weakened inside one
  assert call (`assert.ok(n >= 0)`), or a test whose inputs shrink (a path filter that finds no files, so its loop
  checks nothing), is not seen. It shows in "Test lines changed" and the next night's review
  reads it. GPT review rounds 1 to 4 (2026-12-13) found the count-only first version bypassable; the rules above
  are their fixes. Round 4's input-coverage point is the limit above (R15: edge cases stop after 3 fix rounds).
  GPT's advice to keep in-place edits for human review was weighed against the owner's decision to fix unattended.
- The other failure seen on 2026-12-08 and 2026-12-12, "Change undone: it touched files outside the checkout",
  is the jail backstop (`lanePathProblems`): any file tool call on a path outside the checkout or with a dot
  segment (`.github/...`) undoes the turn. It is unchanged here; it cost one of three tries, not the night.
