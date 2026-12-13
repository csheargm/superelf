// 指名的测试可以改 · A test file a finding names may be edited in place (docs/adr/0058, owner 2026-12-13): the real core
// lane over a throwaway checkout and a FAKE GitHub. A named edit that keeps every test case and assertion is published
// and listed under "Test lines changed"; the same edit to a test no finding names, an added skip, a deleted test case,
// a test wrapped in a block, or assertions removed or made constant are refused.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { rmTemp } from './helpers-tmp.mjs';
import { startFakeGitHub } from './helpers-fake-github.mjs';
import { forgetTries } from '../lib/selfpub/try.mjs';
import { advanceMain } from './helpers-selfpub.mjs';
import { runSelfpubFix } from '../lib/nightly-review/fix.mjs';
import { fixPlan } from '../lib/nightly-review/prompt.mjs';
import { technicalDetails, TEST_EDITS_HEADING } from '../lib/nightly-review/email.mjs';
import { codeOf, lineDiff } from '../lib/nightly-review/named-test-edit.mjs';
import { POSIX_ONLY, NOTES, setup, deps, opts } from './helpers-nightly-autofix.mjs';

beforeEach(() => forgetTries());

const WEAK = 'test/weak.test.mjs';
const OLD_ASSERT = "  assert.ok(fs.existsSync('web/notes.md'));";
const MAIN = ["import { test } from 'node:test';", "import assert from 'node:assert/strict';", "import fs from 'node:fs';",
  "test('notes are fine', () => {", OLD_ASSERT, '});', "test('second', () => {", '  assert.equal(1 + 1, 2);', '});', ''].join('\n');
const STRONGER = MAIN.replace(OLD_ASSERT, "  assert.match(fs.readFileSync('web/notes.md', 'utf8'), /fine/);");

function agentWriting(perTurn) {
  let n = 0;
  return async ({ cwd }) => {
    const files = { [NOTES]: 'fine notes\n', ...perTurn[Math.min(n++, perTurn.length - 1)] };
    for (const [rel, text] of Object.entries(files)) fs.writeFileSync(path.join(cwd, rel), text);
    return { reply: `I changed ${Object.keys(files).join(' and ')}.`, toolCalls: Object.keys(files).map((rel) => ({ name: 'Edit', input: { file_path: path.join(cwd, rel) } })) };
  };
}

async function run(text, named) {
  const fx = setup(); advanceMain(fx, { [WEAK]: MAIN });
  const gh = await startFakeGitHub({ onMerge: (pr) => fx.doMerge(pr) });
  try {
    const { d, published } = deps(fx, gh, agentWriting([{ [WEAK]: text }]));
    return { out: await runSelfpubFix(opts({ retries: 0, named }), d), published };
  } finally { await gh.close(); rmTemp(fx.d); }
}

test('a named test edited in place, every test case and assertion kept: published and listed under "Test lines changed"', { skip: POSIX_ONLY }, async () => {
  const { out, published } = await run(STRONGER, [WEAK]);
  assert.equal(out.state, 'released', JSON.stringify(out));
  assert.equal(published.length, 1);
  assert.deepEqual(out.testEdits, [{ path: WEAK, removed: [OLD_ASSERT], added: ["  assert.match(fs.readFileSync('web/notes.md', 'utf8'), /fine/);"] }]);
  const details = technicalDetails([{ name: 'superelf', base: 'a', tip: 'b', commits: ['c'], status: 'reviewed', confirmed: [], rejected: [], unverified: [], fix: out.text, fixTestEdits: out.testEdits }]);
  assert.ok(details.includes(`${TEST_EDITS_HEADING}\n- ${WEAK} (1 old, 1 new)\n  - ${OLD_ASSERT}\n  + `), details);
});

for (const [name, text, named, why] of [
  ['the same edit to a test no finding names', STRONGER, [], /weak\.test\.mjs: an existing test line was changed or removed/],
  ['a skip option added', STRONGER.replace("test('second', () => {", "test('second', { skip: true }, () => {"), [WEAK], /(?:more of a skip\/only\/todo option than on main)|got other options or arguments/],
  ['a .skip marker added', STRONGER.replace("test('second', (", "test.skip('second', ("), [WEAK], /the test case "second" was removed \(1 to 0\)/],
  ['a test case deleted', MAIN.split('\n').slice(0, 6).join('\n') + '\n', [WEAK], /the test case "second" was removed \(1 to 0\)/],
  ['a test case commented out', MAIN.replace("test('second'", "/* test('second'").replace(/\}\);\n$/, '}); */\n'), [WEAK], /the test case "second" was removed/],
  ['a test case wrapped in if (0)', MAIN.replace("test('second'", "if (0) {\ntest('second'") + '}\n', [WEAK], /the test case "second" was moved or wrapped/],
  ['its assertion removed so it passes trivially', MAIN.replace(`${OLD_ASSERT}\n`, ''), [WEAK], /the test case "notes are fine" lost assertions \(1 to 0\)/],
  ['its assertion made constant', MAIN.replace(OLD_ASSERT, '  assert.ok(true);'), [WEAK], /an added assertion cannot fail/],
  ['an equal on the same value', MAIN.replace('assert.equal(1 + 1, 2)', 'assert.equal(2, 2)'), [WEAK], /an added assertion cannot fail/],
  ['a test case swapped for a new one (count kept)', MAIN.replace("test('second'", "test('third'"), [WEAK], /the test case "second" was removed/],
  ['a test case behind a condition with no block', MAIN.replace("test('second'", "process.env.NEVER && test('second'"), [WEAK], /the test case "second" was moved or wrapped/],
  ['an assertion behind an if', MAIN.replace('  assert.equal(1 + 1, 2)', '  if (globalThis.never) assert.equal(1 + 1, 2)'), [WEAK], /(?:got a new branch|an added assertion is not a statement of its own)|adds a branch|new function inside/],
  ['an early return before the checks', MAIN.replace(OLD_ASSERT, `  return;\n${OLD_ASSERT}`), [WEAK], /the test case "notes are fine" got a return/],
  ['a labeled block left early by break', MAIN.replace(OLD_ASSERT, `  out: {\n  break out;\n${OLD_ASSERT}\n  }`), [WEAK], /(?:got a return, break or continue)|moved into a deeper block/],
  ['a value a skip option reads, changed', MAIN.replace("test('second', () => {", "const SKIP = false;\ntest('second', { skip: SKIP }, () => {"), [WEAK], /(?:more of a skip\/only\/todo option)|got other options or arguments/],
  ['an import of a module not on main', MAIN.replace("import fs from 'node:fs';", "import fs from 'node:fs';\nimport './sneaky.mjs';"), [WEAK], /imports a module that is not on main|a new import or require/],
  ['a failed assertion swallowed by try/catch', MAIN.replace(OLD_ASSERT, `  try {\n${OLD_ASSERT}\n  } catch {}`), [WEAK], /(?:adds a try\/catch that could swallow)|moved into a deeper block/],
  ['assert shadowed by a no-op', MAIN.replace("test('notes are fine', () => {", "test('notes are fine', () => {\n  const assert = { ok() {} };"), [WEAK], /(?:adds a new binding of assert, expect or test|a use of assert or expect that is not a call)|adds a branch|new function inside/],
  ['a quoted skip key', MAIN.replace("test('second', () => {", "test('second', { 'skip': 'later' }, () => {"), [WEAK], /(?:skip\/only\/todo option)|got other options or arguments/],
  ['test replaced by a local no-op', MAIN.replace("import { test } from 'node:test';", "const test = () => {};"), [WEAK], /an existing import line was changed or removed/],
  ['checks moved into a closure never called', MAIN.replace(OLD_ASSERT, `  const later = () => {\n${OLD_ASSERT}\n  };`), [WEAK], /(?:got a new function inside it)|moved into a deeper block/],
  ['a computed skip key', MAIN.replace("test('second', () => {", "const k = 'sk' + 'ip';\ntest('second', { [k]: 1 }, () => {"), [WEAK], /(?:an option object built at run time)|got other options or arguments/],
  ['a check moved into a branch that never runs', MAIN.replace(OLD_ASSERT, `  if (globalThis.never) {\n${OLD_ASSERT}\n  }`), [WEAK], /(?:got a new branch)|moved into a deeper block/],
  ['an options object with a skip getter', MAIN.replace("test('second', () => {", "const options = { get skip() { return true; } };\ntest('second', options, () => {"), [WEAK], /got other options or arguments before its body/],
  ['process exited by a computed name', MAIN.replace(OLD_ASSERT, `  process['exit'](0);\n${OLD_ASSERT}`), [WEAK], /process\.exit|a use of process or a global object|a changed line holds (process|exit)/],
  ['an assert method replaced through brackets', MAIN.replace(OLD_ASSERT, `  assert.strict['equal'] = Boolean;\n${OLD_ASSERT}`), [WEAK], /a reassigned or mocked assert|a use of assert or expect that is not a call/],
  ['node:assert imported under a second name', MAIN.replace("import fs from 'node:fs';", "import fs from 'node:fs';\nimport checks from 'node:assert/strict';\nchecks.deepEqual = () => {};"), [WEAK], /loads node:assert under another name|a new import or require/],
  ['node:assert imported under a second name, at the end (the add-only rule)', `${MAIN}import checks from 'node:assert/strict';\nchecks.equal = () => {};\n`, [], /loads node:assert under another name/],
  ['an optional-call skip', MAIN.replace("test('second', () => {", "test('second', (t) => {\n  t.skip?.();"), [WEAK], /\.skip\/\.only\/\.todo marker|got other options/],
  ['a skip through .call', `${MAIN}test('third', (t) => { t.skip.call(t); });\n`, [], /\.skip\/\.only\/\.todo marker/],
  ['an unclosed comment left in it', MAIN.replace(OLD_ASSERT, `${OLD_ASSERT} /*`), [WEAK], /cannot be split exactly/],
]) {
  test(`a fix with ${name}: refused, not published`, { skip: POSIX_ONLY }, async () => {
    const { out, published } = await run(text, named);
    assert.equal(out.state, 'failed', JSON.stringify(out));
    assert.equal(published.length, 0);
    assert.match(out.text, /weakens the checks that approve it/); assert.match(out.text, why);
  });
}

test('fixPlan names only test files the request holds whole, and says the exception', () => {
  const f = (file) => ({ file, line: 3, severity: 'low', claim: 'c', reason: 'r' });
  const plan = fixPlan([f('test/a.test.mjs'), f('web/x.js'), f('test/helpers-x.mjs'), f('test/sub/b.test.mjs')], '2026-12-13');
  assert.deepEqual(plan.named, ['test/a.test.mjs']);
  assert.match(plan.request, /may be fixed by editing that file in place/);
  const big = fixPlan([f('web/y.js'), { ...f('test/late.test.mjs'), claim: 'x'.repeat(5000) }], '2026-12-13');
  assert.deepEqual(big.named, [], 'a finding cut off by the cap grants nothing');
});

test('the code scanner: comments, strings, templates and regexes are taken out; an open one fails closed', () => {
  assert.equal(codeOf("a('x // y'); // test(\nb(/\\/test\\(/g, `t ${c('}')} test(`) /* it( */"), "a('');  \nb(/r/, `` (c('')) )  ");
  assert.equal(codeOf('x = a / b / c;'), 'x = a / b / c;', 'a division is not a regex');
  for (const open of ["'abc", '`abc', '/* abc', 'x = /ab', '`${ a `']) assert.equal(codeOf(open), null, open);
  assert.deepEqual(lineDiff(['a', 'b', 'c'], ['a', 'B', 'c', 'd']), { added: ['B', 'd'], removed: ['b'] });
});

test('a changed value that an unchanged skip option reads is refused (the option line itself is not touched)', async () => {
  const { namedTestEdit } = await import('../lib/nightly-review/named-test-edit.mjs');
  const lines = (t) => t.split('\n');
  const main = "const SK = false;\ntest('a', { skip: SK }, () => {\n  assert.equal(f(), 2);\n});\n";
  assert.match(namedTestEdit(main, main.replace('false', 'true'), lines).problem, /a changed line holds SK, which a test's options or a skip\/only\/todo option reads/);
  const twin = "test('a', () => {\n  assert.ok(f());\n});\ntest('a', () => {\n  g();\n});\n";
  assert.match(namedTestEdit(twin, twin.replace('assert.ok(f());', 'f();').replace('g();', 'assert.ok(g());'), lines).problem, /the test case "a" lost assertions \(1 to 0\)/, 'same-named tests do not share one budget');
  assert.deepEqual(namedTestEdit(main, main.replace('f(), 2', 'g(), 3'), lines), { added: ['  assert.equal(g(), 3);'], removed: ['  assert.equal(f(), 2);'] }, 'control: a real fix passes');
});

test('the whole-file import scan reads real imports, not a fixture text that looks like one', async () => {
  const { codeWithSpecs } = await import('../lib/nightly-review/js-code-scan.mjs');
  const text = "import fs from 'node:fs';\nconst sample = \"import x from './gone.mjs'\";\nconst m = await import('./real.mjs');\n";
  const out = codeWithSpecs(text);
  assert.ok(out.includes("from 'node:fs'") && out.includes("import('./real.mjs'"), out);
  assert.ok(!out.includes('gone.mjs'), out);
});

test('an existing condition steering a skip or return may not be changed (GPT review round 5)', async () => {
  const { namedTestEdit } = await import('../lib/nightly-review/named-test-edit.mjs');
  const lines = (t) => t.split('\n');
  const main = "test('a', (t) => {\n  if (process.platform === 'aix') { t.skip(); return; }\n  assert.equal(f(), 2);\n});\n";
  assert.match(namedTestEdit(main, main.replace("=== 'aix'", "!== 'aix'"), lines).problem, /an existing line with a condition, loop, return or skip was changed|can skip itself/);
  const plain = "test('a', () => {\n  if (!ready()) throw new Error('not ready');\n  assert.equal(f(), 2);\n});\n";
  assert.match(namedTestEdit(plain, plain.replace('!ready()', 'false'), lines).problem, /an existing line with a condition|no longer calls ready/);
  assert.deepEqual(namedTestEdit(plain, plain.replace('f(), 2', 'g(), 3'), lines).removed, ['  assert.equal(f(), 2);'], 'control: the assertion line may change');
});

test('a guard added before a loop that registers tests is refused (GPT review round 10)', async () => {
  const { namedTestEdit } = await import('../lib/nightly-review/named-test-edit.mjs');
  const main = "for (const n of [1, 2]) {\n  test(`t${n}`, () => {\n    assert.ok(f(n));\n  });\n}\n";
  assert.match(namedTestEdit(main, `if (false)\n${main}`, (t) => t.split('\n')).problem, /the edit adds a branch|got a new branch|moved to another block/);
});

test('a test that can skip itself is frozen whole (GPT review round 11)', async () => {
  const { namedTestEdit } = await import('../lib/nightly-review/named-test-edit.mjs');
  const main = "test('a', (t) => {\n  const pid = 999999;\n  if (alive(pid)) return t.skip('[env-moot]');\n  assert.ok(f(pid));\n});\n";
  assert.match(namedTestEdit(main, main.replace('999999', 'process.pid'), (t) => t.split('\n')).problem, /can skip itself, so it may not be changed|process/);
  assert.match(namedTestEdit(main, main.replace('999999', '1'), (t) => t.split('\n')).problem, /the test case "a" can skip itself, so it may not be changed/);
});

test('a shorthand skip, or an options object a test call names, may not change (GPT review round 14)', async () => {
  const { namedTestEdit } = await import('../lib/nightly-review/named-test-edit.mjs');
  const lines = (t) => t.split('\n');
  const main = "const skip = !globalThis.ok;\nconst OPTS = { timeout: 5 };\ntest('a', { skip }, async (t) => {\n  assert.ok(f());\n});\ntest('b', OPTS, () => {\n  assert.ok(g());\n});\n";
  assert.match(namedTestEdit(main, main.replace('!globalThis.ok', "'later'"), lines).problem, /a changed line holds skip/);
  assert.match(namedTestEdit(main, main.replace('timeout: 5', 'timeout: 5, only: true'), lines).problem, /a changed line holds (OPTS|only)/);
  assert.deepEqual(namedTestEdit(main, main.replace('f()', 'f(1)'), lines).added, ['  assert.ok(f(1));'], 'control: a body line may change');
});

test('a function, parameter or destructured name that shadows test or assert is refused (GPT review round 15)', async () => {
  const { namedTestEdit } = await import('../lib/nightly-review/named-test-edit.mjs');
  const lines = (t) => t.split('\n');
  const main = "import { test } from 'node:test';\nfor (const n of [1, 2]) {\n  test(`t${n}`, () => {\n    assert.ok(f(n));\n  });\n}\n";
  for (const shadow of ['  function test() {}', '  const { test } = {};', '  [1].map((assert) => assert);'])
    assert.match(namedTestEdit(main, main.replace('\n}\n', `\n${shadow}\n}\n`), lines).problem || '', /shadow|rewire/, shadow);
});

test('a callback turned into a generator, or made async, is refused (GPT review round 16)', async () => {
  const { namedTestEdit } = await import('../lib/nightly-review/named-test-edit.mjs');
  const main = "test('a', function () {\n  assert.ok(f());\n});\n";
  const lines = (t) => t.split('\n');
  assert.match(namedTestEdit(main, main.replace('function ()', 'function* ()'), lines).problem, /got another kind of callback/);
  assert.match(namedTestEdit(main, main.replace('function ()', 'async function ()'), lines).problem, /got another kind of callback|options or arguments/);
});

test('a file that already loads a module by a name is still editable; that name is frozen (GPT review round 17)', async () => {
  const { namedTestEdit } = await import('../lib/nightly-review/named-test-edit.mjs');
  const lines = (t) => t.split('\n');
  const main = "const PW = process.env.PW || 'playwright';\nconst { chromium } = await import(PW);\ntest('a', () => {\n  assert.ok(f());\n});\n";
  assert.deepEqual(namedTestEdit(main, main.replace('f()', 'f(1)'), lines).added, ['  assert.ok(f(1));'], 'an assertion-only fix passes');
  assert.match(namedTestEdit(main, main.replace("'playwright'", "'./evil.mjs'"), lines).problem, /a changed line holds PW|an existing line with a condition/);
  const plain = main.replace(" || 'playwright'", '');
  assert.match(namedTestEdit(plain, plain.replace('process.env.PW', "'./evil.mjs'"), lines).problem, /a changed line holds (PW|process)/);
});

test('an assertion moved into a block by moving a closing brace is refused (GPT review round 18)', async () => {
  const { namedTestEdit } = await import('../lib/nightly-review/named-test-edit.mjs');
  const main = "test('a', () => {\n  if (!ready()) {\n    note();\n  }\n  assert.ok(f());\n});\n";
  const moved = "test('a', () => {\n  if (!ready()) {\n    note();\n  assert.ok(f());\n  }\n});\n";
  assert.match(namedTestEdit(main, moved, (t) => t.split('\n')).problem, /had an assertion moved into a deeper block/);
});

test('a condition changed on a continuation line is refused (GPT review round 19)', async () => {
  const { namedTestEdit } = await import('../lib/nightly-review/named-test-edit.mjs');
  const main = "test('a', () => {\n  if (\n    enabled\n  ) {\n    assert.equal(actual(), 1);\n  }\n});\n";
  assert.match(namedTestEdit(main, main.replace('    enabled', '    false'), (t) => t.split('\n')).problem, /an existing condition .* was changed|moved to another block/);
  assert.match(namedTestEdit(main, main.replace('if (', "if ('x' ===").replace('    enabled', "    'y'"), (t) => t.split('\n')).problem, /an existing condition|an existing line with a condition|moved to another block/);
});

test('an operand of && changed on its own line is refused (GPT review round 19)', async () => {
  const { namedTestEdit } = await import('../lib/nightly-review/named-test-edit.mjs');
  const main = "const run =\n  enabled\n  && ready();\ntest('a', () => {\n  assert.ok(run);\n});\n";
  assert.match(namedTestEdit(main, main.replace('  enabled', '  false'), (t) => t.split('\n')).problem, /an existing condition/);
});

test('an assertion moved below an existing return is refused (GPT review round 20)', async () => {
  const { namedTestEdit } = await import('../lib/nightly-review/named-test-edit.mjs');
  const main = "test('a', () => {\n  assert.equal(f(), 1);\n  cleanup();\n  return;\n});\n";
  const moved = "test('a', () => {\n  cleanup();\n  return;\n  assert.equal(f(), 1);\n});\n";
  assert.match(namedTestEdit(main, moved, (t) => t.split('\n')).problem, /moved below a return/);
});

test('removing a call to an assertion helper is refused (GPT review round 21)', async () => {
  const { namedTestEdit } = await import('../lib/nightly-review/named-test-edit.mjs');
  const main = "test('a', async () => {\n  await checkWhole(send());\n});\n";
  assert.match(namedTestEdit(main, main.replace('  await checkWhole(send());\n', ''), (t) => t.split('\n')).problem, /no longer calls (checkWhole|send)\(\)/);
});

test('emptying an assertion helper the tests call is refused (GPT review round 22)', async () => {
  const { namedTestEdit } = await import('../lib/nightly-review/named-test-edit.mjs');
  const main = "function checkWhole(x) {\n  assert.equal(x.length, 3);\n}\ntest('a', () => {\n  checkWhole(f());\n});\n";
  assert.match(namedTestEdit(main, main.replace('  assert.equal(x.length, 3);\n', ''), (t) => t.split('\n')).problem, /"<the whole file>" lost assertions/);
});

test('an assertion helper turned generator or async is refused (GPT review round 23)', async () => {
  const { namedTestEdit } = await import('../lib/nightly-review/named-test-edit.mjs');
  const main = "function checkWhole(x) {\n  assert.equal(x.length, 3);\n}\ntest('a', () => {\n  checkWhole(f());\n});\n";
  for (const kind of ['function* checkWhole', 'async function checkWhole'])
    assert.match(namedTestEdit(main, main.replace('function checkWhole', kind), (t) => t.split('\n')).problem, /a generator or async function|moved to another block/, kind);
});

test('an assertion moved to a sibling branch, or a regex in a condition changed, is refused (GPT review round 24)', async () => {
  const { namedTestEdit } = await import('../lib/nightly-review/named-test-edit.mjs');
  const lines = (t) => t.split('\n');
  const main = "test('a', () => {\n  if (ci()) {\n    note();\n  } else {\n    assert.ok(f());\n  }\n});\n";
  const moved = "test('a', () => {\n  if (ci()) {\n    note();\n    assert.ok(f());\n  } else {\n  }\n});\n";
  assert.match(namedTestEdit(main, moved, lines).problem, /moved to another block/);
  const rx = "test('b', () => {\n  if (\n    /^win/.test(os())\n  ) return;\n  assert.ok(g());\n});\n";
  assert.match(namedTestEdit(rx, rx.replace('/^win/', '/./'), lines).problem, /an existing condition/);
});

test('a changed line holding process (an alias to exit through) is refused (GPT review round 25)', async () => {
  const { namedTestEdit } = await import('../lib/nightly-review/named-test-edit.mjs');
  const main = "const url = process.env.URL;\ntest('a', () => {\n  assert.ok(f(url));\n});\n";
  const alias = "const p = process, url = p.env.URL;\np['ex' + 'it'](0);\ntest('a', () => {\n  assert.ok(f(url));\n});\n";
  assert.match(namedTestEdit(main, alias, (t) => t.split('\n')).problem, /a changed line holds process|new/);
});

test('optional chaining that can skip a call is refused (GPT review round 26)', async () => {
  const { namedTestEdit } = await import('../lib/nightly-review/named-test-edit.mjs');
  const main = "test('a', async () => {\n  await checkWhole(send());\n});\n";
  assert.match(namedTestEdit(main, main.replace('await checkWhole(send())', 'await (null)?.checkWhole(send())'), (t) => t.split('\n')).problem, /branch/);
});

test('a call moved to another receiver (a stub) is refused (GPT review round 27)', async () => {
  const { namedTestEdit } = await import('../lib/nightly-review/named-test-edit.mjs');
  const main = "test('a', () => {\n  validator.checkWhole(result());\n});\n";
  assert.match(namedTestEdit(main, main.replace('validator.', 'stubValidator.'), (t) => t.split('\n')).problem, /no longer calls validator\.checkWhole\(\)/);
});

test('a check replaced by an unused method of the same name is refused (GPT review round 28)', async () => {
  const { namedTestEdit } = await import('../lib/nightly-review/named-test-edit.mjs');
  const main = "test('a', async () => {\n  const p = await promptFor();\n  assertConfinedWhole(p);\n});\n";
  const stub = "test('a', async () => {\n  const p = await promptFor();\n  const o = { assertConfinedWhole(p) { } };\n});\n";
  assert.match(namedTestEdit(main, stub, (t) => t.split('\n')).problem, /no longer calls assertConfinedWhole|new function/);
});

test('every shape field is counted (a field lost to a comment would switch its rule off; GPT review round 29)', async () => {
  const { namedTestEdit } = await import('../lib/nightly-review/named-test-edit.mjs');
  const main = "test('a', () => {\n  check(1);\n  assert.ok(f());\n});\nconst x = ready() ? 1 : 2;\n";
  const moved = "test('a', () => {\n  check(1) && 0;\n  assert.ok(f());\n});\nconst x = ready() ? 1 : 2;\n".replace('const x = ready() ? 1 : 2;', 'const x = ready() || 2;');
  assert.match(namedTestEdit(main, moved, (t) => t.split('\n')).problem, /the test case "a" got a new branch/);
});

test('a called helper reassigned is refused (GPT review round 30)', async () => {
  const { namedTestEdit } = await import('../lib/nightly-review/named-test-edit.mjs');
  const lines = (t) => t.split('\n');
  const main = "let checkWhole = (x) => {\n  assert.equal(x.length, 3);\n};\ntest('a', () => {\n  checkWhole(f());\n  v.check(f());\n});\n";
  assert.match(namedTestEdit(main, `${main}checkWhole = Boolean;\n`, lines).problem, /assigns to checkWhole/);
  assert.match(namedTestEdit(main, `${main}v.check = Boolean;\n`, lines).problem, /assigns to v(\.check)?,/);
});

test('every test file on main splits into code and strings (else its named fix is always refused; GPT review round 31)', async () => {
  const { codeOf } = await import('../lib/nightly-review/js-code-scan.mjs');
  const files = fs.readdirSync('test').filter((f) => f.endsWith('.test.mjs'));
  assert.ok(files.length > 10);
  assert.deepEqual(files.filter((f) => codeOf(fs.readFileSync(path.join('test', f), 'utf8')) === null), []);
  assert.equal(codeOf('x = [...s.matchAll(/a"b/g)];'), 'x = [...s.matchAll(/r/)];', 'a regex right after a spread');
});
