// 超出磁盘上限的访客不更新内置应用 · A returning demo visitor over the disk cap gets no built-in app update
// (lib/demo-routes.mjs offerStarters, nightly review 2026-12-20). The update rewrites app pages in the visitor's folder;
// a newer page is usually larger, so it added bytes to an account already at its cap. The REAL web.mjs in demo mode.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort, mkWebRoot, startWeb, stopWeb, waitReady } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { MEMBER_TEMPLATE } from '../lib/builtin-app-update.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEMO = { enabled: true, auth: { required: false }, behind_cloudflare: true, new_users_per_ip_per_day: 3, user_disk_mb: 1, total_disk_gb: 5 };
const APP = 'bible', NEWER = '\n<!-- a newer build of the page -->' + ' '.repeat(4096);

let web, root, port;
before(async () => {
  port = await freePort();
  root = mkWebRoot({ port, extraConfig: { users: [], demo: DEMO } });
  fs.cpSync(path.join(REPO, 'workspace.example'), path.join(root, 'workspace.example'), { recursive: true });
  web = startWeb(root); await waitReady(port);
});
after(async () => { await stopWeb(web); rmTemp(root); });

async function visit(cookie) {
  const r = await fetch(`http://127.0.0.1:${port}/api/demo/start`, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.77', ...(cookie ? { cookie } : {}) } });
  return { status: r.status, j: await r.json(), cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}

test('over the disk cap a return visit rewrites no built-in app page; under it again the page follows the image', async () => {
  const first = await visit();
  assert.equal(first.status, 200, JSON.stringify(first.j));
  const ws = path.join(root, `workspace-${first.j.uid}`), page = path.join(ws, 'apps', APP, 'index.html');
  const tpl = path.join(root, MEMBER_TEMPLATE, APP, 'index.html'), old = fs.readFileSync(page, 'utf8');
  assert.equal(old, fs.readFileSync(tpl, 'utf8'), 'precondition: the visitor has the image\'s page, unedited');
  fs.writeFileSync(tpl, old + NEWER);   // a release: the image's page is newer (and larger)
  const pad = path.join(ws, 'pad.bin'); fs.writeFileSync(pad, Buffer.alloc((DEMO.user_disk_mb + 1) * 1024 * 1024));
  const full = await visit(first.cookie);
  assert.equal(full.status, 200, 'a returning visitor still gets in (to delete things)');
  assert.equal(full.j.uid, first.j.uid);
  assert.equal(fs.readFileSync(page, 'utf8'), old, 'over the cap: the page is not rewritten');
  fs.rmSync(pad);
  assert.equal((await visit(first.cookie)).status, 200);
  assert.equal(fs.readFileSync(page, 'utf8'), old + NEWER, 'under the cap: the unedited page follows the image (the update itself works here)');
});
