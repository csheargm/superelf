// 换成最新内置版 · Use the latest built-in version, over the REPO'S OWN built-in pages (review B1, 2026-12-20).
// The built-in page is the trusted release: a take must never be refused for a problem that page itself has. 14 of 21
// owner pages (the Bible among them) trip 'text under 12px' by themselves, so a user whose own edit had fixed that was
// answered 422 checks_failed on every take. Table-driven over the folders, so a new built-in app is covered by itself.
// Throwaway roots only (never a live node).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rmTemp } from './helpers-tmp.mjs';
import { handleBuiltinTakeRoute } from '../lib/builtin-take.mjs';
import { BUILTIN_DIR, BUILTIN_OWNER, MEMBER_TEMPLATE } from '../lib/builtin-app-update.mjs';
import { editChecks } from '../lib/app-edit.mjs';
import { fixSmallText } from './helpers-builtin-take.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// Where each repo folder sits in a Docker image, and whose apps follow it (lib/builtin-take.mjs builtinSource).
const SOURCES = [
  { repo: path.join(REPO, 'workspace', 'apps'), image: path.join(BUILTIN_DIR, BUILTIN_OWNER), user: { id: 'owner', role: 'owner' }, ws: 'workspace' },
  { repo: path.join(REPO, MEMBER_TEMPLATE), image: MEMBER_TEMPLATE, user: { id: 'kid', role: 'member' }, ws: 'workspace-kid' },
];
// A user's edit with no page-check problem at all (asserted below, so the case stays honest).
const CLEAN = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
  + '<title>Mine</title><style>body{font-size:17px}</style></head><body><h1>My own change</h1><script>let n=1;</script></body></html>';
const DATA = '{"strokes":[1,2,3]}';
const slugsOf = (dir) => fs.readdirSync(dir, { withFileTypes: true })
  .filter((e) => e.isDirectory() && fs.existsSync(path.join(dir, e.name, 'index.html'))).map((e) => e.name).sort();
const put = (f, body) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };

// A Docker-shaped throwaway node with the real built-in page of slug, the user's edited copy and the app's REAL meta.json
// from the repo (R14: never a hand-written one; ownBar and the rest come as the user has them). → {root, app, data, meta}
function nodeWith(src, slug, edited) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-take-real-'));
  fs.mkdirSync(path.join(root, BUILTIN_DIR), { recursive: true });   // an image node (a git node offers nothing)
  put(path.join(root, src.image, slug, 'index.html'), fs.readFileSync(path.join(src.repo, slug, 'index.html')));
  const app = path.join(root, src.ws, 'apps', slug), data = path.join(root, src.ws, 'data', slug, 'a.json');
  put(path.join(app, 'index.html'), edited);
  const meta = fs.readFileSync(path.join(src.repo, slug, 'meta.json'));
  put(path.join(app, 'meta.json'), meta);
  put(data, DATA);
  return { root, app, data, meta };
}
function take(src, root) {
  const out = {};
  const deps = { user: src.user, root, demo: false, appsDir: path.join(root, src.ws, 'apps'), wsDir: path.join(root, src.ws), audit: () => {},
    send: (_r, status, _t, body) => { out.status = status; out.body = JSON.parse(body); } };
  // The ⋯ item's own way: GET the offer, then POST naming the hash it gave.
  const hit = (method, slug) => handleBuiltinTakeRoute({ method, headers: {} }, {}, `/api/apps/${slug}/builtin`, deps);
  return (slug) => { hit('GET', slug); assert.equal(out.body.offer, true, 'offered'); deps.have = out.body.have; hit('POST', slug); return out; };
}

test('the clean edited page really has no page-check problem (precondition)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-take-clean-'));
  try { put(path.join(dir, 'index.html'), CLEAN); assert.deepEqual(editChecks(dir, path.join(dir, 'no-data')), []); }
  finally { rmTemp(dir); }
});

for (const src of SOURCES) {
  const slugs = slugsOf(src.repo);
  test(`${path.relative(REPO, src.repo)}: has built-in pages to test`, () => assert.ok(slugs.length > 0));
  for (const slug of slugs) {
    test(`${path.relative(REPO, src.repo)}/${slug}: a clean edited copy takes the real built-in page`, () => {
      const { root, app, data, meta } = nodeWith(src, slug, CLEAN);
      try {
        const r = take(src, root)(slug);
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.ok(fs.readFileSync(path.join(app, 'index.html')).equals(fs.readFileSync(path.join(src.repo, slug, 'index.html'))), 'the built-in page, byte for byte');
        assert.equal(fs.readFileSync(data, 'utf8'), DATA, 'data untouched');
        assert.ok(fs.readFileSync(path.join(app, 'meta.json')).equals(meta), 'meta.json untouched');
      } finally { rmTemp(root); }
    });
  }
}

// The review's own case: the user's Bible edit fixed the page's small text; the built-in Bible still has it.
test('Bible: an edit that fixed the built-in page\'s small text still takes the built-in page', () => {
  const src = SOURCES[0], builtin = fs.readFileSync(path.join(src.repo, 'bible', 'index.html'), 'utf8');
  const fixed = fixSmallText(builtin);
  const small = (dir) => editChecks(dir, path.join(dir, 'no-data')).filter((p) => /text under 12px/.test(p));
  const { root, app, data } = nodeWith(src, 'bible', fixed);
  const bdir = path.join(root, src.image, 'bible');
  try {
    assert.equal(small(bdir).length, 1, 'the built-in Bible page has text under 12px');
    assert.equal(small(app).length, 0, 'the user\'s edit fixed it');
    const r = take(src, root)('bible');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(fs.readFileSync(path.join(app, 'index.html'), 'utf8'), builtin);
    assert.equal(fs.readFileSync(data, 'utf8'), DATA);
  } finally { rmTemp(root); }
});
