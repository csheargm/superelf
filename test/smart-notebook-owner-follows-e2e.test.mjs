// Smart Notebook on an OWNER node follows the repo, in a real browser · 主人节点的智能笔记本随版本更新（真实浏览器）
// (owner 2026-12-20: the curl "Not work" because the owner's copy never updated). A throwaway OWNER node (not demo,
// never the live node) laid out like a Docker node: the owner's workspace holds the page exactly as published from the
// node (PR 12, commit 9872732a) and a 3-page notebook with ink on page 1.
//   boot 1 (the image has no Smart Notebook): CONTROL (R14), the old page opens the notebook but has no From PDF;
//   boot 2 (the image carries the repo's workspace/apps/smart-notebook, as ops/demo/Dockerfile lays it out): the
//   start-up update replaced the page; the notebook and its ink are there, From PDF shows, a swipe turns with the curl.
// Second test (owner report 2026-12-20, "Curl paging is not alive in private node", candidate C2): the SAME device
// that ran the old page (its service worker in control, the old page kept in its offline cache) opens the app once
// after a release restarts the node, online, with no manual reload: it must get the new page on that first open.
// The published page is a FILE in the repo (test/fixtures), not read from git history: a shallow clone or a tarball
// has no commit 9872732a, and this test must run there too. Its hash is pinned, and must be a known version.
// PA_E2E_ENGINE=webkit runs it in iPad Safari's engine (Chromium by default).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, skip } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, waitFor } from './helpers-web.mjs';
import { BUILTIN_DIR, BUILTIN_OWNER, VERSIONS_FILE, sha256 } from '../lib/builtin-app-update.mjs';
import { SLUG, ORIGINAL, ORIGINAL_SHA, CURRENT, SHOW_MS, put, ownPage, dataDir, seed, ownerContext, openNotebook, hasFromPdf, assertCurrentNotebook } from './helpers-sn-owner-e2e.mjs';

const ENGINE = process.env.PA_E2E_ENGINE || 'chromium';
const REV = (c) => `${c.repeat(7).padEnd(40, '0')}\n2026-12-20\n`;   // a deploy's REVISION: the build the node names (lib/buildid.mjs)
let web = null, browser = null;
const roots = [];
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const putImage = (root) => put(path.join(root, BUILTIN_DIR, BUILTIN_OWNER, SLUG, 'index.html'), CURRENT);   // ops/demo/Dockerfile: workspace/apps -> builtin-apps/workspace-apps

test(`[webkit-ci] ${ENGINE} owner node: the published original Smart Notebook is replaced at restart; notebook, ink, From PDF and the curl all there`,
  { skip, timeout: 180000 }, async () => {
    assert.equal(sha256(ORIGINAL), ORIGINAL_SHA, 'CONTROL (R14): the fixture is the page as published, byte for byte');
    assert.ok(JSON.parse(fs.readFileSync(VERSIONS_FILE, 'utf8'))[SLUG].includes(ORIGINAL_SHA), 'CONTROL (R14): the published page is a known version (lib/builtin-app-versions.json)');
    assert.notEqual(ORIGINAL_SHA, sha256(CURRENT), 'CONTROL (R14): the published page is not the current one');
    const port = await freePort(), root = mkWebRoot({ port }); roots.push(root);
    seed(root);
    browser = browser || await chromium.launch();
    // Boot 1: the image carries no Smart Notebook (the bug): the owner's page stays as published.
    web = startWeb(root); await waitReady(port);
    let s = await openNotebook(browser, port);
    assert.equal(await s.frame.evaluate(() => !!window.PAPdf), false, 'CONTROL (R14): the old page has no PDF.js');
    assert.equal(await hasFromPdf(s.frame), false, 'CONTROL (R14): the old New notebook sheet has no From PDF');
    await s.ctx.close(); await stopWeb(web); web = null;
    const before = fs.readFileSync(path.join(dataDir(root), 'notebooks.json'));
    // Boot 2: the image now carries the repo's owner copy.
    putImage(root);
    web = startWeb(root); await waitReady(port);
    await waitFor(() => sha256(fs.readFileSync(ownPage(root))) === sha256(CURRENT), 'the start-up update replaced the owner page');
    assert.deepEqual(fs.readFileSync(path.join(dataDir(root), 'notebooks.json')), before, 'notebooks.json untouched by the update');
    s = await openNotebook(browser, port);
    try { await assertCurrentNotebook(s, root); } finally { await s.ctx.close(); await stopWeb(web); web = null; }
  });

test(`[webkit-ci] ${ENGINE} owner node, C2: a device that cached the old page gets the new one on its first open after the release, online, no manual reload`,
  { skip, timeout: 180000 }, async () => {
    const port = await freePort();
    // offline.apps lists the notebook: the device KEEPS its page (the hardest case for C2: an old copy is on the device).
    const root = mkWebRoot({ port, extraConfig: { offline: { apps: [SLUG], bible_prefetch: false } } }); roots.push(root);
    seed(root);
    fs.writeFileSync(path.join(root, 'REVISION'), REV('a'));
    browser = browser || await chromium.launch();
    web = startWeb(root); await waitReady(port);
    const ctx = await ownerContext(browser);
    let s = await openNotebook(browser, port, ctx);
    await s.page.waitForFunction(() => navigator.serviceWorker.controller && PASW.status().bundle === 'ok', null, { timeout: SHOW_MS });
    let kept = false;
    for (let i = 0; i < 100 && !kept; i++) { kept = await s.page.evaluate(async (u) => { const r = await caches.match(u, { ignoreVary: true }); return !!r && !(await r.text()).includes('<!--PA_PDF-->'); }, `/app/owner/${SLUG}/`); if (!kept) await s.page.waitForTimeout(200); }
    assert.ok(kept, 'CONTROL (R14): the device keeps the OLD page in its offline cache');
    assert.equal(await s.frame.evaluate(() => !!window.PAPdf), false, 'CONTROL (R14): the old page is the one open');
    await s.page.close();   // the app is closed on the device (the context, its worker and caches stay)
    await stopWeb(web); web = null;
    // The release: a new build, the image carries the current page; the node restarts.
    fs.writeFileSync(path.join(root, 'REVISION'), REV('b'));
    putImage(root);
    web = startWeb(root); await waitReady(port);
    await waitFor(() => sha256(fs.readFileSync(ownPage(root))) === sha256(CURRENT), 'the start-up update replaced the owner page');
    s = await openNotebook(browser, port, ctx);   // the next open on the same device
    try {
      assert.equal(await s.frame.evaluate(() => !!window.PAPdf), true, 'the first open after the release has the new page (PDF.js)');
      await assertCurrentNotebook(s, root);
    } finally { await ctx.close(); }
  });
