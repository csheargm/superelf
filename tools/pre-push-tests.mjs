#!/usr/bin/env node
// Pre-push tests for a push to main · 推送到 main 前只跑相关的测试
//
//   node tools/pre-push-tests.mjs [base]      base: the commit main is at now (default origin/main)
//                                             --no-base: remote main does not exist yet and no commit of it is here
//
// tools/pre-push.sh runs this when the push goes to main (a release). It runs, with a whole-run deadline:
//   - ALWAYS: the cheap guards that went red on main after a release (CI timing report 2026-12-15: 7 of 36 red
//     first attempts were deterministic unit failures, each a red run + a fix + a new release, ~25 min): a stale
//     lib/builtin-app-versions.json, a stale shelf manifest, the CI workflow pins;
//   - every test file the push changes;
//   - every test file that names a changed file (its repo path, or its file name when that name is distinctive).
// Browser files run in a real browser when PA_PLAYWRIGHT is set; otherwise they skip as [no-browser] and CI runs them.
// The whole suite still runs in CI on the push; this only catches the deterministic failures before they reach main.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// The process-start census joined after it went red on the first run of this tool's own release (run 49763427270).
export const ALWAYS = ['test/builtin-app-update.test.mjs', 'test/line-endings.test.mjs', 'test/ci.test.mjs',
  'test/ci-shard.test.mjs', 'test/ci-webkit-select.test.mjs', 'test/agent-auto-memory.test.mjs'];
// File names too common to point at one file: a test that says "index.html" does not test every app.
const GENERIC = new Set(['index.html', 'meta.json', 'package.json', 'README.md', 'TODO.md', 'config.json', 'version-notes.json']);
// Guessed: the touched tests took seconds to ~2 min in trials; past 15 min something hangs, so the push is refused
// (fail closed) and the message says to look. A deadline per file as CI uses (node --test-timeout) holds a hung file.
export const DEADLINE_MS = 15 * 60 * 1000;
const FILE_DEADLINE_MS = 900000;

const isTest = (f) => /^test\/[^/]+\.test\.mjs$/.test(f);

// related(changed, root) → the sorted test files to run (see the header). `changed` is repo-relative paths.
export function related(changed, root = ROOT) {
  const tests = fs.readdirSync(path.join(root, 'test')).filter((f) => f.endsWith('.test.mjs')).map((f) => `test/${f}`);
  const exists = new Set(tests);
  const out = new Set(ALWAYS.filter((f) => exists.has(f)));
  const keys = [];
  for (const f of changed) {
    if (isTest(f)) { if (exists.has(f)) out.add(f); continue; }
    if (/^docs\/|^[^/]+\.md$/.test(f)) continue;   // docs: CI skips the browser jobs for them too
    keys.push(f);
    const base = path.basename(f);
    if (!GENERIC.has(base) && base.length >= 8) keys.push(base);
  }
  if (keys.length) {
    for (const t of tests) {
      if (out.has(t)) continue;
      const src = fs.readFileSync(path.join(root, t), 'utf8');
      if (keys.some((k) => src.includes(k))) out.add(t);
    }
  }
  return [...out].sort();
}

// What tools/pre-push.sh passes as the base when the checkout holds no commit of remote main (main is being created
// and there is no origin/main): nothing to compare with, so every file of HEAD counts as changed (more tests, never fewer).
export const NO_BASE = '--no-base';

export function changedFiles(base, root = ROOT) {
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (base === NO_BASE) return git('ls-tree', '-r', '--name-only', 'HEAD').split('\n').filter(Boolean);
  const mb = git('merge-base', base, 'HEAD').trim();
  // --no-renames: a rename is a delete and an add, so the OLD path is listed too and a test that still names it runs.
  return git('diff', '--name-only', '--no-renames', mb, 'HEAD').split('\n').filter(Boolean);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const base = process.argv[2] || 'origin/main';
  let files;
  try { files = related(changedFiles(base)); }
  catch (e) { console.error(`pre-push-tests: cannot list the change against ${base} (${e.message.split('\n')[0]}); push refused`); process.exit(1); }
  // No local browser: browser tests skip, CI runs them. The names are spelled in pieces so this tool is no browser
  // signal for .github/ci-shard.mjs (its test imports this file).
  const env = { ...process.env };
  const noBrowser = !env['PA_' + 'PLAYWRIGHT'];
  if (noBrowser) env['PA_' + 'E2E_SKIP'] = '1';
  console.log(`pre-push-tests: ${files.length} test files against ${base === NO_BASE ? 'no base (every file counts as changed)' : base}${noBrowser ? ' (no Playwright path set: browser tests skip)' : ''}`);
  const t0 = Date.now();
  const r = spawnSync(process.execPath, ['--test', `--test-timeout=${FILE_DEADLINE_MS}`, ...files],
    { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', timeout: DEADLINE_MS, maxBuffer: 1 << 28 });
  const tail = String(r.stdout || '').split('\n').filter((l) => /^# (tests|pass|fail|cancelled|skipped)\b|^not ok /.test(l));
  console.log(tail.join('\n'));
  const secs = ((Date.now() - t0) / 1000).toFixed(0);
  if (r.error || r.status !== 0) {
    console.error(`pre-push-tests: FAILED after ${secs} s${r.error ? ` (${r.error.code || r.error.message})` : ''}: push refused. Rerun: node --test ${files.join(' ')}`);
    process.exit(1);
  }
  console.log(`pre-push-tests: passed in ${secs} s`);
}
