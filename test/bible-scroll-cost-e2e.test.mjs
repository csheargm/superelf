// Bible scrolling stays light (owner iPad 2026-12-18: "the scrolling of Bible verse is sluggish", a regression), end to end
// in a REAL browser (R6): the real web.mjs on a throwaway root (never the live node), the real shell with its local-first
// save on the browser's own IndexedDB, and the SHIPPED Bible. Two measured causes, each pinned as an INVARIANT, not a time:
//   1. every Bible save (a verse stroke, a highlight, the reading record) read the WHOLE local-save store, every notebook's
//      full text, on the main thread the Bible frame shares (since v5.62): now a save reads only its own app's rows;
//   2. a first-use tip on screen re-measured the whole page (every text node) on EVERY scroll frame: now it slides with its
//      anchor and is measured once the scroll stops.
// PA_E2E_ENGINE=webkit runs it in WebKit (iPad Safari's engine). [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';

let port, web, browser, root;
const SLUG = 'bible';
before(async () => {
  if (skip) return;
  port = await freePort(); root = mkWebRoot({ port });
  fs.symlinkSync(path.join(ROOT, 'bible-data'), path.join(root, 'bible-data'));
  const d = path.join(root, 'workspace', 'apps', SLUG); fs.mkdirSync(d, { recursive: true });
  for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'shared-apps', 'bible', f), path.join(d, f));
  fs.mkdirSync(path.join(root, 'workspace', 'data', SLUG, 'notes'), { recursive: true });
  web = startWeb(root); await waitReady(port, { timeoutMs: 60000 });   // bounded (R19)
  browser = await chromium.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); });

// Counted in every frame from the first script: whole-store reads of the local-save rows (getAll with no key range), and
// whole-page text walks (createTreeWalker: the tip placement's texts(); nothing else in the Bible walks the page).
const COUNTERS = () => {
  window.__whole = 0; window.__walks = 0;
  const ga = IDBObjectStore.prototype.getAll;
  IDBObjectStore.prototype.getAll = function (q, n) { if (q === undefined && (this.name === 'rows' || this.name === 'adds')) window.__whole++; return ga.apply(this, arguments); };
  const tw = Document.prototype.createTreeWalker;
  Document.prototype.createTreeWalker = function () { window.__walks++; return tw.apply(this, arguments); };
};
async function open({ tips }) {
  const ctx = await browser.newContext({ viewport: { width: 820, height: 1180 }, hasTouch: true });
  await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed frame has no storage */ } }, OWNER_TOKEN);
  await ctx.addInitScript(COUNTERS);
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'));
  await page.evaluate((s) => openApp(UID, s, s), SLUG);
  let frame = null;
  for (let i = 0; i < 200 && !frame; i++) { frame = page.frames().find((f) => f.url().includes(`/app/owner/${SLUG}/`)) || null; if (!frame) await page.waitForTimeout(50); }
  assert.ok(frame, 'bible frame loaded');
  await frame.waitForFunction(() => document.querySelectorAll('.verse').length > 5 && !ANN_LOADING && typeof drawPad !== 'undefined' && drawPad);
  if (!tips) await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: [...new Set(['app-own-bar', 'settings-openAi', ...PATips.registered().map((t) => t.id)])] }));
  await frame.evaluate(() => goChapter(42, 7));   // John 7: 53 bilingual verses
  await frame.waitForFunction(() => document.getElementById('end-next') && !ANN_LOADING);
  return { ctx, page, frame };
}
function stroke(frame, i) {   // one Pencil stroke across a verse line, as the engine would send it
  return frame.evaluate((k) => {
    const line = document.querySelectorAll('.verse .ven')[k]; line.scrollIntoView({ block: 'center' });
    const r = line.getBoundingClientRect(), y = r.top + r.height / 2;
    const ev = (t, x, b) => new PointerEvent(t, { pointerType: 'pen', pointerId: 7, isPrimary: true, bubbles: true, cancelable: true, clientX: x, clientY: y, buttons: b, pressure: b ? 0.5 : 0 });
    const at = document.elementFromPoint(r.left + 20, y); at.dispatchEvent(ev('pointerdown', r.left + 20, 1));
    for (let x = 30; x <= 120; x += 15) window.dispatchEvent(ev('pointermove', r.left + x, 1));
    at.dispatchEvent(ev('pointerup', r.left + 120, 0));
  }, i);
}

// FIRST in this file: the other test marks every tip seen, and tipsSeen lives on this throwaway server.
test('with a first-use tip on screen, scrolling the verses never walks the whole page per frame', { skip, timeout: 120000 }, async () => {
  const { ctx, frame } = await open({ tips: true });
  try {
    await frame.waitForFunction(() => PATips.current() !== null, null, { timeout: 15000 });
    await frame.evaluate(() => PATips.whenIdle());
    const walks = await frame.evaluate(async () => {
      const v = document.getElementById('verses'), frameDone = () => new Promise((r) => requestAnimationFrame(() => r()));
      await frameDone(); window.__walks = 0; let n = 0;
      for (let i = 0; i < 30 && PATips.current() !== null; i++) { v.scrollTop += 4; n++; await frameDone(); }   // a slow drag: the tip's anchor stays on screen
      return { walks: window.__walks, frames: n, tip: PATips.current() };
    });
    assert.ok(walks.frames >= 10, `CONTROL: the tip stayed up for ${walks.frames} scroll frames`);
    assert.ok(walks.walks <= 1, `whole-page walks over ${walks.frames} scroll frames: ${walks.walks}`);
  } finally { await ctx.close(); }
});

test('a verse stroke saves without reading the whole local-save store', { skip, timeout: 120000 }, async () => {
  const { ctx, page, frame } = await open({ tips: false });
  try {
    await page.waitForTimeout(4000);   // past the boot's one full sync (LS_BOOT_IDLE_MS): that read is by design, once
    const ink0 = await frame.evaluate(() => INK.groups().length);
    await page.evaluate(() => { window.__whole = 0; });
    for (let i = 0; i < 3; i++) { await stroke(frame, 3 + 4 * i); await page.waitForTimeout(300); }
    await frame.waitForFunction((n) => INK.groups().length >= n + 3, ink0, { timeout: 10000 });
    await page.waitForTimeout(1000);   // every save's reads have run
    const whole = await page.evaluate(() => window.__whole);
    assert.equal(whole, 0, `whole-store reads during 3 verse strokes: ${whole}`);
  } finally { await ctx.close(); }
});
