// 并行修复，合在一起发布 · The nightly fix in parallel, published once (docs/adr/0063). Phase A tries every finding at once
// (at most fix_parallel at a time), each in its own checkout; phase B puts the passing ones together in finding order and
// publishes ONE change per repo. Real-lane tests go through the real wiring (lib/nightly-review/wire.mjs), the real core
// lane, its guards, the publish gate and a FAKE GitHub that enforces CI; stand-in lanes test the pool and the deadline.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { rmTemp } from './helpers-tmp.mjs';
import { startFakeGitHub } from './helpers-fake-github.mjs';
import { loadState, PENDING } from '../lib/selfpub/state.mjs';
import { forgetTries } from '../lib/selfpub/try.mjs';
import { fixAll } from '../lib/nightly-review/fix-together.mjs';
import os from 'node:os';
import { fixStatusWords, failedReason } from '../lib/nightly-review/fix-words.mjs';
import { CUT_OFF, fixRecord } from '../lib/nightly-review/fix-each.mjs';
import { applyAgent, PATCH_CONFLICT, PATCH_STALE } from '../lib/nightly-review/fix-apply.mjs';
import { byDeadlineGate, LATE_TURN, FIX_WORK_DIR, fixWorkDir } from '../lib/nightly-review/wire.mjs';
import { tgit } from './helpers-selfpub.mjs';
import { ownerCodeDenies } from '../lib/agent-origin.mjs';
import { selfpubRoot } from '../lib/selfpub/routes.mjs';
import { nightlySetting } from '../lib/nightly-review/config.mjs';
import { POSIX_ONLY, setup, wiredNight, applyPr } from './helpers-nightly-autofix.mjs';

beforeEach(() => forgetTries());
const finding = (claim, file = 'web/home.css') => ({ file, line: 1, severity: 'medium', claim, evidence: 'e' });
const S = (o = {}) => nightlySetting({ nightly_review: { enabled: true, ...o } }, {});
const lineOf = (body) => body.split('技术细节 · Technical details')[1].split('\n').filter((l) => /^- \d\. web\/home\.css:1: /.test(l));
const pendingLeft = (root) => Object.values(loadState(root).changes).filter((c) => PENDING.includes(c.state));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// A plain repo whose origin/main is its HEAD (as in the lane's fresh branch); returns the base commit.
function initRepo(repo, files) {
  fs.mkdirSync(repo); tgit(repo, 'init', '-q'); tgit(repo, 'config', 'user.email', 't@example.com'); tgit(repo, 'config', 'user.name', 't');
  for (const [f, t] of Object.entries(files)) fs.writeFileSync(path.join(repo, f), t);
  tgit(repo, 'add', '-A'); tgit(repo, 'commit', '-qm', 'base'); tgit(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  return tgit(repo, 'rev-parse', 'HEAD').trim();
}
// One fix made alone on base, as phase A hands it back ({ diff, base }); the work tree is put back.
const diffOf = (repo, base, file, text) => { fs.writeFileSync(path.join(repo, file), text); const diff = tgit(repo, 'diff'); tgit(repo, 'checkout', '--', '.'); return { diff, base }; };

// Each finding's fix: case-<name> writes web/notes-<name>.md; case-home-<x> rewrites web/home.css (two of those conflict).
// It waits a little, so tries that run at once overlap; the most at once is counted.
function agent() {
  const seen = [], at = { now: 0, most: 0 };
  const runAgent = async ({ cwd, message }) => {
    seen.push(message); at.most = Math.max(at.most, ++at.now);
    try {
      await wait(150);
      const home = /case-home-(\w+)/.exec(message), m = /case-([\w-]+)/.exec(message);
      const rel = home ? 'web/home.css' : `web/notes-${m[1]}.md`, p = path.join(cwd, rel);
      fs.writeFileSync(p, home ? `body{color:#${home[1]}}\n` : `fix ${m[1]}\n`);
      return { reply: `I changed ${rel}.`, toolCalls: [{ name: 'Edit', input: { file_path: p } }] };
    } finally { at.now--; }
  };
  return { seen, at, runAgent };
}

test('the pool: four findings with fix_parallel 2 run two at a time in two checkouts; all four ship as ONE change, one PR, one release', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); let gh; gh = await startFakeGitHub({ onMerge: (pr) => applyPr(fx, gh, pr) });
  try {
    const { seen, at, runAgent } = agent();
    const w = wiredNight(fx, gh, runAgent, ['a', 'b', 'c', 'd'].map((x) => finding(`case-${x}`)), { fix_parallel: 2 });
    const out = await w.run();
    assert.equal(seen.length, 4); assert.equal(at.most, 2, 'never more than fix_parallel at once, and they did overlap');
    assert.deepEqual(fs.readdirSync(path.join(fx.root, FIX_WORK_DIR)).filter((n) => n.startsWith('slot-')).sort(), ['slot-1', 'slot-2'], 'one checkout per pool place');
    assert.equal(gh.st.pulls.length, 1, 'one PR'); assert.equal(gh.st.pulls[0].merged, true);
    const files = gh.files(gh.st.pulls[0]);
    for (const x of ['a', 'b', 'c', 'd']) assert.equal(String(files[`web/notes-${x}.md`]), `fix ${x}\n`);
    assert.equal(w.gated.turns, 4, 'every phase-A model turn went through the deadline gate; the put-together turns did not');
    const lines = lineOf(out.body);
    assert.equal(lines.length, 4, 'one line per finding');
    const version = /fixed and released (v5\.\d+\.\d+)/.exec(lines[0])[1];
    for (const l of lines) assert.match(l, new RegExp(`已修复并发布 ${version.replace(/\./g, '\\.')}`), 'the same one release for all four');
    assert.equal(pendingLeft(fx.root).length, 0);
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('a conflict: two fixes of the same line each pass alone; the first is kept, the second is left out ALONE with its reason, and the rest still ship', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); let gh; gh = await startFakeGitHub({ onMerge: (pr) => applyPr(fx, gh, pr) });
  try {
    const { runAgent } = agent();
    const out = await wiredNight(fx, gh, runAgent, [finding('case-home-222'), finding('case-home-333'), finding('case-ok')]).run();
    const lines = lineOf(out.body);
    assert.match(lines[0], /已修复并发布/);
    assert.match(lines[1], /没有自动修好：和今晚另一个已通过的修复冲突，没放进合并的改动 · not fixed automatically: it conflicted with another fix that passed tonight/);
    assert.match(lines[2], /已修复并发布/);
    assert.match(out.body, /PATCH_CONFLICT/, 'the technical details say what git refused');
    assert.equal(gh.st.pulls.length, 1);
    const files = gh.files(gh.st.pulls[0]);
    assert.equal(String(files['web/home.css']), 'body{color:#222}\n', 'the first fix of the line, in finding order');
    assert.equal(String(files['web/notes-ok.md']), 'fix ok\n');
    assert.equal(pendingLeft(path.join(fx.root, FIX_WORK_DIR, 'combine')).length, 0, 'the combine checkout is clean');
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('the combined change refused (CI red, no follow-up): nothing is merged or released for the repo, and each finding says so with the reason', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); const gh = await startFakeGitHub();
  try {
    gh.st.checks = 'failure';
    const { seen, runAgent } = agent();
    const out = await wiredNight(fx, gh, runAgent, [finding('case-a'), finding('case-b')]).run();
    assert.equal(seen.length, 2, 'the two phase-A turns only: no model turn touches the combined change after its red CI');
    const lines = lineOf(out.body);
    assert.equal(lines.length, 2, 'one line per finding');
    for (const l of lines) {
      assert.match(l, /没有自动修好：今晚这个仓库的那一个改动被拒绝，这个仓库今晚什么都没发布（GitHub CI 没通过） · not fixed automatically: this repo's one change tonight was refused, so nothing was published for this repo tonight \(GitHub CI failed on it\)/, out.body);
    }
    assert.match(out.body, /\nFix: nothing was published: 2 handed to the dev session, 0 not started\n/, 'the technical line says nothing went out');
    assert.equal(gh.st.pulls.length, 1, 'one PR was opened for the combined change'); assert.equal(gh.st.pulls[0].merged, undefined, 'never merged');
    assert.equal(pendingLeft(fx.root).length, 0, 'the refused change was discarded');
    assert.doesNotMatch(out.subject, /\bfixed\b/);
  } finally { await gh.close(); rmTemp(fx.d); }
});

// Stand-in lanes: phase A gives each finding a diff named after it; the publish records what it was given.
const lane = ({ tryFix, startFix } = {}) => {
  const published = [], tried = [];
  return { published, tried,
    tryFix: tryFix || (async (a) => { tried.push(a); return { state: 'ready', patch: `diff ${/\[medium\] (\S+)/.exec(a.request)[1]}\n`, log: [], tries: 1 }; }),
    startFix: startFix || (async (a) => { published.push(a); return { state: 'released', id: 'r1', version: 'v9.0.0', log: [{ turn: 1, head: 'publish: deploying v9.0.0' }] }; }) };
};

test('a failed check named deadline.test.mjs does not cancel an unrelated passing fix', async () => {
  const l = lane({ tryFix: async a => /f2/.test(a.request)
    ? { state: 'failed', why: 'Checks failed: deadline.test.mjs' } : { state: 'ready', patch: 'x\n' } });
  const out = await fixAll([finding('f1'), finding('f2')], {
    date: 'd', s: S(), deadline: 5000, now: () => 1000, count: { n: 0 }, work: '/w', ...l,
  });
  assert.equal(l.published.length, 1);
  assert.deepEqual(out.fixes.map(f => f.state), ['released', 'failed']);
});

for (const phase of ['try', 'combine']) {
  test(`a ${phase} timeout blocks publication even when the wall clock still shows 1 ms left`, async () => {
    const l = lane({ tryFix: async a => (phase === 'combine' ? a.patches : /f2/.test(a.request))
      ? CUT_OFF : { state: 'ready', patch: 'x\n' } });
    const out = await fixAll([finding('f1'), finding('f2')], {
      date: 'd', s: S(), deadline: 200, now: () => 199, count: { n: 0 }, work: '/w', ...l,
    });
    assert.equal(l.published.length, 0);
    assert.deepEqual(out.fixes.map(f => f.reason), ['deadline', 'deadline']);
  });
}

test('the deadline in phase A: a try still running then is cut off ("ran out of time"), nothing is published, and fixAll returns at the deadline', async () => {
  let slowEnded = false;
  const l = lane({ tryFix: async (a) => (/f1/.test(a.request) ? { state: 'ready', patch: 'x\n' } : (await wait(1500), slowEnded = true, { state: 'ready', patch: 'y\n' })) });
  const start = Date.now();
  const out = await fixAll([finding('f1'), finding('f2')], { date: 'd', s: S(), deadline: Date.now() + 200, now: Date.now, count: { n: 0 }, work: '/w', ...l });
  assert.ok(Date.now() - start < 1200, 'it did not wait for the slow try'); assert.equal(slowEnded, false);
  assert.deepEqual(out.fixes.map((f) => [f.state, f.reason]), [['failed', 'deadline'], ['failed', 'deadline']], 'the kept one has no time left to publish either');
  assert.equal(l.published.length, 0, 'nothing published, nothing half-published');
  assert.match(fixStatusWords(out.fixes[1]), /时间用完了.* · not fixed automatically: ran out of time/);
  await wait(1400);   // the cut-off try ends by itself (in its own checkout, discarded by the lane)
});

test('the deadline in phase B: a combine step that ends past it leaves every fix unpublished, each "ran out of time"; no publish starts', async () => {
  let clock = 1000;
  const deadline = 5000;
  const l = lane();
  const tryFix = async (a) => { if (a.patches) { clock = deadline + 1; return { state: 'ready', patch: 'z\n' }; } return l.tryFix(a); };
  const out = await fixAll([finding('f1'), finding('f2'), finding('f3')], { date: 'd', s: S(), deadline, now: () => clock, count: { n: 0 }, work: '/w', tryFix, startFix: l.startFix });
  assert.deepEqual(out.fixes.map((f) => [f.state, f.reason]), [['failed', 'deadline'], ['failed', 'deadline'], ['failed', 'deadline']]);
  assert.equal(l.published.length, 0, 'no publish once the deadline passed');
});

test('one publish per repo: the passing fixes go out in ONE startFix call, in finding order, with the combined request; the failed one is not in it', async () => {
  const l = lane();
  const tryFix = async (a) => (/f2/.test(a.request) && !a.patches ? { state: 'failed', why: 'Checks failed', text: 'Could not fix' } : l.tryFix(a));
  const out = await fixAll([finding('f1'), finding('f2'), finding('f3')], { date: 'd', s: S(), deadline: Date.now() + 60000, now: Date.now, count: { n: 0 }, work: '/w', tryFix, startFix: l.startFix });
  assert.equal(l.published.length, 1);
  const [p] = l.published;
  assert.equal(p.patches.length, 2); assert.match(p.request, /1\. web\/home\.css:1 \[medium\] f1/); assert.match(p.request, /2\. web\/home\.css:1 \[medium\] f3/);
  assert.deepEqual(p.patches, [{ diff: 'diff f1\n', base: '' }, { diff: 'diff f3\n', base: '' }], 'each kept finding\'s own diff, in finding order');
  assert.equal(p.retries, 0, 'the combined change is never re-made by a model'); assert.equal('ciRetries' in p, false, 'and never followed up after CI');
  assert.deepEqual(out.fixes.map((f) => [f.state, f.reason || f.version]), [['released', 'v9.0.0'], ['failed', 'checks'], ['released', 'v9.0.0']]);
  assert.deepEqual(out.log, [{ turn: 1, head: 'publish: deploying v9.0.0' }], 'the publish\'s attempts, once for the project');
  assert.equal(l.tried.filter((a) => a.patches).length, 1, 'one combine check: f3 on top of f1 (f1 passed alone)');
});

// Nightly review 2026-12-17 (round 1): every word in the briefing true, every step fail closed.
test('the technical "Fix:" line comes from the tally: "went out" only when something did', () => {
  const f = (state, o = {}) => ({ n: 1, where: 'w', state, text: 'x', ...o });
  assert.equal(fixRecord({ fixes: [f('failed'), f('failed')] }).fix, 'nothing was published: 2 handed to the dev session, 0 not started');
  assert.equal(fixRecord({ fixes: [f('handoff'), f('not-started')] }).fix, 'nothing was published: 1 handed to the dev session, 1 not started');
  assert.equal(fixRecord({ fixes: [f('released', { id: 'r' }), f('released', { id: 'r' }), f('failed')] }).fix,
    '2 went out as one change (2 released, 0 in CI, 0 merged with no release); 1 handed to the dev session, 0 not started');
  assert.equal(fixRecord({ fixes: [f('failed', { merged: true, id: 'm' }), f('failed', { merged: true, id: 'm' })] }).fix,
    '2 went out as one change (0 released, 0 in CI, 2 merged with no release); 0 handed to the dev session, 0 not started');
});

test('a combine step that could not start or gave nothing keeps its own reason, never "did not pass together"', async () => {
  const answers = { f2: { state: 'not-started', text: 'not started: the earlier nightly fix abc is still being published' }, f3: null,
    f4: { state: 'not-started', text: 'not started: no node owner' } };
  const l = lane();
  const tryFix = async (a) => (a.patches ? answers[/\[medium\] (f\d)\D*$/.exec(a.request)[1]] : l.tryFix(a));
  const out = await fixAll(['f1', 'f2', 'f3', 'f4'].map((x) => finding(x)), { date: 'd', s: S(), deadline: Date.now() + 60000, now: Date.now, count: { n: 0 }, work: '/w', tryFix, startFix: l.startFix });
  assert.deepEqual(out.fixes.map((x) => x.reason || x.state), ['released', 'busy', 'empty', 'error']);
  assert.deepEqual(l.published[0].patches, [{ diff: 'diff f1\n', base: '' }], 'only the kept one is published');
});

test('main moved since phase A (PATCH_STALE): nothing is put together or published, and each says main changed', async () => {
  const l = lane();
  const tryFix = async (a) => (a.patches ? { state: 'failed', why: '修复 1 … fix 1 no longer applies on today\'s main (PATCH_STALE): x' } : l.tryFix(a));
  const out = await fixAll(['f1', 'f2', 'f3'].map((x) => finding(x)), { date: 'd', s: S(), deadline: Date.now() + 60000, now: Date.now, count: { n: 0 }, work: '/w', tryFix, startFix: l.startFix });
  assert.equal(l.published.length, 0, 'fail closed: no publish');
  assert.deepEqual(out.fixes.map((x) => [x.state, x.reason]), [['failed', 'stale'], ['failed', 'stale'], ['failed', 'stale']]);
  assert.match(fixStatusWords(out.fixes[0]), /main 变了.* · not fixed automatically: main changed while tonight's fixes were made/);
  assert.match(fixRecord(out).fix, /^nothing was published/);
  // The same at the publish: said as "main changed", not as a refused combined change.
  const one = await fixAll([finding('f1')], { date: 'd', s: S(), deadline: Date.now() + 60000, now: Date.now, count: { n: 0 }, work: '/w', tryFix: l.tryFix,
    startFix: async () => ({ state: 'failed', why: 'fix 1 no longer applies on today\'s main (PATCH_STALE)' }) });
  assert.equal(one.fixes[0].reason, 'stale');
});

test('applyAgent tells a diff that no longer fits today\'s main (PATCH_STALE) from one that clashes with the fixes before it (PATCH_CONFLICT)', { skip: POSIX_ONLY }, async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-apply-')), repo = path.join(d, 'r'), tmp = path.join(d, 'diffs');
  try {
    const base = initRepo(repo, { 'a.txt': 'one\n', 'b.txt': 'two\n', 'c.txt': 'three\n' });
    const a1 = diffOf(repo, base, 'a.txt', 'A1\n'), a2 = diffOf(repo, base, 'a.txt', 'A2\n'), b = diffOf(repo, base, 'b.txt', 'B\n');
    await assert.rejects(applyAgent([a1, a2], tmp)({ cwd: repo }), (e) => e.code === PATCH_CONFLICT && /fix 2 changes a file a fix before it changed/.test(e.message));
    tgit(repo, 'checkout', '--', '.');
    fs.writeFileSync(path.join(repo, 'a.txt'), 'moved\n'); fs.writeFileSync(path.join(repo, 'c.txt'), 'elsewhere\n');
    tgit(repo, 'commit', '-qam', 'main moved'); tgit(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    await assert.rejects(applyAgent([b, a1], tmp)({ cwd: repo }), (e) => e.code === PATCH_STALE && /fix 2 no longer applies on today's main.*main changed a file it touches/.test(e.message));
    tgit(repo, 'checkout', '--', '.');
    await assert.rejects(applyAgent([{ ...b, base: '' }], tmp)({ cwd: repo }), (e) => e.code === PATCH_STALE && /base commit is unknown/.test(e.message), 'no base: fail closed');
    const ok = await applyAgent([b], tmp)({ cwd: repo });   // main moved, but not in b.txt: b applies where it was made
    assert.match(ok.reply, /- b\.txt/); assert.equal(fs.readFileSync(path.join(repo, 'b.txt'), 'utf8'), 'B\n');
    assert.equal(failedReason(`x (${PATCH_STALE})`), 'stale'); assert.equal(failedReason(`x (${PATCH_CONFLICT})`), 'conflict');
  } finally { rmTemp(d); }
});

// Nightly review 2026-12-17, round 2: git apply moves a hunk to another place with the same context. Two fixes of the
// same line in a file with that line twice: the second must never land on the OTHER copy, a line no finding named.
test('repeated context: a second fix of the same line is refused (PATCH_CONFLICT), never applied at an offset to the other copy', { skip: POSIX_ONLY }, async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-apply-')), repo = path.join(d, 'r'), tmp = path.join(d, 'diffs');
  try {
    const block = ['a', 'b', 'c', 'X = 1', 'd', 'e', 'f'], text = ['h1', 'h2', 'h3', 'h4', ...block, 'm1', 'm2', ...block, ''].join('\n');
    const base = initRepo(repo, { 'f.txt': text });
    assert.deepEqual(text.split('\n').flatMap((l, i) => (l === 'X = 1' ? [i + 1] : [])), [8, 17]);
    const at8 = (v) => text.split('\n').map((l, i) => (i === 7 ? `X = ${v}` : l)).join('\n');
    const p1 = diffOf(repo, base, 'f.txt', at8(2)), p2 = diffOf(repo, base, 'f.txt', at8(3));
    // The hazard is real in this git: plain apply puts p2 on line 17 (offset), the old put-together path.
    fs.writeFileSync(path.join(d, 'p1'), p1.diff); fs.writeFileSync(path.join(d, 'p2'), p2.diff);
    tgit(repo, 'apply', path.join(d, 'p1')); tgit(repo, 'apply', path.join(d, 'p2'));
    assert.equal(fs.readFileSync(path.join(repo, 'f.txt'), 'utf8').split('\n')[16], 'X = 3', 'git moved the hunk to the other copy');
    tgit(repo, 'checkout', '--', '.');
    await assert.rejects(applyAgent([p1, p2], tmp)({ cwd: repo }), (e) => e.code === PATCH_CONFLICT);
    tgit(repo, 'checkout', '--', '.');
    // Main changed the file since the fix was made (lines added above): refused, not applied at an offset.
    fs.writeFileSync(path.join(repo, 'f.txt'), `new top\n${text}`); tgit(repo, 'commit', '-qam', 'main moved'); tgit(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    await assert.rejects(applyAgent([p1], tmp)({ cwd: repo }), (e) => e.code === PATCH_STALE);
    assert.equal(fs.readFileSync(path.join(repo, 'f.txt'), 'utf8'), `new top\n${text}`, 'nothing changed');
  } finally { rmTemp(d); }
});

// Nightly review 2026-12-17, round 2: the owner's unrestricted chat may not edit any file a nightly fix is made from.
// web.mjs gives that chat ownerCodeDenies(ROOT, selfpubRoot(cfg)); every checkout and diff folder the fix uses sits under it.
test('the owner chat\'s served-code deny covers every path the nightly fix uses (its slots, the combine checkout, the diffs)', async () => {
  const cfg = { selfpub_root: '/data/superelf-src' };
  const denies = ownerCodeDenies('/data/superelf', selfpubRoot(cfg));
  const rule = denies.find((r) => r === `Edit(/${selfpubRoot(cfg)}/**)`);
  assert.ok(rule, 'the selfpub root is denied as a whole');
  // In rule form (forward slashes), whatever the OS: path.join gives backslashes on Windows, where a plain startsWith
  // against the rule never matched (nightly review 2026-12-18).
  const slashed = (p, sep = path.sep) => p.split(sep).join('/');
  assert.equal(slashed('\\data\\superelf-src\\w\\slot-1', '\\'), '/data/superelf-src/w/slot-1', 'CONTROL: a Windows path is compared in rule form');
  const covered = (p) => slashed(p).startsWith(`${rule.slice('Edit(/'.length, -'/**)'.length)}/`);
  const used = [];
  const l = lane();
  const tryFix = async (a) => { used.push(a.slot); if (a.diffs) used.push(a.diffs); return l.tryFix(a); };
  const startFix = async (a) => { used.push(a.diffs); return l.startFix(a); };
  await fixAll(['f1', 'f2', 'f3', 'f4'].map((x) => finding(x)), { date: 'd', s: S({ fix_parallel: 3 }), deadline: Date.now() + 60000, now: Date.now, count: { n: 0 }, work: fixWorkDir(cfg), tryFix, startFix });
  assert.ok(used.some((p) => p.endsWith('slot-3')) && used.some((p) => p.endsWith('combine')) && used.some((p) => p.endsWith('diffs')), used.join(' '));
  for (const p of used) assert.ok(covered(p), `${p} is under the deny`);
});

test('the deadline gate: a model turn still waiting in the agent queue at the deadline never starts; one before it runs', async () => {
  let clock = 0; const queue = [];
  const enqueue = (fn) => new Promise((res) => queue.push(() => Promise.resolve().then(fn).then(res)));   // a queue that is full: runs when told
  const gate = byDeadlineGate(enqueue, 100, () => clock);
  let ran = 0;
  const early = gate(async () => { ran++; return { ok: true, text: 'done' }; });
  const late = gate(async () => { ran++; return { ok: true, text: 'done' }; });
  await queue.shift()();   // dequeued before the deadline
  clock = 100;             // the deadline passes while the second still waits
  await queue.shift()();
  assert.deepEqual(await early, { ok: true, text: 'done' });
  assert.equal(await late, LATE_TURN); assert.equal(ran, 1, 'the late turn never started');
  assert.equal(failedReason(`未改动 superelf · superelf was not changed: ${LATE_TURN.text}`), 'deadline', 'the lane\'s answer reads "ran out of time"');
});
