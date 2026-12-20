// Smart Notebook on a throwaway OWNER node, in a real browser · 主人节点上的智能笔记本（真实浏览器）测试工具.
// Shared by test/smart-notebook-owner-follows-e2e.test.mjs (the start-up update) and
// test/builtin-take-e2e.test.mjs (换成最新内置版 · Use the latest built-in version), so both drive the
// notebook the same way (R3). Never the live node: every root is mkWebRoot's throwaway folder.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { waitFor, shellAppFrame, OWNER_TOKEN } from './helpers-web.mjs';
import { readNoteJson } from '../lib/page-store.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SLUG = 'smart-notebook', NB = 'nbA', PAGES = 3;
// The owner's page as published (PR 12, commit 9872732a), byte for byte: `git show 9872732a:workspace.example/apps/smart-notebook/index.html`.
export const ORIGINAL = fs.readFileSync(path.join(REPO, 'test', 'fixtures', 'smart-notebook-published-9872732a.html'));
export const ORIGINAL_SHA = '793251cce2a827649f51b28e463dc4afbadc8cd8a67cf974ae668decda784369';   // that blob's sha256: a changed fixture is not the published page
export const ORIGINAL_META = { title: 'Smart Notebook 智能笔记本', desc: 'College notebooks: handwriting, photos & scans, with an AI study buddy', face: { label: 'notebooks' }, version: '1.0.0' };   // its meta.json at that commit
export const CURRENT = fs.readFileSync(path.join(REPO, 'workspace', 'apps', SLUG, 'index.html'));
// The app's REAL meta.json in the repo now, byte for byte (no ownBar: the app shows the shell bar and its ⋯).
export const CURRENT_META = fs.readFileSync(path.join(REPO, 'workspace', 'apps', SLUG, 'meta.json'));
export const SHOW_MS = 20000;   // the first open on a loaded test machine (as test/smart-notebook-curl-e2e.test.mjs)
export const IPAD = { viewport: { width: 820, height: 1180 }, hasTouch: true, deviceScaleFactor: 2, locale: 'en-US' };

export const put = (f, body) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
export const ownPage = (root) => path.join(root, 'workspace', 'apps', SLUG, 'index.html');
export const dataDir = (root) => path.join(root, 'workspace', 'data', SLUG);
// The app (page + meta) and a 3-page notebook with ink on page 1, as the app saves it.
// meta: the bytes to write (CURRENT_META), or an object (ORIGINAL_META, the owner's published meta.json).
export function seed(root, page = ORIGINAL, meta = ORIGINAL_META) {
  const now = Date.now(), at = (p) => path.join(root, 'workspace', p);
  put(at(`apps/${SLUG}/index.html`), page);
  put(at(`apps/${SLUG}/meta.json`), Buffer.isBuffer(meta) ? meta : JSON.stringify(meta, null, 2) + '\n');
  const ink = { id: 'ink1', t: 'pen', c: '#111111', w: 0.006, p: [[0.1, 0.1, 0.5], [0.4, 0.15, 0.5], [0.6, 0.3, 0.5]] };
  put(path.join(dataDir(root), 'nb', `${NB}.json`), JSON.stringify({ v: 2, id: NB, created: now, updated: now, template: 'college',
    pages: [...Array(PAGES)].map((_, i) => ({ id: `${NB}p${i}`, created: now, updated: now, strokes: i === 0 ? [ink] : [], pageHtml: `<div>Page ${i + 1}</div>`, images: [] })) }));
  put(path.join(dataDir(root), 'notebooks.json'), JSON.stringify({ notebooks: [{ id: NB, title: 'Biology', course: 'BIO 101', color: 0, template: 'college', created: now, updated: now, opened: now, pages: PAGES, preview: '' }] }));
}
export const strokesOnDisk = (root) => readNoteJson(path.join(dataDir(root), 'nb', `${NB}.json`)).pages.map((p) => (p.strokes || []).length);

// A signed-in owner context (the session in localStorage, as the shell keeps it).
export async function ownerContext(browser, opts = IPAD) {
  const ctx = await browser.newContext(opts);
  await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed frame has no storage */ } }, OWNER_TOKEN);
  return ctx;
}
// The notebook listed in the app frame now (the frame is looked up again: a reload swaps #fr).
export async function notebookFrame(page) {
  let frame = null;
  await waitFor(async () => { try { frame = await shellAppFrame(page); return await frame.evaluate((id) => typeof openNb === 'function' && !!document.querySelector(`[data-open="${id}"]`), NB); } catch { return false; } },
    'the Smart Notebook frame lists the notebook', { timeoutMs: SHOW_MS });
  return frame;
}
// The shell, then the app; resolves on the app's notebook list. ctx: a context to reuse (a device that already ran the app).
export async function openNotebook(browser, port, ctx = null) {
  ctx = ctx || await ownerContext(browser);
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'), null, { timeout: SHOW_MS });
  await page.evaluate((s) => openApp('owner', s, 'Smart Notebook'), SLUG);
  return { ctx, page, frame: await notebookFrame(page) };
}
// Is the page in the frame the current one? From PDF on the New notebook sheet (v5.84.0); the sheet is closed again.
export async function hasFromPdf(frame) {
  await frame.locator('[data-new]').first().click();
  await frame.waitForFunction(() => document.querySelector('#f-ok'), null, { timeout: SHOW_MS });
  const n = await frame.locator('#f-pdf').count(), shown = n ? await frame.locator('#f-pdf').isVisible() : false;
  await frame.locator('#f-cancel').click();
  return shown;
}
export async function openFirstPage(page, frame) {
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
export const inkPixels = (frame) => frame.evaluate(() => { const c = document.querySelector('.pan-ink'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) n++; return n; });
// A finger swipe right to left; returns whether the curl layer (.pnc-back with its fold) was up mid-turn.
export const swipeForward = (frame) => frame.evaluate(async () => {
  const r = document.querySelector('.pan-ink').getBoundingClientRect(), y = r.top + Math.min(r.height, innerHeight - r.top) * 0.5;
  let x = r.left + (Math.min(innerWidth, r.right) - r.left) * 0.85; const t = document.elementFromPoint(x, y);
  const fire = (type) => t.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 81, isPrimary: true, clientX: x, clientY: y, width: 20, height: 20 }));
  fire('pointerdown'); const dx = -innerWidth * 0.6;
  for (let i = 1; i <= 8; i++) { x += dx / 8; fire('pointermove'); }
  const b = document.querySelector('.pnc-back'), curl = !!(b && b.style.visibility !== 'hidden' && /polygon/.test(b.style.clipPath) && /matrix/.test(b.style.transform)) && !!document.querySelector('.pan-flip[data-fold]');
  fire('pointerup'); return curl; });
// The whole "current page" check: From PDF, the notebook's ink drawn on page 1, a swipe turns with the curl, ink still on disk.
export async function assertCurrentNotebook(s, root) {
  assert.equal(await s.frame.evaluate((id) => document.querySelector(`[data-open="${id}"]`).textContent.includes('Biology'), NB), true, 'the notebook is listed');
  assert.ok(await hasFromPdf(s.frame), 'From PDF shows on the New notebook sheet');
  await openFirstPage(s.page, s.frame);
  await waitFor(async () => (await inkPixels(s.frame)) > 50, 'the seeded ink is drawn on page 1', { timeoutMs: 10000 });
  assert.ok(await swipeForward(s.frame), 'a forward swipe turns with the curl layer up mid-turn');
  await s.frame.waitForFunction(() => document.querySelector('.pan-lbl').dataset.page === '2 / 3', null, { timeout: 5000 });
  assert.deepEqual(strokesOnDisk(root), [1, 0, 0], 'the ink is still on page 1 on disk');
}
