// Which browser files each Chromium shard runs · 每个 Chromium 分片跑哪些浏览器测试文件
//
//   node .github/ci-shard.mjs browser-files          every test file that can launch a browser, one per line
//   node .github/ci-shard.mjs chromium <i> <n>       the files of shard i of n (1-based), one per line
//
// Why (CI timing report 2026-12-15, run 49686392403): every Chromium shard ran ALL of test/*.test.mjs, so the ~450
// files with no browser in them ran twice (the unit job runs them too) and a unit failure was reported twice; and
// `node --test-shard` deals files out by NAME, so one green run's shards took 6.3 / 7.1 / 9.4 / 9.5 min of tests.
//
// Browser files · 浏览器文件. A file belongs to the browser jobs when it, or a local module it imports (test/ helpers,
// lib/ modules, followed transitively), reads the Playwright or e2e switches in code (BROWSER_SIGNAL below). That is
// the only way a test reaches a browser: Playwright is not a dependency, its path comes from PA_PLAYWRIGHT
// (test/helpers-e2e-gate.mjs, test/helpers-note-link.mjs, lib/selfpub/render.mjs). Comments do not count.
// The backstop for a file this scan misses: the unit job passes the list to the e2e gate (PA_BROWSER_FILES), and a
// file that reaches the gate without being on the list fails there (test/helpers-e2e-gate.mjs), so it cannot drop
// out of the browser jobs unseen (R14).
//
// Balance · 均衡. Files go to shards by measured time (.github/ci-times.json, longest first, each to the least loaded
// shard). A file with no measurement weighs the median of the measured ones. Every browser file lands in exactly one
// shard (test/ci-shard.test.mjs pins it).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const TIMES_FILE = '.github/ci-times.json';
// Spelled in pieces, so this file is no signal itself for the tools and tests that import it.
const SWITCHES = ['PA_' + 'PLAYWRIGHT', 'SELFPUB_' + 'PLAYWRIGHT', 'PA_' + 'E2E_ONLY', 'PA_' + 'E2E_ENGINE', 'PA_' + 'E2E_SKIP'];
export const BROWSER_SIGNAL = new RegExp(`\\b(?:${SWITCHES.join('|')})\\b`);
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"](\.{1,2}\/[^'"]+)['"]/g;
// Guessed, not measured: a file with no measurement and no measured file to take a median from.
const DEFAULT_MS = 10000;

// Line comments out ("//" at a line start or after a space), so a comment that names a switch is no signal.
// Block comments stay: "test/*.test.mjs" in a string would look like one, and a missed strip only adds a file.
const code = (src) => src.replace(/(^|\s)\/\/.*$/gm, '$1');

// testFiles(root) → test/*.test.mjs, sorted, as repo-relative paths (the order node --test itself uses).
export function testFiles(root = ROOT) {
  return fs.readdirSync(path.join(root, 'test')).filter((f) => f.endsWith('.test.mjs')).sort().map((f) => `test/${f}`);
}

// browserFiles(root) → the test files that can launch a browser (see the header).
export function browserFiles(root = ROOT) {
  // memo holds only final answers. A "yes" is final at once. A "no" met inside a walk is not: a module on an import
  // cycle answers "no" when the walk comes back round to it, before its other imports were followed, and a later test
  // that starts at that module would read the wrong "no" and drop out of the browser jobs. So a "no" is kept only
  // when a whole walk from a test file found nothing: then nothing it visited reaches a switch.
  const memo = new Map();
  const reaches = (file, seen) => {
    if (memo.has(file)) return memo.get(file);
    if (seen.has(file)) return false;   // already on this walk (an import cycle, or a second importer): followed once
    seen.add(file);
    let src;
    try { src = code(fs.readFileSync(file, 'utf8')); } catch { return false; }   // an import of a missing file: node fails that test itself
    let hit = BROWSER_SIGNAL.test(src);
    if (!hit) for (const m of src.matchAll(IMPORT)) if (reaches(path.resolve(path.dirname(file), m[1]), seen)) { hit = true; break; }
    if (hit) memo.set(file, true);
    return hit;
  };
  return testFiles(root).filter((f) => {
    const seen = new Set(), hit = reaches(path.join(root, f), seen);
    if (!hit) for (const s of seen) memo.set(s, false);
    return hit;
  });
}

// plan(files, times, n) → n sorted file lists. Longest first, each to the least loaded shard (ties: the lower
// shard); unknown files weigh the median of the known ones. Deterministic for the same inputs.
export function plan(files, times, n) {
  if (!Number.isInteger(n) || n < 1) throw new Error(`shard count must be a positive integer, got ${n}`);
  const known = files.map((f) => times[f]).filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  const median = known.length ? known[Math.floor(known.length / 2)] : DEFAULT_MS;
  const weight = (f) => (Number.isFinite(times[f]) && times[f] >= 0 ? times[f] : median);
  const order = [...new Set(files)].sort((a, b) => weight(b) - weight(a) || (a < b ? -1 : 1));
  const shards = Array.from({ length: n }, () => ({ load: 0, files: [] }));
  for (const f of order) {
    let best = shards[0];
    for (const s of shards) if (s.load < best.load) best = s;
    best.files.push(f);
    best.load += weight(f);
  }
  return shards.map((s) => s.files.sort());
}

export function readTimes(root = ROOT, engine = 'chromium') {
  try { return JSON.parse(fs.readFileSync(path.join(root, TIMES_FILE), 'utf8'))[engine] || {}; }
  catch (e) { if (e.code === 'ENOENT') return {}; throw new Error(`${TIMES_FILE} is not valid JSON: ${e.message}`); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, i, n] = process.argv.slice(2);
  if (cmd === 'browser-files') {
    process.stdout.write(browserFiles().join('\n') + '\n');
  } else if (cmd === 'chromium' && /^\d+$/.test(i || '') && /^\d+$/.test(n || '') && +i >= 1 && +i <= +n) {
    const mine = plan(browserFiles(), readTimes(ROOT, 'chromium'), +n)[+i - 1];
    if (!mine.length) { console.error(`ci-shard: shard ${i}/${n} has no files`); process.exit(1); }   // R14: an empty shard is no run
    process.stdout.write(mine.join('\n') + '\n');
  } else {
    console.error('usage: node .github/ci-shard.mjs browser-files | chromium <i> <n>');
    process.exit(2);
  }
}
