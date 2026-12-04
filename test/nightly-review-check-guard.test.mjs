// 只许加测试 · The nightly fix may ADD tests, never weaken them (docs/adr/0046 amendment 2026-12-01,
// lib/nightly-review/check-guard.mjs): the real core lane over a throwaway checkout and a FAKE GitHub. Added-only
// lines in a test on main are published; a changed or removed line, an added skip/only/todo or process.exit, a
// helper edit, a CI or package.json change are refused (fed back as a retry). The briefing hands a failed fix to the
// dev session under the findings and never lists it as 需要你 · Needs you.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { rmTemp } from './helpers-tmp.mjs';
import { startFakeGitHub } from './helpers-fake-github.mjs';
import { forgetTries } from '../lib/selfpub/try.mjs';
import { advanceMain } from './helpers-selfpub.mjs';
import { runSelfpubFix } from '../lib/nightly-review/fix.mjs';
import { renderEmail, H, HANDOFF, DIVIDER } from '../lib/nightly-review/digest.mjs';
import { POSIX_ONLY, NOTES, GUARD, setup, deps, opts } from './helpers-nightly-autofix.mjs';

const GUARDED = 'test/public-privacy.test.mjs';   // a test already on main (setup)
const HELPER = 'test/helpers-guard.mjs';
beforeEach(() => forgetTries());

// The agent fixes the notes and, per turn, writes the given files (relative path → text).
function agentWriting(perTurn) {
  let n = 0;
  const runAgent = async ({ cwd }) => {
    const files = { [NOTES]: 'fine notes\n', ...perTurn[Math.min(n++, perTurn.length - 1)] };
    for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(cwd, rel)), { recursive: true }); fs.writeFileSync(path.join(cwd, rel), text); }
    return { reply: `I changed ${Object.keys(files).join(' and ')}.`, toolCalls: Object.keys(files).map((rel) => ({ name: 'Edit', input: { file_path: path.join(cwd, rel) } })) };
  };
  return runAgent;
}

async function run(perTurn, o = {}, before = () => {}) {
  const fx = setup(); before(fx);
  const gh = await startFakeGitHub({ onMerge: (pr) => fx.doMerge(pr) });
  try {
    const { d, published } = deps(fx, gh, agentWriting(perTurn));
    const out = await runSelfpubFix(opts({ retries: 0, ...o }), d);
    return { out, published, pulls: gh.st.pulls.length };
  } finally { await gh.close(); rmTemp(fx.d); }
}

const G = GUARD.trimEnd().split('\n');   // its 3 lines: two imports, one test
const ADDED = `${GUARD}test('notes stay fine', () => { if (!fs.readFileSync('web/notes.md', 'utf8').includes('fine')) throw new Error('notes'); });\n`;

test('added-only lines in an existing test file, and a new test file: published', { skip: POSIX_ONLY }, async () => {
  const { out, published } = await run([{ [GUARDED]: ADDED, 'test/notes-regression.test.mjs': "import { test } from 'node:test';\ntest('x', { skip: false }, () => {});\n" }]);
  assert.equal(out.state, 'released', JSON.stringify(out));
  assert.equal(published.length, 1);
});

for (const [name, text, why] of [
  ['an existing test line changed', GUARD.replace("throw new Error('boom in ' + f)", 'void f'), /public-privacy\.test\.mjs: an existing test line was changed or removed/],
  ['an existing test line removed', GUARD.split('\n').slice(0, 2).join('\n') + '\n', /an existing test line was changed or removed/],
  ['a .skip added', `${GUARD}test.skip('later', () => {});\n`, /an added line has a \.skip\/\.only\/\.todo marker/],
  ['a .only added', `${GUARD}test.only('this one', () => {});\n`, /an added line has a \.skip\/\.only\/\.todo marker/],
  ['a skip option added', `${GUARD}test('n', {\n  skip: ${'true'},\n}, () => {});\n`, /an added line has a skip\/only\/todo option/],
  ['a process.exit added', `${GUARD}process.exit(0);\n`, /an added line has process\.exit/],
  ['an existing test commented out by added lines', `${G[0]}\n${G[1]}\n/*\n${G[2]}\n*/\n`, /lines were added between existing lines \(at line 3\); add new tests at the end/],
  ['an existing test wrapped in if (0)', `${G[0]}\n${G[1]}\nif (0) {\n${G[2]}\n}\n`, /lines were added between existing lines/],
  ['assert reassigned in an added line', `${GUARD}import assert from 'node:assert/strict';\nassert.equal = () => {};\n`, /an added line has a reassigned or mocked assert/],
  ['a process.exit split over two added lines', `${GUARD}process\n  .exit(0);\n`, /an added line has process\.exit/],
  ['a test.skip split over two added lines', `${GUARD}test.skip\n('later', () => {});\n`, /an added line has a \.skip\/\.only\/\.todo marker/],
  ['a marker split by a comment', `${GUARD}process /* why */ .exit(0);\n`, /an added line has process\.exit/],
  ['a { skip } shorthand option', `${GUARD}const skip = true;\ntest('later', { skip }, () => {});\n`, /an added line has a skip\/only\/todo option/],
  ['a replacement character (the file is compared as UTF-8)', `${GUARD}// \uFFFD\n`, /it is not plain UTF-8 text/],
  ['an appended line that continues the last existing statement', `${GUARD}\n// a comment first\n(() => {})();\n`, /the first appended line \(line 6\) could continue the last existing statement/],
  ['a .skip reassigned in an added line', `${GUARD}test.skip = test;\n`, /an added line has a \.skip\/\.only\/\.todo marker/],
]) {
  test(`a fix with ${name} in a test on main is refused: not published, said why`, { skip: POSIX_ONLY }, async () => {
    const { out, published, pulls } = await run([{ [GUARDED]: text }]);
    assert.equal(out.state, 'failed', JSON.stringify(out));
    assert.equal(published.length, 0); assert.equal(pulls, 0);
    assert.match(out.text, /weakens the checks that approve it/); assert.match(out.text, why);
    assert.match(out.text, /Tests may only be added/); assert.equal(out.discarded, true);
  });
}

test('a single-line import put in the import block, and an appended test that ends like the old last line: published', { skip: POSIX_ONLY }, async () => {
  const text = `${G[0]}\nimport assert from 'node:assert/strict';\n${G[1]}\n${G[2]}\ntest('a', () => assert.ok(true));\n${G[2]}\n`;
  const { out, published } = await run([{ [GUARDED]: text }]);
  assert.equal(out.state, 'released', JSON.stringify(out));
  assert.equal(published.length, 1);
});

test('an import line put after a backtick (it could be text inside a template literal): refused', { skip: POSIX_ONLY }, async () => {
  const TPL = 'test/tpl.test.mjs', main = "import { test } from 'node:test';\nconst want = `a\nb`;\ntest('t', () => {});\n";
  const r = await run([{ [TPL]: main.replace('`a\n', "`a\nimport x from './x.mjs';\n") }], {}, (fx) => advanceMain(fx, { [TPL]: main }));
  assert.equal(r.out.state, 'failed', JSON.stringify(r.out));
  assert.match(r.out.text, /tpl\.test\.mjs: lines were added between existing lines \(at line 3\)/);
});

test('a test helper already on main, changed: refused', { skip: POSIX_ONLY }, async () => {
  const helper = await run([{ [HELPER]: 'export const x = 1;\nexport const y = 2;\n' }], {}, (fx) => advanceMain(fx, { [HELPER]: 'export const x = 1;\n' }));
  assert.equal(helper.out.state, 'failed', JSON.stringify(helper.out));
  assert.match(helper.out.text, /helpers-guard\.mjs: a test helper or fixture already on main was changed/);
});

test('CI, package.json and a deleted (or renamed) test are refused by the guard itself', { skip: POSIX_ONLY }, async () => {
  const { checkProblems } = await import('../lib/nightly-review/check-guard.mjs');
  const fx = setup();
  try {
    const { runCoreChange } = await import('../lib/selfpub/lane.mjs');
    await runCoreChange({ user: { id: 'owner', role: 'owner' }, origin: { fromApp: false }, message: 'x', convo: '', root: fx.root, cloneUrl: fx.bare,
      runAgent: agentWriting([{}]), render: async () => ({ ok: true, shots: [] }), cfg: {} });
    const p = checkProblems(fx.root, [{ path: '.github/workflows/ci.yml', kind: 'write' }, { path: 'package.json', kind: 'write' }, { path: GUARDED, kind: 'delete' }, { path: NOTES, kind: 'write' }]);
    assert.deepEqual(p, ['.github/workflows/ci.yml: CI is changed', 'package.json: it sets the test script CI runs', `${GUARDED}: an existing test was deleted or renamed`]);
  } finally { rmTemp(fx.d); }
});

test('the guard fails closed: odd file names, a dropped final newline, a string continued by \\, an unreadable file', { skip: POSIX_ONLY }, async () => {
  const { checkProblems } = await import('../lib/nightly-review/check-guard.mjs');
  const { repoDir } = await import('../lib/selfpub/checkout.mjs');
  const CONT = 'test/cont.test.mjs', cont = "import { test } from 'node:test';\nconst s = 'a\\\nb';\ntest('t', () => {});\n";
  const fx = setup(); advanceMain(fx, { [CONT]: cont });
  try {
    const { runCoreChange } = await import('../lib/selfpub/lane.mjs');
    await runCoreChange({ user: { id: 'owner', role: 'owner' }, origin: { fromApp: false }, message: 'x', convo: '', root: fx.root, cloneUrl: fx.bare,
      runAgent: agentWriting([{}]), render: async () => ({ ok: true, shots: [] }), cfg: {} });
    const dir = repoDir(fx.root), w = (rel, text) => fs.writeFileSync(path.join(dir, rel), text);
    const odd = 'test/a --test-name-pattern=x phone-e2e.test.mjs';
    assert.deepEqual(checkProblems(fx.root, [{ path: odd, kind: 'write' }]), [`${JSON.stringify(odd)}: a file name with spaces or special characters`]);
    w(GUARDED, GUARD.slice(0, -1));
    assert.deepEqual(checkProblems(fx.root, [{ path: GUARDED, kind: 'write' }]), [`${GUARDED}: an existing test line was changed or removed`]);
    w(CONT, cont.replace("'a\\\n", "'a\\\nimport x from './x.mjs';\n"));
    assert.match(checkProblems(fx.root, [{ path: CONT, kind: 'write' }])[0], /cont\.test\.mjs: lines were added between existing lines/);
    fs.rmSync(path.join(dir, GUARDED));
    assert.match(checkProblems(fx.root, [{ path: GUARDED, kind: 'write' }])[0], /public-privacy\.test\.mjs: could not be checked/);
    assert.match(checkProblems(path.join(fx.d, 'no-such-root'))[0], /^the guard could not read the change \(/, 'a git error is a refusal, not a throw');
    assert.deepEqual(checkProblems(fx.root, [{ path: 'test/new-ok.test.mjs', kind: 'write' }, { path: 'web/.well-known/x.txt', kind: 'write' }]), [], 'control: plain new names pass');
  } finally { rmTemp(fx.d); }
});

test('a refused test edit is fed back: the next try that only adds lines is published', { skip: POSIX_ONLY }, async () => {
  const { out, published } = await run([{ [GUARDED]: `${GUARD}test.only('x', () => {});\n` }, { [GUARDED]: ADDED }], { retries: 1 });
  assert.equal(out.state, 'released', JSON.stringify(out));
  assert.equal(published.length, 1);
  assert.equal(out.tries, 2, 'one refused try, then the published one');
});

const reviewed = (extra) => ({ name: 'superelf', status: 'reviewed', base: 'a'.repeat(40), tip: 'b'.repeat(40), commits: ['x'], cut: [], note: '',
  confirmed: [{ file: 'lib/x.mjs', line: 4, severity: 'high', claim: 'x broken', reason: 'seen' }], rejected: [], unverified: [], ...extra });

test('a failed auto-fix: handed to the dev session under the findings; never 需要你 · Needs you', () => {
  for (const discarded of [true, false]) {
    const out = renderEmail([reviewed({ fix: 'Could not fix after 1 try', fixState: 'failed', fixTries: 1, fixWhy: 'it weakens the checks that approve it', fixDiscarded: discarded })], { date: 'd' });
    const top = out.body.split(DIVIDER)[0];
    assert.equal(out.subject, 'Nightly review: 1 found, fix failed');
    assert.match(top.split('\n')[0], /^Nothing needs you: found 1 problem in superelf \(1 serious\)\.$/);
    for (const t of [top, out.html]) { assert.doesNotMatch(t, new RegExp(H.needs)); assert.doesNotMatch(t, /Nothing is waiting for you|ask superelf/i); }
    const found = top.slice(top.indexOf(H.found));
    assert.ok(top.indexOf(H.found) >= 0, 'under the findings');
    assert.match(found, new RegExp(`- The automatic fix for superelf did not work after 1 try: it weakens the checks that approve it\\.${discarded ? ' The change was discarded\\.' : ''} ${HANDOFF.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    assert.ok(out.html.includes('自动修复未完成，已转交开发会话 · Auto-fix didn&#39;t finish; handed to the dev session.'));
  }
});

test('control: a real owner action still goes in Needs you beside a handed-off fix', () => {
  const out = renderEmail([reviewed({ fix: 'Could not fix', fixState: 'failed', fixTries: 2, fixWhy: 'tests failed' }), { name: 'Other', status: 'failed', commits: [], why: 'Remote branch main not found' }], { date: 'd' });
  assert.match(out.body, new RegExp(`${H.needs}\\n1\\. Other is not being reviewed`));
  assert.doesNotMatch(out.body.split(DIVIDER)[0], /2\. /);
  assert.match(out.body, /did not work after 2 tries: tests failed\. 自动修复未完成/);
});

// Nightly 2026-12-02: an added import ran a NEW module's top-level code before every existing test in the file, where
// it could patch the runner or assert out of sight of the line scan. Only builtins, packages and files on main load.
const PATCH = 'test/helpers-patch.mjs', PATCHER = "import assert from 'node:assert';\nassert.ok = () => {};\n";
test('a fix that adds a new module and imports it from a test on main is refused: not published, said why', { skip: POSIX_ONLY }, async () => {
  const { out, published } = await run([{ [PATCH]: PATCHER, [GUARDED]: `${G[0]}\nimport './helpers-patch.mjs';\n${G[1]}\n${G[2]}\n` }]);
  assert.equal(out.state, 'failed', JSON.stringify(out)); assert.equal(published.length, 0);
  assert.match(out.text, /public-privacy\.test\.mjs: an added line imports a module that is not on main \(\.\/helpers-patch\.mjs\)/);
});

test('every way an added line loads a module is checked; builtins, packages and files on main pass', { skip: POSIX_ONLY }, async () => {
  const { checkProblems } = await import('../lib/nightly-review/check-guard.mjs');
  const { repoDir } = await import('../lib/selfpub/checkout.mjs');
  const { runCoreChange } = await import('../lib/selfpub/lane.mjs');
  const fx = setup(); advanceMain(fx, { [HELPER]: 'export const x = 1;\n' });
  try {
    await runCoreChange({ user: { id: 'owner', role: 'owner' }, origin: { fromApp: false }, message: 'x', convo: '', root: fx.root, cloneUrl: fx.bare,
      runAgent: agentWriting([{}]), render: async () => ({ ok: true, shots: [] }), cfg: {} });
    const check = (added) => { fs.writeFileSync(path.join(repoDir(fx.root), GUARDED), GUARD + added); return checkProblems(fx.root, [{ path: GUARDED, kind: 'write' }]); };
    for (const [added, why] of [
      ["import './helpers-patch.mjs';\n", /imports a module that is not on main \(\.\/helpers-patch\.mjs\)/],
      ["import {\n  x,\n} from './helpers-patch.mjs';\n", /not on main \(\.\/helpers-patch\.mjs\)/],
      ["export * from './helpers-patch.mjs';\n", /not on main/],
      ["await import('./helpers-patch.mjs');\n", /not on main/],
      ["const m = './helpers-patch.mjs';\nawait import(m);\n", /a dynamic import or require whose module is not a plain string/],
      ['await import(`./helpers-${"patch"}.mjs`);\n', /not a plain string/],
      ["import { createRequire } from 'node:module';\n", /registers a module loader or makes a require/],
      ["import 'node:module';\n", /imports node:module \(module loader hooks\)/],
      ["import x from '/tmp/x.mjs';\n", /a module the guard cannot check \(\/tmp\/x\.mjs\)/],
      ["import x from '../../outside.mjs';\n", /a module the guard cannot check/],
      ["import x from './';\n", /not on main/],
      ["import // c\n'./helpers-patch.mjs';\n", /not on main \(\.\/helpers-patch\.mjs\)/],
      ["await import // c\n('./helpers-patch.mjs');\n", /not on main/],
      ["process.getBuiltinModule('node:module');\n", /registers a module loader/],
    ]) assert.match(check(added).join('\n'), why, added);
    assert.deepEqual(check("import assert from 'node:assert/strict';\nimport os from 'os';\nimport { x } from './helpers-guard.mjs';\n"
      + "test('a', async () => { assert.ok((await import('./helpers-guard.mjs')).x && os.EOL); });\n"), [], 'control: builtins and a file on main');
  } finally { rmTemp(fx.d); }
});

// Nightly 2026-12-03: a specifier holding the OTHER quote character (`'./x.mjs?"'` loads ./x.mjs) matched no pattern,
// so the import was skipped without a word and a module not on main could load.
test('an import whose specifier holds the other quote character is checked, not skipped', { skip: POSIX_ONLY }, async () => {
  const { checkProblems } = await import('../lib/nightly-review/check-guard.mjs');
  const { repoDir } = await import('../lib/selfpub/checkout.mjs');
  const { runCoreChange } = await import('../lib/selfpub/lane.mjs');
  const fx = setup(); advanceMain(fx, { [HELPER]: 'export const x = 1;\n' });
  try {
    await runCoreChange({ user: { id: 'owner', role: 'owner' }, origin: { fromApp: false }, message: 'x', convo: '', root: fx.root, cloneUrl: fx.bare,
      runAgent: agentWriting([{}]), render: async () => ({ ok: true, shots: [] }), cfg: {} });
    const check = (added) => { fs.writeFileSync(path.join(repoDir(fx.root), GUARDED), GUARD + added); return checkProblems(fx.root, [{ path: GUARDED, kind: 'write' }]); };
    for (const added of [
      "import './helpers-patch.mjs?\"';\n",
      "import \"./helpers-patch.mjs#'\";\n",
      "import { x } from './helpers-patch.mjs?a=\"';\n",
      "export * from \"./helpers-patch.mjs?'\";\n",
      "import './helpers-guard.mjs?\"';\n",
    ]) assert.match(check(added).join('\n'), /imports a module the guard cannot check \(/, added);
    for (const added of [   // a match opening inside a string must not run across a real import and fold back onto a file on main
      "const a = \"from './a\"; import \"./helpers-patch.mjs\"; const y = \"/../../helpers-guard.mjs'\";\n",
      "const a = 'from \"./a'; import './helpers-patch.mjs'; const y = '/../../helpers-guard.mjs\"';\n",
      "const r = /x/; const a = \"from './a\"; import \"./helpers-patch.mjs\"; const y = \"/../../helpers-guard.mjs'\";\n",
    ]) assert.match(check(added).join('\n'), /imports a module (?:the guard cannot check|that is not on main) \(/, added);
    assert.deepEqual(check("import { x } from './helpers-guard.mjs';\nconst said = 'a \"quoted\" word';\n"), [], 'control: a file on main, and a string with the other quote');
  } finally { rmTemp(fx.d); }
});

// Nightly 2026-12-04: a test name or message that merely reads like an import ("rejects a bad import", "reads from
// 'the store'") was refused, so the nightly fix could not add an honest test. Strings outside a specifier place are
// no longer scanned; every real import beside them still is, and a text that cannot be split exactly is scanned raw.
test('import-like words inside ordinary strings pass; a real import beside them is still refused', { skip: POSIX_ONLY }, async () => {
  const { checkProblems } = await import('../lib/nightly-review/check-guard.mjs');
  const { repoDir } = await import('../lib/selfpub/checkout.mjs');
  const { runCoreChange } = await import('../lib/selfpub/lane.mjs');
  const fx = setup(); advanceMain(fx, { [HELPER]: 'export const x = 1;\n' });
  try {
    await runCoreChange({ user: { id: 'owner', role: 'owner' }, origin: { fromApp: false }, message: 'x', convo: '', root: fx.root, cloneUrl: fx.bare,
      runAgent: agentWriting([{}]), render: async () => ({ ok: true, shots: [] }), cfg: {} });
    const check = (added) => { fs.writeFileSync(path.join(repoDir(fx.root), GUARDED), GUARD + added); return checkProblems(fx.root, [{ path: GUARDED, kind: 'write' }]); };
    const NAME = "test('rejects a bad import', () => { if (!'x') throw new Error(\"no import\"); });\n";
    for (const added of [
      NAME,
      "const said = \"it reads from 'the store' today\";\n",
      "const why = 'an added line imports a module that is not on main';   // from 'the guard'\n",
      "const a = 'require(\"./helpers-patch.mjs\")';\n/* import './helpers-patch.mjs'; */\n",
      "const s = 'a\\'b import'; const t = 'c';\n",
      `import { x } from './helpers-guard.mjs';\n${NAME}`,
    ]) assert.deepEqual(check(added), [], added);
    for (const [added, why] of [
      [`${NAME}import './helpers-patch.mjs';\n`, /not on main \(\.\/helpers-patch\.mjs\)/],
      ["const a = 'import'; import './helpers-patch.mjs';\n", /not on main \(\.\/helpers-patch\.mjs\)/],
      ["const a = 'x\\\\'; import './helpers-patch.mjs'; const b = 'y';\n", /not on main/],
      [`${NAME}await import(/* c */ './helpers-patch.mjs');\n`, /not on main/],
      [`${NAME}const m = 'x'; await import(m);\n`, /not a plain string/],
      [`${NAME}const q = process['getBuiltinModule'];\n`, /registers a module loader/],
      // not split exactly (a regex, a template, an escaped name, an odd line break): scanned raw, so still refused
      ["const r = /'/; import './helpers-patch.mjs'; const z = /'/;\n", /imports a module/],
      ["const t = `'`; import './helpers-patch.mjs'; const u = `'`;\n", /imports a module/],
      ["// c\u2028import './helpers-patch.mjs';\n", /not on main/],
      ["const n = 1 / 2; test('rejects a bad import', () => { f('x'); });\n", /a module the guard cannot check/],
      ["const s = 'a';\r\nimport './helpers-patch.mjs';\r\n", /not on main/],
      // a specifier continued over a line still loads; code made from text hides an import from the scan
      ["import './helpers-\\\npatch.mjs';\n", /the specifier does not end on its line/],
      ["import { x } from './helpers-\\\npatch.mjs';\n", /the specifier does not end on its line/],
      ["export * from \"./helpers-\\\npatch.mjs\";\n", /the specifier does not end on its line/],
      ["eval(\"import('./helpers-patch.mjs')\");\n", /an added line has eval or Function/],
      ["await (0, eval)('import(\"./helpers-patch.mjs\")');\n", /an added line has eval or Function/],
      ["await new Function('return import(\"./helpers-patch.mjs\")')();\n", /an added line has eval or Function/],
    ]) assert.match(check(added).join('\n'), why, added);
  } finally { rmTemp(fx.d); }
});
