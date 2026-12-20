// Smart Notebook follows the repo on the OWNER's node · 智能笔记本：主人节点随版本更新 (owner 2026-12-20).
// The app was made on the private node and published (PR 12) to workspace.example/apps only, so the owner's own copy
// was never in the owner update set (builtin-apps/workspace-apps = the repo's workspace/apps) and kept the first page:
// no From PDF (v5.84.0), no curl page turn (v5.85.0). Now the repo carries it in workspace/apps too, like Tasks and
// Sunday Study. Pinned here, on a throwaway root shaped like a Docker node (never the live node):
//   1. both repo copies are the same page (an edit to one alone would leave the owner or the members behind);
//   2. every page the app ever had in git, the owner's published original first, is a known version;
//   3. start-up replaces each such old page with the current one; notebooks.json and nb/*.json stay byte-identical;
//   4. a page changed by one byte (an edit through Change this app) is left alone and reported in the audit log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { updateBuiltinApps, sha256, VERSIONS_FILE, BUILTIN_DIR, BUILTIN_OWNER } from '../lib/builtin-app-update.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, waitFor } from './helpers-web.mjs';
import { skipIf } from './helpers-skip.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SLUG = 'smart-notebook';
const PAGE = (root) => path.join(root, SLUG, 'index.html');
const OWN = path.join(REPO, 'workspace', 'apps'), TPL = path.join(REPO, 'workspace.example', 'apps');
const git = (...a) => execFileSync('git', a, { cwd: REPO, maxBuffer: 1 << 28 });
// The pages the owner's node can hold, by the commit that carries each (read in git: `git log --all` on the app path).
const PAGES = Object.freeze({
  '9872732a': 'PR 12 as published from the node: the owner\'s original',
  '6b20bf14': 'PR 12 branch head (merged), shipped in v5.83.0 and v5.83.1',
  '5541013d': 'v5.84.0 (From PDF)',
  '44ffd93e': 'v5.85.0 (curl page turn)',
  '573bcde6': 'v5.85.1',
});
const atRev = (rev) => git('show', `${rev}:workspace.example/apps/${SLUG}/index.html`);
const hasGitHistory = (() => { try { atRev('9872732a'); return true; } catch { return false; } })();
const known = () => JSON.parse(fs.readFileSync(VERSIONS_FILE, 'utf8'));
const put = (f, body) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
const isCurrent = (buf) => { const s = buf.toString('utf8'); return s.includes('<!--PA_PDF-->') && /curl:true/.test(s); };

// A notebook with ink, as the app saves it (the shape test/smart-notebook-curl-e2e.test.mjs seeds).
function seedData(ws) {
  const d = path.join(ws, 'data', SLUG), now = 1766200000000;
  const files = {
    'notebooks.json': JSON.stringify({ notebooks: [{ id: 'nbA', title: 'Biology', course: 'BIO 101', color: 0, template: 'college', created: now, updated: now, opened: now, pages: 1, preview: '' }] }),
    'nb/nbA.json': JSON.stringify({ v: 2, id: 'nbA', created: now, updated: now, template: 'college',
      pages: [{ id: 'nbAp0', created: now, updated: now, strokes: [{ id: 's1', t: 'pen', c: '#111111', w: 0.004, p: [[0.1, 0.1, 0.5], [0.3, 0.12, 0.5]] }], pageHtml: '<div>cell</div>', images: [] }] }),
  };
  for (const [rel, body] of Object.entries(files)) put(path.join(d, rel), body);
  // After the update: is each file byte-identical to what was seeded, and is nb/ still just the one notebook?
  return () => ({ files: Object.fromEntries(Object.entries(files).map(([rel, body]) => [rel, fs.readFileSync(path.join(d, rel), 'utf8') === body])),
    list: fs.readdirSync(path.join(d, 'nb')).sort() });
}
// The image's owner copies, as ops/demo/Dockerfile lays them out (builtin-apps/workspace-apps = the repo's workspace/apps).
const putImage = (root) => put(PAGE(path.join(root, BUILTIN_DIR, BUILTIN_OWNER)), fs.readFileSync(PAGE(OWN)));

test('the owner copy and the member template carry the same Smart Notebook (page and meta)', () => {
  assert.deepEqual(fs.readFileSync(PAGE(OWN)), fs.readFileSync(PAGE(TPL)), 'workspace/apps and workspace.example/apps pages are byte-identical');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(OWN, SLUG, 'meta.json'), 'utf8')), JSON.parse(fs.readFileSync(path.join(TPL, SLUG, 'meta.json'), 'utf8')));
  assert.ok(isCurrent(fs.readFileSync(PAGE(OWN))), 'the current page has From PDF and the curl turn');
});

test('every Smart Notebook page in git history (all branches) is a known version', { skip: skipIf(!hasGitHistory, 'no-git-history', 'needs git history') }, () => {
  const k = known()[SLUG] || [];
  for (const [rev, what] of Object.entries(PAGES)) assert.ok(k.includes(sha256(atRev(rev))), `${what} (${rev}) is missing from lib/builtin-app-versions.json`);
  const blobs = new Set();
  for (const c of git('log', '--all', '--format=%H', '--', `workspace.example/apps/${SLUG}/index.html`, `workspace/apps/${SLUG}/index.html`).toString().trim().split('\n').filter(Boolean)) {
    for (const p of [`workspace.example/apps/${SLUG}/index.html`, `workspace/apps/${SLUG}/index.html`]) {
      try { blobs.add(git('rev-parse', `${c}:${p}`).toString().trim()); } catch { /* the page is not at this path in this commit */ }
    }
  }
  assert.ok(blobs.size >= Object.keys(PAGES).length, `CONTROL (R14): the history walk found ${blobs.size} pages`);
  for (const b of blobs) assert.ok(k.includes(sha256(git('cat-file', 'blob', b))), `blob ${b.slice(0, 8)} is missing from lib/builtin-app-versions.json`);
});

test('start-up: each old owner page becomes the current one and the notebook data stays byte-identical', { skip: skipIf(!hasGitHistory, 'no-git-history', 'needs git history') }, () => {
  for (const [rev, what] of Object.entries(PAGES)) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-snf-'));
    try {
      putImage(root);
      const ws = path.join(root, 'workspace'), old = atRev(rev);
      put(PAGE(path.join(ws, 'apps')), old);
      const data = seedData(ws);
      assert.notEqual(sha256(old), sha256(fs.readFileSync(PAGE(OWN))), `CONTROL (R14): ${what} is not the current page`);
      const audits = [];
      updateBuiltinApps({ root, ownerWorkspaces: [ws], audit: (k, v) => audits.push([k, v]) });
      assert.deepEqual(fs.readFileSync(PAGE(path.join(ws, 'apps'))), fs.readFileSync(PAGE(OWN)), `${what}: replaced by the current page`);
      assert.deepEqual(data(), { files: { 'notebooks.json': true, 'nb/nbA.json': true }, list: ['nbA.json'] }, `${what}: data untouched`);
      assert.deepEqual(audits.map(([k, v]) => [k, v.updated, v.edited]), [['builtin-apps-update', [SLUG], []]]);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  }
});

test('real start-up (web.mjs): the owner\'s original page is updated; a page edited by one byte is kept and reported',
  { skip: skipIf(!hasGitHistory, 'no-git-history', 'needs git history'), timeout: 60000 }, async () => {
    for (const edited of [false, true]) {
      const port = await freePort(); const root = mkWebRoot({ port });
      putImage(root);
      const ws = path.join(root, 'workspace'), orig = atRev('9872732a');
      const page = edited ? Buffer.concat([orig.subarray(0, orig.length - 1), Buffer.from(orig[orig.length - 1] === 0x0a ? ' ' : '\n')]) : orig;
      assert.equal(page.length, orig.length, 'CONTROL (R14): one byte changed, no more');
      assert.ok(!isCurrent(orig), 'CONTROL (R14): the original has no From PDF and no curl');
      put(PAGE(path.join(ws, 'apps')), page);
      put(path.join(ws, 'apps', SLUG, 'meta.json'), git('show', `9872732a:workspace.example/apps/${SLUG}/meta.json`));
      const data = seedData(ws);
      const web = startWeb(root);
      try {
        await waitReady(port);
        const log = () => { try { return fs.readFileSync(path.join(root, 'audit.log'), 'utf8'); } catch { return ''; } };
        await waitFor(() => /builtin-apps-update/.test(log()), 'the start-up update ran');
        const now = fs.readFileSync(PAGE(path.join(ws, 'apps')));
        if (edited) {
          assert.deepEqual(now, page, 'an edited page is never overwritten');
          assert.match(log(), new RegExp(`builtin-apps-update[^\\n]*"edited":\\["${SLUG}"\\]`), 'the kept edit is reported');
        } else {
          assert.deepEqual(now, fs.readFileSync(PAGE(OWN)), 'the original page is now the current one');
          assert.ok(isCurrent(now));
          assert.match(log(), new RegExp(`builtin-apps-update[^\\n]*"updated":\\["${SLUG}"\\]`));
        }
        assert.deepEqual(data(), { files: { 'notebooks.json': true, 'nb/nbA.json': true }, list: ['nbA.json'] }, 'data untouched');
      } finally { await stopWeb(web); fs.rmSync(root, { recursive: true, force: true }); }
    }
  });
