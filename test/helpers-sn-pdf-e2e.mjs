// Smart Notebook + PAPdf e2e harness · 智能笔记本 PDF 端到端测试的共用部分 (docs/adr/0067)
// The REAL shell and web.mjs on a throwaway root (never a live node), Smart Notebook as shipped in workspace.example,
// PDF.js inlined at the app's <!--PA_PDF--> marker, the sandbox CSP unchanged. One harness per suite file (R3: the
// suites share these steps, never copies). PA_E2E_ENGINE=webkit runs a suite in WebKit (every iPad browser's engine).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, skip } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, waitFor, shellAppFrame, OWNER_TOKEN } from './helpers-web.mjs';
import { readNoteJson } from '../lib/page-store.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SLUG = 'smart-notebook';
export { skip, waitFor, OWNER_TOKEN };

export function snHarness({ extraConfig = {} } = {}) {
  const h = { port: 0, root: '', web: null, browser: null };
  h.start = async () => {
    h.port = await freePort(); h.root = mkWebRoot({ port: h.port, extraConfig });
    const app = path.join(h.root, 'workspace', 'apps', SLUG); fs.mkdirSync(app, { recursive: true });
    for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(REPO, 'workspace.example', 'apps', SLUG, f), path.join(app, f));
    h.web = startWeb(h.root); await waitReady(h.port); h.browser = await chromium.launch();
  };
  h.stop = async () => { if (h.browser) await h.browser.close(); if (h.web) await stopWeb(h.web); };
  const dataDir = () => path.join(h.root, 'workspace', 'data', SLUG);
  h.index = () => { try { return readNoteJson(path.join(dataDir(), 'notebooks.json')).notebooks || []; } catch { return []; } };
  h.notebook = (id) => readNoteJson(path.join(dataDir(), 'nb', id + '.json'));
  h.sidecar = (id) => JSON.parse(fs.readFileSync(path.join(dataDir(), 'nb', id + '.pdftext.json'), 'utf8'));
  h.upload = (p) => fs.readFileSync(path.join(h.root, 'workspace', p));
  // The shell, then the app inside it; resolves once the app's frame has PAPdf and its notebook list.
  h.openApp = async (viewport = { width: 820, height: 1180 }) => {
    const ctx = await h.browser.newContext({ viewport, locale: 'en-US' });
    await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed frame has no storage */ } }, OWNER_TOKEN);
    const page = await ctx.newPage();
    const frame = await h.enter(page);
    return { ctx, page, frame };
  };
  h.enter = async (page) => {
    await page.goto(`http://127.0.0.1:${h.port}/`);
    await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'));
    await page.evaluate((s) => openApp('owner', s, 'Smart Notebook'), SLUG);
    await page.waitForFunction((s) => document.querySelector('#fr').src.includes(`/app/owner/${s}/`), SLUG);
    let frame = null;
    await waitFor(async () => { try { frame = await shellAppFrame(page); return await frame.evaluate(() => !!(window.PAPdf && typeof idxF !== 'undefined' && idxF.loaded)); } catch { return false; } },
      'the app frame loaded with PAPdf', { timeoutMs: 20000 });
    return frame;
  };
  // Open the New notebook sheet and pick a PDF through the app's own picker (the real <input type=file>).
  h.pickPdf = async (page, frame, buffer, name = 'lecture.pdf') => {
    await frame.locator('[data-new]').first().click();
    await frame.locator('#f-pdf').waitFor();
    const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 10000 }), frame.locator('#f-pdf').click()]);
    await chooser.setFiles({ name, mimeType: 'application/pdf', buffer });
  };
  h.sheetText = (frame) => frame.evaluate(() => { const b = document.querySelector('.papdf-box'); return b ? b.innerText : ''; });
  h.waitSheet = async (frame, re, what, timeoutMs = 30000) => { let last = '';
    await waitFor(async () => re.test(last = await h.sheetText(frame)), what, { timeoutMs }).catch((e) => { throw new Error(`${e.message}; the sheet read: ${JSON.stringify(last)}`); }); };
  h.press = (frame, id) => frame.locator(`.papdf-box [data-papdf="${id}"]`).click();
  return h;
}
