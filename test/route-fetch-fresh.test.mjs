// 路由转发用新连接 · A routed request passed on to the test node goes through fetchFresh (test/helpers-note-link.mjs).
// A bare route.fetch() reuses Playwright's kept-alive socket, and one taken as the server closes it idles out ends in
// ECONNRESET: the page never arrives (CI webkit 2026-12-16). This scan pins that no suite calls it bare again.
// A heuristic scan with known limits: it finds `<name>.fetch(` where <name> is a route handler's parameter, as every suite
// names it (r, route, rt); a handler that names its route otherwise is not seen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const BARE = /\b(?:r|route|rt)\.fetch\(/g;
const HOME = 'helpers-note-link.mjs';   // fetchFresh itself

function bareFetches(src) { return (src.match(BARE) || []).length; }

test('the scan finds a bare route fetch and passes fetchFresh', () => {
  assert.equal(bareFetches('ctx.route(/x/, async (route) => { const resp = await route.fetch(); })'), 1);
  assert.equal(bareFetches('page.route("**/a", async (r) => { const res = await r.fetch(); })'), 1);
  assert.equal(bareFetches('page.route("**/a", async (r) => { const res = await fetchFresh(r); })'), 0);
  assert.equal(bareFetches('const j = await fetch(url);'), 0);   // the page's own fetch is not a route's
});

test('no suite passes a routed request on with a bare route.fetch()', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.mjs') && f !== HOME && f !== path.basename(fileURLToPath(import.meta.url)));
  assert.ok(files.length > 50, 'the scan reads the suites');   // an empty scan passes nothing (R14)
  const bad = files.filter((f) => bareFetches(fs.readFileSync(path.join(DIR, f), 'utf8')) > 0);
  assert.deepEqual(bad, [], 'use fetchFresh(route) from helpers-note-link.mjs');
  assert.equal(bareFetches(fs.readFileSync(path.join(DIR, HOME), 'utf8')), 1, 'fetchFresh is the one place that calls route.fetch');
});
