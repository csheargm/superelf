// The real-browser harness for the note-link suites · 笔记链接的真实浏览器测试工具
//
// Shared by test/note-link-e2e.test.mjs (the Link button, end to end) and
// test/note-link-gate-e2e.test.mjs (which apps may open links). One server per test FILE: the REAL
// web.mjs on a throwaway root (test/helpers-web.mjs — never the live node, never live data), the
// real shell in Chromium, and the shipped Journal (shared-apps/notes) in the shell's sandboxed iframe.
//
// Playwright is NOT a dependency of this repo (no node_modules, by design). Set PA_PLAYWRIGHT to an
// installed copy's index.mjs, e.g.
//   PA_PLAYWRIGHT=/path/to/node_modules/playwright/index.mjs node --test test/note-link-e2e.test.mjs
// Without a loadable Playwright AND its browser binary the e2e files FAIL at import (R14: a skip
// that looks like a clean run is vacuous success). Opt out explicitly with PA_E2E_SKIP=1 (CI does,
// as it installs no dependencies); then the tests SKIP and say why. Setup: docs/TODO.md "E2E setup".
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { missingReason, resolveSkip } from './helpers-e2e-gate.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, waitFor, OWNER_TOKEN } from './helpers-web.mjs';
import { readNoteJson } from '../lib/page-store.mjs';   // a note saved by pages reads as written (ADR 0056)

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// PA_E2E_ENGINE=webkit (or firefox) runs the same suites in that engine — webkit is iPad Safari's.
// The export keeps the name `chromium` so the suites need no edit; the default engine is Chromium.
const ENGINE = process.env.PA_E2E_ENGINE || 'chromium';
async function loadChromium() {
  const spec = process.env.PA_PLAYWRIGHT;
  if (spec) return (await import(pathToFileURL(spec).href))[ENGINE];   // asked for, so a failure is loud
  try { return (await import('playwright'))[ENGINE]; } catch { return null; /* reported by missingReason() below */ }
}
// THE DEVICE LANGUAGE (ADR 0048): a real node shows ONE language, the device's unless the account chose. The suites
// run as a 中文 device (zh-CN) unless a context names its own locale, and assert the 中文 side they see. No node-wide
// both-at-once switch exists for tests to lean on (feedback: test harness fidelity).
export const E2E_LOCALE = 'zh-CN';
const withLocale = (o) => ({ locale: E2E_LOCALE, ...(o || {}) });
export function localed(engine) {   // also for a suite that loads another engine itself
  if (!engine) return engine;
  const wrapBrowser = (b) => { const nc = b.newContext.bind(b), np = b.newPage.bind(b);
    b.newContext = (o) => nc(withLocale(o)); b.newPage = (o) => np(withLocale(o)); return b; };
  return new Proxy(engine, { get(t, k) {
    if (k === 'launch') return async (...a) => wrapBrowser(await t.launch(...a));
    if (k === 'launchPersistentContext') return (dir, o) => t.launchPersistentContext(dir, withLocale(o));
    const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; } });
}
export const chromium = localed(await loadChromium());
export const skip = resolveSkip(await missingReason(chromium));

export const TARGET = 'https://example.com/';           // never fetched: the context routes it to a stub
export const SAVED = `<a href="${TARGET}" target="_blank" rel="noopener noreferrer">example</a>`;
export let port;                                         // live binding: set by setup()
let root, web, browser;

// The Journal, as shipped, under each slug in `slugs` (a slug off the link list is a control).
export async function setup({ slugs = ['notes'], extraConfig, from = path.join('shared-apps', 'notes') } = {}) {   // from: the Journal copy to install (the template carries ownBar)
  if (skip) return;
  port = await freePort(); root = mkWebRoot({ port, extraConfig });
  for (const slug of slugs) {
    const app = path.join(root, 'workspace', 'apps', slug);
    fs.mkdirSync(app, { recursive: true });
    for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(REPO, from, f), path.join(app, f));
  }
  web = startWeb(root); await waitReady(port);
  browser = await chromium.launch();
}
// This root's Journal data folder, for a suite that seeds notes on disk before the app opens (note-yearbook-e2e).
export const notesDir = (slug = 'notes') => path.join(root, 'workspace', 'data', slug);
export async function teardown() { if (browser) await browser.close(); if (web) await stopWeb(web); }

// Every page's pageHtml in every note the Journal wrote to THIS root's disk.
export function savedPages() {
  const out = [];
  const walk = (d) => { if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!e.name.startsWith('.')) walk(p); }   // .ps holds a note's pages (lib/page-store.mjs): read through the note
      else if (e.name.endsWith('.json')) { try { const j = readNoteJson(p);
        if (Array.isArray(j.pages)) for (const pg of j.pages) out.push(String(pg.pageHtml || '')); } catch { /* a half-written file: read again on the next poll */ } }
    } };
  walk(path.join(root, 'workspace', 'data'));
  return out.join('\n');
}
export const onDisk = (pred, what) => waitFor(() => pred(savedPages()), what, { timeoutMs: 10000 });
// The Journal's note index (written 600 ms after a note's first save): a reload before it lands
// reopens on a blank page, as it would for a user who closed the app that fast.
export const indexed = () => waitFor(() => { try { return readNoteJson(path.join(root, 'workspace', 'data', 'notes', 'journal.json')).entries.length > 0; }
  catch { return false; /* not written yet */ } }, 'the Journal index lists the note', { timeoutMs: 10000 });

// Use a running midyear clock for multi-day Journal fixtures. January seeds must
// precede today in the same annual book, even when CI runs on New Year's Day.
export const journalToday = new Date(new Date().getFullYear(), 5, 15, 12).getTime();
const journalOffset = journalToday - Date.now();
export const journalNow = () => Date.now() + journalOffset;
export async function journalContext(opts = {}) {
  const ctx = await newContext({ timezoneId: Intl.DateTimeFormat().resolvedOptions().timeZone, ...opts });
  // Shift only calendar time. Preserve native animation, gesture and network timing.
  await ctx.addInitScript(offset => {
    const RealDate = Date;
    window.Date = class extends RealDate {
      static now() { return RealDate.now() + offset; }
      constructor(...a) { super(...(a.length ? a : [RealDate.now() + offset])); }
    };
  }, journalOffset);
  return ctx;
}

export async function newContext(opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 850 }, ...opts });
  // The shell's session, as a sign-in would leave it. Throws in the sandboxed app frame (opaque origin).
  await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the app's sandboxed frame has no storage */ } }, OWNER_TOKEN);
  await ctx.route('https://example.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<p>stub</p>' }));
  return ctx;
}
// A routed request passed on to the test node, on a connection of its own (`connection: close`). Every route handler
// that fetches does it this way (test/route-fetch-fresh.test.mjs). Playwright's fetch keeps sockets alive in one pool for
// the whole process, and Node 22's server closes an idle one after 6 s (keepAliveTimeout 5 s + 1 s buffer, measured on
// v22.24). A fetch about 6 s after the last one (the previous test's page load) took a socket the server was closing:
// ECONNRESET, the page never arrived, and the test failed "the Journal frame loaded" (CI webkit 2026-12-16,
// note-review-1215; local WebKit under load, note-flip-redraws). Measured with Playwright's fetch at 6.0 s pauses: 12
// resets in 120 requests kept alive, 0 in 120 with `connection: close`.
export const fetchFresh = (route) => route.fetch({ headers: { ...route.request().headers(), connection: 'close' } });
// The Journal's page as served, passed through `edit` (a suite's test-only instrumentation), in this context. ONE copy for
// every suite that counts the page's painters (R3).
export const JOURNAL_PAGE = /\/app\/owner\/notes\/(index\.html)?(\?.*)?$/;
export function routeJournal(ctx, edit) {
  return ctx.route(JOURNAL_PAGE, async (route) => {
    const resp = await fetchFresh(route);
    const body = edit(await resp.text());
    await route.fulfill({ response: resp, body, headers: { ...resp.headers(), 'content-length': String(Buffer.byteLength(body)) } });
  });
}
export async function openJournal(page, { touch = false, slug = 'notes' } = {}) {
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'));
  // The shell's list of apps that may open links (LINK_APPS) is loaded: a tap before it is refused.
  await page.waitForFunction(() => LINK_APPS.size > 0);
  await page.evaluate((s) => openApp('owner', s, 'Journal'), slug);
  let frame = null;
  await page.waitForFunction((s) => document.querySelector('#fr').src.includes(`/app/owner/${s}/`), slug);
  // 15 s, as the waits around it (was 5 s: a loaded run with a routed app page ran out, chromium local, load ~60).
  for (let i = 0; i < 300 && !frame; i++) { frame = page.frames().find((f) => f.url().includes(`/app/owner/${slug}/`)) || null; if (!frame) await page.waitForTimeout(50); }
  assert.ok(frame, 'the Journal frame loaded');
  await frame.waitForFunction(() => window.PANote && document.querySelector('.pan-mtext') && !document.querySelector('.pan-lock.on'));
  await frame.evaluate(() => window.PANotesBoot);                            // boot done, the docked list included: it used to dock AFTER the check below and cover the strip (CI webkit)
  await page.waitForTimeout(300);                                            // the note's load settles
  // These flows test links, not the bar: hold it shown so its idle hide (ADR 0035, which gives the bar's
  // height back and moves the page) cannot shift a word between measuring it and tapping it.
  await frame.evaluate(() => { if (window.PAAppBar && PAAppBar.state().mounted) PAAppBar.hold(true); });
  // A Journal with notes opens with its list docked beside the page, and the first tap anywhere
  // closes it — shifting the page under the finger. A user taps once to put it away; so does this.
  if (await putListAway(page, frame, touch)) await page.waitForTimeout(300);   // kept as before for the suites that share this helper
  return frame;
}
// The docked list, if it is beside the page, put away by one tap on empty paper (as a user does), and the page
// done widening. A test that measures a spot on the page calls it right before measuring. Returns whether it tapped.
export async function putListAway(page, frame, touch = false) {
  const docked = await frame.evaluate(() => !!document.querySelector('.pac-drawerhost.on'));
  if (docked) {
    const box = await page.locator('#fr').boundingBox();
    const at = { x: box.x + box.width - 40, y: box.y + box.height / 2 };   // empty paper, clear of the bars
    // A tap that lands before the list has armed its close-on-tap is lost, as a user's would be, and the user taps
    // again (CI 2026-12-12, runs 48920441707 and 48923005704: one tap, then 30 s waiting for a list that stayed). Up to
    // 3 taps, each given 3 s, then the original wait reports a list that never goes.
    for (let i = 0; i < 3 && await frame.evaluate(() => !!document.querySelector('.pac-drawerhost.on')); i++) {
      if (touch) await page.touchscreen.tap(at.x, at.y); else await page.mouse.click(at.x, at.y);
      await frame.waitForFunction(() => !document.querySelector('.pac-drawerhost.on'), null, { timeout: 3000 }).catch(() => { /* tapped again, then asserted below */ });
    }
    await frame.waitForFunction(() => !document.querySelector('.pac-drawerhost.on'), null, { timeout: 5000 });
  }
  await layoutSettled(frame);
  return docked;
}
// The page has stopped moving: no finite CSS transition/animation still running (the docked list sliding away
// widens the page). A box read mid-slide sends a tap to the wrong spot; a fixed sleep lost that race in CI WebKit.
export async function layoutSettled(frame) {
  await frame.waitForFunction(() => !document.getAnimations().some((a) => a.playState === 'running' && a.effect?.getComputedTiming().iterations !== Infinity),
    null, { timeout: 10000 });
}
// Page coordinates of a word (or of the first link) inside the app frame.
export async function wordAt(page, frame, word) {
  const box = await page.locator('#fr').boundingBox();
  const r = await frame.evaluate((w) => {
    const tl = document.querySelector('.pan-textlayer');
    const it = document.createTreeWalker(tl, NodeFilter.SHOW_TEXT);
    for (let n; (n = it.nextNode());) { const i = n.nodeValue.indexOf(w); if (i < 0) continue;
      const rg = document.createRange(); rg.setStart(n, i); rg.setEnd(n, i + w.length);
      const b = rg.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; }
    return null; }, word);
  assert.ok(r, `"${word}" is on the page`);
  return { x: box.x + r.x, y: box.y + r.y };
}
export const layerHtml = (frame) => frame.evaluate(() => document.querySelector('.pan-textlayer').innerHTML);
export const flashText = (frame) => frame.evaluate(() => { const f = document.querySelector('.pan-flash.on'); return f ? f.textContent : ''; });
export const linking = (frame) => frame.evaluate(() => document.querySelector('.pan-linkpop').classList.contains('on'));
export const lit = (frame, sel) => frame.evaluate((s) => document.querySelector(s).classList.contains('on'), sel);
// The Text mode button is a toggle, and a mostly-text note now OPENS in Text (openToolFor, d6af038):
// press it only when the page is not already editing, or the press would leave Text mode.
// A float pad (the Journal, ADR 0053) switches Draw / Text with the floating toolbar's ONE mode button; others with their tabs.
const modeSel = async (frame, tab) => ((await frame.evaluate(() => !!document.querySelector('.panf-mode'))) ? '.panf-mode' : tab);
// The Journal's title bar is an overlay, hidden at open (ADR 0053): show it the way a user does, ⋯ → 显示顶栏.
export async function showTopBar(frame) {
  if (!(await frame.evaluate(() => !!document.querySelector('.panf-more')))) return;
  if (await frame.evaluate(() => document.querySelector('.pan').classList.contains('pan-topshow'))) return;
  await frame.locator('.panf-more').click(); await frame.locator('.panf-menu [data-panf=top]').click();
  await frame.waitForFunction(() => document.querySelector('.pan-top').getBoundingClientRect().top >= 0);
}
export async function textMode(frame) {
  if (!(await frame.evaluate(() => !!document.querySelector('.pan-textlayer.pan-txted')))) await frame.locator(await modeSel(frame, '.pan-mtext')).click();
  await frame.waitForSelector('.pan-textlayer.pan-txted');
}
// Draw mode, the way a user gets there from a note that opened in Text: one press of Draw.
export async function drawMode(frame) {
  if (await frame.evaluate(() => !!document.querySelector('.pan-textlayer.pan-txted'))) await frame.locator(await modeSel(frame, '.pan-mdraw')).click();
  await frame.waitForFunction(() => !document.querySelector('.pan-textlayer.pan-txted'));
}
export async function selectWord(page, frame, word) { const p = await wordAt(page, frame, word); await page.mouse.dblclick(p.x, p.y); }
// A page command as the user gives it: ⋯ → 上一页 / 下一页 / 加一页 (k = 'prev' | 'next' | 'add'). The floating toolbar
// has no ‹ › ＋ of its own on a touch device (owner 2026-12-10); a PC (a mouse) has ‹ › in it instead of the ⋯ rows
// (owner 2026-12-17); a pad without the toolbar still has its page bar.
export async function pageCmd(frame, k) {
  if (!(await frame.evaluate(() => !!document.querySelector('.panf-more')))) return frame.locator('.pan-' + k).click();
  if (await frame.evaluate((s) => { const b = document.querySelector(s); return !!b && b.getClientRects().length > 0; }, '.panf .pan-' + k)) return frame.locator('.panf .pan-' + k).click();
  await frame.locator('.panf-more').click(); await frame.locator(`.panf-menu [data-panf=${k}]`).click();
}
