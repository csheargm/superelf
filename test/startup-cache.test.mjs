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
  const block = src.slice(src.indexOf('let appListGeneration='), src.indexOf('function drawApps(apps)'));
  const calls = [], grids = [], lists = [];
  let apps = [{ name: 'notes' }];
  const profile = Promise.withResolvers();
  let wait;
  const saved = [];
  const api = async url => {
    calls.push(url);
    const snapshot = apps;
    await wait;
    return { ok: true, json: async () => snapshot };
  };
  const family = async list => lists.push(await list);
  const refresh = new Function('api', 'PASW', 'SW_APPS_KEY', 'loadFamilyApps', 'drawApps',
    block + '\nreturn Object.assign(refreshAppSections, { loadApps });')(api, { remember: (_, rows) => saved.push(rows) }, 'apps', family, rows => grids.push(rows));
  const done = refresh(profile.promise);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ['/api/apps']);
  assert.deepEqual(lists, [apps]);
  assert.deepEqual(grids, []);
  profile.resolve();
  await done;
  assert.deepEqual(grids, [apps]);
  const delayed = Promise.withResolvers();
  const old = refresh(delayed.promise);
  await new Promise(resolve => setImmediate(resolve));
  apps = [{ name: 'fork' }];
  await refresh.loadApps();
  const beforeProfile = grids.length;
  delayed.resolve();
  await old;
  assert.equal(grids.length, beforeProfile + 1, 'the latest grid redraws with saved ordering');
  assert.equal(grids.at(-1), apps, 'a late profile cannot undo a fork');
  const slow = Promise.withResolvers();
  wait = slow.promise;
  const stale = refresh.loadApps();
  wait = null;
  apps = [{ name: 'shared' }];
  await refresh();
  slow.resolve();
  await stale;
  assert.equal(saved.at(-1), apps, 'a late response cannot overwrite the remembered list');
  assert.equal(grids.at(-1), apps);
  assert.equal(calls.length, 5, 'a later refresh makes a fresh request');
});

test('a late family drawer sees a fork completed by a grid-only refresh', async () => {
  const src = fs.readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  const grid = src.slice(src.indexOf('let appListGeneration='), src.indexOf('function drawApps(apps)'));
  const family = src.slice(src.indexOf('let familyGen='), src.indexOf('if(window.PADemoAuth) loadFamilyApps()'));
  const pending = Promise.withResolvers();
  const drawer = {};
  let own = [];
  const api = async url => {
    if (url === '/api/family-apps') return pending.promise;
    const apps = own;
    return { ok: true, json: async () => apps };
  };
  const hooks = new Function('api', 'window', 'PASW', 'SW_APPS_KEY', 'drawApps', 'rememberFamily',
    'PADrawerSections', '$', 'esc', grid + family + '\nreturn {refreshAppSections,loadApps};')(
    api, {}, { remember() {} }, 'apps', () => {}, () => {}, { count() {} }, () => drawer, String);
  const boot = hooks.refreshAppSections();
  own = [{ name: 'notes' }];
  await hooks.loadApps();
  pending.resolve({ ok: true, json: async () => [{ slug: 'notes', title: 'Shared journal' }] });
  await boot;
  assert.match(drawer.innerHTML, /Shared journal/);
  assert.doesNotMatch(drawer.innerHTML, /data-ffork/);
});
