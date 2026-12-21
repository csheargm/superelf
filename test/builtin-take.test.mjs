// 换成最新内置版 · Use the latest built-in version (lib/builtin-take.mjs): when the ⋯ offers it, who may take it, and
// what taking it touches. Throwaway roots only (never a live node). The e2e is test/builtin-take-e2e.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rmTemp } from './helpers-tmp.mjs';
import { skipIf } from './helpers-skip.mjs';
import { builtinSource, builtinOffer, handleBuiltinTakeRoute, TAKE_REQUEST } from '../lib/builtin-take.mjs';
import { BUILTIN_DIR, BUILTIN_OWNER, MEMBER_TEMPLATE, sha256, updateInstalledApps } from '../lib/builtin-app-update.mjs';
import { undoAppEdit, appEditOf, VERSIONS_DIR, EDIT_PAGE_MAX_BYTES } from '../lib/app-edit.mjs';
import { APP_ORIGIN_HEADER } from '../lib/agent-origin.mjs';

const OWNER = { id: 'owner', role: 'owner' }, MEMBER = { id: 'kid', role: 'member' };
const page = (s) => `<!doctype html><html><body><h1>${s}</h1><script>let n=1;</script></body></html>`;
const NEW = page('built-in v2'), OLD = page('built-in v1'), EDITED = page('my own change');
const put = (f, body) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
const read = (f) => fs.readFileSync(f, 'utf8');

// A Docker-shaped node: the image's owner copy and member template, the owner's workspace with an EDITED notes app
// (its data beside it), and a member workspace with the same.
function node() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-take-'));
  put(path.join(root, BUILTIN_DIR, BUILTIN_OWNER, 'notes', 'index.html'), NEW);
  put(path.join(root, MEMBER_TEMPLATE, 'notes', 'index.html'), NEW);
  for (const w of ['workspace', 'workspace-kid']) {
    put(path.join(root, w, 'apps', 'notes', 'index.html'), EDITED);
    put(path.join(root, w, 'apps', 'notes', 'meta.json'), '{"title":"Notes","shared":true}\n');
    put(path.join(root, w, 'data', 'notes', 'nb', 'a.json'), '{"strokes":[1,2,3]}');
    put(path.join(root, w, 'apps', 'mine', 'index.html'), page('an app of my own'));   // no built-in counterpart
  }
  return root;
}
const KNOWN = { notes: [sha256(OLD), sha256(NEW)] };
const offer = (root, slug = 'notes', ws = 'workspace', role = 'owner', demo = false) =>
  !!builtinOffer({ src: builtinSource({ root, demo, role }), appsDir: path.join(root, ws, 'apps'), slug, known: KNOWN });

// The route as web.mjs calls it, with a recording send. → {status, body} or null when the route did not answer.
// have: the hash the POST names; by default the installed page's own (what the ⋯ item carries from the offer).
const pageHash = (root, ws, slug) => { try { return sha256(fs.readFileSync(path.join(root, ws, 'apps', slug, 'index.html'))); } catch { return ''; /* no page: the route refuses first */ } };
function call(root, { method = 'GET', slug = 'notes', user = OWNER, ws = 'workspace', headers = {}, demo = false, have = pageHash(root, ws, slug) } = {}) {
  const out = { status: 0, body: null }, audits = [];
  const res = {};
  const deps = { user, root, demo, have, appsDir: path.join(root, ws, 'apps'), wsDir: path.join(root, ws), audit: (k, v) => audits.push([k, v]),
    send: (_r, status, _t, body) => { out.status = status; out.body = JSON.parse(body); } };
  const hit = handleBuiltinTakeRoute({ method, headers }, res, `/api/apps/${slug}/builtin`, deps);
  return hit ? { ...out, audits } : null;
}

test('builtinSource: owner → the image\'s owner copies, member → the member template, demo → the template, a git node → none', () => {
  const root = node();
  try {
    assert.equal(builtinSource({ root, role: 'owner' }), path.join(root, BUILTIN_DIR, BUILTIN_OWNER));
    assert.equal(builtinSource({ root, role: 'member' }), path.join(root, MEMBER_TEMPLATE));
    assert.equal(builtinSource({ root, role: 'member', demo: true }), path.join(root, MEMBER_TEMPLATE));
    fs.renameSync(path.join(root, BUILTIN_DIR), path.join(root, 'gone'));
    assert.equal(builtinSource({ root, role: 'owner' }), null, 'no builtin-apps/: a git node, its apps follow git');
  } finally { rmTemp(root); }
});

test('the availability rule: only an edited page with a built-in counterpart, reached with no link', () => {
  const root = node();
  try {
    assert.equal(offer(root), true, 'an edited page (unknown hash) is offered');
    assert.equal(offer(root, 'notes', 'workspace-kid', 'member'), true, 'a member\'s edited copy too (member template)');
    assert.equal(offer(root, 'mine'), false, 'an app with no built-in counterpart');
    assert.equal(offer(root, 'nosuch'), false, 'an unknown app');
    put(path.join(root, 'workspace', 'apps', 'notes', 'index.html'), NEW);
    assert.equal(offer(root), false, 'already the current built-in page');
    put(path.join(root, 'workspace', 'apps', 'notes', 'index.html'), OLD);
    assert.equal(offer(root), false, 'a known old version: the next start updates it, nothing to offer');
    // Links: the page, the app folder, the apps folder.
    const app = path.join(root, 'workspace', 'apps', 'notes');
    fs.rmSync(path.join(app, 'index.html')); put(path.join(root, 'elsewhere.html'), EDITED); fs.symlinkSync(path.join(root, 'elsewhere.html'), path.join(app, 'index.html'));
    assert.equal(offer(root), false, 'a linked index.html');
    fs.renameSync(path.join(root, 'workspace-kid', 'apps', 'notes'), path.join(root, 'kidnotes'));
    fs.symlinkSync(path.join(root, 'kidnotes'), path.join(root, 'workspace-kid', 'apps', 'notes'));
    assert.equal(offer(root, 'notes', 'workspace-kid', 'member'), false, 'a linked app folder');
  } finally { rmTemp(root); }
});

test('route guards: wrong user, from an app, unknown app, bad slug, a link: refused and nothing written', () => {
  const root = node();
  const ownerPage = path.join(root, 'workspace', 'apps', 'notes', 'index.html');
  try {
    assert.equal(call(root, { method: 'POST', user: { id: 'g', role: 'guest' } }).status, 403, 'neither owner nor member');
    assert.equal(call(root, { method: 'POST', headers: { [APP_ORIGIN_HEADER]: 'notes' } }).body.code, 'edit_from_app', 'an app page cannot replace itself');
    assert.equal(call(root, { method: 'POST', slug: 'nosuch' }).status, 404);
    assert.equal(call(root, { method: 'POST', slug: '..%2F..%2Fetc' }).body.code, 'bad_slug', 'a path escape is a bad slug');
    assert.equal(call(root, { method: 'POST', slug: '%E0%A4%A' }).body.code, 'bad_slug', 'a malformed escape');
    assert.equal(call(root, { method: 'POST', slug: 'mine' }).body.code, 'not_offered', 'no built-in counterpart');
    // A member acts on their OWN workspace only: the owner's edited page stays.
    assert.equal(call(root, { method: 'POST', user: MEMBER, ws: 'workspace-kid' }).status, 200);
    assert.equal(read(ownerPage), EDITED, 'the member\'s take never reaches the owner\'s app');
    assert.equal(read(path.join(root, 'workspace-kid', 'apps', 'notes', 'index.html')), NEW);
    // The demo follows the edit feature: a guest (a member of their own workspace) takes the member template's page.
    put(path.join(root, 'workspace-kid', 'apps', 'notes', 'index.html'), EDITED);
    assert.deepEqual(call(root, { user: { id: 'guest1', role: 'member', demo: true }, ws: 'workspace-kid', demo: true }).body, { ok: true, offer: true, have: sha256(EDITED) });
    fs.renameSync(path.join(root, BUILTIN_DIR), path.join(root, 'gone'));
    assert.deepEqual(call(root).body, { ok: true, offer: false }, 'a git node (no builtin-apps/): never offered');
    assert.equal(call(root, { method: 'POST' }).body.code, 'not_offered');
    assert.equal(read(ownerPage), EDITED);
    assert.equal(call(root, { method: 'DELETE' }), null, 'other methods are not this route');
    assert.equal(handleBuiltinTakeRoute({ method: 'GET', headers: {} }, {}, '/api/apps/notes/undo', {}), false, 'other paths are not this route');
  } finally { rmTemp(root); }
});

test('take: the page becomes the built-in one, data and meta untouched, Undo brings the edited page back, then no offer', () => {
  const root = node();
  const ws = path.join(root, 'workspace'), app = path.join(ws, 'apps', 'notes'), data = path.join(ws, 'data', 'notes', 'nb', 'a.json');
  try {
    assert.deepEqual(call(root).body, { ok: true, offer: true, have: sha256(EDITED) });
    const r = call(root, { method: 'POST' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.ok, true);
    assert.equal(read(path.join(app, 'index.html')), NEW, 'the built-in page');
    assert.equal(read(path.join(app, 'meta.json')), '{"title":"Notes","shared":true}\n', 'meta.json byte-identical');
    assert.equal(read(data), '{"strokes":[1,2,3]}', 'data untouched');
    assert.deepEqual(r.audits, [['app-builtin-take', { who: 'owner', app: 'notes', applied: true }]]);
    assert.deepEqual(call(root).body, { ok: true, offer: false }, 'now the current page: no offer');
    const hist = fs.readdirSync(path.join(ws, VERSIONS_DIR, 'notes')).filter((n) => !n.startsWith('.'));
    assert.ok(hist.some((n) => n.endsWith('-edit')), 'an undo copy was kept');
    assert.equal(call(root, { method: 'POST' }).body.code, 'not_offered', 'a second tap does nothing');
    // 撤销 · Undo, as the ⋯ does it.
    const u = undoAppEdit(appEditOf({ user: OWNER, body: { edit: 'notes', message: 'undo' }, headers: {}, appsDir: path.join(ws, 'apps'), members: true }), { wsDir: ws });
    assert.equal(u.line.undone, true);
    assert.equal(read(path.join(app, 'index.html')), EDITED, 'Undo restores the edited page');
    assert.equal(read(data), '{"strokes":[1,2,3]}', 'data still untouched');
    assert.deepEqual(call(root).body, { ok: true, offer: true, have: sha256(EDITED) }, 'edited again: offered again');
  } finally { rmTemp(root); }
});

test('after a take, a later release updates the page automatically again (its hash is a known version)', () => {
  const root = node();
  try {
    assert.equal(call(root, { method: 'POST' }).status, 200);
    const NEWER = page('built-in v3');
    put(path.join(root, BUILTIN_DIR, BUILTIN_OWNER, 'notes', 'index.html'), NEWER);
    // The start-up step's own call (updateBuiltinApps → updateInstalledApps), with this release's known list as the generator writes it.
    const res = updateInstalledApps(path.join(root, BUILTIN_DIR, BUILTIN_OWNER), path.join(root, 'workspace', 'apps'), { notes: [sha256(OLD), sha256(NEW), sha256(NEWER)] });
    assert.deepEqual(res.updated, ['notes'], 'the taken page is a known version, so it is updated');
    assert.equal(read(path.join(root, 'workspace', 'apps', 'notes', 'index.html')), NEWER, 'updated by the start-up step');
  } finally { rmTemp(root); }
});

// Review B1: the built-in page is the trusted release, so a problem it has BY ITSELF never refuses the take. (The repo's
// real pages: test/builtin-take-real-pages.test.mjs.) What the take would break beyond the page still rolls it back.
test('a problem the built-in page has by itself never refuses the take', () => {
  const root = node();
  try {
    const BAD = '<!doctype html><style>p{font-size:9px}</style><script>let = ;</script>';
    put(path.join(root, BUILTIN_DIR, BUILTIN_OWNER, 'notes', 'index.html'), BAD);
    const r = call(root, { method: 'POST' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(read(path.join(root, 'workspace', 'apps', 'notes', 'index.html')), BAD);
  } finally { rmTemp(root); }
});

test('a take whose write fails is rolled back: the edited page stays, no undo copy, the error is reported (R5)', { skip: skipIf(process.platform === 'win32' || process.getuid?.() === 0, 'posix-only', 'needs a POSIX read-only folder the (non-root) user cannot write') }, () => {
  const root = node();
  const app = path.join(root, 'workspace', 'apps', 'notes'), ws = path.join(root, 'workspace');
  try {
    fs.chmodSync(app, 0o555);   // the page cannot be written in place (writeFileAtomic writes beside it)
    assert.throws(() => call(root, { method: 'POST' }), /EACCES|EPERM/, 'not a refusal: the server reports it');
    fs.chmodSync(app, 0o755);
    assert.equal(read(path.join(app, 'index.html')), EDITED, 'the edited page stays');
    assert.equal(read(path.join(ws, 'data', 'notes', 'nb', 'a.json')), '{"strokes":[1,2,3]}', 'data untouched');
    const hist = path.join(ws, VERSIONS_DIR, 'notes');
    assert.deepEqual(fs.existsSync(hist) ? fs.readdirSync(hist).filter((n) => !n.startsWith('.')) : [], [], 'no undo step that undoes nothing');
    assert.equal(call(root, { method: 'POST' }).status, 200, 'not left busy: the next take runs');
  } finally { try { fs.chmodSync(app, 0o755); } catch { /* already writable */ } rmTemp(root); }
});

test('a stale confirm (the page changed since the offer) is refused 409 and replaces nothing (review N3)', () => {
  const root = node();
  const f = path.join(root, 'workspace', 'apps', 'notes', 'index.html');
  try {
    const offered = call(root).body.have;
    const NEWER_EDIT = page('a newer edit of mine');
    put(f, NEWER_EDIT);   // an edit (or another device's take) after the menu opened
    for (const have of [offered, '', null]) {
      const r = call(root, { method: 'POST', have });
      assert.equal(r.status, 409, String(have));
      assert.equal(r.body.code, 'stale');
    }
    assert.equal(read(f), NEWER_EDIT, 'the newer page stays');
    assert.equal(call(root, { method: 'POST', have: sha256(NEWER_EDIT) }).status, 200, 'a confirm for the page as it is goes through');
  } finally { rmTemp(root); }
});

test('TAKE_REQUEST is the bilingual house style (中文 · English)', () => {
  assert.match(TAKE_REQUEST, /^[^·]*[\u4e00-\u9fff][^·]* · [A-Za-z][^·]*$/);
});

// Nightly 2026-12-21: the take forgave EVERY problem of the built-in page, 'empty' and 'too large' included, so a broken
// image replaced a working app with a blank or unusable page. Such a page is not a built-in version: never offered,
// never written.
for (const [what, body] of [['empty', ''], ['blank (whitespace only)', ' \n\t'], ['over the page size cap', '<!doctype html><p>' + 'x'.repeat(EDIT_PAGE_MAX_BYTES) + '</p>']]) {
  test(`a built-in page that is ${what} is not offered, and a take of it is refused with nothing written`, () => {
    const root = node(), mine = path.join(root, 'workspace', 'apps', 'notes', 'index.html');
    try {
      assert.equal(offer(root), true, 'CONTROL (R14): the good built-in page is offered');
      put(path.join(root, BUILTIN_DIR, BUILTIN_OWNER, 'notes', 'index.html'), body);
      assert.equal(offer(root), false);
      assert.deepEqual(call(root).body, { ok: true, offer: false });
      const r = call(root, { method: 'POST' });
      assert.equal(r.status, 409, JSON.stringify(r.body)); assert.equal(r.body.code, 'not_offered');
      assert.equal(read(mine), EDITED, 'the user\'s working page stays');
      assert.equal(fs.existsSync(path.join(root, 'workspace', VERSIONS_DIR)), false, 'no undo copy was made');
    } finally { rmTemp(root); }
  });
}
