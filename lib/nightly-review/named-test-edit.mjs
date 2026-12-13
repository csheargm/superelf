// 指名的测试可以改 · The one place the nightly fix may change existing test lines (docs/adr/0058, owner 2026-12-13
// "go gate"): a test file that a confirmed finding of this run names itself (a finding ABOUT that test: "test X can
// pass without doing Y"). Everything else keeps the add-only rule of check-guard.mjs. The edit MAY change or replace
// lines anywhere in that one file. It MAY NOT (each refused with its reason):
//   - lower the number of test cases (test( / it( / t.test( calls in code, comments and strings taken out);
//   - move a test case deeper (wrapping it in `if (0) {` or a function): at every nesting depth d, the tests at
//     depth <= d may not go down;
//   - lower the number of assertions (assert( / assert.x( / expect( calls in code);
//   - add an assertion on a constant (assert.ok(true), assert(1)): a test that passes trivially;
//   - leave text the scanner below cannot split exactly into code, strings, comments and regexes (fail closed).
// The added and changed lines then get every scan check-guard.mjs gives added lines (skip/only/todo, process.exit,
// assert reassigned, eval/vm, imports not on main), in their raw form.
// Known limits: counts are static. A test body emptied while its assert calls stay (moved into a function never
// called, or behind an early `return`) is not seen; the edit is shown under "Test lines changed" in the morning
// email and reviewed the next night, like every nightly fix. "A test fails on the code before the fix" is not
// checked here (the node never runs the agent's code): the relaxation is limited to findings about a test, never
// to a test edited for an app-code finding, which keeps the add-only rule.

const MAX_CHARS = 400_000, MAX_CELLS = 4_000_000;   // guessed: above any test file in the repo (largest ~60 KB); bigger fails closed
const TEST_CALL = /(?<![\w$.])(?:test|it)\s*\(|(?<![\w$])t\s*\.\s*test\s*\(/g;
const ASSERT_CALL = /(?<![\w$.])(?:assert|expect)(?:\s*\.\s*[\w$]+)*\s*\(/g;
// assert(true), assert.ok(1), expect(true)...; or an equal-family call with the same plain value on both sides.
const TRIVIAL = [/(?<![\w$.])(?:assert(?:\s*\.\s*ok)?|expect)\s*\(\s*(?:true|!0|!!1|1)\s*[,)]/,
  /(?<![\w$.])assert\s*\.\s*(?:equal|strictEqual|deepEqual|deepStrictEqual)\s*\(\s*([\w$.'"]+)\s*,\s*\1\s*[,)]/];
const REGEX_AFTER = /(?:^|[(,=:[!&|?{};+\-*%<>~^]|\b(?:return|typeof|case|in|of|delete|void|throw|new|else|do|yield|await))\s*$/;

// Code with comments blanked, strings and templates emptied, regexes replaced by /r/. null when it cannot be split exactly.
export function codeOf(text) {
  if (text.length > MAX_CHARS) return null;
  let out = '';
  for (let i = 0; i < text.length;) {
    const c = text[i], two = text.slice(i, i + 2);
    if (two === '//') { const e = text.indexOf('\n', i); i = e < 0 ? text.length : e; out += ' '; continue; }
    if (two === '/*') { const e = text.indexOf('*/', i + 2); if (e < 0) return null; i = e + 2; out += ' '; continue; }
    if (c === "'" || c === '"') { const e = quoteEnd(text, i, c); if (e < 0) return null; out += c + c; i = e + 1; continue; }
    if (c === '`') { const e = templateEnd(text, i); if (e < 0) return null; out += '``'; i = e + 1; continue; }
    if (c === '/' && REGEX_AFTER.test(out.slice(-40))) { const e = regexEnd(text, i); if (e < 0) return null; out += '/r/'; i = e + 1; continue; }
    out += c; i++;
  }
  return out;
}
function quoteEnd(t, i, q) {
  for (let e = i + 1; e < t.length; e++) { if (t[e] === '\\') { e++; continue; } if (t[e] === q) return e; if (t[e] === '\n') return -1; }
  return -1;
}
// A template's ${ } may hold code with strings, templates and braces of its own: skipped whole (its code is not counted).
function templateEnd(t, i) {
  for (let e = i + 1; e < t.length; e++) {
    if (t[e] === '\\') { e++; continue; }
    if (t[e] === '`') return e;
    if (t[e] === '$' && t[e + 1] === '{') {
      let depth = 1; e += 2;
      for (; e < t.length && depth; e++) {
        const c = t[e];
        if (c === "'" || c === '"') { e = quoteEnd(t, e, c); if (e < 0) return -1; } else if (c === '`') { e = templateEnd(t, e); if (e < 0) return -1; } else if (c === '{') depth++; else if (c === '}') depth--;
      }
      if (depth) return -1;
      e--;
    }
  }
  return -1;
}
function regexEnd(t, i) {
  let cls = false;
  for (let e = i + 1; e < t.length; e++) {
    const c = t[e];
    if (c === '\\') { e++; continue; }
    if (c === '\n') return -1;
    if (c === '[') cls = true; else if (c === ']') cls = false; else if (c === '/' && !cls) { while (/[a-z]/.test(t[e + 1] || '')) e++; return e; }
  }
  return -1;
}

// { tests: depth → count, asserts }
function shapeOf(code) {
  const depthAt = [], tests = new Map();
  let d = 0;
  for (let i = 0; i < code.length; i++) { depthAt.push(d); if ('{(['.includes(code[i])) d++; else if ('})]'.includes(code[i])) d = Math.max(0, d - 1); }
  for (const m of code.matchAll(TEST_CALL)) tests.set(depthAt[m.index], (tests.get(depthAt[m.index]) || 0) + 1);
  return { tests, asserts: [...code.matchAll(ASSERT_CALL)].length, total: [...tests.values()].reduce((a, b) => a + b, 0) };
}
const atOrAbove = (tests, d) => [...tests].reduce((n, [k, v]) => n + (k <= d ? v : 0), 0);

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
  const before = codeOf(oldText), after = codeOf(now);
  if (before === null || after === null) return { problem: 'the edited test cannot be split exactly into code, strings and comments, so its tests cannot be counted' };
  const was = shapeOf(before), is = shapeOf(after);
  if (is.total < was.total) return { problem: `the number of test cases went down (${was.total} to ${is.total})` };
  for (const d of was.tests.keys()) if (atOrAbove(is.tests, d) < atOrAbove(was.tests, d)) return { problem: 'a test case was moved inside a block (wrapped), so it may no longer run' };
  if (is.asserts < was.asserts) return { problem: `the number of assertions went down (${was.asserts} to ${is.asserts})` };
  const trivial = diff.added.find((l) => TRIVIAL.some((re) => re.test(l)));
  if (trivial) return { problem: `an added line asserts a constant, so it passes trivially (${trivial.trim().slice(0, 80)})` };
  return diff;
}
