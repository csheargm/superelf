// 夜间审查自动修复 · The nightly fix runs in the background and publishes itself (docs/adr/0046 amendment 2026-11-29,
// owner: "the nightly review should run in the background … and directly and automatically fix them"). The real
// core lane (lib/selfpub) over a throwaway checkout, a local bare remote and a FAKE GitHub; the agent is a stand-in.
// Proves: retry with the failure fed back, the job's own publish with its server-side flag, the CI follow-up, the
// discard when every try fails (no blocked lane), an owner's open change left alone, and the Try-first gate both ways.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { selfpubFixture, tgit, advanceMain } from './helpers-selfpub.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { startFakeGitHub, FAKE_TOKEN } from './helpers-fake-github.mjs';
import { coreChatTurn } from '../lib/selfpub/chat.mjs';
import { runCoreChange } from '../lib/selfpub/lane.mjs';
import { handleSelfpubRoute, publishGate, selfpubOptions } from '../lib/selfpub/routes.mjs';
import { getChange, putChange, loadState, NIGHTLY_ORIGIN } from '../lib/selfpub/state.mjs';
import { forgetTries } from '../lib/selfpub/try.mjs';
import { acquireLock } from '../lib/selfpub/lock.mjs';
import { runSelfpubFix, publishNightly, dropLeftoverFix, selfpubFixStatus } from '../lib/nightly-review/fix.mjs';
import { nightlySetting } from '../lib/nightly-review/config.mjs';
import { skipIf } from './helpers-skip.mjs';
const POSIX_ONLY = skipIf(process.platform === 'win32', 'posix-only', 'the core lane runs on Linux/macOS nodes (docs/adr/0044)');

const OWNER = { id: 'owner', role: 'owner' };
const NOTES = 'web/notes.md';   // a web/ file (Try it applies) that needs no browser render: ready on any test box
// The trusted test fails when web/notes.md says BOOM: "checks failed" without any agent-written code running.
const GUARD = "import { test } from 'node:test';\nimport fs from 'node:fs';\ntest('ok', () => { for (const f of ['web/home.css', 'web/notes.md']) if (fs.existsSync(f) && fs.readFileSync(f, 'utf8').includes('BOOM')) throw new Error('boom in ' + f); });\n";
const okRender = async () => ({ ok: true, shots: ['x.png'] });

function setup() {
  const fx = selfpubFixture({ web: true });   // the real web/: today's shell (web/shell-parts.json), not an old-shell copy
  advanceMain(fx, { 'test/public-privacy.test.mjs': GUARD });
  return fx;
}
// The agent: what it writes per turn (BOOM = a failing check). Every message it got is kept.
function agentOf(texts) {
  const seen = [];
  const runAgent = async ({ cwd, message }) => {
    seen.push(message);
    fs.writeFileSync(path.join(cwd, NOTES), texts[Math.min(seen.length, texts.length) - 1]);
    return { reply: `I changed ${NOTES}.`, toolCalls: [{ name: 'Edit', input: { file_path: path.join(cwd, NOTES) } }] };
  };
  return { seen, runAgent };
}
const cfgOf = (fx, gh) => ({ selfpub_root: fx.root, github_publish_token: FAKE_TOKEN, github_api_url: gh.url, publish_repo: 'csheargm/superelf', publish_remote_url: fx.bare,
  publish_poll_ms: 5, publish_max_polls: 3, publish_terms_root: fx.terms });
const seedBase = (fx, gh) => gh.st.commits.set(tgit(fx.bare, 'rev-parse', 'main').trim(), { tree: { sha: 'basetree' }, parents: [] });

function deps(fx, gh, runAgent, extra = {}) {
  const cfg = cfgOf(fx, gh), audits = [], published = [];
  return { audits, published, d: { sroot: fx.root, cfg, audit: (ev, a) => audits.push({ ev, ...a }),
    runTurn: (request) => { seedBase(fx, gh); return coreChatTurn({ user: OWNER, origin: { fromApp: false }, demo: false, request, convoId: '', startedBy: NIGHTLY_ORIGIN, cfg, runAgent, render: okRender, cloneUrl: fx.bare, line: () => {} }); },
    publish: (id) => { published.push({ id, startedBy: getChange(fx.root, id).startedBy }); return publishNightly({ sroot: fx.root, options: selfpubOptions(cfg, fx.terms), ownerId: OWNER.id }, id); },
    ...extra } };
}
const opts = (o = {}) => ({ request: 'Nightly review fixes 2026-11-29. Fix web/notes.md.', retries: 2, ciRetries: 1, waitMs: 20000, deadline: Date.now() + 120000, ...o });

beforeEach(() => forgetTries());

test('checks failed → redone with the failure fed back → the job publishes it itself, flagged; never a chat', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); const gh = await startFakeGitHub({ onMerge: (pr) => fx.doMerge(pr) });
  try {
    const { seen, runAgent } = agentOf(['BOOM\n', 'fine notes\n']);
    const { d, published, audits } = deps(fx, gh, runAgent);
    const out = await runSelfpubFix(opts(), d);
    assert.equal(out.state, 'released', JSON.stringify(out)); assert.equal(out.version, 'v5.1.0');
    assert.equal(seen.length, 2, 'one redo');
    assert.match(seen[1], /attempt 2\. The server's checks on this change failed/);
    assert.match(seen[1], /未通过检查 · Checks failed/, 'the failure report is fed back');
    assert.deepEqual(published.map((p) => p.startedBy), [NIGHTLY_ORIGIN], 'published once, with the job flag');
    const c = getChange(fx.root, out.id);
    assert.equal(c.startedBy, NIGHTLY_ORIGIN); assert.equal(c.convo, '', 'no conversation holds it');
    assert.equal(c.state, 'released'); assert.equal(c.publish.state, 'deploying');
    assert.equal(gh.st.pulls.length, 1); assert.equal(gh.st.pulls[0].merged, true);
    assert.ok(Object.values(loadState(fx.root).changes).some((x) => x.state === 'superseded' && x.by === out.id), 'the failed first try was superseded by the redo');
    assert.ok(audits.some((a) => a.ev === 'self-publish' && a.who === NIGHTLY_ORIGIN && a.state === 'deploying'));
    assert.deepEqual(out.log.map((l) => l.head.slice(0, 12)), ['未通过检查 · Checks f'.slice(0, 12), '可以发布 · Ready to publish'.slice(0, 12), 'publish: dep']);
    assert.equal(selfpubFixStatus(fx.root, out.id, 'v5.1.0+0 · b').text, 'Live v5.1.0');
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('every try fails → discarded (the lane is free for the next change), the briefing says why; retries come from settings', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); const gh = await startFakeGitHub();
  try {
    const { seen, runAgent } = agentOf(['BOOM\n']);
    const { d, published } = deps(fx, gh, runAgent);
    const out = await runSelfpubFix(opts({ retries: 1 }), d);
    assert.equal(out.state, 'failed'); assert.equal(out.id, null);
    assert.equal(seen.length, 2, 'fix_retries 1 = two tries'); assert.equal(out.tries, 2);
    assert.match(out.text, /^Could not fix after 2 tries: 未通过检查 · Checks failed.*The change was discarded\./);
    assert.equal(published.length, 0, 'a change that failed its checks is never published');
    assert.ok(Object.values(loadState(fx.root).changes).every((c) => ['discarded', 'superseded'].includes(c.state)));
    const own = await runCoreChange({ user: OWNER, origin: { fromApp: false }, message: '改 superelf：x', convo: 'c1', root: fx.root, cloneUrl: fx.bare, runAgent: agentOf(['ok\n']).runAgent, render: okRender, cfg: {} });
    assert.equal(own.ready, true, 'the owner\'s next change starts fresh (nothing left open)');
    assert.equal(getChange(fx.root, own.id).startedBy, undefined);
    const s = (v) => nightlySetting({ nightly_review: { enabled: true, fix_retries: v } }, {});
    assert.equal(s(0).fix_retries, 0); assert.equal(nightlySetting({}, {}).fix_retries, 2, 'default 2'); assert.equal(nightlySetting({}, {}).ci_retries, 1);
    for (const bad of [-1, 1.5, 99, '2']) assert.throws(() => s(bad), /fix_retries/, String(bad));
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('red CI → one automatic follow-up, the PR replaced; green the second time → released', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); const gh = await startFakeGitHub({ onMerge: (pr) => fx.doMerge(pr) });
  gh.st.checks = 'failure';
  try {
    const { seen, runAgent } = agentOf(['notes v1\n', 'notes v2\n']);
    const { d, published } = deps(fx, gh, runAgent);
    const turn = d.runTurn;
    d.runTurn = (m) => { if (seen.length === 1) gh.st.checks = 'success'; return turn(m); };   // CI goes green for the follow-up
    const out = await runSelfpubFix(opts(), d);
    assert.equal(out.state, 'released', JSON.stringify(out.log));
    assert.match(seen[1], /GitHub CI was red/);
    assert.equal(published.length, 2); assert.ok(published.every((p) => p.startedBy === NIGHTLY_ORIGIN));
    assert.equal(gh.st.pulls.length, 2); assert.equal(gh.st.pulls[0].closed, true, 'the red PR was replaced');
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('red CI with no follow-up left → failed, discarded, the PR kept open for reference', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); const gh = await startFakeGitHub();
  gh.st.checks = 'failure';
  try {
    const { d } = deps(fx, gh, agentOf(['notes\n']).runAgent);
    const out = await runSelfpubFix(opts({ ciRetries: 0 }), d);
    assert.equal(out.state, 'failed');
    assert.match(out.text, /publish CI_RED/); assert.match(out.text, /The last PR stays open for reference: https:\/\/github\.com\/csheargm\/superelf\/pull\/1/);
    assert.ok(Object.values(loadState(fx.root).changes).every((c) => c.state === 'discarded'));
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('the owner\'s own open change: the job does not start, never builds on it, never publishes it', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); const gh = await startFakeGitHub();
  try {
    const own = await runCoreChange({ user: OWNER, origin: { fromApp: false }, message: '改 superelf：mine', convo: 'c1', root: fx.root, cloneUrl: fx.bare, runAgent: agentOf(['mine\n']).runAgent, render: okRender, cfg: {} });
    const { seen, runAgent } = agentOf(['nightly\n']);
    const { d, published } = deps(fx, gh, runAgent);
    const out = await runSelfpubFix(opts(), d);
    assert.equal(out.state, 'not-started'); assert.match(out.text, new RegExp(`your own superelf change ${own.id} is still open`));
    assert.equal(seen.length, 0); assert.equal(published.length, 0);
    assert.equal(getChange(fx.root, own.id).state, 'ready'); assert.equal(getChange(fx.root, own.id).startedBy, undefined);
    await assert.rejects(runCoreChange({ user: OWNER, origin: { fromApp: false }, message: 'nightly', convo: '', startedBy: NIGHTLY_ORIGIN, root: fx.root, cloneUrl: fx.bare, runAgent, render: okRender, cfg: {} }),
      (e) => e.code === 'CHANGE_OPEN', 'the lane never builds a job turn on an owner change');
    assert.equal(getChange(fx.root, own.id).state, 'ready', 'left as it is');
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('Try it first, both ways: an owner change gets TRY_FIRST (a body cannot set the flag); the job\'s flagged change passes the gate', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); const gh = await startFakeGitHub(); seedBase(fx, gh);
  try {
    const own = await runCoreChange({ user: OWNER, origin: { fromApp: false }, message: '改 superelf：mine', convo: 'c1', root: fx.root, cloneUrl: fx.bare, runAgent: agentOf(['mine\n']).runAgent, render: okRender, cfg: {} });
    const cfg = cfgOf(fx, gh);
    const call = async (p, body) => { let out; await handleSelfpubRoute({ method: 'POST' }, {}, p, { user: OWNER, cfg, root: fx.terms, readBody: async () => body, audit: () => {},
      send: (res, code, type, b) => { out = { code, body: JSON.parse(b) }; } }); return out; };
    const pv = (await call(`/api/selfpub/${own.id}/preview`, {})).body.preview;
    const r = await call(`/api/selfpub/${own.id}/publish`, { hash: pv.hash, startedBy: NIGHTLY_ORIGIN });
    assert.equal(r.code, 409); assert.equal(r.body.code, 'TRY_FIRST');
    assert.equal(getChange(fx.root, own.id).startedBy, undefined, 'a request body never reaches the record');
    assert.equal(gh.st.requests.length, 0);
    const gate = publishGate(fx.root, OWNER.id);
    assert.throws(() => gate(getChange(fx.root, own.id)), (e) => e.code === 'TRY_FIRST', 'control: unflagged = Try it first');
    putChange(fx.root, own.id, { startedBy: NIGHTLY_ORIGIN });   // as only lib/nightly-review/fix.mjs does
    assert.doesNotThrow(() => gate(getChange(fx.root, own.id)));
    putChange(fx.root, own.id, { startedBy: 'nightly' });
    assert.throws(() => gate(getChange(fx.root, own.id)), (e) => e.code === 'TRY_FIRST', 'only the exact job origin');
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('a leftover fix of an earlier night: discarded, and only the chat that holds it goes to the trash', { skip: POSIX_ONLY }, async () => {
  const fx = setup();
  try {
    const old = await runCoreChange({ user: OWNER, origin: { fromApp: false }, message: 'Nightly review fixes 2026-11-28', convo: 'oldconvo', root: fx.root, cloneUrl: fx.bare, runAgent: agentOf(['BOOM\n']).runAgent, render: okRender, cfg: {} });
    assert.equal(getChange(fx.root, old.id).state, 'unverified');
    const asked = [];
    const trashConvo = (u, id, only) => { asked.push(id); return only({ id, messages: [{ role: 'me' }, { role: 'md', selfpub: { id: old.id } }] }); };
    assert.equal(selfpubFixStatus(fx.root, old.id, 'v5.0.0').pending, true);
    const text = dropLeftoverFix({ sroot: fx.root, cfg: {}, owner: OWNER, trashConvo }, old.id);
    assert.match(text, /discarded and its chat removed/);
    assert.deepEqual(asked, ['oldconvo'], 'found through the change record, never by title');
    assert.equal(getChange(fx.root, old.id).state, 'discarded');
    assert.equal(dropLeftoverFix({ sroot: fx.root, cfg: {}, owner: OWNER, trashConvo }, old.id), null, 'final: nothing more to do');
    const other = await runCoreChange({ user: OWNER, origin: { fromApp: false }, message: 'x', convo: 'c2', root: fx.root, cloneUrl: fx.bare, runAgent: agentOf(['BOOM\n']).runAgent, render: okRender, cfg: {} });
    const notMine = (u, id, only) => only({ id, messages: [{ role: 'md', selfpub: { id: 'zzzz9999' } }] });
    assert.match(dropLeftoverFix({ sroot: fx.root, cfg: {}, owner: OWNER, trashConvo: notMine }, other.id), /discarded$/, 'a chat that does not hold the change stays');
  } finally { rmTemp(fx.d); }
});

const fresh = (fx, message = '改 superelf：x', extra = {}) => runCoreChange({ user: OWNER, origin: { fromApp: false }, message, convo: 'c1', root: fx.root, cloneUrl: fx.bare, runAgent: agentOf(['ok\n']).runAgent, render: okRender, cfg: {}, ...extra });

test('a retry that makes no change (its agent failed) → the earlier try is still discarded; nothing leaks into the owner\'s next change', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); const gh = await startFakeGitHub();
  try {
    const first = agentOf(['BOOM\n']); let n = 0;
    const runAgent = (a) => (++n === 1 ? first.runAgent(a) : Promise.reject(Object.assign(new Error('timeout'), { code: 'AGENT_FAILED' })));
    const out = await runSelfpubFix(opts({ retries: 1 }), deps(fx, gh, runAgent).d);
    assert.equal(out.state, 'failed'); assert.equal(n, 2);
    assert.equal(out.discarded, true, JSON.stringify(out)); assert.match(out.text, /The change was discarded\./);
    assert.ok(Object.values(loadState(fx.root).changes).every((c) => ['discarded', 'superseded'].includes(c.state)), 'nothing left pending');
    const own = await fresh(fx);
    assert.equal(own.ready, true);
    assert.doesNotMatch(getChange(fx.root, own.id).request, /Nightly review/, 'the owner\'s change starts fresh, not on the failed nightly edits');
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('the owner asks for a change between the job\'s tries: refused while the job holds its change; neither builds on the other', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); const gh = await startFakeGitHub({ onMerge: (pr) => fx.doMerge(pr) });
  try {
    const { seen, runAgent } = agentOf(['BOOM\n', 'fine notes\n']);
    const { d } = deps(fx, gh, runAgent);
    const turn = d.runTurn; let ownErr = null;
    d.runTurn = async (m) => { if (seen.length === 1) await fresh(fx, '改 superelf：mine').catch((e) => { ownErr = e; }); return turn(m); };
    const out = await runSelfpubFix(opts(), d);
    assert.equal(ownErr && ownErr.code, 'CHANGE_OPEN', 'the owner is told to wait');
    assert.match(ownErr.message, /nightly review/i);
    assert.equal(out.state, 'released', JSON.stringify(out));
    const all = Object.values(loadState(fx.root).changes);
    assert.ok(all.every((c) => c.startedBy === NIGHTLY_ORIGIN && c.convo === ''), 'no owner record was made or touched');
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('a fix cut off mid-CI by a restart: set aside (its PR left open), the lane free; a publish still running is waited for', { skip: POSIX_ONLY }, async () => {
  const fx = setup(); const gh = await startFakeGitHub({ onMerge: (pr) => fx.doMerge(pr) });
  const PR = 'https://github.com/csheargm/superelf/pull/9';
  const stale = async (msg) => {
    const c = await fresh(fx, msg, { convo: '', startedBy: NIGHTLY_ORIGIN });
    putChange(fx.root, c.id, { state: 'publishing', publish: { state: 'checking', step: 'checks', pr: PR, at: 1 } });   // as startSelf left it when the node restarted
    return c.id;
  };
  try {
    const old = await stale('Nightly review fixes 2026-11-27');
    const { seen, runAgent } = agentOf(['fine notes\n']);
    const { d } = deps(fx, gh, runAgent);
    const release = acquireLock(fx.root, {});   // startSelf holds the lane lock until the merge ends: still in flight
    let out;
    try {
      out = await runSelfpubFix(opts(), d);
      assert.equal(dropLeftoverFix({ sroot: fx.root, cfg: {}, owner: OWNER }, old), null, 'in flight: nothing done');
    } finally { release(); }
    assert.equal(out.state, 'not-started'); assert.equal(out.busy, true); assert.match(out.text, /still being published/); assert.equal(seen.length, 0);
    assert.equal(getChange(fx.root, old).state, 'publishing');
    assert.equal(selfpubFixStatus(fx.root, old, 'v5.0.0').stuck, true);
    assert.match(dropLeftoverFix({ sroot: fx.root, cfg: {}, owner: OWNER }, old), /cut off by a node restart.*pull\/9/);
    assert.equal(getChange(fx.root, old).state, 'discarded'); assert.equal(getChange(fx.root, old).publish.code, 'INTERRUPTED');
    const old2 = await stale('Nightly review fixes 2026-11-28');   // no previous-fix record of it: the job's own start sets it aside
    const out2 = await runSelfpubFix(opts(), d);
    assert.equal(out2.state, 'released', JSON.stringify(out2));
    assert.equal(getChange(fx.root, old2).state, 'discarded');
  } finally { await gh.close(); rmTemp(fx.d); }
});
