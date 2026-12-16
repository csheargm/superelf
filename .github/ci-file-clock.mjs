// Per-file wall clock for CI · 每个测试文件的耗时
//
//   node --import "$GITHUB_WORKSPACE/.github/ci-file-clock.mjs" --test ...   with CI_FILE_TIMES=<file>
//
// `node --test` runs each test file in its own process and passes --import on to it, so this module loads in each
// one. When that process exits it appends "ci-file-ms <ms> test/<name>.test.mjs" to CI_FILE_TIMES: the file's whole
// run, its before/after hooks included, which the TAP output cannot give (it names no file for a passing test).
// The CI step prints those lines; tools/gen-ci-times.mjs turns them into .github/ci-times.json, which balances the
// Chromium shards (.github/ci-shard.mjs). Only a test file under this repo's test/ records: the runner itself and any
// server a test starts are not test files. A process killed by a signal records nothing (the TAP names that file).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// Real paths on both sides: on macOS the temp dir is a symlink (/var -> /private/var), and the module URL is resolved.
const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

// clockLine(argv1, ms, root) → the line to record, or '' when this process is not one of the repo's test files.
export function clockLine(argv1, ms, root = ROOT) {
  if (!argv1) return '';
  const rel = path.relative(real(root), real(String(argv1))).split(path.sep).join('/');
  if (!/^test\/[^/]+\.test\.mjs$/.test(rel)) return '';
  return `ci-file-ms ${Math.round(ms)} ${rel}\n`;
}

const out = process.env.CI_FILE_TIMES;
if (out) {
  process.on('exit', () => {
    const line = clockLine(process.argv[1], performance.now());
    // Silent on purpose (R5 (c)): the timing is advice for shard balance, never a test result; a failed write must
    // not turn a passing file red. A missing line only means that file weighs the median next time.
    if (line) try { fs.appendFileSync(out, line); } catch { /* see above */ }
  });
}
