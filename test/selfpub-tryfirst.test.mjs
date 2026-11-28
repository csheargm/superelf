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
import { selfpubFixture, tgit } from './helpers-selfpub.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { startFakeGitHub, FAKE_TOKEN } from './helpers-fake-github.mjs';
import { runCoreChange } from '../lib/selfpub/lane.mjs';
import { handleSelfpubRoute, TRY_FIRST_TEXT, SERVER_ONLY_TEXT } from '../lib/selfpub/routes.mjs';
import { getChange, putChange } from '../lib/selfpub/state.mjs';
import { treeHash, touchesWeb } from '../lib/selfpub/checkout.mjs';
import { forgetTries, markTried, wasTried, MAX_TRIED } from '../lib/selfpub/try.mjs';
import { previewPreamble, TRY_CLOSE_MSG } from '../lib/selfpub/preview-page.mjs';
import { skipIf } from './helpers-skip.mjs';
const POSIX_ONLY = skipIf(process.platform === 'win32', 'posix-only', 'the core lane runs on Linux/macOS nodes (docs/adr/0044)');

const OWNER = { id: 'owner', role: 'owner' };
const agent = (rel, text) => async ({ cwd }) => { fs.mkdirSync(path.dirname(path.join(cwd, rel)), { recursive: true }); fs.writeFileSync(path.join(cwd, rel), text); return { reply: 'ok', toolCalls: [{ name: 'Edit', input: { file_path: path.join(cwd, rel) } }] }; };
const okRender = async () => ({ ok: true, shots: ['x.png'] });
const change = (fx, write) => runCoreChange({ user: OWNER, origin: { fromApp: false }, message: '改 superelf：x', convo: 'c1', root: fx.root, cloneUrl: fx.bare, runAgent: write, render: okRender, cfg: {} });

function routes(fx, gh) {
  const cfg = { selfpub_root: fx.root, github_publish_token: FAKE_TOKEN, github_api_url: gh.url, publish_repo: 'csheargm/superelf', publish_remote_url: fx.bare,
    publish_poll_ms: 5, publish_max_polls: 3, privacy_terms_root: fx.terms };
  return async (method, p, body = {}) => { let out; await handleSelfpubRoute({ method }, {}, p, { user: OWNER, cfg, root: fx.terms, readBody: async () => body, audit: () => {},
    send: (res, code, type, b) => { out = { code, body: JSON.parse(b) }; } }); return out; };
}
const seedBase = (fx, gh) => gh.st.commits.set(tgit(fx.bare, 'rev-parse', 'main').trim(), { tree: { sha: 'basetree' }, parents: [] });

beforeEach(() => forgetTries());

test('a web/ change: Publish refused until Try it opened this tree (bilingual, nothing recorded or sent); then it goes', { skip: POSIX_ONLY }, async () => {
  const fx = selfpubFixture(); const gh = await startFakeGitHub(); seedBase(fx, gh);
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
    const ok = await call('POST', `/api/selfpub/${r.id}/publish`, { hash: pv.hash });
    assert.equal(ok.code, 202, JSON.stringify(ok.body)); assert.equal(ok.body.status.state, 'checking');
    assert.equal(gh.st.pulls.length, 1, 'the PR path: opened only after Try it');
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('Try it at one tree does not cover another: an edit after it (re-verified) needs Try it again', { skip: POSIX_ONLY }, async () => {
  const fx = selfpubFixture(); const gh = await startFakeGitHub(); seedBase(fx, gh);
  try {
    const r = await change(fx, agent('web/home.css', 'body{color:#222}\n'));
    const call = routes(fx, gh);
    assert.equal((await call('POST', `/api/selfpub/${r.id}/try`)).code, 200);
    fs.writeFileSync(path.join(fx.root, 'repo', 'web', 'home.css'), 'body{color:#333}\n');
    putChange(fx.root, r.id, { verifiedHash: treeHash(path.join(fx.root, 'repo')) });   // as a follow-up turn's checks would
    const pv = (await call('POST', `/api/selfpub/${r.id}/preview`)).body.preview;
    assert.equal((await call('POST', `/api/selfpub/${r.id}/publish`, { hash: pv.hash })).body.code, 'TRY_FIRST', 'the tried tree was the old one');
    assert.equal((await call('POST', `/api/selfpub/${r.id}/try`)).code, 200);
    assert.equal((await call('POST', `/api/selfpub/${r.id}/publish`, { hash: pv.hash })).code, 202);
  } finally { await gh.close(); rmTemp(fx.d); }
});

test('a server-only change: Try it says it cannot preview; Publish goes without it', { skip: POSIX_ONLY }, async () => {
  const fx = selfpubFixture(); const gh = await startFakeGitHub(); seedBase(fx, gh);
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
