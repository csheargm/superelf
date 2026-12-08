// iPhone print · iPhone 打印 (owner 2026-11-29: "iPhone printing is not working").
// The shell called window.print() from its broker MESSAGE handler, after the app had rendered every
// page to PNG and the shell had decoded them — seconds after the tap on a phone, outside any user
// gesture, in a different document. iOS returns from print() at once whether or not a sheet showed,
// so the shell answered ok:true and the user saw "Preparing to print" and then nothing.
// Fix (web/index.html, kind 'print'): print directly ONLY while the tap is fresh (measured: transient
// activation + time since the tap); otherwise the shell's own confirm sheet asks once, and its
// 打印 · Print button calls window.print() synchronously inside that tap, in the TOP document.
// Real web.mjs on a throwaway root, the shipped Journal, real touch taps (WebKit with
// PA_E2E_ENGINE=webkit, as CI's iPhone job runs it). window.print is stubbed in the top document
// and records the context it was called from. PA_SHOTS=<dir> saves the sheet at 390/820/1280/1920.
// Without Playwright it FAILS unless PA_E2E_SKIP=1.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { skip, chromium as engine } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';
import { fitProblems } from './helpers-visual.mjs';
import { rmTemp } from './helpers-tmp.mjs';

const SHOTS = process.env.PA_SHOTS || '';
const IPHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 };
const IPAD = { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const desk = (width) => ({ viewport: { width, height: width > 1500 ? 1080 : 850 } });
// Per-page render delay that pushes the print well past the shell's fresh-tap window (a slow phone).
const SLOW_PAGE_MS = 900;

let port, root, web, browser;
function note() {
  const strokes = [];
  for (let y = 0.1; y < 1.0; y += 0.05) { const p = []; for (let x = 0.1; x < 0.9; x += 0.02) p.push([+x.toFixed(3), +y.toFixed(3), 0.5]); strokes.push({ c: '#1a1a1a', w: 0.003, p }); }
  const t = Date.now();
  return { v: 2, id: 'pr1', created: t, updated: t, template: 'plain', bgColor: '#fdfdfb',
    pages: [{ id: 'a', created: t, updated: t, strokes, pageHtml: '', images: [] },
      { id: 'b', created: t, updated: t, strokes: strokes.slice(0, 4), pageHtml: '', images: [] }] };
}
before(async () => {
  if (skip) return;
  port = await freePort(); root = mkWebRoot({ port });
  const ad = path.join(root, 'workspace', 'apps', 'notes'); fs.mkdirSync(ad, { recursive: true });
  for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'workspace', 'apps', 'notes', f), path.join(ad, f));
  const dd = path.join(root, 'workspace', 'data', 'notes'); fs.mkdirSync(dd, { recursive: true });
  const t = Date.now();
  fs.writeFileSync(path.join(dd, 'journal.json'), JSON.stringify({ v: 1, entries: [{ id: 'pr1', created: t, updated: t, title: 'Print me' }] }));
  fs.writeFileSync(path.join(dd, 'entry-pr1.json'), JSON.stringify(note()));
  web = startWeb(root); await waitReady(port);
  browser = await engine.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); if (root) rmTemp(root); });

// window.print in the TOP document: records whether it ran inside a real tap and what it would print.
function stubPrint() {
  if (window.top !== window) return;
  window.__printCalls = [];
  window.print = () => {
    const ev = window.event;
    const pages = [...document.querySelectorAll('#printRoot img')].map((im) => {
      const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
      if (!c.width) return { w: 0, dark: 0 };
      const g = c.getContext('2d'); g.drawImage(im, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data;
      let dark = 0; for (let o = 0; o < d.length; o += 4 * 97) if (d[o] < 100 && d[o + 1] < 100 && d[o + 2] < 100) dark++;
      return { w: c.width, dark };
    });
    window.__printCalls.push({ active: !!(navigator.userActivation && navigator.userActivation.isActive),
      trustedTap: !!(ev && ev.isTrusted && ev.type === 'click'), printing: document.documentElement.classList.contains('pa-printing'), pages });
  };
}
async function openNote(opts) {
  const ctx = await browser.newContext(opts);
  await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed app frame has no storage */ } }, OWNER_TOKEN);
  await ctx.addInitScript(stubPrint);
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'));
  await page.evaluate(() => openApp(UID, 'notes', 'notes'));
  let frame = null;
  for (let i = 0; i < 200 && !frame; i++) { frame = page.frames().find((f) => f.url().includes('/app/owner/notes/')) || null; if (!frame) await page.waitForTimeout(50); }
  assert.ok(frame, 'the Journal loaded');
  await frame.waitForFunction(() => window.PAPrint && typeof openEntry === 'function' && document.querySelector('.pan-hprint'), null, { timeout: 30000 });
  await page.waitForTimeout(500);   // the Journal's boot settles
  await frame.evaluate(() => openEntry('pr1'));
  await frame.waitForFunction(() => !document.querySelector('.pac-drawerhost.on'), null, { timeout: 10000 }).catch(() => { /* a wide page keeps its list docked: not in the way of the bar */ });
  await page.waitForTimeout(800);   // the note's pages load
  for (let i = 0; i < 8 && await frame.locator('.pat-tip button').count(); i++) await frame.locator('.pat-tip button').first().click();
  return { ctx, page, frame };
}
async function tapIn(page, frame, sel) {
  const box = await page.locator('#fr').boundingBox();
  const r = await frame.evaluate((s) => { const b = document.querySelector(s).getBoundingClientRect(); return b.width ? [b.x + b.width / 2, b.y + b.height / 2] : null; }, sel);
  assert.ok(r, `${sel} is on screen`);
  await page.touchscreen.tap(box.x + r[0], box.y + r[1]);
}
// The way a user prints now (ADR 0053): the floating toolbar's ⋯ → 打印 · Print, at every width. A Journal on a phone
// may still hold its note list over the page; the first tap only puts it away (as for a user).
async function pressPrint(page, frame) {
  const state = () => frame.evaluate(() => {
    const vis = (e) => { const r = e && e.getBoundingClientRect(); return !!(r && r.width && r.height && r.top >= 0 && r.bottom <= innerHeight); };
    return { row: vis(document.querySelector('.panf-menu.on [data-panf=print]')), open: !!document.querySelector('.panf-menu.on'),
      more: vis(document.querySelector('.panf-more')), drawer: !!document.querySelector('.pac-drawerhost.on') };
  });
  let st = await state();
  for (let i = 0; i < 10 && !st.row; i++) {
    if (!st.open && st.more) await tapIn(page, frame, '.panf-more');
    await page.waitForTimeout(300);
    st = await state();
  }
  assert.ok(st.row, 'the ⋯ menu shows 打印 · Print: ' + JSON.stringify(st));
  await tapIn(page, frame, '.panf-menu.on [data-panf=print]');
  // The Journal's ⋯ → Print opens the date-range sheet (From / To = today, the note's day): its Print is the tap that prints.
  await frame.waitForFunction(() => { const d = document.querySelector('dialog.paprr'); return d && d.open; }, null, { timeout: 5000 });
  for (let i = 0; i < 4 && await frame.locator('.pat-tip button').count(); i++) await frame.locator('.pat-tip button').first().click();   // the sheet's one-time tip
  await tapIn(page, frame, 'dialog.paprr .paprr-go');
}
const slowRender = (frame) => frame.evaluate((ms) => { const o = HTMLCanvasElement.prototype.toDataURL;
  HTMLCanvasElement.prototype.toDataURL = function (...a) { const s = performance.now(); while (performance.now() - s < ms); return o.apply(this, a); }; }, SLOW_PAGE_MS);
const calls = (page) => page.evaluate(() => window.__printCalls);
const sheetOpen = (page) => page.evaluate(() => document.getElementById('actConfirm').open);
function assertGoodPrint(c, label) {
  assert.ok(c.active, `${label}: print() ran with user activation`);
  assert.ok(c.printing, `${label}: the print surface is up`);
  assert.equal(c.pages.length, 2, `${label}: both note pages are on the print surface`);
  for (const p of c.pages) assert.ok(p.w > 1000 && p.dark > 20, `${label}: a real, non-blank page (${p.w}px, ${p.dark} ink samples)`);
}
const shot = (page, name) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, name + '.png') }) : null);

test('iPhone: a slow render no longer prints from a dead tap — the shell sheet\'s Print tap calls print() inside that tap', { skip, timeout: 120000 }, async () => {
  const { ctx, page, frame } = await openNote(IPHONE);
  try {
    await slowRender(frame);
    await pressPrint(page, frame);
    await page.waitForFunction(() => document.getElementById('actConfirm').open, null, { timeout: 30000 });
    assert.deepEqual(await calls(page), [], 'nothing printed from the stale tap');
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('pa-printing')), false,
      'print CSS is off while the sheet waits (a Ctrl+P now prints the app, not an unconfirmed note)');
    assert.equal(await page.evaluate(() => !!document.getElementById('prPageSize')), false, 'nor the note\'s paper rule');
    assert.match(await page.locator('#acOk').textContent(), /打印|Print/, 'the sheet\'s button prints');
    assert.deepEqual(await fitProblems(page, '#actConfirm'), [], 'the sheet fits at 390 with nothing cut');
    await shot(page, 'print-sheet-390');
    const ok = await page.locator('#acOk').boundingBox();
    await page.touchscreen.tap(ok.x + ok.width / 2, ok.y + ok.height / 2);
    await page.waitForFunction(() => window.__printCalls.length === 1);
    const [c] = await calls(page);
    assert.ok(c.trustedTap, 'print() was called synchronously inside the trusted tap on 打印 · Print');
    assertGoodPrint(c, 'iPhone sheet');
    assert.equal(await sheetOpen(page), false, 'the sheet closed');
    await frame.waitForFunction(() => !document.querySelector('.pan-hprint').disabled);
  } finally { await ctx.close(); }
});

test('iPhone: Cancel on the sheet prints nothing, says so, and takes the print surface down', { skip, timeout: 120000 }, async () => {
  const { ctx, page, frame } = await openNote(IPHONE);
  try {
    await slowRender(frame);
    await pressPrint(page, frame);
    await page.waitForFunction(() => document.getElementById('actConfirm').open, null, { timeout: 30000 });
    const cb = await page.locator('#acCancel').boundingBox();
    await page.touchscreen.tap(cb.x + cb.width / 2, cb.y + cb.height / 2);
    await frame.waitForFunction(() => !document.querySelector('.pan-hprint').disabled);
    assert.deepEqual(await calls(page), [], 'no print');
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('pa-printing')), false, 'surface torn down');
    // The date-range sheet stays open with the reason, so the user can print again or close it.
    await frame.waitForFunction(() => /取消|cancel/i.test((document.querySelector('.paprr-msg') || {}).textContent || ''), null, { timeout: 5000 });
    assert.ok(await frame.evaluate(() => document.querySelector('dialog.paprr').open), 'the user is told it was cancelled, in the sheet');
  } finally { await ctx.close(); }
});

// GPT review round 1: a second print request while the sheet waits used to swap the pages behind the
// pending prompt and leave the first request hanging forever. Now the newer job owns the surface and
// the sheet; the older one answers 'cancelled' and never tears the newer job down.
test('two print requests while the sheet waits: the first answers cancelled, the second prints its own page', { skip, timeout: 120000 }, async () => {
  const { ctx, page, frame } = await openNote(IPHONE);
  try {
    const png = (n) => frame.evaluate((n) => { const c = document.createElement('canvas'); c.width = 1200; c.height = 1600;
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#000'; g.fillRect(0, 0, 1200, 200 * n);
      return c.toDataURL('image/png'); }, n);
    const [p1, p2] = [await png(1), await png(3)];
    await frame.evaluate((p) => { window.__r1 = PA.req('print', { paper: 'letter', pages: [{ png: p }] }); }, p1);
    await page.waitForFunction(() => document.getElementById('actConfirm').open, null, { timeout: 30000 });
    // GPT round 2: the first sheet dies the moment the newer job takes the surface, before that job's decode ends.
    await page.evaluate(() => { window.__staleOk = document.getElementById('acOk').onclick; });   // the FIRST sheet's Print
    await frame.evaluate((p) => { window.__r2 = PA.req('print', { paper: 'letter', pages: [{ png: p }, { png: p }] }); }, p2);
    const r1 = await frame.evaluate(() => window.__r1);
    await page.evaluate(() => window.__staleOk && window.__staleOk());
    assert.deepEqual(await calls(page), [], 'a stale Print handler from the first sheet prints nothing');
    assert.equal(r1.code, 'cancelled', 'the superseded request answers instead of hanging');
    await page.waitForFunction(() => document.getElementById('actConfirm').open && document.querySelectorAll('#printRoot img').length === 2);
    const ok = await page.locator('#acOk').boundingBox();
    await page.touchscreen.tap(ok.x + ok.width / 2, ok.y + ok.height / 2);
    await page.waitForFunction(() => window.__printCalls.length === 1);
    const r2 = await frame.evaluate(() => window.__r2);
    assert.equal(r2.ok, true); assert.equal(r2.pages, 2);
    const [c] = await calls(page);
    assert.ok(c.trustedTap && c.printing, 'printed inside the tap with the surface up');
    assert.equal(c.pages.length, 2, 'the newer job\'s pages, not the first one\'s');
  } finally { await ctx.close(); }
});

test('a fast render still prints in ONE tap (iPhone and iPad): no sheet while the tap is fresh', { skip, timeout: 120000 }, async () => {
  for (const [name, opts] of [['iPhone', IPHONE], ['iPad', IPAD]]) {
    const { ctx, page, frame } = await openNote(opts);
    try {
      await pressPrint(page, frame);
      await page.waitForFunction(() => window.__printCalls.length === 1, null, { timeout: 30000 });
      assert.equal(await sheetOpen(page), false, `${name}: no extra sheet`);
      assertGoodPrint((await calls(page))[0], name);
    } finally { await ctx.close(); }
  }
});

test('the print sheet fits at 820 / 1280 / 1920', { skip, timeout: 180000 }, async () => {
  for (const [w, opts] of [[820, IPAD], [1280, desk(1280)], [1920, desk(1920)]]) {
    const { ctx, page, frame } = await openNote(opts);
    try {
      await slowRender(frame);
      await frame.evaluate(() => document.querySelector('.pan-hprint').click());   // no tap at all: the sheet must show
      await page.waitForFunction(() => document.getElementById('actConfirm').open, null, { timeout: 30000 });
      assert.deepEqual(await fitProblems(page, '#actConfirm'), [], `the sheet fits at ${w}`);
      await shot(page, `print-sheet-${w}`);
      await page.locator('#acOk').click();
      await page.waitForFunction(() => window.__printCalls.length === 1);
      const [c] = await calls(page);
      assert.ok(c.trustedTap, `${w}: print() inside the click`);
      assertGoodPrint(c, String(w));
    } finally { await ctx.close(); }
  }
});
