// Smart Notebook on an OWNER node follows the repo, in a real browser · 主人节点的智能笔记本随版本更新（真实浏览器）
// (owner 2026-12-20: the curl "Not work" because the owner's copy never updated). A throwaway OWNER node (not demo,
// never the live node) laid out like a Docker node: the owner's workspace holds the page exactly as published from the
// node (PR 12, commit 9872732a) and a 3-page notebook with ink on page 1.
//   boot 1 (the image has no Smart Notebook): CONTROL (R14), the old page opens the notebook but has no From PDF;
//   boot 2 (the image carries the repo's workspace/apps/smart-notebook, as ops/demo/Dockerfile lays it out): the
//   start-up update replaced the page; the notebook and its ink are there, From PDF shows, a swipe turns with the curl.
// The published page is a FILE in the repo (test/fixtures), not read from git history: a shallow clone or a tarball
// has no commit 9872732a, and this test must run there too. Its hash is pinned, and must be a known version.
// PA_E2E_ENGINE=webkit runs it in iPad Safari's engine (Chromium by default).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, skip } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, waitFor, shellAppFrame, OWNER_TOKEN } from './helpers-web.mjs';
import { readNoteJson } from '../lib/page-store.mjs';
import { BUILTIN_DIR, BUILTIN_OWNER, VERSIONS_FILE, sha256 } from '../lib/builtin-app-update.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENGINE = process.env.PA_E2E_ENGINE || 'chromium';
const SLUG = 'smart-notebook', NB = 'nbA', PAGES = 3;
// The owner's page as published (PR 12, commit 9872732a), byte for byte: `git show 9872732a:workspace.example/apps/smart-notebook/index.html`.
const ORIGINAL = fs.readFileSync(path.join(REPO, 'test', 'fixtures', 'smart-notebook-published-9872732a.html'));
const ORIGINAL_SHA = '793251cce2a827649f51b28e463dc4afbadc8cd8a67cf974ae668decda784369';   // that blob's sha256: a changed fixture is not the published page
const ORIGINAL_META = { title: 'Smart Notebook 智能笔记本', desc: 'College notebooks: handwriting, photos & scans, with an AI study buddy', face: { label: 'notebooks' }, version: '1.0.0' };   // its meta.json at that commit
const SHOW_MS = 20000;   // the first open on a loaded test machine (as test/smart-notebook-curl-e2e.test.mjs)
const IPAD = { viewport: { width: 820, height: 1180 }, hasTouch: true, deviceScaleFactor: 2, locale: 'en-US' };
const CURRENT = fs.readFileSync(path.join(REPO, 'workspace', 'apps', SLUG, 'index.html'));
let web = null, browser = null, root = '', port = 0;
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); if (root) fs.rmSync(root, { recursive: true, force: true }); });

const put = (f, body) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
const ownPage = () => path.join(root, 'workspace', 'apps', SLUG, 'index.html');
const dataDir = () => path.join(root, 'workspace', 'data', SLUG);
function seed() {
  const now = Date.now(), at = (p) => path.join(root, 'workspace', p);
  put(at(`apps/${SLUG}/index.html`), ORIGINAL);
  put(at(`apps/${SLUG}/meta.json`), JSON.stringify(ORIGINAL_META, null, 2) + '\n');
  const ink = { id: 'ink1', t: 'pen', c: '#111111', w: 0.006, p: [[0.1, 0.1, 0.5], [0.4, 0.15, 0.5], [0.6, 0.3, 0.5]] };
  put(path.join(dataDir(), 'nb', `${NB}.json`), JSON.stringify({ v: 2, id: NB, created: now, updated: now, template: 'college',
    pages: [...Array(PAGES)].map((_, i) => ({ id: `${NB}p${i}`, created: now, updated: now, strokes: i === 0 ? [ink] : [], pageHtml: `<div>Page ${i + 1}</div>`, images: [] })) }));
  put(path.join(dataDir(), 'notebooks.json'), JSON.stringify({ notebooks: [{ id: NB, title: 'Biology', course: 'BIO 101', color: 0, template: 'college', created: now, updated: now, opened: now, pages: PAGES, preview: '' }] }));
}
const strokesOnDisk = () => readNoteJson(path.join(dataDir(), 'nb', `${NB}.json`)).pages.map((p) => (p.strokes || []).length);

// The shell, then the app, then the notebook; resolves on the notebook's first page.
async function openNotebook() {
  const ctx = await browser.newContext(IPAD);
  await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed frame has no storage */ } }, OWNER_TOKEN);
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'), null, { timeout: SHOW_MS });
  await page.evaluate((s) => openApp('owner', s, 'Smart Notebook'), SLUG);
  let frame = null;
  await waitFor(async () => { try { frame = await shellAppFrame(page); return await frame.evaluate((id) => typeof openNb === 'function' && !!document.querySelector(`[data-open="${id}"]`), NB); } catch { return false; } },
    'the Smart Notebook frame lists the notebook', { timeoutMs: SHOW_MS });
  return { ctx, page, frame };
}
async function openFirstPage(page, frame) {
  await frame.evaluate((id) => { if (window.PATips) PATips.dismiss(); openNb(id); }, NB);
  await frame.waitForFunction(() => { const l = document.querySelector('.pan-lbl'); return l && /^1 \/ 3$/.test(l.dataset.page || '') && !document.querySelector('.pan-lock.on'); }, null, { timeout: SHOW_MS });
  await page.waitForTimeout(300);
  await frame.evaluate(async () => { if (window.PATips) { await PATips.whenIdle(); if (PATips.current()) PATips.dismiss(); } });
  // The finger turns pages (finger drawing off), as the curl suite sets it: post the prefs until it holds.
  const fingerOff = () => frame.evaluate(() => { const b = document.querySelector('.pan-fingerbtn'); return !b || !b.classList.contains('on'); });
  for (let i = 0, held = 0; i < 20 && held < 2; i++) {
    if (!(await fingerOff())) { held = 0; await page.evaluate(() => document.querySelector('#fr').contentWindow.postMessage({ pa: 'prefs', fingerDraw: false, fingerDrawSet: true }, '*')); }
    else held++;
    await page.waitForTimeout(300); }
  assert.ok(await fingerOff(), 'the finger turns pages');
}
// Inked pixels on the page's ink canvas (alpha over 40): the seeded stroke is drawn.
const inkPixels = (frame) => frame.evaluate(() => { const c = document.querySelector('.pan-ink'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) n++; return n; });
// A finger swipe right to left; returns whether the curl layer (.pnc-back with its fold) was up mid-turn.
const swipeForward = (frame) => frame.evaluate(async () => {
  const r = document.querySelector('.pan-ink').getBoundingClientRect(), y = r.top + Math.min(r.height, innerHeight - r.top) * 0.5;
  let x = r.left + (Math.min(innerWidth, r.right) - r.left) * 0.85; const t = document.elementFromPoint(x, y);
  const fire = (type) => t.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 81, isPrimary: true, clientX: x, clientY: y, width: 20, height: 20 }));
  fire('pointerdown'); const dx = -innerWidth * 0.6;
  for (let i = 1; i <= 8; i++) { x += dx / 8; fire('pointermove'); }
  const b = document.querySelector('.pnc-back'), curl = !!(b && b.style.visibility !== 'hidden' && /polygon/.test(b.style.clipPath) && /matrix/.test(b.style.transform)) && !!document.querySelector('.pan-flip[data-fold]');
  fire('pointerup'); return curl; });

test(`[webkit-ci] ${ENGINE} owner node: the published original Smart Notebook is replaced at restart; notebook, ink, From PDF and the curl all there`,
  { skip, timeout: 180000 }, async () => {
    assert.equal(sha256(ORIGINAL), ORIGINAL_SHA, 'CONTROL (R14): the fixture is the page as published, byte for byte');
    assert.ok(JSON.parse(fs.readFileSync(VERSIONS_FILE, 'utf8'))[SLUG].includes(ORIGINAL_SHA), 'CONTROL (R14): the published page is a known version (lib/builtin-app-versions.json)');
    assert.notEqual(ORIGINAL_SHA, sha256(CURRENT), 'CONTROL (R14): the published page is not the current one');
    port = await freePort(); root = mkWebRoot({ port });
    seed();
    browser = await chromium.launch();
    // Boot 1: the image carries no Smart Notebook (the bug): the owner's page stays as published.
    web = startWeb(root); await waitReady(port);
    let s = await openNotebook();
    assert.equal(await s.frame.evaluate(() => !!window.PAPdf), false, 'CONTROL (R14): the old page has no PDF.js');
    await s.frame.locator('[data-new]').first().click();
    await s.frame.waitForFunction(() => document.querySelector('#f-ok'), null, { timeout: SHOW_MS });
    assert.equal(await s.frame.locator('#f-pdf').count(), 0, 'CONTROL (R14): the old New notebook sheet has no From PDF');
    await s.ctx.close(); await stopWeb(web); web = null;
    const before = fs.readFileSync(path.join(dataDir(), 'notebooks.json'));
    // Boot 2: the image now carries the repo's owner copy (ops/demo/Dockerfile: workspace/apps -> builtin-apps/workspace-apps).
    put(path.join(root, BUILTIN_DIR, BUILTIN_OWNER, SLUG, 'index.html'), CURRENT);
    web = startWeb(root); await waitReady(port);
    await waitFor(() => sha256(fs.readFileSync(ownPage())) === sha256(CURRENT), 'the start-up update replaced the owner page');
    assert.deepEqual(fs.readFileSync(path.join(dataDir(), 'notebooks.json')), before, 'notebooks.json untouched by the update');
    s = await openNotebook();
    try {
      assert.equal(await s.frame.evaluate((id) => document.querySelector(`[data-open="${id}"]`).textContent.includes('Biology'), NB), true, 'the notebook is listed');
      await s.frame.locator('[data-new]').first().click();
      await s.frame.locator('#f-pdf').waitFor({ timeout: SHOW_MS });
      assert.ok(await s.frame.locator('#f-pdf').isVisible(), 'From PDF shows on the New notebook sheet');
      await s.frame.locator('#f-cancel').click();
      await openFirstPage(s.page, s.frame);
      await waitFor(async () => (await inkPixels(s.frame)) > 50, 'the seeded ink is drawn on page 1', { timeoutMs: 10000 });
      assert.ok(await swipeForward(s.frame), 'a forward swipe turns with the curl layer up mid-turn');
      await s.frame.waitForFunction(() => document.querySelector('.pan-lbl').dataset.page === '2 / 3', null, { timeout: 5000 });
      assert.deepEqual(strokesOnDisk(), [1, 0, 0], 'the ink is still on page 1 on disk');
    } finally { await s.ctx.close(); }
  });
