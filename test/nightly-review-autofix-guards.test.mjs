// 夜间自动修复的护栏 · Guards on the nightly auto-fix from the GPT review 2026-11-29 (docs/adr/0046 amendment):
// no publish once the run deadline passed; a retry never cuts findings off the request; only the old flow's own
// untouched chat is trashed; a fix that went red in CI after the briefing ended is said as "needs you" next night.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { rmTemp } from './helpers-tmp.mjs';
import { startFakeGitHub } from './helpers-fake-github.mjs';
import { runCoreChange } from '../lib/selfpub/lane.mjs';
import { getChange, putChange, loadState, NIGHTLY_ORIGIN } from '../lib/selfpub/state.mjs';
import { forgetTries } from '../lib/selfpub/try.mjs';
import { runSelfpubFix, dropLeftoverFix, selfpubFixStatus } from '../lib/nightly-review/fix.mjs';
import { retryRequest, fixRequest, FIX_REQUEST_MAX, RETRY_REPLY_MAX } from '../lib/nightly-review/prompt.mjs';
import { renderEmail, H, DIVIDER } from '../lib/nightly-review/digest.mjs';
import { POSIX_ONLY, OWNER, okRender, setup, agentOf, deps, opts, fresh } from './helpers-nightly-autofix.mjs';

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
    const trashConvo = (u, cid, only) => { const ok = only({ id: cid, messages: owned(old.id) }); if (ok) trashed = cid; return ok; };
    const text = dropLeftoverFix({ sroot: fx.root, cfg: {}, owner: OWNER, trashConvo }, old.id);
    assert.match(text, /discarded$/, text); assert.equal(trashed, null, 'the owner\'s later messages keep the chat');
    assert.equal(getChange(fx.root, old.id).state, 'discarded');
    const old2 = await mk('untouched');
    const only2 = (u, cid, only) => only({ id: cid, messages: owned(old2.id).slice(0, 2) });
    assert.match(dropLeftoverFix({ sroot: fx.root, cfg: {}, owner: OWNER, trashConvo: only2 }, old2.id), /discarded and its chat removed/, 'control: the untouched chat goes');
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
