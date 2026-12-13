// 指名的测试可以改 · The one place the nightly fix may change existing test lines (docs/adr/0058, owner 2026-12-13
// "go gate"): a test file that a confirmed finding of this run names itself (a finding ABOUT that test: "test X can
// pass without doing Y"). Everything else keeps the add-only rule of check-guard.mjs. The edit MAY change or replace
// lines anywhere in that one file. Each test case is known by its name (the text of its first argument). The edit
// MAY NOT (each refused with its reason):
//   - drop a test case: every name keeps at least as many test( / it( / t.test( calls as on main;
//   - move one: a kept test keeps its nesting depth and the token before it (so `if (0) test(`, `x && test(` and a
//     wrapping block are refused);
//   - lower a test's own assertions (assert( / assert.x( / expect( inside its call), or add a `return` inside it;
//   - add an assertion that cannot fail (on a constant, or the same name on both sides), or an assertion that is
//     not a statement of its own (`if (x) assert(...)`, `x && assert(...)`);
//   - change a line that holds a name a skip/only/todo option reads (`const SKIP = ...`);
//   - leave text js-code-scan.mjs cannot split exactly (fail closed).
// check-guard.mjs then scans the added and changed lines raw, and the WHOLE new file for markers that went up and
// imports that are not on main.
// Known limits: static. An assertion moved into a helper the test never calls, or a check made weaker inside one
// assert call (assert.ok(x.length >= 0)), is not seen; every changed line is in "Test lines changed" in the morning
// email and the next night's review reads it. "A test fails on the code before the fix" is not checked (the node
// never runs the agent's code): this exception is only for findings about a test, never for an app-code finding.
import { codeOf } from './js-code-scan.mjs';
export { codeOf };

const MAX_CELLS = 4_000_000;   // guessed: a line-diff table far above any test edit; bigger fails closed
const TEST_CALL = /(?<![\w$.])(?:test|it)\s*\(|(?<![\w$])t\s*\.\s*test\s*\(/g;
const ASSERT_CALL = /(?<![\w$.])(?:assert|expect)(?:\s*\.\s*[\w$]+)*\s*\(/g;
const LIT = "(?:''|\"\"|``|-?[\\d.]+|true|false|null|undefined|!0|!!1)";
const TRIVIAL = new RegExp([`(?<![\\w$.])(?:assert(?:\\s*\\.\\s*ok)?|expect)\\s*\\(\\s*${LIT}\\s*[,)]`,
  `(?<![\\w$.])assert\\s*\\.\\s*(?:equal|strictEqual|deepEqual|deepStrictEqual|match)\\s*\\(\\s*(?:${LIT}\\s*,\\s*${LIT}|([\\w$.]+)\\s*,\\s*\\1)\\s*[,)]`].join('|'), 'g');
// Read from the RAW text: a quoted key ('skip': x) is a string to codeOf (GPT review round 2).
const SKIP_VALUE = /['"`]?\b(?:skip|only|todo)['"`]?\s*:\s*([^,}]+)|\bskipIf\s*\(([^)]*)\)/g;
// What may not occur more often than on main (GPT review round 2): a try/catch can swallow a failed assertion; a bare
// assert or expect (not called, not a property read) is a binding that can shadow the real one with a no-op.
const GUARDED_WORDS = [[/\b(?:try|catch|finally)\b|\.\s*catch\s*\(/g, 'a try/catch that could swallow a failed assertion'],
  [/(?<![\w$.])(?:assert|expect|test|it|describe)(?!\s*[.(\w$])/g, 'a new binding of assert, expect or test (it could shadow the real one)'],
  [/\b(?:import|require)\b/g, 'a new import or require'],
  // A helper turned generator (or async, its promise dropped) never runs its checks for a caller (GPT review round 23).
  [/\bfunction\s*\*|\*\s*[\w$]+\s*\(|\byield\b|\basync\b/g, 'a generator or async function (a caller that drops its result skips its checks)'],
  // Declarations, parameters and destructured names too: `function test() {}` hoists over the real one (round 15).
  [/\b(?:function\s*\*?|class|const|let|var)\s+(?:assert|expect|test|it|describe)\b|[(,{]\s*(?:assert|expect|test|it|describe)\s*(?:[,)}=:]|=>)/g, 'a new declaration of assert, expect or test (it could shadow the real one)'],
  // An option object built at run time can say skip where no scan sees it (GPT review round 3).
  // The process and global objects can end or rewire the run from anywhere (process['exit'](0), GPT review round 8).
  [/\b(?:process|globalThis|global|self|window)\b/g, 'a use of process or a global object (it could end or rewire the run)'],
  [/\[[^[\]]*\]\s*:|\.\.\.|\bObject\s*\.\s*(?:assign|fromEntries|defineProperty|defineProperties|create|setPrototypeOf)\b|\bReflect\b|\bProxy\b/g, 'an option object built at run time (a computed key, a spread, Object.assign...)']];
const STATEMENT_START = /(?:^|[;{}]|\bawait|=>|\belse|\bdo)\s*$/;
// A branch that never runs can hold a check (GPT review round 4): a test may get no new one.
// ?. and ?? too: (null)?.check() skips the call (GPT review round 26).
const BRANCH = /\b(?:if|else|switch|case|while|for|do)\b|\?|&&|\|\|/g;
const STEERS = /\b(?:if|else|switch|case|while|for|do|return|break|continue|throw)\b|\?(?![.?])|&&|\|\||\.\s*(?:skip|todo|only)\s*\(/;
const NOT_CALLS = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'typeof', 'await']);
const EXITS = /\b(?:return|break|continue|throw)\b/g;
const SKIP_PATH = /\.\s*(?:skip|todo)\s*\(|\bskip\b/;   // in a callback: t.skip(...), or a sub-test's skip option
const count = (re, t) => [...t.matchAll(re)].length;

// What a stretch of code checks and how it can stop (body: code from open; depth: nesting at each index of code).
function shapeOf(body, open, depth) {
  return { asserts: count(ASSERT_CALL, body), returns: count(/\b(?:return|break|continue)\b/g, body),
    // Object methods count as functions too (round 28).
    fns: count(/\bfunction\b|=>|[\w$]\s*\([^()]*\)\s*\{/g, body), branches: count(BRANCH, body),
    // Each assertion's nesting depth: moving a closing brace can put one inside a block that returns first (round 18).
    assertDepths: [...body.matchAll(ASSERT_CALL)].map((a) => depth[open + a.index]),
    // The blocks around each assertion, by their headers: moving one to a sibling branch at the same depth (if to
    // else) changes this (GPT review round 24).
    assertPlaces: placesOf(body),
    // Every call outside an assertion, by name: a removed helper call can hold all of a test's checks (round 21).
    calls: callsOutsideAsserts(body),
    // How many assertions come before each return/break/continue/throw: moving one below an exit skips it (round 20).
    beforeExits: [...body.matchAll(EXITS)].map((x) => count(ASSERT_CALL, body.slice(0, x.index))) };
}

// The test calls in code: { key, depth, prev, head, sig, skips, whole, ...shapeOf }, then one entry for the whole
// file: a helper's own assertions and calls are held the same way (an emptied assertConfinedWhole, round 22).
function testsOf(code, lits) {
  const depth = [];
  for (let d = 0, i = 0; i < code.length; i++) { depth.push(d); if ('{(['.includes(code[i])) d++; else if ('})]'.includes(code[i])) d = Math.max(0, d - 1); }
  const litAt = new Map(lits.map((l) => [l.at, l.text]));
  const tests = [...code.matchAll(TEST_CALL)].map((m) => {
    const open = m.index + m[0].length - 1, first = open + 1 + code.slice(open + 1).search(/\S|$/);
    let close = open;
    while (close < code.length && !(depth[close + 1] === depth[open] && ')]}'.includes(code[close]) && close > open)) close++;
    const body = code.slice(open, close + 1), before = code.slice(Math.max(0, m.index - 40), m.index), cb = body.search(/\bfunction\b|=>/);
    return { key: litAt.has(first) ? litAt.get(first) : `<unnamed at depth ${depth[m.index]}>`, depth: depth[m.index],
      prev: (before.match(/(?:\bawait|=>|\S)\s*$/) || ['^'])[0].trim(), ...shapeOf(body, open, depth),
      // Everything before its callback (name, options): an options object passed in can say skip (round 7).
      head: body.slice(0, cb < 0 ? body.length : cb).replace(/\s+/g, ''),
      // Its callback's own start (async, function*, parameters): a generator never runs (round 16).
      sig: callbackStart(body),
      // A test that can skip itself at run time (in its callback; a head option is file-scope, held by skipNames) is
      // frozen whole, strings included: a changed input can take its skip path with every count unchanged (round 11).
      skips: SKIP_PATH.test(body.slice(cb < 0 ? body.length : cb + 1)),
      whole: body.replace(/\s+/g, '') + JSON.stringify(lits.filter((l) => l.at >= open && l.at <= close).map((l) => l.text)) };
  });
  // fns 0: a new helper function in the file is allowed; one a test never calls takes its assertions out of that test.
  return [...tests, { key: '<the whole file>', depth: 0, prev: '^', head: '', sig: '', skips: false, whole: '', ...shapeOf(code, 0, depth), fns: 0 }];
}
// Every condition (if / while / for / switch / case, the whole parenthesized or `case ... :` text, strings included):
// a changed condition, even on a continuation line with no keyword, can turn checks off (GPT review round 19).
function conditionsOf(code, lits) {
  const out = [];
  for (const m of code.matchAll(/\b(?:if|while|for|switch)\s*\(|\bcase\b/g)) {
    let end = m.index + m[0].length, d = 1;
    if (m[0].endsWith('(')) { while (end < code.length && d) { if (code[end] === '(') d++; else if (code[end] === ')') d--; end++; } } else end = code.indexOf(':', end) + 1 || code.length;
    out.push(code.slice(m.index, end).replace(/\s+/g, '') + JSON.stringify(lits.filter((l) => l.at >= m.index && l.at < end).map((l) => l.text)));
  }
  // Statements holding && || ?: too, whole (their operands can sit on lines with no operator).
  let at = 0;
  for (const x of code.split(/[;{}]/)) {
    if (/&&|\|\||\?(?![.?])/.test(x)) out.push(x.replace(/\s+/g, '') + JSON.stringify(lits.filter((l) => l.at >= at && l.at < at + x.length).map((l) => l.text)));
    at += x.length + 1;   // the separator
  }
  return out.sort().join('\n');
}

function placesOf(body) {
  const stack = [], at = new Map();
  let from = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '{') { stack.push(body.slice(from, i).replace(/\s+/g, '').slice(-60)); from = i + 1; } else if (c === '}') { stack.pop(); from = i + 1; } else if (c === ';') from = i + 1;
    at.set(i, stack.join(' > '));
  }
  return [...body.matchAll(ASSERT_CALL)].map((a) => at.get(a.index) || '');
}

function callsOutsideAsserts(body) {
  const spans = [...body.matchAll(ASSERT_CALL)].map((a) => {
    let e = a.index + a[0].length, d = 1;
    while (e < body.length && d) { if (body[e] === '(') d++; else if (body[e] === ')') d--; e++; }
    return [a.index, e];
  });
  // By its whole callee (validator.checkWhole, not checkWhole): a stub receiver is another call (GPT review round 27).
  // A method definition (`name(...) {`) is not a call (GPT review round 28).
  const isDefinition = (c) => { let e = c.index + c[0].length, d = 1; while (e < body.length && d) { if (body[e] === '(') d++; else if (body[e] === ')') d--; e++; } return /^\s*\{/.test(body.slice(e)); };
  return [...body.matchAll(/((?:[\w$]+\s*\.\s*)*[\w$]+)\s*\(/g)].filter((c) => !NOT_CALLS.has(c[1]) && !spans.some(([a, e]) => c.index >= a && c.index < e) && !isDefinition(c)).map((c) => c[1].replace(/\s+/g, ''));
}

function callbackStart(body) {
  const at = body.search(/\bfunction\b|=>/);
  if (at < 0) return body.replace(/\s+/g, '');
  const brace = body.indexOf('{', at);
  return body.slice(0, brace < 0 ? body.length : brace + 1).replace(/\s+/g, '');
}
const loose = (code) => [...code.matchAll(ASSERT_CALL)].filter((m) => !STATEMENT_START.test(code.slice(Math.max(0, m.index - 40), m.index))).length;
// The names a skip can be read through: skip/only/todo themselves (the shorthand { skip }), every name in a skip
// value, and every name in a test call's head except its callback's parameters (`test('x', opts, ...)`, GPT review
// round 14). A changed line may hold none of them.
const HEAD_WORDS = new Set(['test', 'it', 't', 'describe', 'async', 'function', 'await']);
function skipNames(code, tests) {
  // process and the global objects too: a changed line could alias one and exit through the alias (round 25).
  const names = new Set(['skip', 'only', 'todo', 'process', 'globalThis', 'global', 'self', 'window', 'exit', 'exitCode', 'abort', 'kill']);
  // The names a dynamic import or require reads: changing one loads another module (GPT review round 17).
  for (const m of code.matchAll(/\b(?:import|require)\s*\(([^)]*)\)/g)) for (const w of m[1].match(/[A-Za-z_$][\w$]*/g) || []) names.add(w);
  for (const t of tests) for (const w of t.head.replace(/(?:async)?(?:\([^()]*\)|[\w$]+)$/, '').match(/[A-Za-z_$][\w$]*/g) || []) if (!HEAD_WORDS.has(w)) names.add(w);
  for (const m of code.matchAll(SKIP_VALUE)) for (const w of (m[1] || m[2] || '').match(/[A-Za-z_$][\w$]*/g) || []) names.add(w);
  return names;
}

// The first way the edit weakens a test, or null.
// One kept test case against its old self: the first way it was weakened, or null.
function pairProblem(name, o, n) {
  if (n.depth !== o.depth || n.prev !== o.prev) return `the test case ${name} was moved or wrapped, so it may no longer run`;
  if (o.skips && n.whole !== o.whole) return `the test case ${name} can skip itself, so it may not be changed`;
  if (n.head !== o.head) return `the test case ${name} got other options or arguments before its body (they could skip it)`;
  if (n.sig !== o.sig) return `the test case ${name} got another kind of callback (async, function*, parameters)`;
  if (n.asserts < o.asserts) return `the test case ${name} lost assertions (${o.asserts} to ${n.asserts})`;
  if (o.assertDepths.some((d) => n.assertDepths.filter((x) => x <= d).length < o.assertDepths.filter((x) => x <= d).length))
    return `the test case ${name} had an assertion moved into a deeper block, where it may not run`;
  if (missing(o.assertPlaces, n.assertPlaces) !== undefined) return `the test case ${name} had an assertion moved to another block, where it may not run`;
  const lost = missing(o.calls, n.calls);
  if (lost !== undefined) return `the test case ${name} no longer calls ${lost}(), which may hold its checks`;
  if (o.beforeExits.some((k, j) => (n.beforeExits[j] ?? Infinity) < k)) return `the test case ${name} had an assertion moved below a return, break, continue or throw`;
  if (n.returns > o.returns) return `the test case ${name} got a return, break or continue, which can end it before its checks`;
  if (n.branches > o.branches) return `the test case ${name} got a new branch (if, ?:, &&, a loop), which may skip its checks`;
  // Checks moved into a function the test never calls would still count (GPT review round 3).
  if (n.fns > o.fns) return `the test case ${name} got a new function inside it, which may never be called`;
  return null;
}
// The first item of olds that news lacks (as a multiset), or undefined.
function missing(olds, news) {
  const left = [...news];
  return olds.find((c) => { const k = left.indexOf(c); if (k < 0) return true; left.splice(k, 1); return false; });
}

function weakening(was, is, oldCode, newCode, diff, oldText) {
  const by = (list) => list.reduce((m, t) => m.set(t.key, [...(m.get(t.key) || []), t]), new Map());
  const after = by(is);
  for (const [key, olds] of by(was)) {
    const news = after.get(key) || [], name = JSON.stringify(key.slice(0, 60));
    if (news.length < olds.length) return `the test case ${name} was removed (${olds.length} to ${news.length})`;
    // Same-named calls are paired in order, one by one: never a shared budget (GPT review round 2).
    for (const [i, o] of olds.entries()) { const p = pairProblem(name, o, news[i]); if (p) return p; }
  }
  return lineProblem(diff, oldText, was) || fileProblem(was, oldCode, newCode);
}

// Changed lines: conditions, imports, and the names skips and options read.
function lineProblem(diff, oldText, was) {
  // An existing condition, loop or return steers which checks run: changing it can route a test into its old skip
  // or return path with every count unchanged (GPT review round 5). Such a line may not be changed or removed.
  const steer = diff.removed.find((l) => STEERS.test(codeOf(l) ?? l));
  if (steer) return `an existing line with a condition, loop, return or skip was changed or removed (${steer.trim().slice(0, 80)})`;
  // test, it and assert come from these: an import line may be added, never changed or removed (GPT review round 3).
  const gone = diff.removed.find((l) => /^\s*import\b/.test(l));
  if (gone) return `an existing import line was changed or removed (${gone.trim().slice(0, 80)})`;
  const names = skipNames(oldText, was), hit = [...names].find((n) => [...diff.added, ...diff.removed].some((l) => new RegExp(`(?<![\\w$])${n.replace(/\$/g, '\\$')}(?![\\w$])`).test(l)));
  return hit ? `a changed line holds ${hit}, which a test's options or a skip/only/todo option reads` : null;
}

// The whole file: counts that may not go up.
function fileProblem(was, oldCode, newCode) {
  const up = (re) => count(re, newCode) > count(re, oldCode);
  // Outside a test call too: `if (false)` before a loop that registers tests stops them all (GPT review round 10).
  if (up(BRANCH)) return 'the edit adds a branch (if, ?:, &&, ||, a loop), which may stop tests or checks from running';
  if (up(EXITS)) return 'the edit adds a return, break, continue or throw, which may stop tests or checks from running';
  // Any use of assert/expect that is not a call (a property write, an alias, passing it on) may not go up: it is how a
  // check is rewired without touching its call (assert.strict['equal'] = Boolean, GPT review round 9).
  const uses = (c) => count(/(?<![\w$.])(?:assert|expect)\b/g, c) - count(ASSERT_CALL, c);
  if (uses(newCode) > uses(oldCode)) return 'the edit adds a use of assert or expect that is not a call (it could rewire the checks)';
  // A called function or its receiver may get no new assignment: `assertConfinedWhole = Boolean` empties every
  // call to it while the calls stay (GPT review round 30).
  const callees = new Set(was.flatMap((t) => t.calls.flatMap((c) => [c, c.split('.')[0]])));
  const assigned = (c) => new RegExp(`(?<![\\w$.])${c.replace(/[.$]/g, '\\$&')}(?:\\s*(?:\\.\\s*[\\w$]+|\\[[^\\]]*\\]))*\\s*(?:[-+*/%&|^]|\\?\\?|&&|\\|\\|)?=(?![=>])`, 'g');
  const reassigned = [...callees].find((c) => up(assigned(c)));
  if (reassigned) return `the edit assigns to ${reassigned}, which the tests call (it could empty their checks)`;
  const more = GUARDED_WORDS.find(([re]) => up(re));
  if (more) return `the edit adds ${more[1]}`;
  if (up(TRIVIAL)) return 'an added assertion cannot fail (a constant, or the same value on both sides)';
  return loose(newCode) > loose(oldCode) ? 'an added assertion is not a statement of its own (it may never run)' : null;
}

// The lines of cur that are not in a longest common subsequence with old, and the old lines dropped. null: too big to compare.
export function lineDiff(old, cur) {
  let a = 0, z = 0;
  while (a < old.length && a < cur.length && old[a] === cur[a]) a++;
  while (z < old.length - a && z < cur.length - a && old[old.length - 1 - z] === cur[cur.length - 1 - z]) z++;
  const o = old.slice(a, old.length - z), c = cur.slice(a, cur.length - z);
  if ((o.length + 1) * (c.length + 1) > MAX_CELLS) return null;
  const L = Array.from({ length: o.length + 1 }, () => new Uint32Array(c.length + 1));
  for (let i = o.length - 1; i >= 0; i--) for (let j = c.length - 1; j >= 0; j--) L[i][j] = o[i] === c[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const added = [], removed = [];
  let i = 0, j = 0;
  while (i < o.length || j < c.length) {
    if (i < o.length && j < c.length && o[i] === c[j]) { i++; j++; } else if (j < c.length && (i === o.length || L[i][j + 1] >= L[i + 1][j])) added.push(c[j++]); else removed.push(o[i++]);
  }
  return { added, removed };
}

// oldText/now: the file on main and in the change. Returns { problem } or { added, removed } (the lines to scan and report).
export function namedTestEdit(oldText, now, linesOf) {
  const diff = lineDiff(oldText ? linesOf(oldText) : [], now ? linesOf(now) : []);
  if (!diff) return { problem: 'the edit is too large to compare line by line' };
  const oldLits = [], newLits = [], oldCode = codeOf(oldText, oldLits), newCode = codeOf(now, newLits);
  if (oldCode === null || newCode === null) return { problem: 'the edited test cannot be split exactly into code, strings and comments, so its tests cannot be counted' };
  const problem = weakening(testsOf(oldCode, oldLits), testsOf(newCode, newLits), oldCode, newCode, diff, oldText);
  if (problem) return { problem };
  if (conditionsOf(oldCode, oldLits) !== conditionsOf(newCode, newLits)) return { problem: 'an existing condition (if, while, for, switch, case, &&, ||, ?:) was changed' };
  return diff;
}
