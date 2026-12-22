import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeVersionRoutes } from '../lib/version-routes.mjs';
import { PARTS_FILE } from '../lib/shell-parts.mjs';

test('return visits reuse the shell until a part, the manifest, or release metadata changes', (t) => {
  const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'shell-cache-'));
  t.after(() => fs.rmSync(ROOT, { recursive: true, force: true }));
  const dir = path.join(ROOT, 'web');
  fs.mkdirSync(dir);
  const write = (file, body) => fs.writeFileSync(path.join(dir, file), body);
  const version = v => fs.writeFileSync(path.join(ROOT, 'package.json'), JSON.stringify({ version: v }));
  const marker = '/* PA_BODY */';
  const manifest = file => write(PARTS_FILE, JSON.stringify([{ marker, file }]));
  write('index.html', '<head></head><!--APP_VERSION-->' + marker);
  manifest('a.js');
  write('a.js', 'first');
  version('1.0.0');
  const buildId = Object.assign(() => '', { head: () => null, date: () => '' });
  let builds = 0;
  const routes = makeVersionRoutes({ ROOT, buildId, cfg: {},
    prepareHtml: html => ({ html, build: ++builds }),
    sendHtml: (res, html, _, page) => { assert.equal(page.html, html); res.page = page; } });
  const get = (url = '/') => {
    const res = {};
    assert.ok(routes.serveVersionRoute(res, url));
    return res.page;
  };
  const first = get();
  assert.match(first.html, /v1\.0\.0first$/);
  assert.equal(get('/index.html'), first);
  write('next.js', 'other');
  fs.renameSync(path.join(dir, 'next.js'), path.join(dir, 'a.js'));
  assert.match(get().html, /other$/);
  write('b.js', 'third');
  manifest('b.js');
  assert.match(get().html, /third$/);
  version('2.0.0');
  assert.match(get().html, /v2\.0\.0third$/);
  assert.equal(builds, 4);
  fs.unlinkSync(path.join(dir, 'b.js'));
  assert.throws(() => get(), /ENOENT/);
});

test('one list serves both sections, with the saved order applied before the first grid draw', async () => {
  const src = fs.readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  const block = src.slice(src.indexOf('async function fetchAppList()'), src.indexOf('async function loadApps()'));
  const calls = [], grids = [], lists = [];
  const apps = [{ name: 'notes' }];
  const profile = Promise.withResolvers();
  const api = async url => { calls.push(url); return { ok: true, json: async () => apps }; };
  const family = async list => lists.push(await list);
  const refresh = new Function('api', 'PASW', 'SW_APPS_KEY', 'loadFamilyApps', 'drawApps',
    block + '\nreturn refreshAppSections;')(api, { remember() {} }, 'apps', family, rows => grids.push(rows));
  const done = refresh(profile.promise);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ['/api/apps']);
  assert.deepEqual(lists, [apps]);
  assert.deepEqual(grids, []);
  profile.resolve();
  await done;
  assert.deepEqual(grids, [apps]);
  await refresh();
  assert.equal(calls.length, 2, 'a later refresh makes a fresh request');
});
