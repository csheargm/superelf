// Printing a Journal note on an iPhone = a PDF to the Share sheet · iPhone 打印 = 分享 PDF (web/print-share.js)
// [webkit-ci]: runs in the macOS WebKit job (it launches WebKit itself, which the job selection does not otherwise see).
//
// Real web.mjs on a throwaway root, the shipped Journal, WebKit with an iPhone profile (R6). The Share
// sheet cannot be shown headless, so navigator.share/canShare are replaced by a model of iOS:
//   fresh   — share is accepted (the gesture survived the render);
//   gesture — the brokered call is refused (NotAllowedError), as on a real iPhone once the render has
//             spent the tap; a later call is accepted only inside a fresh tap: ONE "Ready" tap;
//   abort   — the person closes the sheet: a cancel, never reported as an error or a success.
// Desktop (no share with files) is covered by test/print-iphone-e2e.test.mjs: that path is unchanged.
// Without Playwright's WebKit the file FAILS, unless PA_E2E_SKIP=1 (see test/helpers-e2e-gate.mjs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers-app.mjs';
import { missingReason, resolveSkip } from './helpers-e2e-gate.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';

async function loadWebkit() {
  const spec = process.env.PA_PLAYWRIGHT;
  if (spec) return (await import(pathToFileURL(spec).href)).webkit;
  try { return (await import('playwright')).webkit; } catch { return null; /* reported by missingReason() */ }
}
const webkit = await loadWebkit();
const skip = resolveSkip(await missingReason(webkit));
const IPHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };

let port, web, browser;
before(async () => {
  if (skip) return;
  port = await freePort(); const root = mkWebRoot({ port });
  const app = path.join(root, 'workspace', 'apps', 'notes'); fs.mkdirSync(app, { recursive: true });
  for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'shared-apps', 'notes', f), path.join(app, f));
  const d = path.join(root, 'workspace', 'data', 'notes'); fs.mkdirSync(d, { recursive: true });
  const t = Date.now(), strokes = [{ p: [[0.1, 0.1, 0.5], [0.5, 0.3, 0.5]], c: '#1c1e1d', w: 0.004, t: 'pen' }];
  fs.writeFileSync(path.join(d, 'entry-pr.json'), JSON.stringify({ v: 2, id: 'pr', created: t, updated: t, template: 'plain',
    pages: [{ id: 'p0', created: t, updated: t, strokes, pageHtml: '', images: [] }] }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [{ id: 'pr', title: 'Print me', created: t, updated: t, preview: '' }] }));
  web = startWeb(root); await waitReady(port);
  browser = await webkit.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); });

async function shareOnce(mode) {
  const ctx = await browser.newContext(IPHONE);
  await ctx.addInitScript(([tok, m]) => {
    try { localStorage.setItem('pa_session', tok); } catch { /* the sandboxed app frame has no storage */ }
    if (window !== top) return;
    window.__shared = []; window.__prints = 0;
    window.print = () => { window.__prints++; };
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true });
    Object.defineProperty(navigator, 'canShare', { value: (d) => !!(d && d.files && d.files.length), configurable: true });
    Object.defineProperty(navigator, 'share', { configurable: true, value: (d) => {
      window.__calls = (window.__calls || 0) + 1;
      const fresh = !!(navigator.userActivation && navigator.userActivation.isActive);
      // The first call is the brokered one: on a real iPhone the render has spent the tap by then.
      if (m === 'sync' && (window.__calls === 1 || !fresh)) throw new DOMException('no gesture', 'NotAllowedError');
      if (m === 'gesture' && (window.__calls === 1 || !fresh)) return Promise.reject(new DOMException('no gesture', 'NotAllowedError'));
      if (m === 'abort') return Promise.reject(new DOMException('closed', 'AbortError'));
      const f = d.files[0];
      return f.arrayBuffer().then((b) => { window.__shared.push({ name: f.name, type: f.type, size: b.byteLength,
        head: String.fromCharCode(...new Uint8Array(b.slice(0, 8))) }); });
    } });
  }, [OWNER_TOKEN, mode]);
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'));
  await page.evaluate(() => openApp('owner', 'notes', 'Journal'));
  let frame = null;
  for (let i = 0; i < 200 && !frame; i++) { frame = page.frames().find((f) => f.url().includes('/app/owner/notes/')) || null; if (!frame) await page.waitForTimeout(50); }
  assert.ok(frame, 'the Journal frame loaded');
  // Boot already opens the only entry. A competing openEntry can set its title
  // while the boot read still holds the write lock and Print refuses the placeholder.
  await frame.waitForFunction(() => !!window.PANotesBoot);
  await frame.evaluate(() => window.PANotesBoot);
  assert.deepEqual(await frame.evaluate(() => [curId, pad.loadState().status, document.querySelector('.pan-htitle').textContent]),
    ['pr', 'loaded', 'Print me']);
  await frame.evaluate(() => document.querySelector('.pan-hprint').click());
  return { ctx, page, frame };
}
const btnFree = (frame) => frame.waitForFunction(() => !document.querySelector('.pan-hprint').disabled, null, { timeout: 20000 });
const flashText = (frame) => frame.evaluate(() => (document.querySelector('.pan-flash') || {}).textContent || '');

test('iPhone, gesture kept: the note goes to the Share sheet as a PDF, no print dialog', { skip, timeout: 60000 }, async () => {
  const { ctx, page, frame } = await shareOnce('fresh');
  await btnFree(frame);
  const s = await page.evaluate(() => window.__shared);
  assert.equal(s.length, 1);
  assert.equal(s[0].type, 'application/pdf');
  assert.equal(s[0].name, 'Print me.pdf');
  assert.ok(s[0].head.startsWith('%PDF-1.4'), 'a real PDF');
  assert.ok(s[0].size > 2000, 'with the page image in it');
  assert.equal(await page.evaluate(() => window.__prints), 0, 'window.print is not used');
  assert.ok(!/fail|could not|无法/i.test(await flashText(frame)), 'no error spoken');
  await ctx.close();
});

for(const denial of ['gesture','sync']) test('iPhone, gesture spent ('+denial+'): one "Ready" tap shares inside the tap', { skip, timeout: 60000 }, async () => {
  const { ctx, page, frame } = await shareOnce(denial);
  await page.waitForFunction(() => document.querySelector('#actConfirm').open, null, { timeout: 20000 });
  assert.match(await page.textContent('#acOk'), /Ready|已准备好/);   // PALang shows one language of the label
  const box = await page.locator('#acOk').boundingBox();
  assert.ok(box && box.height >= 32 && box.x >= 0 && box.x + box.width <= 390, 'the Ready button sits on a 390 px screen');
  await page.tap('#acOk');
  await btnFree(frame);
  assert.equal((await page.evaluate(() => window.__shared)).length, 1, 'shared inside the tap');
  assert.equal(await page.evaluate(() => window.__prints), 0);
  assert.ok(!/fail|could not|无法/i.test(await flashText(frame)), 'no error spoken');
  await ctx.close();
});

test('control: closing the Share sheet is a cancel, spoken as such, never a success', { skip, timeout: 60000 }, async () => {
  const { ctx, page, frame } = await shareOnce('abort');
  await btnFree(frame);
  assert.match(await flashText(frame), /cancelled/i);
  assert.equal(await page.evaluate(() => window.__prints), 0, 'no print fallback after a cancel');
  await ctx.close();
});
