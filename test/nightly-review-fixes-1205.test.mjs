// Nightly review 2026-12-05 (range 2f93764..46377a9): its three confirmed findings, one regression each.
//   1. check-guard: text run by node:vm could hold an import the scan never read (strings are emptied before it).
//   2. claims: a partial path outside a fixed list of top folders ("nightly-review/x.mjs") was not read as a mention.
//   3. claims: one verb for a list of paths ("a and b were updated") bound only the path next to it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { rmTemp } from './helpers-tmp.mjs';
import { advanceMain } from './helpers-selfpub.mjs';
import { POSIX_ONLY, NOTES, setup, fresh } from './helpers-nightly-autofix.mjs';
import { checkProblems } from '../lib/nightly-review/check-guard.mjs';
import { claimedNotChanged, CHANGED_FILES_HEADER } from '../lib/selfpub/claims.mjs';

const VM_TEST = 'test/uses-vm.test.mjs';   // on main, with node:vm already imported under two names
const MAIN_VM = "import { test } from 'node:test';\nimport vm from 'node:vm';\nimport * as v from 'node:vm';\ntest('ok', () => { vm.isContext({}); v.isContext({}); });\n";

// The real core lane makes the change (a throwaway checkout); the guard then reads that checkout.
async function guardOn(added, MAIN = MAIN_VM) {
  const fx = setup(); advanceMain(fx, { [VM_TEST]: MAIN });
  try {
    const runAgent = async ({ cwd }) => {
      fs.writeFileSync(path.join(cwd, NOTES), 'fine notes\n'); fs.writeFileSync(path.join(cwd, VM_TEST), MAIN + added);
      return { reply: `I changed ${NOTES} and ${VM_TEST}.`, toolCalls: [NOTES, VM_TEST].map((rel) => ({ name: 'Edit', input: { file_path: path.join(cwd, rel) } })) };
    };
    await fresh(fx, '改 superelf：x', { runAgent });
    return checkProblems(fx.root);
  } finally { rmTemp(fx.d); }
}

const EVIL = "import('./evil.mjs')";
for (const [name, added] of [
  ['vm.runInThisContext', `test('n', () => { vm.runInThisContext("${EVIL}"); });\n`],
  ['new vm.Script', `test('n', () => { new vm.Script("${EVIL}").runInThisContext(); });\n`],
  ['compileFunction on another name for node:vm', `test('n', () => { v.compileFunction("${EVIL}")(); });\n`],
  ['runInNewContext on another name', `test('n', () => { v.runInNewContext("${EVIL}", {}); });\n`],
  ['SourceTextModule on another name', `test('n', () => { new v.SourceTextModule("${EVIL}"); });\n`],
  ['Script taken out of the module first', `const { Script: S } = v;\ntest('n', () => { new S("${EVIL}"); });\n`],
  ['a new node:vm import', `import w from 'node:vm';\ntest('n', () => { w.isContext({}); });\n`],
]) {
  test(`check-guard: text run as code by ${name} in a test on main is refused`, { skip: POSIX_ONLY }, async () => {
    const p = await guardOn(added);
    assert.equal(p.length, 1, JSON.stringify(p));
    assert.match(p[0], /uses-vm\.test\.mjs: an added line has a node:vm call \(code made from text\)/);
  });
}

const PLAIN = "import { test } from 'node:test';\ntest('ok', () => {});\n";
test('check-guard control: a plain added test, its name reading like an import, is still allowed', { skip: POSIX_ONLY }, async () => {
  assert.deepEqual(await guardOn("test('reads from \"./evil.mjs\" as text', () => {});\n", PLAIN), []);
});

test('check-guard: a test on main that holds another name for a code runner gets the raw scan (GPT review)', { skip: POSIX_ONLY }, async () => {
  const main = "import { test } from 'node:test';\nimport { runInThisContext as run } from 'node:vm';\ntest('ok', () => { run('1'); });\n";
  const p = await guardOn(`test('n', () => { run("${EVIL}"); });\n`, main);
  assert.equal(p.length, 1, JSON.stringify(p));
  assert.match(p[0], /imports a module that is not on main \(\.\/evil\.mjs\)/);
});

test('check-guard: Function reached through .constructor, and node:inspector, are refused (reviewer)', { skip: POSIX_ONLY }, async () => {
  for (const added of [`test('n', () => { (() => {}).constructor("return ${EVIL}")(); });\n`, `test('n', () => { (() => {})['constructor']("return ${EVIL}")(); });\n`,
    `const { constructor: C } = () => {};\ntest('n', () => { C("return ${EVIL}")(); });\n`,
    "import inspector from 'node:inspector';\ntest('n', () => { new inspector.Session(); });\n"]) {
    const p = await guardOn(added, PLAIN);
    assert.equal(p.length, 1, JSON.stringify(p)); assert.match(p[0], /a \.constructor or inspector call/);
  }
  assert.deepEqual(await guardOn("test('Script tags are escaped', () => {});\n", PLAIN), [], 'control: the word Script in a test name is prose');
  assert.deepEqual(await guardOn("class A { constructor() { this.a = 1; } }\ntest('n', () => { new A(); });\n", PLAIN), [], 'control: a class constructor is plain code');
});

const ch = (...p) => p.map((x) => ({ path: x, kind: 'write' }));
const CHANGE = ch('lib/nightly-review/check-guard.mjs', 'test/a.test.mjs');
const LIST = `\n\n${CHANGED_FILES_HEADER}\n- lib/nightly-review/check-guard.mjs\n- test/a.test.mjs\n`;

test('claims: a partial path under any folder is read as a mention and checked against the change', () => {
  assert.deepEqual(claimedNotChanged('Updated nightly-review/prompt.mjs.', CHANGE), ['nightly-review/prompt.mjs']);
  assert.deepEqual(claimedNotChanged(`Updated nightly-review/prompt.mjs.${LIST}`, CHANGE), ['nightly-review/prompt.mjs'], 'with the list too');
  assert.deepEqual(claimedNotChanged('Changed .github/workflows/ci.yml and scripts/run.sh.', CHANGE), ['.github/workflows/ci.yml', 'scripts/run.sh']);
  assert.deepEqual(claimedNotChanged(`${CHANGED_FILES_HEADER}\n- selfpub/claims.mjs\n`, CHANGE), ['selfpub/claims.mjs'], 'in the list');
  assert.deepEqual(claimedNotChanged('Updated nightly-review/check-guard.mjs and ./test/a.test.mjs.', CHANGE), [], 'a partial path that IS in the change; "./" is the repo root');
  assert.deepEqual(claimedNotChanged('See https://example.com/docs/guide.html and and/or 1/2.5.', CHANGE), [], 'a URL, a slash between words and a number are no paths');
  assert.deepEqual(claimedNotChanged('Open http://localhost:3000/app/demo/index.html to check.', CHANGE), [], 'a URL with a port');
  assert.deepEqual(claimedNotChanged('Updated src/c++.test.mjs.', CHANGE), ['src/c++.test.mjs'], 'a "+" in a name is not cut off');
});

test('claims: one verb for a list of paths binds every path in the list', () => {
  for (const reply of [
    'lib/x.mjs and test/a.test.mjs were updated.',
    'lib/x.mjs, lib/nightly-review/check-guard.mjs, and test/a.test.mjs were updated.',
    '`lib/x.mjs`, `test/a.test.mjs` have been changed.',
    'Both `lib/x.mjs` and `test/a.test.mjs` have now been updated.',
    'lib/x.mjs and test/a.test.mjs were both updated.',
    'lib/x.mjs 和 test/a.test.mjs 都改了。',
    `In this round I updated lib/nightly-review/check-guard.mjs, test/a.test.mjs, lib/nightly-review/check-guard.mjs, test/a.test.mjs and lib/x.mjs.`,
  ]) assert.deepEqual(claimedNotChanged(reply + LIST, CHANGE), ['lib/x.mjs'], reply);
  assert.deepEqual(claimedNotChanged(`**lib/x.mjs**, **test/a.test.mjs** were updated.${LIST}`, CHANGE), ['lib/x.mjs'], 'markdown bold');
  assert.deepEqual(claimedNotChanged(`I reviewed the patch: \`lib/x.mjs\` and \`test/a.test.mjs\` were updated.${LIST}`, CHANGE), ['lib/x.mjs'], 'a context verb cut off by a colon excuses nothing');
  assert.deepEqual(claimedNotChanged(`Following the plan, lib/x.mjs and test/a.test.mjs were updated.${LIST}`, CHANGE), ['lib/x.mjs'], 'nor one cut off by a comma');
  assert.deepEqual(claimedNotChanged(`I read lib/x.mjs. test/a.test.mjs was updated.${LIST}`, CHANGE), [], 'control: another sentence is no list');
  for (const reply of ['I read lib/x.mjs, and test/a.test.mjs was updated.', 'Following lib/x.mjs, test/a.test.mjs was added.', 'Per docs/adr/0046.md, test/a.test.mjs was updated.',
    '参考 lib/x.mjs，test/a.test.mjs 也改了。', 'I ran test/b.test.mjs and test/a.test.mjs was fixed.', 'Updated test/a.test.mjs\n```\nlib/x.mjs\n```']) {
    assert.deepEqual(claimedNotChanged(reply + LIST, CHANGE), [], `control, a context mention or an example beside a claim: ${reply}`);
  }
  assert.deepEqual(claimedNotChanged(`lib/x.mjs calls the helper that test/a.test.mjs was updated for.${LIST}`, CHANGE), [], 'control: words between the paths are no list');
});
