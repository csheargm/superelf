// The Chromium shards: which files, how they are dealt, and the timing they learn from · Chromium 分片
//
// .github/ci-shard.mjs picks the test files that can launch a browser and deals them over the shards by measured
// time; .github/ci-file-clock.mjs records each file's time in CI; tools/gen-ci-times.mjs turns CI logs into
// .github/ci-times.json. A file dropped from every shard would be a browser test that never runs (R14), so the
// partition and the selection are pinned here, and the workflow is pinned to use them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { browserFiles, plan, readTimes, testFiles, TIMES_FILE } from '../.github/ci-shard.mjs';
import { clockLine } from '../.github/ci-file-clock.mjs';
import { parseTimes, merge, run as genTimes } from '../tools/gen-ci-times.mjs';
import { related, changedFiles, ALWAYS, NO_BASE } from '../tools/pre-push-tests.mjs';
import { changes, select } from '../tools/local-tests.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { needBash } from './helpers-platform.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const WF = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
const job = (name) => WF.split(`\n  ${name}:\n`)[1].split(/\n {2}[a-z][\w-]*:\n/)[0];

// A throwaway repo: { 'test/a.test.mjs': 'source', ... }.
// The switch names in pieces, so this test file is no browser signal itself (.github/ci-shard.mjs scans code).
const PW = 'PA_' + 'PLAYWRIGHT', SPW = 'SELFPUB_' + 'PLAYWRIGHT';
function fixture(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-ci-shard-'));
  for (const [f, src] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), src);
  }
  return dir;
}

test('browserFiles: a file that reaches a Playwright switch in code, through any local import, is a browser file', () => {
  const dir = fixture({
    'test/helpers-pw.mjs': `export const p = process.env.${PW};\n`,
    'test/a-e2e.test.mjs': "import { p } from './helpers-pw.mjs';\n",
    'test/b.test.mjs': `import x from 'node:fs';\n// ${PW} only in a comment\n`,
    'test/c.test.mjs': "const m = await import('../lib/r.mjs');\n",
    'lib/r.mjs': "export * from './s.mjs';\n",
    'lib/s.mjs': `import './r.mjs';\nexport const s = process.env.${SPW};\n`,
    'test/d.test.mjs': "import '../lib/cyc1.mjs';\n",
    'lib/cyc1.mjs': "import './cyc2.mjs';\n",
    'lib/cyc2.mjs': "import './cyc1.mjs';\n",
    'test/e.test.mjs': "import './missing.mjs';\n",
    'test/not-a-test.mjs': `process.env.${PW};\n`,
  });
  try {
    assert.deepEqual(testFiles(dir), ['test/a-e2e.test.mjs', 'test/b.test.mjs', 'test/c.test.mjs', 'test/d.test.mjs', 'test/e.test.mjs']);
    assert.deepEqual(browserFiles(dir), ['test/a-e2e.test.mjs', 'test/c.test.mjs'],
      'a: via a helper; c: dynamic import, two levels, a cycle; b: a comment is no signal; d: a pure cycle; e: a missing import');
  } finally { rmTemp(dir); }
});

// Nightly review 2026-12-17: a module on an import cycle got a cached "no" from the walk that entered the cycle at its
// partner, so a later test that imports that module directly was left out of the browser jobs.
test('browserFiles: a module on an import cycle is a browser module for every test that imports it, whatever the walk order', () => {
  const dir = fixture({
    'test/a.test.mjs': "import '../lib/x.mjs';\n",                       // walks x, then y (back to x: cut), then s
    'test/b.test.mjs': "import '../lib/y.mjs';\n",                       // y alone: y imports x, x imports s
    'test/c.test.mjs': "import '../lib/q.mjs';\n",                       // CONTROL: a cycle that reaches no switch
    'lib/x.mjs': "import './y.mjs';\nimport './s.mjs';\n",
    'lib/y.mjs': "import './x.mjs';\n",
    'lib/s.mjs': `export const s = process.env.${PW};\n`,
    'lib/q.mjs': "import './r.mjs';\n",
    'lib/r.mjs': "import './q.mjs';\n",
  });
  try {
    assert.deepEqual(browserFiles(dir), ['test/a.test.mjs', 'test/b.test.mjs'], 'b reaches the switch through y, x, s; c does not');
  } finally { rmTemp(dir); }
});

test('browserFiles on this repo: every file that uses the e2e gate or the shared browser harness, and not the unit files', () => {
  const picked = new Set(browserFiles());
  const all = testFiles();
  const direct = all.filter((f) => /from '\.\/helpers-(e2e-gate|note-link)\.mjs'/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
  assert.ok(direct.length >= 100, `CONTROL: the harness is in use (${direct.length})`);
  for (const f of direct) assert.ok(picked.has(f), `${f} launches a browser and runs in a Chromium shard`);
  for (const f of ['test/selfpub-render.test.mjs', 'test/note-link-e2e.test.mjs']) assert.ok(picked.has(f), f);
  for (const f of ['test/line-endings.test.mjs', 'test/ci-shard.test.mjs', 'test/builtin-app-update.test.mjs']) assert.ok(!picked.has(f), `${f} is a unit file`);
  assert.ok(picked.size < all.length / 2, `the shards no longer run the unit files (${picked.size} of ${all.length})`);
});

test('plan: every file in exactly one shard, balanced by time, deterministic; unknown files weigh the median', () => {
  const files = Array.from({ length: 40 }, (_, i) => `test/f${String(i).padStart(2, '0')}.test.mjs`);
  const times = Object.fromEntries(files.slice(0, 30).map((f, i) => [f, (i * 7919) % 97 * 1000 + 500]));
  for (const n of [1, 3, 5, 7]) {
    const p = plan(files, times, n);
    assert.equal(p.length, n);
    assert.deepEqual(p.flat().sort(), [...files].sort(), `n=${n}: a partition, no file lost or doubled`);
    assert.deepEqual(plan([...files].reverse(), times, n), p, 'the same plan whatever the input order');
    const known = Object.values(times).sort((a, b) => a - b);
    const w = (f) => times[f] ?? known[Math.floor(known.length / 2)];
    const loads = p.map((s) => s.reduce((a, f) => a + w(f), 0));
    assert.ok(Math.max(...loads) - Math.min(...loads) <= Math.max(...files.map(w)), `n=${n}: loads ${loads} differ by at most one file`);
  }
  const byName = [0, 1, 2, 3].map((i) => files.filter((_, k) => k % 4 === i));   // what --test-shard did
  const nameLoad = Math.max(...byName.map((s) => s.reduce((a, f) => a + (times[f] ?? 0), 0)));
  const timeLoad = Math.max(...plan(files.slice(0, 30), times, 4).map((s) => s.reduce((a, f) => a + times[f], 0)));
  assert.ok(timeLoad <= nameLoad, `CONTROL: by time (${timeLoad}) is no worse than by name (${nameLoad})`);
  assert.throws(() => plan(files, times, 0), /positive integer/);
});

test('the CLI deals every browser file to exactly one of the workflow\'s shards, and refuses a bad shard', () => {
  const total = Number((/^ {6}SHARD_TOTAL: (\d+)$/m.exec(job('e2e-chromium-shard')) || [])[1]);
  const matrix = (/^ {8}shard: \[([\d, ]+)\]$/m.exec(job('e2e-chromium-shard')) || [])[1];
  assert.deepEqual(matrix.split(',').map(Number), Array.from({ length: total }, (_, i) => i + 1), 'the matrix lists every shard 1..SHARD_TOTAL');
  const cli = (...a) => execFileSync(process.execPath, ['.github/ci-shard.mjs', ...a], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
  const dealt = [];
  for (let i = 1; i <= total; i++) { const s = cli('chromium', String(i), String(total)); assert.ok(s.length > 0, `shard ${i} has files`); dealt.push(...s); }
  assert.deepEqual(dealt.sort(), cli('browser-files'), 'union = the browser files, no file twice');
  for (const bad of [['chromium', '0', '5'], ['chromium', '6', '5'], ['chromium', 'x', '5'], ['webkit', '1', '1']]) {
    assert.notEqual(spawnSync(process.execPath, ['.github/ci-shard.mjs', ...bad], { cwd: ROOT }).status, 0, bad.join(' '));
  }
});

test('ci-times.json: valid, positive whole ms per test file; a broken file fails loudly, a missing one is empty', () => {
  const t = readTimes();
  assert.ok(Object.keys(t).length >= 50, 'CONTROL: times are checked in');
  for (const [f, ms] of Object.entries(t)) { assert.match(f, /^test\/[^/]+\.test\.mjs$/); assert.ok(Number.isInteger(ms) && ms > 0, `${f}: ${ms}`); }
  const dir = fixture({ [TIMES_FILE]: '{ not json' });
  try {
    assert.throws(() => readTimes(dir), /not valid JSON/);
    assert.deepEqual(readTimes(path.join(dir, 'nowhere')), {});
  } finally { rmTemp(dir); }
});

test('gen-ci-times: reads gh log lines, takes the median, keeps the unmeasured, drops deleted files, refuses an empty log', () => {
  const log = [
    'e2e shard (chromium 1/5)\tTime per file\t2026-12-15T10:00:00.0Z ci-file-ms 9000 test/a-e2e.test.mjs',
    'e2e shard (chromium 2/5)\tTime per file\t2026-12-15T10:00:01.0Z ci-file-ms 3000 test/a-e2e.test.mjs',
    'ci-file-ms 5000 test/a-e2e.test.mjs\r',
    'ci-file-ms 700 test/gone.test.mjs',
    'ok 1 - ci-file-ms 12 is not at the end of a line here',
  ].join('\n');
  assert.deepEqual(parseTimes(log), { 'test/a-e2e.test.mjs': [9000, 3000, 5000], 'test/gone.test.mjs': [700] });
  assert.deepEqual(merge({ 'test/b.test.mjs': 1200, 'test/old.test.mjs': 5 }, parseTimes(log), ['test/a-e2e.test.mjs', 'test/b.test.mjs']),
    { 'test/a-e2e.test.mjs': 5000, 'test/b.test.mjs': 1200 });
  const dir = fixture({ 'test/a-e2e.test.mjs': '', 'test/b.test.mjs': '', [TIMES_FILE]: JSON.stringify({ _about: 'x', chromium: { 'test/b.test.mjs': 1200 } }),
    'run.log': log, 'empty.log': 'nothing here\n' });
  try {
    assert.match(genTimes(dir, 'chromium', [path.join(dir, 'run.log')]), /2 files measured, 2 chromium times/);
    const out = JSON.parse(fs.readFileSync(path.join(dir, TIMES_FILE), 'utf8'));
    assert.deepEqual(out, { _about: 'x', chromium: { 'test/a-e2e.test.mjs': 5000, 'test/b.test.mjs': 1200 } });
    assert.throws(() => genTimes(dir, 'chromium', [path.join(dir, 'empty.log')]), /no "ci-file-ms" lines/, 'no measurement is not a refresh (R14)');
    assert.throws(() => genTimes(dir, 'chromium', []), /usage/);
  } finally { rmTemp(dir); }
});

test('file clock: each test file a run starts records its own time; the runner and other scripts record nothing', () => {
  assert.equal(clockLine('/r/test/x-e2e.test.mjs', 1234.4, '/r'), 'ci-file-ms 1234 test/x-e2e.test.mjs\n');
  for (const other of ['/r/web.mjs', '/r/test/helpers-web.mjs', '/elsewhere/test/x.test.mjs', '', undefined]) assert.equal(clockLine(other, 5, '/r'), '', String(other));
  const dir = fixture({
    '.github/ci-file-clock.mjs': fs.readFileSync(path.join(ROOT, '.github/ci-file-clock.mjs'), 'utf8'),
    'test/one.test.mjs': "import { test } from 'node:test';\ntest('one', () => new Promise((r) => setTimeout(r, 200)));\n",
    'test/two.test.mjs': "import { test } from 'node:test';\nimport { spawnSync } from 'node:child_process';\n"
      + "test('two spawns a script', () => { spawnSync(process.execPath, [...process.execArgv, '-e', '0']); });\n",
  });
  try {
    const times = path.join(dir, 'times.txt');
    const env = { ...process.env, CI_FILE_TIMES: times };
    delete env.NODE_TEST_CONTEXT;   // a top-level runner, as in CI (inside a test, node --test would not fork per file)
    const r = spawnSync(process.execPath, ['--import', path.join(dir, '.github/ci-file-clock.mjs'), '--test', 'test/one.test.mjs', 'test/two.test.mjs'],
      { cwd: dir, env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    // Ordered by the file name (the third field). A plain sort compares the times' digits first, so "1200 ... two"
    // came before "300 ... one" whenever the second file ran long on a loaded machine, and the checks below failed.
    const name = (l) => l.split(' ')[2] || '';
    const lines = fs.readFileSync(times, 'utf8').trim().split('\n').sort((a, b) => (name(a) < name(b) ? -1 : name(a) > name(b) ? 1 : 0));
    assert.equal(lines.length, 2, `one line per test file: ${lines}`);
    assert.match(lines[0], /^ci-file-ms \d+ test\/one\.test\.mjs$/);
    assert.ok(Number(lines[0].split(' ')[1]) >= 200, 'the time covers the test');
    assert.match(lines[1], /^ci-file-ms \d+ test\/two\.test\.mjs$/);
  } finally { rmTemp(dir); }
});

test('workflow: unit job hands the list to the gate; browser jobs run the dealt files with a per-file deadline and the clock', () => {
  const unit = job('test');
  assert.match(unit, /node \.github\/ci-shard\.mjs browser-files > "\$RUNNER_TEMP\/browser-files\.txt"/);
  assert.match(unit, /PA_BROWSER_FILES=\$RUNNER_TEMP\/browser-files\.txt" >> "\$GITHUB_ENV"/);
  assert.ok(unit.indexOf('PA_BROWSER_FILES') < unit.indexOf('npm test 2>&1'), 'set before the suite runs');
  const cr = job('e2e-chromium-shard');
  assert.match(cr, /files=\$\(node \.github\/ci-shard\.mjs chromium \$\{\{ matrix\.shard \}\} \$SHARD_TOTAL\)/);
  assert.ok(!/test\/\*\.test\.mjs/.test(cr), 'no shard runs the whole suite again');
  for (const [name, body] of [['chromium', cr], ['webkit', job('e2e-webkit-shard')]]) {
    assert.match(body, /--import "\$GITHUB_WORKSPACE\/\.github\/ci-file-clock\.mjs" --test /, `${name}: the clock`);
    const t = Number((/--test-timeout=(\d+)/.exec(body) || [])[1]);
    const jobMin = Number((/timeout-minutes: (\d+)/.exec(body) || [])[1]);
    assert.ok(t >= 10 * 60000 && t < jobMin * 60000, `${name}: a per-file deadline (${t} ms) under the job's ${jobMin} min`);
    assert.match(body, /CI_FILE_TIMES: \$\{\{ runner\.temp \}\}\/file-times\.txt/, `${name}: step-level env (runner is not allowed in job env)`);
  }
  assert.match(WF, /group: ci-\$\{\{ github\.ref == 'refs\/heads\/main' && github\.sha \|\| github\.ref \}\}/, 'main keeps one run per commit');
});

test('pre-push tests: the guards always, changed tests, and tests that name a changed file; docs alone add nothing', () => {
  const all = new Set(testFiles());
  for (const f of ALWAYS) assert.ok(all.has(f), `${f} exists`);
  assert.deepEqual(related(['docs/TODO.md', 'README.md']), [...ALWAYS].sort(), 'docs: only the guards');
  const r = related(['lib/version-bump.mjs', 'test/qr.test.mjs', 'test/deleted-long-ago.test.mjs']);
  assert.ok(r.includes('test/qr.test.mjs'), 'a changed test runs');
  assert.ok(!r.includes('test/deleted-long-ago.test.mjs'), 'a deleted test is not run');
  assert.ok(r.includes('test/bump-version-tool.test.mjs'), 'a test that imports the changed module runs');
  assert.ok(!r.includes('test/line-endings.test.mjs') || ALWAYS.includes('test/line-endings.test.mjs'));
  assert.ok(r.length < all.size / 4, `CONTROL: not the whole suite (${r.length})`);
  const generic = related(['shared-apps/notes/index.html']);
  assert.ok(generic.length < all.size / 2, `a generic name (index.html) does not pull in every test (${generic.length})`);
});

// A throwaway git repo (no remote) with `files` committed on main, for the pre-push tools.
const TOOL = (f) => fs.readFileSync(path.join(ROOT, 'tools', f), 'utf8');
function gitRepo(files) {
  const dir = fixture(files);
  const who = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' };
  const g = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', env: { ...process.env, ...who } });
  g('init', '-q', '-b', 'main'); g('add', '.'); g('commit', '-qm', 'base');
  return { dir, g };
}

// Nightly review 2026-12-17: with no origin/main in the checkout the hook refused the push that creates main
// ("cannot list the change against origin/main"), and nothing but a fetch of a branch that does not exist could lift it.
test('pre-push hook: creating main with no origin/main here runs the tests with every file counted as changed', { skip: needBash }, () => {
  const stub = 'process.exit(0);\n';   // the release check and the privacy scan are not under test here
  const { dir, g } = gitRepo({
    'tools/pre-push.sh': TOOL('pre-push.sh'), 'tools/pre-push-tests.mjs': TOOL('pre-push-tests.mjs'),
    'tools/bump-version.mjs': stub, 'tools/privacy-scan.mjs': stub, 'lib/some-module.mjs': 'export const x = 1;\n',
    'test/one.test.mjs': "import { test } from 'node:test';\nimport '../lib/some-module.mjs';\ntest('one', () => {});\n",
    'test/two.test.mjs': "import { test } from 'node:test';\ntest('two', () => {});\n",
  });
  try {
    assert.deepEqual(changedFiles(NO_BASE, dir).sort(), ['lib/some-module.mjs', 'test/one.test.mjs', 'test/two.test.mjs',
      'tools/bump-version.mjs', 'tools/pre-push-tests.mjs', 'tools/pre-push.sh', 'tools/privacy-scan.mjs'], 'no base: every file of HEAD');
    assert.throws(() => changedFiles('origin/main', dir), 'CONTROL: a base that is named and missing is still an error (fail closed)');
    const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;   // the hook's node --test is a top-level runner, as at a real push
    const r = spawnSync('sh', [path.join(dir, 'tools/pre-push.sh'), 'origin'], { cwd: dir, env, encoding: 'utf8',
      input: `refs/heads/main ${g('rev-parse', 'HEAD').trim()} refs/heads/main ${'0'.repeat(40)}\n` });
    assert.equal(r.status, 0, `the push that creates main is allowed: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /2 test files against no base/, 'both test files of the new main ran');
    assert.match(r.stdout, /^# pass 2$/m); assert.match(r.stdout, /^# fail 0$/m);
  } finally { rmTemp(dir); }
});

// Nightly review 2026-12-17: git's rename detection listed a renamed file under its new path only, so a test that
// still names the old path (and now fails on its import) was not picked.
test('pre-push tests: a renamed file counts under its old path too, so a test that still names the old path runs', () => {
  const { dir, g } = gitRepo({
    'lib/old-module-name.mjs': 'export const value = 1;\n// a body long enough for git to see the rename as a rename\n',
    'test/names-old.test.mjs': "import { test } from 'node:test';\nimport '../lib/old-module-name.mjs';\ntest('t', () => {});\n",
    'test/names-none.test.mjs': "import { test } from 'node:test';\ntest('t', () => {});\n",
  });
  try {
    const base = g('rev-parse', 'HEAD').trim();
    g('mv', 'lib/old-module-name.mjs', 'lib/new-module-name.mjs'); g('commit', '-qm', 'rename');
    assert.match(g('diff', '--name-status', '-M', base, 'HEAD'), /^R\d+\tlib\/old-module-name\.mjs\tlib\/new-module-name\.mjs$/m, 'CONTROL: git sees a rename');
    assert.deepEqual(changedFiles(base, dir).sort(), ['lib/new-module-name.mjs', 'lib/old-module-name.mjs'], 'both paths changed');
    assert.deepEqual(related(changedFiles(base, dir), dir), ['test/names-old.test.mjs'], 'the test that names the old path runs; the unrelated one does not');
  } finally { rmTemp(dir); }
});

test('Journal previews include book navigation, offline reads and guards', () => {
  const { files } = select(['web/journal-design.inline.html']);
  for (const file of [...ALWAYS, 'test/journal-pages-e2e.test.mjs', 'test/note-book-e2e.test.mjs',
    'test/note-readahead-e2e.test.mjs', 'test/offline-commit-e2e.test.mjs']) assert.ok(files.includes(file), file);
  assert.ok(!files.includes('test/bible-first.test.mjs'));
});

test('shared PANote covers all three consumers and preserves changed tests', () => {
  const { files } = select(['web/note-ui.inline.html', 'test/qr.test.mjs']);
  for (const file of ['note-select-drag-e2e', 'journal-pages-e2e', 'bible-note-select-drag-e2e', 'smart-notebook-curl-e2e', 'qr'])
    assert.ok(files.includes('test/' + file + '.test.mjs'), file);
});

test('mixed app changes combine, unknown files and deleted tests require full coverage', () => {
  const { files } = select(['workspace/apps/bible/index.html', 'web/study.inline.html']);
  assert.ok(files.includes('test/bible-first.test.mjs'));
  assert.ok(files.includes('test/smart-notebook-study-e2e.test.mjs'));
  assert.ok(files.length < testFiles().length);
  for (const file of ['web/index.html', 'web/offline-sync.js', 'test/helpers-note-link.mjs', 'test/deleted.test.mjs', 'lib/unknown.mjs'])
    assert.deepEqual(select(['web/journal-design.inline.html', file]).files, testFiles());
  assert.deepEqual(select(['README.md']).files, [...ALWAYS].sort());
});

test('local diff includes commits, both rename paths, staged, unstaged and untracked files', t => {
  const { dir, g } = gitRepo({old: 'old', edited: 'original', '.gitignore': 'ignored\n'});
  t.after(() => rmTemp(dir));
  const write = (name, value = name) => fs.writeFileSync(path.join(dir, name), value);
  g('tag', 'base');
  g('mv', 'old', 'new'); g('commit', '-qm', 'move');
  write('staged'); g('add', 'staged'); write('edited', 'changed'); write('untracked file'); write('ignored');
  assert.deepEqual(changes('base', dir), ['edited', 'new', 'old', 'staged', 'untracked file']);
  assert.throws(() => changes('missing-ref', dir));
});

test('isolated record and Studio edits cover their consumers and keep shared server guards', () => {
  for (const path of ['lib/personal-records.mjs','lib/connections.mjs','lib/week-totals.mjs','web/studio.js']) {
    const { files } = select([path,'test/qr.test.mjs']);
    for (const name of ['personal-mcp','personal-records-e2e','connections','studio-e2e','schedule','qr'])
      assert.ok(files.includes('test/'+name+'.test.mjs'),name);
    assert.ok(files.length < testFiles().length);
  }
  assert.deepEqual(select(['lib/personal-mcp.mjs','lib/webutil.mjs']).files, testFiles());
});
