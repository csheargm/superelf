// 检查由主人把关 · An unattended publish never weakens the checks that approve it (docs/adr/0046, amendments 2026-11-29
// and 2026-12-01). The nightly fix MAY add tests: new files under test/, and new lines in a test file already on main.
// It MAY NOT (each refused with its reason):
//   - change anything under .github/ (CI, its MIN_TESTS floors) or package.json (its "test" script is what CI runs);
//   - remove or change a line of a test/ file already on main, or delete it
//     (a rename is a delete plus a new file: refused the same way);
//   - change a test/ file on main that is not a *.test.mjs file (helpers, fixtures: their added lines can change
//     what every existing test that loads them checks);
//   - add, to a test file on main, lines anywhere but at its end (a single-line import may also go between existing
//     lines): lines put between existing ones can wrap or cut them off (/* */, if (0) {, return, try { } catch);
//   - add, to a test file on main, a line that skips or silences checks: skip/only/todo markers, process.exit, a
//     reassigned or mocked assert;
//   - add, to a test file on main, an import of a module that is not on main, a dynamic import or require whose
//     module is not a plain string, or a loader hook: a new module's top-level code runs before every existing test
//     in that file and could patch the runner or assert out of sight of the line scan (nightly 2026-12-02).
// One exception (docs/adr/0058, owner 2026-12-13): a *.test.mjs file on main that a confirmed finding of this run
// names (`named`) MAY have existing lines changed, under the rules of named-test-edit.mjs; its added and changed
// lines get the same scans as added lines here (raw, never the code-only split). Each such edit is returned in
// `edits` for the morning email's "Test lines changed".
// Known limits: a line-based check. An added line can still do harm that no marker shows (it is a PR on green CI,
// reviewed the next night, like any nightly fix); new test files are not scanned (each runs in its own process, so
// they weaken nothing already there); a module already on main that the fix itself changes is not re-checked (the
// existing tests that load it see the same change); a string that merely reads like `from './x'` is refused only when the added lines
// cannot be split into code and strings exactly (codeOnly below lists when), or when the string stands right after a
// code word `from` or `import`; the words eval and Function and the node:vm names (vm, runInThisContext, Script, ...)
// are refused wherever they stand; a name built at run time (`v['run' + 'InContext']`) is not seen. A test on main
// that already names node:vm, eval or Function (it may hold another name for one: `runInThisContext as run`) gets the
// raw scan: there a string that reads like an import is refused.
import fs from 'node:fs';
import path from 'node:path';
import { git, repoDir, changedPaths } from '../selfpub/checkout.mjs';
import { namedTestEdit } from './named-test-edit.mjs';
import { codeWithSpecs } from './js-code-scan.mjs';

const WEAKENING = [
  // Any property access: t.skip?.(), t.skip.call(t), test.skip = (GPT review 2026-12-13).
  [/\.\s*(?:skip|only|todo)\b/, 'a .skip/.only/.todo marker'],
  [/\b(?:skip|only|todo)\s*:|[{,]\s*(?:skip|only|todo)\s*[,}]|['"`](?:skip|only|todo)['"`]\s*[:\]]/, 'a skip/only/todo option'],
  [/\bprocess\s*(?:\.|\[\s*['"`])\s*(?:exit|exitCode|abort|kill|reallyExit)\b/, 'process.exit'],   // process['exit'] too (GPT review 2026-12-13)
  // Dot or bracket writes (assert.strict['equal'] = Boolean), and Object/Reflect helpers on assert (GPT review 2026-12-13).
  [/\bassert\b(?:\s*(?:\.\s*[\w$]+|\[[^\]\n]*\]))+\s*(?:[-+*/%&|^]|\?\?|&&|\|\|)?=(?!=)|\bmock\s*\.\s*method\s*\(\s*assert\b|\b(?:Object|Reflect)\s*\.\s*[\w$]+\s*\(\s*assert\b/, 'a reassigned or mocked assert'],
  // Code made from text can load a module out of sight of the import scan (R13 2026-12-04). The bare words, in a string too.
  [/\beval\b|\bFunction\b/, 'eval or Function (code made from text)'],
  // `Script` followed on its line by a lowercase word is prose ("Script tags are escaped"), not the class.
  // node:vm runs text as code too, so an import inside a string would load unseen (nightly 2026-12-05). Its names, in a string too.
  [/\bvm\b|\brunIn(?:This|New)?Context\b|\bcompileFunction\b|\bSourceTextModule\b|\bScript\b(?![ \t]+[a-z])/, 'a node:vm call (code made from text)'],
  // (() => {}).constructor is Function, also taken by `const { constructor: C } = () => {}`; node:inspector evaluates
  // text (reviews 2026-12-05). Only a class's own `constructor(` definition passes; a plain read (`e.constructor`) does not.
  [/\bconstructor\b(?!\s*\()|(?:\.|\[\s*['"])\s*constructor\b|\binspector\b/, 'a .constructor or inspector call (code made from text)'],
];
const ASSERT_MODULE = /['"`](?:node:)?assert(?:\/strict)?['"`]/;
const ASSERT_IMPORT = /^\s*import\s+assert\s+from\s+(['"])(?:node:)?assert(?:\/strict)?\1\s*;?\s*$/;
// A whole single-line import statement: the one kind of line that may go between existing lines (ESM hoists it anyway).
const IMPORT_LINE = /^import\s+(?:[\w$*{}\s,]+\s+from\s+)?(['"])[^'"\n]+\1\s*;?\s*$/;

// An appended first line starting so can join the old last line's statement (`const want = 42` + `\n+ 1;`).
const CONTINUES = /^\s*(?:[-+*/%&|^.,?:=<>([`!~]|(?:in|instanceof|of)\b)/;

const RUNS_TEXT = /(['"])(?:node:)?vm\1|\beval\b|\bFunction\b/;   // the file on main can run text as code
const onMainTests = (dir) => new Set(git(dir, ['ls-tree', '-r', '-z', '--name-only', 'origin/main', '--', 'test/']).split('\0').filter(Boolean));
const linesOf = (text) => (text.endsWith('\n') ? text.slice(0, -1) : text).split('\n');

// Compares the file with its origin/main text line by line (not git diff: its alignment, header lines and big-file
// heuristics are not a proof). Every old line must still be there, in order and unchanged; new lines may only follow
// the last one, or be single-line imports anywhere before any backtick or line-ending backslash (ESM hoists an import,
// so only a string could make it mean something else).
// Returns { problem } or { added } (the new lines).
function addedLines(dir, rel) {
  const abs = path.join(dir, rel);
  if (!fs.lstatSync(abs).isFile()) return { problem: 'it is no longer a regular file' };
  const oldText = git(dir, ['show', `origin/main:${rel}`]), now = fs.readFileSync(abs, 'utf8');
  if (/\uFFFD/.test(oldText + now)) return { problem: 'it is not plain UTF-8 text, so it cannot be compared line by line' };
  const old = oldText ? linesOf(oldText) : [], cur = now ? linesOf(now) : [], added = [];
  let i = 0, j = 0, tick = false;
  for (; i < old.length && j < cur.length; j++) {
    if (cur[j] === old[i]) { tick = tick || /`|\\$/.test(old[i]); i++; continue; }   // a template, or a string continued by a backslash
    if (tick || !IMPORT_LINE.test(cur[j])) break;
    added.push(cur[j]);
  }
  if (i < old.length) {
    let k = i;   // still all there in order? then lines went in between; else one was changed or removed
    for (let m = j; m < cur.length && k < old.length; m++) if (cur[m] === old[k]) k++;
    return { problem: k === old.length ? `lines were added between existing lines (at line ${j + 1}); add new tests at the end of the file`
      : 'an existing test line was changed or removed' };
  }
  if (oldText.endsWith('\n') && !now.endsWith('\n')) return { problem: 'an existing test line was changed or removed' };
  const first = cur.slice(j).find((l) => l.trim() && !/^\s*\/\//.test(l));   // a newline does not end a JS statement
  if (old.length && first && CONTINUES.test(first)) return { problem: `the first appended line (line ${cur.indexOf(first, j) + 1}) could continue the last existing statement` };
  return { added: added.concat(cur.slice(j)), runsText: RUNS_TEXT.test(oldText) };
}

// A named test on main, edited: { problem } or { added, removed } (removed: the old lines it changed or dropped).
function namedLines(dir, rel) {
  const abs = path.join(dir, rel);
  if (!fs.lstatSync(abs).isFile()) return { problem: 'it is no longer a regular file' };
  const oldText = git(dir, ['show', `origin/main:${rel}`]), now = fs.readFileSync(abs, 'utf8');
  if (/\uFFFD/.test(oldText + now)) return { problem: 'it is not plain UTF-8 text, so it cannot be compared line by line' };
  const r = namedTestEdit(oldText, now, linesOf);
  return r.problem ? r : { ...r, runsText: true };   // runsText: scanned raw, strings and all
}

// A named edit is also checked as a whole file (a changed value can join an unchanged line, GPT review 2026-12-13):
// no marker in WEAKENING or HOOK may occur more often than on main, and every module the new file loads is on main.
function namedFileProblem(dir, rel) {
  const oldText = git(dir, ['show', `origin/main:${rel}`]), now = fs.readFileSync(path.join(dir, rel), 'utf8');
  const n = (re, t) => [...t.matchAll(new RegExp(re.source, 'g'))].length;
  const hit = [...WEAKENING, [HOOK, 'a module loader hook or require']].find(([re]) => n(re, now) > n(re, oldText));
  if (hit) return `the file now has more of ${hit[1]} than on main`;
  const code = codeWithSpecs(now);   // a fixture's text in a string is not an import (GPT review round 4)
  if (code === null) return 'the file cannot be split into code and strings';
  // A file on main that already loads a module the scan cannot read (`await import(PW_PATH)`) is not refused for
  // that: no import or require may be added (named-test-edit.mjs counts them) and the names such a load reads are
  // frozen there (GPT review round 17).
  const oldCode = codeWithSpecs(oldText), was = oldCode === null ? 'x' : importProblem(dir, rel, oldCode);
  const bad = was ? null : importProblem(dir, rel, code);
  return bad ? `the file ${bad}` : null;
}

function testFileProblem(dir, rel, kind, named, edits) {
  if (kind === 'delete') return `${rel}: an existing test was deleted or renamed`;
  if (!/\.test\.mjs$/.test(rel)) return `${rel}: a test helper or fixture already on main was changed`;
  const isNamed = named.has(rel);
  const { problem, added, removed, runsText } = isNamed ? namedLines(dir, rel) : addedLines(dir, rel);
  if (problem) return `${rel}: ${problem}${isNamed ? ' (an edit to a test a finding names)' : ''}`;
  if (isNamed) {
    const whole = namedFileProblem(dir, rel);
    if (whole) return `${rel}: ${whole} (an edit to a test a finding names)`;
    if (removed.length || added.length) edits.push({ path: rel, removed, added });
  }
  // Scanned as one text (`process` and `.exit(` may sit on two lines), raw and with /* */ comments taken out.
  const text = added.join('\n'), bare = text.replace(/\/\*[\s\S]*?\*\//g, ' ');
  const hit = WEAKENING.find(([re]) => re.test(text) || re.test(bare));
  if (hit) return `${rel}: an added line has ${hit[1]}`;
  // node:assert under a second name is the same object, out of reach of the write scan above (GPT review 2026-12-13):
  // an added line may load it only as `import assert from '(node:)assert(/strict)'`.
  const alias = added.find((l) => ASSERT_MODULE.test(l) && !ASSERT_IMPORT.test(l)) || (ASSERT_MODULE.test(text.replace(/^.*$/gm, (l) => (ASSERT_IMPORT.test(l) ? '' : l))) ? 'a multi-line load' : null);
  if (alias) return `${rel}: an added line loads node:assert under another name (${alias.trim().slice(0, 80)})`;
  // Also with // comments taken out: `import // c` + `'./x.mjs'` is still an import (R13 2026-12-02).
  const raw = [text, bare, bare.replace(/\/\/[^\n]*/g, ' ')], code = runsText ? null : codeOnly(text);
  if (raw.some((t) => HOOK.test(t))) return `${rel}: an added line registers a module loader or makes a require`;
  const bad = (code === null ? raw : [code]).map((t) => importProblem(dir, rel, t)).find(Boolean);
  return bad ? `${rel}: an added line ${bad}` : null;
}

// The added text with comments blanked and every string emptied, except a string where a module specifier can stand
// (after `from` or `import`, or first inside `import(` / `require(`). So a test name or a message that merely reads
// like an import is not taken for one (nightly 2026-12-04).
// Returns null when the text cannot be split exactly: a backtick, `/` or backslash in code (a template, a regex, a
// division, an escaped name), a line break other than \n, a string or comment left open, or a text over the cap.
// The caller then scans the raw text, strings and all.
const SPEC_PLACE = /\b(?:from|import)\s*$|\b(?:import|require)\s*\(\s*$/, MAX_SPLIT_CHARS = 200_000;
function codeOnly(text) {
  if (text.length > MAX_SPLIT_CHARS || /[\r\u2028\u2029]/.test(text)) return null;
  let out = '';
  for (let i = 0; i < text.length;) {
    const c = text[i], two = text.slice(i, i + 2);
    if (two === '//') { const e = text.indexOf('\n', i); i = e < 0 ? text.length : e; out += ' '; continue; }
    if (two === '/*') { const e = text.indexOf('*/', i + 2); if (e < 0) return null; i = e + 2; out += ' '; continue; }
    if (c === '/' || c === '`' || c === '\\') return null;
    if (c !== "'" && c !== '"') { out += c; i++; continue; }
    let e = i + 1;   // the string runs to the same quote on this line; a backslash takes the next character with it
    while (e < text.length && text[e] !== c && text[e] !== '\n') e += text[e] === '\\' ? 2 : 1;
    if (text[e] !== c) return null;
    out += SPEC_PLACE.test(out) ? text.slice(i, e + 1) : c + c;
    i = e + 1;
  }
  return out;
}

// Every module an added line loads must be a builtin, an installed package (package.json may not change), or a
// file already on main. Fails closed: a specifier the scan cannot read is a refusal.
// The specifier runs to the SAME quote that opened it, so `'./x.mjs?"'` is read (and refused below), not skipped (nightly 2026-12-03).
const STATIC_SPEC = /\b(?:from|import)\s*(['"])((?:(?!\1)[^\n])*)\1/g;
const SPEC_OPEN = /\b(?:from|import)\s*['"]/;
const DYNAMIC = /\b(?:import|require)\s*\(/g, LITERAL_ARG = /^\s*(['"])([^'"\n]*)\1\s*\)/;
const HOOK = /\b(?:createRequire|registerHooks|getBuiltinModule)\b|\bmodule\s*\.\s*register\b/;
function importProblem(dir, rel, text) {
  const specs = [...text.matchAll(STATIC_SPEC)].map((m) => m[2]);
  // An opening the pattern above did not read to its end (a specifier continued over a line by a backslash still
  // loads): refused, never skipped (R13 2026-12-04).
  if (SPEC_OPEN.test(text.replace(STATIC_SPEC, ' '))) return 'imports a module the guard cannot check (the specifier does not end on its line)';
  for (const m of text.matchAll(DYNAMIC)) {
    const lit = LITERAL_ARG.exec(text.slice(m.index + m[0].length));
    if (!lit) return 'has a dynamic import or require whose module is not a plain string';
    specs.push(lit[2]);
  }
  for (const spec of specs) {
    if (/^(?:node:)?module$/.test(spec)) return `imports ${spec} (module loader hooks)`;
    // A quote or backslash inside: an odd specifier, or a match that ran from inside a string across a real import.
    if (/['"\\]/.test(spec)) return `imports a module the guard cannot check (${spec.slice(0, 80)})`;
    if (/^node:[\w/]+$/.test(spec) || /^(?:@[\w.-]+\/)?[\w][\w.-]*(?:\/[\w./-]*)?$/.test(spec) && !spec.includes('..')) continue;   // builtin or package
    const target = /^\.\.?\//.test(spec) ? path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec)) : null;
    if (!target || target.startsWith('../')) return `imports a module the guard cannot check (${spec})`;
    let type = '';
    try { type = git(dir, ['cat-file', '-t', `origin/main:${target}`]).trim(); } catch { /* not on main: refused just below */ }
    if (type !== 'blob') return `imports a module that is not on main (${spec}); put new code in a new test file`;
  }
  return null;
}

// A name CI's shell steps cannot split or read as an option (ci.yml passes test file lists unquoted).
const PLAIN_NAME = /^[\w@+.][\w./@+-]*$/;

// The reasons the change may not be published unattended ([] = it may). files: [{ path, kind }], by default what the
// publish sends (changedPaths of the checkout, not the change record, which a crash could leave without a list).
// Fails closed: a git error is a refusal with its reason, so the fix is retried or discarded, never left open.
// named: the *.test.mjs paths the run's confirmed findings name (fixPlan). edits (out): the named tests whose existing
// lines changed, [{ path, removed, added }], filled only when the change passes ([] = nothing to report).
export function checkProblems(sroot, files = null, { named = [], edits = [] } = {}) {
  try {
    const found = [], out = problemsOf(repoDir(sroot), files, new Set(named), found);
    if (!out.length) edits.push(...found);
    return out;
  } catch (e) { return [`the guard could not read the change (${String(e.message).split('\n')[0]})`]; }
}

function problemsOf(dir, files, named, edits) {
  const onMain = onMainTests(dir), out = [];
  for (const { path: rel, kind } of files || changedPaths(dir)) {
    if (rel.startsWith('.github/')) out.push(`${rel}: CI is changed`);
    else if (/^package(-lock)?\.json$/.test(rel)) out.push(`${rel}: it sets the test script CI runs`);
    else if (!rel.split('/').every((part) => PLAIN_NAME.test(part))) out.push(`${JSON.stringify(rel)}: a file name with spaces or special characters`);
    else if (onMain.has(rel)) {
      // Fail closed: a file the guard cannot read is a refusal with the reason, never a pass.
      try { const p = testFileProblem(dir, rel, kind, named, edits); if (p) out.push(p); } catch (e) { out.push(`${rel}: could not be checked (${e.message.split('\n')[0]})`); }
    }
  }
  return out;
}

export const checkRefusal = (problems) => `it weakens the checks that approve it (${problems.slice(0, 3).join('; ')}${problems.length > 3 ? `; +${problems.length - 3} more` : ''}). Tests may only be added: new test files, or new lines at the end of an existing test file. Only a test file a finding names may be edited in place, keeping every test case and assertion`;
