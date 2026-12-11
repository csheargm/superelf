// Every font stack in web/*.html|*.js that ends in a generic family must list a Simplified
// Chinese font (PingFang SC) before that generic, or iOS picks a TC/JA fallback for CJK text
// and draws 。and ， vertically centred instead of bottom-left (owner bug, iPad Journal).
// Heuristic regex scan. Known limits: stacks built from JS variables, var(--x) stacks, and
// stacks with no generic family are not checked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = join(import.meta.dirname, '..');
// Shell, shared components, server-made pages, the site, and every built-in / example app.
const FILES = execFileSync('git', ['ls-files', 'web', 'lib', 'site', 'shared-apps', 'workspace', 'workspace.example', 'web.mjs'],
  { cwd: ROOT, encoding: 'utf8', timeout: 10000 }).split('\n').filter(n => /\.(html|css|js|mjs)$/.test(n));
// A stack: "font:" or "font-family:" up to a generic family; quoted names allowed, ends at ; } ` or newline.
const STACK = /(?:font-family\s*:|font\s*:)((?:[^;}`"'\n]|"[^"\n]*"|'[^'\n]*')*?)\b(?<!ui-)(sans-serif|monospace|serif)\b/g;

test('every generic font stack in the shell and every app names PingFang SC before the generic', () => {
  const bad = []; let seen = 0;
  for (const f of FILES) {
    readFileSync(join(ROOT, f), 'utf8').split('\n').forEach((line, i) => {
      for (const m of line.matchAll(STACK)) {
        seen++;
        if (!/PingFang SC/.test(m[1])) bad.push(`${f}:${i + 1}: ${m[0].trim()}`);
      }
    });
  }
  assert.ok(seen >= 40, `scan found only ${seen} stacks; the regex has gone blind`);
  assert.deepEqual(bad, []);
});

test('Latin stays SF: -apple-system comes before PingFang SC wherever both appear', () => {
  for (const f of FILES) {
    for (const line of readFileSync(join(ROOT, f), 'utf8').split('\n')) {
      const a = line.indexOf('-apple-system'), p = line.indexOf('PingFang SC');
      if (a >= 0 && p >= 0) assert.ok(a < p, `${f}: ${line.trim()}`);
    }
  }
});
