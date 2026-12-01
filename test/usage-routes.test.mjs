// 使用记录 · The owner's usage counter on a real throwaway node (docs/adr/0052): the owner reports and
// reads (200); a member gets 403 and counts nothing; unknown apps, floods and oversize reports are
// refused; and the app broker's read path (GET /api/data/…) cannot reach workspace/usage.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, api, OWNER_TOKEN } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { USAGE_DIR } from '../lib/owner-usage.mjs';
import { USAGE_REPORTS_PER_MIN, USAGE_BODY_MAX } from '../lib/usage-routes.mjs';
import { localDay } from '../lib/day-rollup.mjs';

const MEMBER_TOKEN = 'test-member-token-0123456789abcdef';
let port, root, web;
const ws = () => path.join(root, 'workspace');
const asMember = (p, o = {}) => api(port, p, { ...o, headers: { authorization: `Bearer ${MEMBER_TOKEN}` } });
const report = (body, as = api) => (as === api ? api(port, '/api/usage', { method: 'POST', body: JSON.stringify(body) }) : as('/api/usage', { method: 'POST', body: JSON.stringify(body) }));
const today = () => JSON.parse(fs.readFileSync(path.join(ws(), USAGE_DIR, `${localDay(Date.now())}.json`), 'utf8'));

before(async () => {
  port = await freePort();
  root = mkWebRoot({ port, extraConfig: { users: [
    { id: 'owner', name: 'Owner', role: 'owner', token: OWNER_TOKEN, workspace: 'workspace' },
    { id: 'kid', name: 'Kid', role: 'member', token: MEMBER_TOKEN, workspace: 'workspace-kid' }] } });
  fs.mkdirSync(path.join(root, 'workspace-kid'), { recursive: true });
  for (const w of ['workspace', 'workspace-kid']) { const a = path.join(root, w, 'apps', 'hello'); fs.mkdirSync(a, { recursive: true }); fs.writeFileSync(path.join(a, 'index.html'), '<p>hi</p>'); }
  web = startWeb(root); await waitReady(port);
});
after(async () => { if (web) await stopWeb(web); if (root) rmTemp(root); });

test('owner: reports count, the summary reads back (200)', async () => {
  assert.equal((await report({ k: 'open', app: 'hello' })).status, 200);
  assert.equal((await report({ k: 'time', app: 'hello', s: 90 })).status, 200);
  assert.equal((await report({ k: 'open', app: '' })).status, 200);
  assert.deepEqual(today().apps.hello, { open: 1, seconds: 90, chat: 0 });
  assert.equal(today().home.visits, 1);
  const r = await api(port, '/api/admin/usage');
  assert.equal(r.status, 200);
  const s = await r.json();
  assert.equal(s.days.length, 30);
  assert.equal(s.top[0].slug, 'hello');
  assert.equal(s.week.minutes, 2);
});

test('member: 403 on report and read, nothing counted in their workspace', async () => {
  assert.equal((await asMember('/api/admin/usage')).status, 403);
  assert.equal((await report({ k: 'open', app: 'hello' }, asMember)).status, 403);
  assert.equal(fs.existsSync(path.join(root, 'workspace-kid', USAGE_DIR)), false);
});

test('refused: unknown app, bad kind, oversize body', async () => {
  for (const b of [{ k: 'open', app: 'no-such-app' }, { k: 'open', app: '../profile' }, { k: 'text', app: '' }, { k: 'time' }]) {
    assert.equal((await report(b)).status, 400, JSON.stringify(b));
  }
  assert.equal(Object.hasOwn(today().apps, 'no-such-app'), false);
  const big = await report({ k: 'open', app: '', pad: 'x'.repeat(USAGE_BODY_MAX) });
  assert.equal(big.status, 413);
});

test('the app broker read path cannot reach workspace/usage', async () => {
  const day = localDay(Date.now());
  for (const p of [`/api/data/${USAGE_DIR}/${day}.json`, `/api/data/Usage/${day}.json`, `/api/data/data/../${USAGE_DIR}/${day}.json`, `/api/data/%75sage/${day}.json`]) {
    const r = await api(port, p);
    assert.ok(r.status === 403 || r.status === 400, `${p} → ${r.status}`);
    assert.doesNotMatch(await r.text(), /"seconds"/, p);
  }
});

test('reports are rate-limited per account (429)', async () => {
  let limited = 0;
  for (let i = 0; i < USAGE_REPORTS_PER_MIN + 5; i++) if ((await report({ k: 'time', app: '', s: 1 })).status === 429) limited++;
  assert.ok(limited >= 5, `limited ${limited}`);
});
