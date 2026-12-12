// No two declarations of one name in one scope (GPT review r7 / owner, 2026-12-12).
// Scar: a new `function inkKey(s)` in PANote sat in the same scope as the pen tool's `const inkKey`; the shell
// failed to parse and every Journal e2e timed out. A function declared twice is worse: it parses, and the later one
// silently replaces the first. This scans, without a parser dependency, every block of:
//   - the assembled shell (web/index.html with its parts, lib/shellhtml.mjs readShell);
//   - every web/*.inline.html part (they are also put into app pages);
//   - every committed app page (workspace/apps, shared-apps, workspace.example/apps).
// Classic <script> blocks on one page share ONE global scope, so their top-level names are checked across blocks;
// a module script is its own scope. Known limits (a heuristic tokenizer): only the first name of `const a=1,b=2`
// and no destructured names are seen; `var` is skipped (redeclaring it is legal).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readShell } from '../lib/shellhtml.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REGEX_AFTER = new Set([...'(,=:[!&|?{};+-*%<>~^', 'return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'void', 'yield', 'await', 'delete', 'throw', 'new']);
const DECL_AFTER = new Set(['', ';', '{', '}', ')']);
// A statement may also end at a line break with no semicolon (ASI): a declaration word first on a line is one,
// unless the token before it leaves an expression open (nightly review 2026-12-12).
const OPEN_AFTER = new Set([...REGEX_AFTER, '.', '/']);

// → { decls: [{name, block, at}], balanced }. block 0 is the script's top level.
export function scanDecls(src) {
  const decls = [], stack = [0], tmpl = []; let next = 1, i = 0, prev = '', nl = false;   // prev: last significant token; nl: a line break since it
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; continue; }
    if (/\s/.test(c)) { if (c === '\n') nl = true; i++; continue; }
    const afterNl = nl; nl = false;
    if (c === '"' || c === "'") { i++; while (i < n && src[i] !== c) { if (src[i] === '\\') i++; if (src[i] === '\n') break; i++; } i++; prev = 'str'; continue; }
    if (c === '`' || (c === '}' && tmpl.length && tmpl[tmpl.length - 1] === stack.length)) {
      if (c === '}') { tmpl.pop(); stack.pop(); }
      i++; let open = false;
      while (i < n) { if (src[i] === '\\') { i += 2; continue; } if (src[i] === '`') { i++; break; }
        if (src[i] === '$' && src[i + 1] === '{') { i += 2; stack.push(next++); tmpl.push(stack.length); open = true; break; } i++; }
      prev = open ? '{' : 'str'; continue;
    }
    if (c === '/' && REGEX_AFTER.has(prev)) {
      i++; let cls = false;
      while (i < n && src[i] !== '\n') { const d = src[i]; if (d === '\\') { i += 2; continue; } if (d === '[') cls = true; else if (d === ']') cls = false; else if (d === '/' && !cls) break; i++; }
      i++; while (i < n && /[a-z]/i.test(src[i])) i++; prev = 're'; continue;
    }
    if (c === '{') { stack.push(next++); prev = '{'; i++; continue; }
    if (c === '}') { if (stack.length > 1) stack.pop(); prev = '}'; i++; continue; }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i; while (j < n && /[\w$]/.test(src[j])) j++;
      const w = src.slice(i, j);
      if (DECL_AFTER.has(prev) || prev === 'async' || prev === 'export' || (afterNl && !OPEN_AFTER.has(prev))) {
        const m = /^(?:function\s*\*?\s*|const\s+|let\s+|class\s+)([A-Za-z_$][\w$]*)/.exec(src.slice(i, i + 200));
        if (m && (w === 'function' || w === 'const' || w === 'let' || w === 'class')) decls.push({ name: m[1], block: stack[stack.length - 1], at: i });
      }
      prev = w; i = j; continue;
    }
    if (/[0-9]/.test(c)) { while (i < n && /[\w.]/.test(src[i])) i++; prev = 'num'; continue; }
    prev = c; i++;
  }
  return { decls, balanced: stack.length === 1 && !tmpl.length };
}

const line = (src, at) => src.slice(0, at).split('\n').length;
// Duplicates within each block of one script, and across the top levels of a page's classic scripts.
export function clashes(label, scripts) {
  const out = [], top = new Map();
  for (const { src, module, offset } of scripts) {
    const { decls, balanced } = scanDecls(src);
    if (!balanced) out.push(`${label}:${offset}: braces do not balance (scanner lost its place)`);
    const seen = new Map();
    for (const d of decls) {
      const where = `${label}:${offset + line(src, d.at) - 1}`;
      if (d.block === 0 && !module) { if (top.has(d.name)) out.push(`${where}: ${d.name} also at ${top.get(d.name)}`); else top.set(d.name, where); continue; }
      const k = d.block + ' ' + d.name;
      if (seen.has(k)) out.push(`${where}: ${d.name} also at ${seen.get(k)}`); else seen.set(k, where);
    }
  }
  return out;
}
// <script> blocks of a page (inline only), with the page line each starts on.
export function pageScripts(html) {
  const out = [], re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi; let m;
  while ((m = re.exec(html))) { if (/\bsrc=/.test(m[1])) continue;
    if (/type=["']?(?!module|text\/javascript)[^"'\s>]+/i.test(m[1])) continue;   // JSON / templates: not code
    out.push({ src: m[2], module: /type=["']?module/i.test(m[1]), offset: line(html, m.index + m[0].indexOf('>') + 1) }); }
  return out;
}
const tracked = (dir) => execFileSync('git', ['ls-files', dir], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);

test('no name is declared twice in one scope: shell, its parts and every committed app page', () => {
  const found = [];
  found.push(...clashes('web/index.html (assembled)', pageScripts(readShell(ROOT))));
  for (const f of tracked('web').filter((f) => f.endsWith('.inline.html')))
    found.push(...clashes(f, pageScripts(fs.readFileSync(path.join(ROOT, f), 'utf8'))));
  for (const f of [...tracked('workspace/apps'), ...tracked('shared-apps'), ...tracked('workspace.example/apps')].filter((f) => f.endsWith('.html')))
    found.push(...clashes(f, pageScripts(fs.readFileSync(path.join(ROOT, f), 'utf8'))));
  assert.deepEqual(found, [], 'a name declared twice in one scope (rename one):\n' + found.join('\n'));
});

test('control: a draft that declared function inkKey beside the pen tool const inkKey is caught', () => {
  const f = 'web/note-ui.inline.html', src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  assert.match(src, /\n {4}function replayInk\(\)\{/, 'replayInk is where the control puts the clash (the pen tool const inkKey shares its scope)');
  const bad = src.replace(/\n {4}function replayInk\(\)\{/, '\n    function inkKey(s){ return JSON.stringify(s); }$&');
  const found = clashes(f, pageScripts(bad));
  assert.ok(found.some((x) => /: inkKey also at /.test(x)), 'the scanner reports the clash:\n' + found.join('\n'));
  assert.deepEqual(clashes(f, pageScripts(src)), [], 'and the shipped file is clean');
});

test('control: two function declarations of one name in one block are caught; the same name in two blocks is not', () => {
  assert.equal(clashes('t', [{ src: 'function a(){ function f(){} const s=`x${1}y`; function f(){} }', module: false, offset: 1 }]).length, 1);
  assert.equal(clashes('t', [{ src: 'function a(){ const k=1; } function b(){ const k=/[}]/; }', module: false, offset: 1 }]).length, 0);
  assert.equal(clashes('page', [{ src: 'function g(){}', module: false, offset: 1 }, { src: 'const g=1;', module: false, offset: 9 }]).length, 1, 'across classic scripts');
  assert.equal(clashes('page', [{ src: 'const g=1;', module: true, offset: 1 }, { src: 'const g=2;', module: true, offset: 9 }]).length, 0, 'modules are their own scope');
});

test('a declaration after a statement that ended at a line break with no semicolon is seen (nightly review 2026-12-12)', () => {
  const one = (src) => clashes('t', [{ src, module: false, offset: 1 }]).length;
  assert.equal(one('const a=1\nconst a=2'), 1, 'after a number');
  assert.equal(one('function f(){ let x=y\n function g(){}\n let k="s"\n function g(){} }'), 1, 'after a name, then after a string');
  assert.equal(one('const r=/x/g\nlet r=1'), 1, 'after a regex');
  assert.equal(one('const list=[1]\nconst list=[2]'), 1, 'after a bracket');
  assert.equal(one('const h = 1 +\n function h(){ return 2 }()'), 0, 'CONTROL: an open expression on the line before is not a statement end');
  assert.equal(one('const q = cond ?\n class q {} : null'), 0, 'CONTROL: nor after ?');
  assert.equal(one('const m=1\nconst n=2'), 0, 'CONTROL: two names are no clash');
});
