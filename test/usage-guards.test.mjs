// 使用记录 · Review fixes for the owner's usage counter (docs/adr/0052, R13 + GPT review 2026-11-30): a slept
// device or two devices at once cannot inflate a day, old days go on an idle node, a link into the usage
// folder is refused, a Shortcut key on a password account cannot read, and a damaged day is named.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeOwnerUsage, USAGE_DIR, USAGE_KEEP_DAYS, MAX_BEACON_SECONDS, USAGE_FLUSH_SECONDS, DAY_SECONDS } from '../lib/owner-usage.mjs';
import { localDay, LOCAL_CLOCK } from '../lib/day-rollup.mjs';
import { makeUsageRoutes, usageDataPath } from '../lib/usage-routes.mjs';
import { rmTemp } from './helpers-tmp.mjs';

const NOW = new Date(2026, 10, 30, 15, 0, 0).getTime();
const mkWs = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pa-usage-g-'));
const read = (ws, day) => JSON.parse(fs.readFileSync(path.join(ws, USAGE_DIR, `${day}.json`), 'utf8'));
const owner = (ws) => ({ id: 'o', role: 'owner', workspace: ws });
async function call(routes, p, ctx) {
  let out; const send = (_res, code, _type, body) => { out = { code, body: JSON.parse(body) }; };
  await routes.handle({ method: 'GET' }, {}, p, { send, readBody: async () => ({}), apiKey: false, ...ctx });
  return out;
}

test('one report is one flush period at most: a night asleep is not hours of use (R13 B1)', (t) => {
  const ws = mkWs(); t.after(() => rmTemp(ws));
  assert.ok(MAX_BEACON_SECONDS >= USAGE_FLUSH_SECONDS && MAX_BEACON_SECONDS <= USAGE_FLUSH_SECONDS + 600, String(MAX_BEACON_SECONDS));
  assert.equal(makeOwnerUsage({ ws }).time('', 8 * 3600, NOW), MAX_BEACON_SECONDS);
  assert.equal(read(ws, localDay(NOW)).home.seconds, MAX_BEACON_SECONDS);
});

test('a day never holds more than 24 hours, whatever the devices report', (t) => {
  const ws = mkWs(); t.after(() => rmTemp(ws));
  const u = makeOwnerUsage({ ws });
  let total = 0;
  for (let i = 0; i < DAY_SECONDS / MAX_BEACON_SECONDS + 10; i++) total += u.time(i % 2 ? 'bible' : '', MAX_BEACON_SECONDS, NOW);
  const d = read(ws, localDay(NOW));
  assert.equal(total, DAY_SECONDS);
  assert.equal(d.home.seconds + d.apps.bible.seconds, DAY_SECONDS);
});

test('sweep with no new usage drops old days and old write litter (GPT 6)', (t) => {
  const ws = mkWs(); t.after(() => rmTemp(ws));
  const dir = path.join(ws, USAGE_DIR); fs.mkdirSync(dir);
  const old = LOCAL_CLOCK.back(NOW, USAGE_KEEP_DAYS), kept = LOCAL_CLOCK.back(NOW, 1);
  const files = [`${old}.json`, `${old}.json.123.4.tmp`, `${kept}.json`];
  for (const f of files) fs.writeFileSync(path.join(dir, f), '{"home":{},"apps":{}}');
  makeOwnerUsage({ ws }).sweep(NOW);
  assert.deepEqual(fs.readdirSync(dir).sort(), [`${kept}.json`]);
  makeOwnerUsage({ ws: path.join(ws, 'none') }).sweep(NOW);   // no folder: nothing to do, nothing made
  assert.equal(fs.existsSync(path.join(ws, 'none')), false);
});

test('the routes sweep every owner workspace at start, never on the demo', (t) => {
  const ws = mkWs(), ws2 = mkWs(); t.after(() => { rmTemp(ws); rmTemp(ws2); });
  const old = LOCAL_CLOCK.back(Date.now(), USAGE_KEEP_DAYS + 3);
  for (const w of [ws, ws2]) { fs.mkdirSync(path.join(w, USAGE_DIR)); fs.writeFileSync(path.join(w, USAGE_DIR, `${old}.json`), '{}'); }
  makeUsageRoutes({ audit: () => {}, isApp: () => false, demo: () => true, owners: () => [ws2] });
  assert.equal(fs.existsSync(path.join(ws2, USAGE_DIR, `${old}.json`)), true, 'demo: untouched');
  makeUsageRoutes({ audit: () => {}, isApp: () => false, demo: () => false, owners: () => [ws] });
  assert.equal(fs.existsSync(path.join(ws, USAGE_DIR, `${old}.json`)), false);
});

test('usageDataPath: a link inside the workspace that lands in the usage folder is refused (GPT 2)', (t) => {
  const ws = mkWs(); t.after(() => rmTemp(ws));
  fs.mkdirSync(path.join(ws, USAGE_DIR)); fs.writeFileSync(path.join(ws, USAGE_DIR, 'x.json'), '{}');
  fs.mkdirSync(path.join(ws, 'data'));
  fs.symlinkSync(path.join(ws, USAGE_DIR), path.join(ws, 'data', 'peek'));
  fs.symlinkSync(path.join(ws, USAGE_DIR, 'x.json'), path.join(ws, 'data', 'one.json'));
  assert.equal(usageDataPath(ws, path.join(ws, 'data', 'peek', 'x.json')), true);
  assert.equal(usageDataPath(ws, path.join(ws, 'data', 'peek')), true);
  assert.equal(usageDataPath(ws, path.join(ws, 'data', 'one.json')), true);
  fs.writeFileSync(path.join(ws, 'data', 'mine.json'), '{}');
  assert.equal(usageDataPath(ws, path.join(ws, 'data', 'mine.json')), false);
  assert.equal(usageDataPath(ws, path.join(ws, 'data', 'absent.json')), false);
});

test('a Shortcut key on a password account cannot read or report usage (GPT 1)', async (t) => {
  const ws = mkWs(); t.after(() => rmTemp(ws));
  const routes = makeUsageRoutes({ audit: () => {}, isApp: () => false, demo: () => false });
  const refused = JSON.stringify({ error: 'sign in' });
  assert.equal((await call(routes, '/api/admin/usage', { user: owner(ws), apiKey: refused })).code, 403);
  let res = null;
  await routes.handle({ method: 'POST' }, {}, '/api/usage', { user: owner(ws), apiKey: refused, readBody: async () => ({ k: 'open', app: '' }), send: (_r, code) => { res = code; } });
  assert.equal(res, 403);
  assert.equal(fs.existsSync(path.join(ws, USAGE_DIR)), false, 'nothing counted');
  assert.equal((await call(routes, '/api/admin/usage', { user: owner(ws) })).code, 200, 'a session still reads');
});

test('a damaged day is named in the summary, not shown as a quiet day (R14)', async (t) => {
  const ws = mkWs(); t.after(() => rmTemp(ws));
  const day = localDay(Date.now());
  fs.mkdirSync(path.join(ws, USAGE_DIR)); fs.writeFileSync(path.join(ws, USAGE_DIR, `${day}.json`), '{torn');
  const routes = makeUsageRoutes({ audit: () => {}, isApp: () => false, demo: () => false });
  const r = await call(routes, '/api/admin/usage', { user: owner(ws) });
  assert.equal(r.code, 200);
  assert.deepEqual(r.body.damaged, [day]);
});
