// 先试用，再发布 · Try first, then Publish (docs/adr/0049 §5, owner 2026-11-28: "there shouldn't be a Publish
// button at all in the first place. It should be Try it first"). The server half of it, on the real routes over
// a throwaway checkout and a FAKE GitHub: Publish of a change with a web/ side is refused (bilingual, nothing
// recorded, nothing sent) until Try it opened THIS verified tree; a tree changed after Try it needs Try it again;
// a server-only change cannot be tried (said plainly) and publishes without it. The browser half is
// test/selfpub-try-e2e.test.mjs and test/selfpub-chat-e2e.test.mjs.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { selfpubFixture, tgit, advanceMain } from './helpers-selfpub.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { startFakeGitHub, FAKE_TOKEN } from './helpers-fake-github.mjs';
import { runCoreChange } from '../lib/selfpub/lane.mjs';
import { handleSelfpubRoute, TRY_FIRST_TEXT, SERVER_ONLY_TEXT, OLD_SHELL_TEXT } from '../lib/selfpub/routes.mjs';
import { getChange, putChange } from '../lib/selfpub/state.mjs';
import { treeHash, touchesWeb } from '../lib/selfpub/checkout.mjs';
import { forgetTries, markTried, wasTried, handleTryPage, MAX_TRIED } from '../lib/selfpub/try.mjs';
import { previewPreamble, TRY_CLOSE_MSG } from '../lib/selfpub/preview-page.mjs';
import { skipIf } from './helpers-skip.mjs';
const POSIX_ONLY = skipIf(process.platform === 'win32', 'posix-only', 'the core lane runs on Linux/macOS nodes (docs/adr/0044)');

const OWNER = { id: 'owner', role: 'owner' };
const agent = (rel, text) => async ({ cwd }) => { fs.mkdirSync(path.dirname(path.join(cwd, rel)), { recursive: true }); fs.writeFileSync(path.join(cwd, rel), text); return { reply: 'ok', toolCalls: [{ name: 'Edit', input: { file_path: path.join(cwd, rel) } }] }; };
const okRender = async () => ({ ok: true, shots: ['x.png'] });
const change = (fx, write) => runCoreChange({ user: OWNER, origin: { fromApp: false }, message: '改 superelf：x', convo: 'c1', root: fx.root, cloneUrl: fx.bare, runAgent: write, render: okRender, cfg: {} });

function routes(fx, gh, { readBody } = {}) {
  const cfg = { selfpub_root: fx.root, github_publish_token: FAKE_TOKEN, github_api_url: gh.url, publish_repo: 'csheargm/superelf', publish_remote_url: fx.bare,
    publish_poll_ms: 5, publish_max_polls: 3, privacy_terms_root: fx.terms };
  return async (method, p, body = {}) => { let out; await handleSelfpubRoute({ method }, {}, p, { user: OWNER, cfg, root: fx.terms, readBody: readBody || (async () => body), audit: () => {}, render: okRender,
    send: (res, code, type, b) => { out = { code, body: JSON.parse(b) }; } }); return out; };
}
// The owner's browser loads the preview's page (what the iframe asks for): only that counts as tried.
function load(url) {
  let code; handleTryPage({ method: 'GET', headers: { host: '127.0.0.1:9' }, resume() {} }, {}, `${url}page/`, { alive: () => OWNER, send: (res, c) => { code = c; } });
  return code;
}
const fixture = () => selfpubFixture({ web: true });   // the real web/: its shell builds (the page loads) and it has web/shell-parts.json (not an old-shell copy)
const seedBase = (fx, gh) => gh.st.commits.set(tgit(fx.bare, 'rev-parse', 'main').trim(), { tree: { sha: 'basetree' }, parents: [] });

beforeEach(() => forgetTries());

test('a web/ change: Publish refused until Try it opened this tree (bilingual, nothing recorded or sent); then it goes', { skip: POSIX_ONLY }, async () => {
  const fx = fixture(); const gh = await startFakeGitHub(); seedBase(fx, gh);
  try {
    const r = await change(fx, agent('web/home.css', 'body{color:#222}\n'));
    assert.equal(r.ready, true, r.headline);
    const call = routes(fx, gh);
    const pv = (await call('POST', `/api/selfpub/${r.id}/preview`)).body.preview;
    assert.equal(pv.web, true); assert.equal(pv.serverOnly, undefined);
    const refused = await call('POST', `/api/selfpub/${r.id}/publish`, { hash: pv.hash });
    assert.equal(refused.code, 409); assert.equal(refused.body.code, 'TRY_FIRST'); assert.equal(refused.body.error, TRY_FIRST_TEXT);
    assert.match(TRY_FIRST_TEXT, /先试用.* · Try this change first/, '中文 · English');
    assert.equal(gh.st.requests.length, 0, 'nothing reached GitHub'); assert.equal(getChange(fx.root, r.id).publish, undefined, 'and no status was recorded');
    const t = await call('POST', `/api/selfpub/${r.id}/try`);
    assert.equal(t.code, 200); assert.equal(t.body.closeMsg, TRY_CLOSE_MSG, 'the shell learns what the page posts on Escape');
    assert.equal((await call('POST', `/api/selfpub/${r.id}/publish`, { hash: pv.hash })).body.code, 'TRY_FIRST', 'a link issued is not a page seen (GPT review)');
    assert.equal(load(t.body.url), 200, 'the preview page reaches the owner\'s browser');
    const ok = await call('POST', `/api/selfpub/${r.id}/publish`, { hash: pv.hash });
    assert.equal(ok.code, 202, JSON.stringify(ok.body)); assert.equal(ok.body.status.state, 'checking');
    assert.equal(gh.st.pulls.length, 1, 'the PR path: opened only after Try it');
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('Try it at one tree does not cover another: an edit after it (re-verified) needs Try it again', { skip: POSIX_ONLY }, async () => {
  const fx = fixture(); const gh = await startFakeGitHub(); seedBase(fx, gh);
  try {
    const r = await change(fx, agent('web/home.css', 'body{color:#222}\n'));
    const call = routes(fx, gh);
    assert.equal(load((await call('POST', `/api/selfpub/${r.id}/try`)).body.url), 200);
    fs.writeFileSync(path.join(fx.root, 'repo', 'web', 'home.css'), 'body{color:#333}\n');
    putChange(fx.root, r.id, { verifiedHash: treeHash(path.join(fx.root, 'repo')) });   // as a follow-up turn's checks would
    const pv = (await call('POST', `/api/selfpub/${r.id}/preview`)).body.preview;
    assert.equal((await call('POST', `/api/selfpub/${r.id}/publish`, { hash: pv.hash })).body.code, 'TRY_FIRST', 'the tried tree was the old one');
    assert.equal(load((await call('POST', `/api/selfpub/${r.id}/try`)).body.url), 200);
    assert.equal((await call('POST', `/api/selfpub/${r.id}/publish`, { hash: pv.hash })).code, 202);
  } finally { await gh.close(); rmTemp(fx.d); }
});

// R13 + GPT review 2026-11-28: the check ran on the record read when the request arrived; an Update that finished
// while the body was read put the change on a new base (a new verifiedHash, the same file bytes, so the preview's hash
// still matched) and that never-tried tree was published. Now checked on the record read under the lane lock.
test('an Update that finishes while Publish reads its body: the new tree was never tried, so it is refused', { skip: POSIX_ONLY }, async () => {
  const fx = fixture(); const gh = await startFakeGitHub(); seedBase(fx, gh);
  try {
    const r = await change(fx, agent('web/home.css', 'body{color:#222}\n'));
    const plain = routes(fx, gh);
    const pv = (await plain('POST', `/api/selfpub/${r.id}/preview`)).body.preview;
    assert.equal(load((await plain('POST', `/api/selfpub/${r.id}/try`)).body.url), 200);
    const before = getChange(fx.root, r.id).verifiedHash;
    const slow = routes(fx, gh, { readBody: async () => {
      advanceMain(fx, { 'lib/other.mjs': 'export const x = 1;\n' });   // main moves on a file the change does not touch
      const u = await plain('POST', `/api/selfpub/${r.id}/update`);
      assert.equal(u.body.updated, true, JSON.stringify(u.body));
      return { hash: pv.hash };
    } });
    const out = await slow('POST', `/api/selfpub/${r.id}/publish`);
    assert.notEqual(getChange(fx.root, r.id).verifiedHash, before, 'CONTROL: the Update gave the change a new tree');
    assert.equal(out.code, 409, JSON.stringify(out.body)); assert.equal(out.body.code, 'TRY_FIRST');
    assert.equal(gh.st.pulls.length, 0, 'nothing was opened'); assert.equal(getChange(fx.root, r.id).publish, undefined, 'nothing recorded');
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('a change built on the old shell: the server refuses Try it and Publish (not only the UI)', { skip: POSIX_ONLY }, async () => {
  const fx = selfpubFixture(); const gh = await startFakeGitHub(); seedBase(fx, gh);   // no web/shell-parts.json: an old-shell base
  try {
    const r = await change(fx, agent('web/home.css', 'body{color:#222}\n'));
    const call = routes(fx, gh);
    const pv = (await call('POST', `/api/selfpub/${r.id}/preview`)).body.preview;
    assert.equal(pv.stale.oldShell, true, 'CONTROL: the sheet calls it an old-shell change');
    const t = await call('POST', `/api/selfpub/${r.id}/try`);
    assert.equal(t.code, 409); assert.equal(t.body.code, 'OLD_SHELL'); assert.equal(t.body.error, OLD_SHELL_TEXT); assert.equal(t.body.url, undefined, 'no preview link');
    markTried({ sroot: fx.root, id: r.id, who: OWNER.id, hash: getChange(fx.root, r.id).verifiedHash });   // even with a Try on record
    const p = await call('POST', `/api/selfpub/${r.id}/publish`, { hash: pv.hash });
    assert.equal(p.code, 409); assert.equal(p.body.code, 'OLD_SHELL');
    assert.equal(gh.st.requests.length, 0); assert.equal(getChange(fx.root, r.id).publish, undefined);
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('the checkout on another branch: Publish says so, not "try it first"', { skip: POSIX_ONLY }, async () => {
  const fx = fixture(); const gh = await startFakeGitHub(); seedBase(fx, gh);
  try {
    const r = await change(fx, agent('web/home.css', 'body{color:#222}\n'));
    const call = routes(fx, gh);
    const pv = (await call('POST', `/api/selfpub/${r.id}/preview`)).body.preview;
    tgit(path.join(fx.root, 'repo'), 'checkout', '-q', '-b', 'someone-else');
    const p = await call('POST', `/api/selfpub/${r.id}/publish`, { hash: pv.hash });
    assert.equal(p.body.code, 'SNAPSHOT_CHANGED', JSON.stringify(p.body));
    assert.equal(getChange(fx.root, r.id).publish, undefined);
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('a server-only change: Try it says it cannot preview; Publish goes without it', { skip: POSIX_ONLY }, async () => {
  const fx = fixture(); const gh = await startFakeGitHub(); seedBase(fx, gh);
  try {
    const r = await change(fx, agent('notes.md', 'a note\n'));
    assert.equal(r.ready, true, r.headline);
    assert.equal(touchesWeb(path.join(fx.root, 'repo')), false);
    const call = routes(fx, gh);
    const pv = (await call('POST', `/api/selfpub/${r.id}/preview`)).body.preview;
    assert.equal(pv.web, false); assert.equal(pv.serverOnly, SERVER_ONLY_TEXT);
    assert.equal(SERVER_ONLY_TEXT, '这个改动只有服务器部分，无法预览 · server-only change, can\'t preview');
    const t = await call('POST', `/api/selfpub/${r.id}/try`);
    assert.equal(t.code, 409); assert.equal(t.body.code, 'SERVER_ONLY'); assert.equal(t.body.error, SERVER_ONLY_TEXT);
    assert.equal((await call('POST', `/api/selfpub/${r.id}/publish`, { hash: pv.hash })).code, 202);
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('tried: per change, per owner, per hash; bounded', () => {
  markTried({ sroot: '/s', id: 'a', who: 'owner', hash: 'h1' });
  assert.ok(wasTried({ sroot: '/s', id: 'a', who: 'owner', hash: 'h1' }));
  assert.ok(!wasTried({ sroot: '/s', id: 'a', who: 'owner', hash: 'h2' }), 'another tree');
  assert.ok(!wasTried({ sroot: '/s', id: 'a', who: 'other', hash: 'h1' }), 'another owner');
  assert.ok(!wasTried({ sroot: '/s', id: 'b', who: 'owner', hash: 'h1' }), 'another change');
  assert.ok(!wasTried({ sroot: '/s', id: 'a', who: 'owner', hash: '' }), 'no hash is never tried');
  for (let i = 0; i < MAX_TRIED; i++) markTried({ sroot: '/s', id: `x${i}`, who: 'owner', hash: 'h' });
  assert.ok(!wasTried({ sroot: '/s', id: 'a', who: 'owner', hash: 'h1' }), 'the oldest goes past the cap');
});

test('the preview page asks the shell to close on Escape (the overlay never sees a key pressed inside the frame)', () => {
  const pre = previewPreamble('/selfpub-try/x');
  assert.ok(pre.includes(`top.postMessage({type:${JSON.stringify(TRY_CLOSE_MSG)}},'*')`));
  assert.match(pre, /e\.key==='Escape'&&!e\.defaultPrevented&&!document\.querySelector\('dialog\[open\]'\)/, 'an open dialog in the page closes first');
});
