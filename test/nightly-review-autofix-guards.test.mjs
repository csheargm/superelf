// 夜间自动修复的护栏 · Guards on the nightly auto-fix from the GPT review 2026-11-29 (docs/adr/0046 amendment):
// no publish once the run deadline passed; a retry never cuts findings off the request; only the old flow's own
// untouched chat is trashed; a fix that went red in CI after the briefing ended is said as "needs you" next night.
// Round 2: an old-flow fix built on the owner's edits is never discarded; a finding the request had no room for is
// never called fixed; a merged-but-unreleased fix needs you once; a CI follow-up that changes nothing is not re-sent.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { rmTemp } from './helpers-tmp.mjs';
import { startFakeGitHub } from './helpers-fake-github.mjs';
import { runCoreChange } from '../lib/selfpub/lane.mjs';
import { getChange, putChange, loadState, NIGHTLY_ORIGIN } from '../lib/selfpub/state.mjs';
import { forgetTries } from '../lib/selfpub/try.mjs';
import { runSelfpubFix, dropLeftoverFix, selfpubFixStatus } from '../lib/nightly-review/fix.mjs';
import { retryRequest, fixRequest, fixPlan, FIX_REQUEST_MAX, RETRY_REPLY_MAX } from '../lib/nightly-review/prompt.mjs';
import { renderEmail, H, DIVIDER } from '../lib/nightly-review/digest.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { POSIX_ONLY, OWNER, NOTES, okRender, setup, agentOf, deps, opts, fresh } from './helpers-nightly-autofix.mjs';

const OLD_TITLE = '夜间审查修复 2026-11-28 · Nightly review fixes';   // the old flow's title (lib/nightly-review/fix.mjs before 2026-11-29)
beforeEach(() => forgetTries());

test('a turn that comes back ready after the run deadline is never published: discarded, said why', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); const gh = await startFakeGitHub({ onMerge: (pr) => fx.doMerge(pr) });
  try {
    let t = 1000;
    const { d, published } = deps(fx, gh, agentOf(['fine notes\n']).runAgent, { now: () => t });
    const turn = d.runTurn;
    d.runTurn = async (m) => { const r = await turn(m); t = 5000; return r; };   // the turn ran past the deadline (queue + agent)
    const out = await runSelfpubFix(opts({ deadline: 2000 }), d);
    assert.equal(out.state, 'failed', JSON.stringify(out));
    assert.equal(published.length, 0, 'nothing opened on GitHub after the deadline');
    assert.equal(gh.st.pulls.length, 0);
    assert.match(out.text, /deadline/); assert.equal(out.discarded, true);
    assert.ok(Object.values(loadState(fx.root).changes).every((c) => c.state === 'discarded'));
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('a retry keeps every finding of the request; only the fed-back failure report is cut', () => {
  const findings = Array.from({ length: 30 }, (_, i) => ({ file: `lib/f${i}.mjs`, line: i + 1, severity: 'high', claim: `claim ${i} ${'x'.repeat(60)}`, reason: 'seen' }));
  const request = fixRequest(findings, '2026-11-29');
  const out = retryRequest(request, 'R'.repeat(5000), { attempt: 2 });
  assert.ok(out.length <= FIX_REQUEST_MAX, String(out.length));
  assert.ok(out.endsWith(request), 'the whole request, findings and all, is at the end');
  assert.ok(out.includes('R'.repeat(50)), 'some of the report is still fed back');
  assert.ok(!out.includes('R'.repeat(RETRY_REPLY_MAX + 1)));
  const full = 'F'.repeat(FIX_REQUEST_MAX);
  assert.ok(retryRequest(full, 'boom', { attempt: 3 }).endsWith(full), 'a full-size request is kept whole too');
  const short = retryRequest('Fix a.', 'boom', { attempt: 2, ci: true });
  assert.match(short, /GitHub CI was red/); assert.match(short, /boom/); assert.ok(short.endsWith('Fix a.'));
});

test('cleanup trashes only the old flow\'s untouched two-message chat, never one the owner went on in', { skip: POSIX_ONLY }, async () => {
  const fx = setup();
  try {
    const mk = (convo) => runCoreChange({ user: OWNER, origin: { fromApp: false }, message: 'Nightly review fixes 2026-11-28', convo, root: fx.root, cloneUrl: fx.bare, runAgent: agentOf(['BOOM\n']).runAgent, render: okRender, cfg: {} });
    const old = await mk('reused');
    let trashed = null;
    const owned = (id) => [{ role: 'me', text: 'Nightly review fixes' }, { role: 'md', selfpub: { id } }, { role: 'me', text: 'my own question' }, { role: 'md', text: 'answer' }];
    const trashConvo = (u, cid, only) => { const ok = only({ id: cid, title: OLD_TITLE, messages: owned(old.id) }); if (ok) trashed = cid; return ok; };
    const text = dropLeftoverFix({ sroot: fx.root, cfg: {}, owner: OWNER, trashConvo }, old.id);
    assert.match(text, /discarded$/, text); assert.equal(trashed, null, 'the owner\'s later messages keep the chat');
    assert.equal(getChange(fx.root, old.id).state, 'discarded');
    const old2 = await mk('untouched');
    const only2 = (u, cid, only) => only({ id: cid, title: OLD_TITLE, messages: owned(old2.id).slice(0, 2) });
    assert.match(dropLeftoverFix({ sroot: fx.root, cfg: {}, owner: OWNER, trashConvo: only2 }, old2.id), /discarded and its chat removed/, 'control: the untouched chat goes');
    const old3 = await mk('renamed');
    const renamed = (u, cid, only) => only({ id: cid, title: 'keep: the 11-28 fix', messages: owned(old3.id).slice(0, 2) });
    assert.match(dropLeftoverFix({ sroot: fx.root, cfg: {}, owner: OWNER, trashConvo: renamed }, old3.id), /discarded$/, 'a chat the owner renamed stays');
  } finally { rmTemp(fx.d); }
});

test('red CI after the briefing ended: next night the leftover is discarded AND said as "needs you" with its PR', { skip: POSIX_ONLY }, async () => {
  const fx = setup();
  try {
    const c = await fresh(fx, 'Nightly review fixes 2026-11-28', { convo: '', startedBy: NIGHTLY_ORIGIN });
    const PR = 'https://github.com/csheargm/superelf/pull/7';
    putChange(fx.root, c.id, { state: 'ready', publish: { state: 'failed', step: 'checks', code: 'CI_RED', error: 'CI is red', pr: PR, at: 1 } });   // as finishSelf leaves it
    const st = selfpubFixStatus(fx.root, c.id, 'v5.0.0');
    assert.equal(st.pending, true); assert.equal(st.publishFailed, true);
    const text = dropLeftoverFix({ sroot: fx.root, cfg: {}, owner: OWNER }, c.id);
    assert.match(text, /CI_RED/); assert.match(text, /pull\/7/);
    const out = renderEmail([{ name: 'superelf', status: 'skipped', commits: [], prevFix: text, prevFixFailed: true }], { date: '2026-11-29' });
    const top = out.body.split(DIVIDER)[0];
    assert.match(top, new RegExp(H.needs)); assert.match(top, /earlier automatic fix for superelf failed/);
    assert.match(out.subject, /1 needs you/);
    const ok = renderEmail([{ name: 'superelf', status: 'skipped', commits: [], prevFix: 'Live v5.1.0', prevFixLive: true }], { date: '2026-11-29' });
    assert.doesNotMatch(ok.body.split(DIVIDER)[0], new RegExp(H.needs), 'control: a live earlier fix needs nothing');
  } finally { rmTemp(fx.d); }
});

test('an old-flow fix that was built on the owner\'s own open change is left, never discarded with their edits', { skip: POSIX_ONLY }, async () => {
  const fx = setup();
  try {
    const own = await fresh(fx, '改 superelf：mine');
    const legacy = await runCoreChange({ user: OWNER, origin: { fromApp: false }, message: 'Nightly review fixes 2026-11-28', convo: 'nightly', root: fx.root, cloneUrl: fx.bare, runAgent: agentOf(['nightly\n']).runAgent, render: okRender, cfg: {} });
    assert.equal(getChange(fx.root, own.id).by, legacy.id, 'the old flow continued the owner change');
    let trashed = false;
    const text = dropLeftoverFix({ sroot: fx.root, cfg: {}, owner: OWNER, trashConvo: () => { trashed = true; return true; } }, legacy.id);
    assert.match(text, /left as it is/); assert.match(text, /your own earlier edits/);
    assert.equal(getChange(fx.root, legacy.id).state, 'ready', 'the owner\'s edits are kept'); assert.equal(trashed, false);
  } finally { rmTemp(fx.d); }
});

test('the fix request holds whole findings only; one it had no room for is never called fixed', () => {
  const big = (i, severity) => ({ file: `lib/f${i}.mjs`, line: 1, severity, claim: `claim ${i} ${'y'.repeat(380)}`, reason: 'z'.repeat(290) });
  const findings = [...Array.from({ length: 6 }, (_, i) => big(i, 'medium')), big(6, 'high')];
  const plan = fixPlan(findings, '2026-11-29');
  assert.ok(plan.count >= 1 && plan.count < findings.length, String(plan.count));
  assert.ok(plan.request.length <= FIX_REQUEST_MAX);
  assert.ok(plan.request.includes(`claim ${plan.count - 1} `) && !plan.request.includes(`claim ${plan.count} `), 'whole items, none cut mid-way');
  assert.equal(fixRequest(findings, '2026-11-29'), plan.request);
  const confirmed = findings.map((f) => ({ ...f, reason: 'seen' }));
  const out = renderEmail([{ name: 'superelf', status: 'reviewed', base: 'a'.repeat(40), tip: 'b'.repeat(40), commits: ['x'], cut: [], note: '', confirmed, rejected: [], unverified: [],
    fix: 'Fixed: merged and released v5.41.0', fixState: 'released', fixVersion: 'v5.41.0', fixCount: plan.count }], { date: '2026-11-29' });
  const top = out.body.split(DIVIDER)[0];
  assert.match(top, new RegExp(H.needs), 'the left-out serious finding needs you');
  assert.match(top, /claim 6 y+ → not fixed yet/); assert.match(top, /claim 0 y+ → fixed and released/);
});

test('merged but no release cut, after the briefing: said once as "needs you", then final', { skip: POSIX_ONLY }, async () => {
  const fx = setup();
  try {
    const c = await fresh(fx, 'Nightly review fixes 2026-11-28', { convo: '', startedBy: NIGHTLY_ORIGIN });
    putChange(fx.root, c.id, { state: 'merged', publish: { state: 'failed', step: 'release', code: 'NO_RELEASE', error: 'Merged, but no new release was cut', pr: 'https://github.com/csheargm/superelf/pull/8', at: 1 } });
    const st = selfpubFixStatus(fx.root, c.id, 'v5.0.0');
    assert.equal(st.final, true); assert.equal(st.publishFailed, true);
    assert.match(st.text, /NO_RELEASE/); assert.match(st.text, /pull\/8/);
  } finally { rmTemp(fx.d); }
});

test('a CI follow-up that changes nothing is not sent to CI again: failed, said why', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); const gh = await startFakeGitHub();
  gh.st.checks = 'failure';
  try {
    const { d, published } = deps(fx, gh, agentOf(['same notes\n']).runAgent);
    const out = await runSelfpubFix(opts({ ciRetries: 1 }), d);
    assert.equal(out.state, 'failed', JSON.stringify(out));
    assert.equal(published.length, 1, 'the identical tree is not published twice');
    assert.match(out.text, /changed nothing/); assert.equal(out.discarded, true);
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('a fix that edits an existing test or CI is never published unattended: discarded, said why', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); const gh = await startFakeGitHub({ onMerge: (pr) => fx.doMerge(pr) });
  try {
    const runAgent = async ({ cwd }) => {   // fixes the notes AND loosens the test that guards them
      fs.writeFileSync(path.join(cwd, NOTES), 'fine notes\n');
      fs.writeFileSync(path.join(cwd, 'test/public-privacy.test.mjs'), "import { test } from 'node:test';\ntest('ok', () => {});\n");
      return { reply: `I changed ${NOTES} and test/public-privacy.test.mjs.`, toolCalls: [{ name: 'Edit', input: { file_path: path.join(cwd, NOTES) } }, { name: 'Edit', input: { file_path: path.join(cwd, 'test/public-privacy.test.mjs') } }] };
    };
    const { d, published } = deps(fx, gh, runAgent);
    const out = await runSelfpubFix(opts({ retries: 0 }), d);
    assert.equal(out.state, 'failed', JSON.stringify(out));
    assert.equal(published.length, 0); assert.equal(gh.st.pulls.length, 0);
    assert.match(out.text, /weakens the checks that approve it \(test\/public-privacy\.test\.mjs: \d+ existing test lines? (was|were) changed or removed\)/); assert.equal(out.discarded, true);
    const ok = await runSelfpubFix(opts(), deps(fx, gh, agentOf(['fine notes\n']).runAgent).d);
    assert.equal(ok.state, 'released', 'control: a fix that adds no test edit is published');
  } finally { await gh.close(); rmTemp(fx.d); }
});
