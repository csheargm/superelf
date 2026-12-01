// 检查由主人把关 · An unattended publish never weakens the checks that approve it (docs/adr/0046, amendments 2026-11-29
// and 2026-12-01). The nightly fix MAY add tests: new files under test/, and new lines in a test file already on main.
// It MAY NOT (each refused with its reason):
//   - change anything under .github/ (CI, its MIN_TESTS floors) or package.json (its "test" script is what CI runs);
//   - remove or change a line of a test/ file already on main (the diff of that file has a '-' line), or delete it
//     (a rename is a delete plus a new file: refused the same way);
//   - change a test/ file on main that is not a *.test.mjs file (helpers, fixtures: their added lines can change
//     what every existing test that loads them checks);
//   - add, to a test file on main, a line that skips or silences checks: skip/only/todo markers, process.exit.
// Known limits: a line-based check. An added line can still do harm that no marker shows (it is a PR on green CI,
// reviewed the next night, like any nightly fix); new test files are not scanned (they weaken nothing already there).
import { git, repoDir } from '../selfpub/checkout.mjs';

const WEAKENING = [
  [/\.(?:skip|only|todo)\s*\(/, 'a .skip/.only/.todo marker'],
  [/\b(?:skip|only|todo)\s*:/, 'a skip/only/todo option'],
  [/\bprocess\s*\.\s*(?:exit|exitCode|abort)\b/, 'process.exit'],
];

const onMainTests = (dir) => new Set(git(dir, ['ls-tree', '-r', '-z', '--name-only', 'origin/main', '--', 'test/']).split('\0').filter(Boolean));

// The diff of one file against origin/main, no context: its '-' and '+' lines (headers left out).
function lineDiff(dir, rel) {
  const out = git(dir, ['diff', '--no-color', '--no-renames', '--text', '-U0', 'origin/main', '--', rel]).split('\n');
  const body = out.filter((l) => !/^(?:---|\+\+\+) /.test(l));
  return { removed: body.filter((l) => l.startsWith('-')), added: body.filter((l) => l.startsWith('+')).map((l) => l.slice(1)) };
}

function testFileProblem(dir, rel, kind) {
  if (kind === 'delete') return `${rel}: an existing test was deleted or renamed`;
  if (!/\.test\.mjs$/.test(rel)) return `${rel}: a test helper or fixture already on main was changed`;
  const { removed, added } = lineDiff(dir, rel);
  if (removed.length) return `${rel}: ${removed.length} existing test line${removed.length === 1 ? ' was' : 's were'} changed or removed`;
  for (const line of added) {
    const hit = WEAKENING.find(([re]) => re.test(line));
    if (hit) return `${rel}: an added line has ${hit[1]}`;
  }
  return null;
}

// The reasons the change may not be published unattended ([] = it may). files: the change record's [{ path, kind }].
export function checkProblems(sroot, files) {
  const dir = repoDir(sroot), onMain = onMainTests(dir), out = [];
  for (const { path: rel, kind } of files || []) {
    if (rel.startsWith('.github/')) out.push(`${rel}: CI is changed`);
    else if (/^package(-lock)?\.json$/.test(rel)) out.push(`${rel}: it sets the test script CI runs`);
    else if (onMain.has(rel)) { const p = testFileProblem(dir, rel, kind); if (p) out.push(p); }
  }
  return out;
}

export const checkRefusal = (problems) => `it weakens the checks that approve it (${problems.slice(0, 3).join('; ')}${problems.length > 3 ? `; +${problems.length - 3} more` : ''}). Tests may only be added: new test files, or new lines in an existing test file`;
