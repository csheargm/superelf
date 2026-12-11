// 一次点按打印 · ONE tap on "This note" prints while a first-use tip is up (R6). [webkit-ci]
// iPad simulator, demo guest, 2026-12-10: the first tap on Print -> This note did nothing and the second printed; on the
// home the first tap on Journal did nothing either. Cause: a tip was closed at the tap's POINTERDOWN (and the shell then
// showed its next tip). iOS WebKit drops a tap's click when the page's visible content changes during the touch, so
// the tap that closed the tip never clicked. Now a finger closes a tip at its click (TAP_NOT_EATEN, web/tips.inline.html).
// Desktop WebKit has no iOS content-change rule, so this pins the cause itself: between the tap's pointerdown and its
// click no tip leaves the page, and that one tap prints. Before the fix the tip went at pointerdown (this file failed).
// Needs PA_PLAYWRIGHT (WebKit); without it the file FAILS (R14) unless PA_E2E_SKIP=1.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers-app.mjs';
import { missingReason, resolveSkip } from './helpers-e2e-gate.mjs';
import { freePort, mkWebRoot, startWeb, stopWeb, waitReady } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';

async function loadWebkit() {
  const spec = process.env.PA_PLAYWRIGHT;
  if (spec) return (await import(pathToFileURL(spec).href)).webkit;
  try { return (await import('playwright')).webkit; } catch { return null; /* reported by missingReason() */ }
}
const webkit = await loadWebkit();
const skip = resolveSkip(await missingReason(webkit));
const LAND = { hasTouch: true, isMobile: false, deviceScaleFactor: 2, viewport: { width: 1210, height: 834 }, locale: 'en-US' };
const DEMO = { enabled: true, auth: { required: false }, ai_calls_per_user_per_day: 80, ai_calls_per_ip_per_day: 800, new_users_per_ip_per_day: 50, app_builds_per_user_per_day: 20, user_disk_mb: 20, total_disk_gb: 5 };
let port, root, web, browser;
// The Journal frame is found by what it runs, not by its URL (the srcdoc route of web/sw-client.js swFrameLoad leaves no
// '/notes/' in any frame URL). On the macOS CI runner a cold demo guest's first open did not take: 60 s later the shell
// was on its home with no app frame at all (CI run 48720578926: #fr had no src, #frame not shown). A user taps the app
// again; so does this, every REOPEN_MS, up to a wall-clock FRAME_MS. A longer wait alone did not help (run 48708911877
// missed 30 s, run 48720578926 missed 60 s). Both values guessed; a pass is not slowed.
const FRAME_MS = 60000, REOPEN_MS = 10000;
const isJournal = (f) => f.evaluate(() => typeof window.PANoteBook !== 'undefined' || !!document.querySelector('.pan-ink')).catch(() => false);   // a frame mid-navigation answers nothing: not it yet
async function journalFrame(page, reopen = null) {
  for (let end = Date.now() + FRAME_MS, next = Date.now() + REOPEN_MS; Date.now() < end;) {
    for (const f of page.frames()) if (f !== page.mainFrame() && await isJournal(f)) return f;
    if (reopen && Date.now() > next) { next = Date.now() + REOPEN_MS; await reopen(); }
    await page.waitForTimeout(50); }
  return null;
}

before(async () => {
  if (skip) return;
  port = await freePort(); root = mkWebRoot({ port, extraConfig: { users: [], demo: DEMO } });
  fs.cpSync(path.join(ROOT, 'workspace.example'), path.join(root, 'workspace.example'), { recursive: true });
  web = startWeb(root); await waitReady(port);
  browser = await webkit.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); if (root) rmTemp(root); });

test('a guest with the Print sheet tip up: ONE tap on This note prints, and no tip leaves mid-tap', { skip, timeout: 180000 }, async () => {
  const ctx = await browser.newContext(LAND);
  try {
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForFunction(() => typeof openApp === 'function' && typeof UID === 'string' && !!UID, null, { timeout: 30000 });
    await page.evaluate(() => openApp(UID, 'notes', 'Journal'));
    const open = () => page.evaluate(() => { if (!document.querySelector('#fr[src], #fr[data-app]')) openApp(UID, 'notes', 'Journal'); }).catch(() => { /* the shell is mid-reload: the next round opens it */ });
    let f = await journalFrame(page, open);
    assert.ok(f, 'the Journal frame loaded');
    await f.waitForFunction(() => window.PANoteBook && typeof pad !== 'undefined' && pad && document.querySelector('.pnsp-pic'), null, { timeout: 30000 });
    await page.waitForTimeout(1500);
    // Every tip seen but the Print sheet's: that one is the tip up when the sheet opens (a fresh guest's case).
    await f.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id).filter((id) => id !== 'print-range-sheet') }));
    // An app page shows one tip per open: reopen so this open's one is free for the Print sheet's.
    await page.waitForTimeout(500); await f.evaluate(() => location.reload()); await page.waitForTimeout(500);
    f = await journalFrame(page);
    await f.waitForFunction(() => window.PANoteBook && typeof pad !== 'undefined' && pad && document.querySelector('.pnsp-pic'), null, { timeout: 30000 });
    await page.waitForTimeout(1500);
    await f.evaluate(() => { const c = document.querySelector('.pan-ink'), r = c.getBoundingClientRect();
      const ev = (t, x, y) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'pen', pointerId: 5, isPrimary: true, pressure: 0.5, clientX: x, clientY: y });
      const x = r.left + 100, y = r.top + 200; c.dispatchEvent(ev('pointerdown', x, y)); for (let i = 1; i < 10; i++) c.dispatchEvent(ev('pointermove', x + i * 10, y + i * 3)); c.dispatchEvent(ev('pointerup', x + 100, y + 30)); });
    await page.waitForTimeout(600);
    const fb = await page.locator('#fr').boundingBox();
    const tap = async (sel) => { const r = await f.evaluate((s) => { const b = document.querySelector(s).getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; }, sel);
      await page.touchscreen.tap(fb.x + r.x, fb.y + r.y); };
    await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
    await tap('.panf-more'); await page.waitForTimeout(300); await tap('.panf-menu [data-panf=print]');
    await f.waitForFunction(() => document.querySelector('dialog.paprr') && document.querySelector('dialog.paprr').open);
    await f.waitForFunction(() => PATips.current() === 'print-range-sheet', null, { timeout: 10000 }).catch(async (e) => { throw new Error(e.message + ' cur=' + await f.evaluate(() => PATips.current() + ' seen=' + JSON.stringify(PATips.seen && PATips.seen()))); });
    // Record, in the frame, whether a tip left the page between this tap's pointerdown and its click.
    await f.evaluate(() => { window.__tap = { down: false, clicked: false, goneMidTap: false };
      for (const t of ['pointerdown', 'touchstart']) window.addEventListener(t, (e) => { window.__tap.down = true; window.__tap[t] = (window.__tap[t] || 0) + 1; }, true);
      window.addEventListener('click', (e) => { if (e.target.closest('.paprr [data-q=note]')) window.__tap.clicked = true; }, true);   // window capture: before any page handler
      new MutationObserver((ms) => { if (window.__tap.down && !window.__tap.clicked && ms.some((m) => [...m.removedNodes].some((n) => n.classList && n.classList.contains('pat-tip')))) window.__tap.goneMidTap = true; })
        .observe(document.documentElement, { childList: true, subtree: true }); });
    await tap('.paprr [data-q=note]');   // ONE tap
    const t = await f.evaluate(() => window.__tap);
    assert.ok(t.clicked, 'the tap clicked This note'); assert.ok(t.pointerdown >= 1, 'CONTROL: the tap sent a pointerdown ' + JSON.stringify(t));
    assert.equal(t.goneMidTap, false, 'no tip left the page between the pointerdown and the click (iOS would drop the click)');
    await page.waitForFunction(() => window.__printed > 0 || (document.getElementById('actConfirm') && document.getElementById('actConfirm').open), null, { timeout: 30000 });
    assert.equal(await f.evaluate(() => PATips.current()), null, 'the tip closed at the click');
  } finally { await ctx.close(); }
});
