// 演示访客的这篇笔记打印 · "This note" prints for a demo guest after a release (R6), the live flow. [webkit-ci]
// Live v5.58.3 (try.superelf.app, iPad, guest, 2026-12-10): a NEW 3-page Journal note (ink + typed text on p1 and p2,
// p3 blank), viewing p3, ⋯ Print -> This note said "This note is empty" and no Share sheet opened. Cause: an anonymous
// guest with a live session never calls POST /api/demo/start again (the boot only pings), so the visit-time follow of
// the built-in apps never ran: the guest kept the Journal of their first visit, and the print and no-entry fixes of
// v5.57.2-v5.58.3 never reached it. Now opening an app page on a demo node brings that app to the image's copy.
// Pins, on a throwaway DEMO node (never the live one), WebKit iPad landscape (hasTouch, dpr 2, 1210x834, spread on):
// a guest seeded with the v5.57.1 Journal, a deploy, a reload, then the live flow, all in one session.
// Needs PA_PLAYWRIGHT (WebKit); without it the file FAILS (R14) unless PA_E2E_SKIP=1.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers-app.mjs';
import { missingReason, resolveSkip } from './helpers-e2e-gate.mjs';
import { freePort, mkWebRoot, startWeb, stopWeb, waitReady } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { journalFrame, reopenJournal } from './helpers-journal-frame.mjs';

async function loadWebkit() {
  const spec = process.env.PA_PLAYWRIGHT;
  if (spec) return (await import(pathToFileURL(spec).href)).webkit;
  try { return (await import('playwright')).webkit; } catch { return null; /* reported by missingReason() */ }
}
const webkit = await loadWebkit();
const skip = resolveSkip(await missingReason(webkit));
const LAND = { hasTouch: true, isMobile: false, deviceScaleFactor: 2, viewport: { width: 1210, height: 834 }, locale: 'en-US' };
const DEMO = { enabled: true, auth: { required: false }, ai_calls_per_user_per_day: 80, ai_calls_per_ip_per_day: 800, new_users_per_ip_per_day: 50, app_builds_per_user_per_day: 20, user_disk_mb: 20, total_disk_gb: 5 };
const OLD_JOURNAL = 'a678557b^';   // the v5.57.1 Journal: before the no-entry fix, so a stale copy shows the live symptom
const REL = 'workspace.example/apps/notes/index.html';
const SHOTS = process.env.PA_SHOTS || '';
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
let port, root, web, browser, notes;

before(async () => {
  if (skip) return;
  port = await freePort(); root = mkWebRoot({ port, extraConfig: { users: [], demo: DEMO } });
  fs.cpSync(path.join(ROOT, 'workspace.example'), path.join(root, 'workspace.example'), { recursive: true });
  notes = path.join(root, REL);
  fs.writeFileSync(notes, execFileSync('git', ['show', `${OLD_JOURNAL}:${REL}`], { cwd: ROOT, timeout: 10000 }));   // the image a guest was seeded from
  web = startWeb(root); await waitReady(port);
  browser = await webkit.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); if (root) rmTemp(root); });

test('a guest from before a release: a new 3-page note prints all 3 pages from page 3 (This note)', { skip, timeout: 180000 }, async () => {
  const ctx = await browser.newContext(LAND);
  try {
    const page = await ctx.newPage();
    const guest = () => page.waitForFunction(() => typeof openApp === 'function' && typeof UID === 'string' && !!UID, null, { timeout: 30000 });
    await page.goto(`http://127.0.0.1:${port}/`); await guest();
    const uid = await page.evaluate(() => UID);
    fs.copyFileSync(path.join(ROOT, REL), notes);   // the deploy: the image now holds this release's Journal
    await page.reload(); await guest();             // the same guest, session kept: the boot only pings
    assert.equal(await page.evaluate(() => UID), uid, 'control: the same guest after the reload');
    await page.evaluate(() => openApp(UID, 'notes', 'Journal'));
    const f = await journalFrame(page, reopenJournal(page));   // by what it runs: the srcdoc route leaves no '/notes/' in the frame URL
    assert.ok(f, 'the Journal frame loaded');
    await f.waitForFunction(() => window.PANoteBook && typeof pad !== 'undefined' && pad && document.querySelector('.pnsp-pic'), null, { timeout: 30000 });
    await page.waitForTimeout(1500);
    await f.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));
    const fb = await page.locator('#fr').boundingBox();
    const tap = async (sel) => { await f.waitForSelector(sel, { state: 'visible', timeout: 10000 });   // a menu opens a frame later on a slow runner (CI 2026-12-12)
      const r = await f.evaluate((s) => { const b = document.querySelector(s).getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; }, sel);
      await page.touchscreen.tap(fb.x + r.x, fb.y + r.y); };
    const ink = () => f.evaluate(() => { const c = document.querySelector('.pan-ink'), r = c.getBoundingClientRect();
      const ev = (t, x, y) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'pen', pointerId: 5, isPrimary: true, pressure: 0.5, clientX: x, clientY: y });
      const x = r.left + 100, y = r.top + 200; c.dispatchEvent(ev('pointerdown', x, y)); for (let i = 1; i < 10; i++) c.dispatchEvent(ev('pointermove', x + i * 10, y + i * 3)); c.dispatchEvent(ev('pointerup', x + 100, y + 30)); });
    const type = async (t) => { await f.evaluate(() => document.querySelector('[data-mode="text"]').click()); await page.waitForTimeout(300);
      await f.evaluate(() => document.querySelector('.pan-textlayer').focus()); await page.keyboard.type(t); await page.waitForTimeout(300);
      await f.evaluate(() => document.querySelector('[data-mode="draw"]').click()); };
    // ⋯ → 加一页 until the note has n pages: the first tap after typing can go to closing the text tool (as a finger does).
    // ⋯ toggles the menu, and the first tap after typing can go to closing the text tool (as a finger does), so a menu row is
    // only read once the menu is SEEN open (CI 2026-12-12, runs 48913335507, 48915832190, 48957426759: the row stayed hidden
    // 10 s because that tap never opened the menu). At most 3 taps, each followed by a wait for the open state.
    const openMore = async () => { for (let i = 0; i < 3; i++) { if (await f.evaluate(() => document.querySelector('.panf-menu').classList.contains('on'))) return;
      await tap('.panf-more'); await f.waitForFunction(() => document.querySelector('.panf-menu').classList.contains('on'), null, { timeout: 2000 }).catch(() => { /* re-tapped below, then asserted */ }); }
      assert.ok(await f.evaluate(() => document.querySelector('.panf-menu').classList.contains('on')), 'the ⋯ menu opened'); };
    const add = async (n) => { for (let i = 0; i < 3 && await f.evaluate(() => pad.printInfo().pages.length) < n; i++) { await openMore(); await tap('.panf-menu [data-panf=add]'); await page.waitForTimeout(1200); }   // ⋯ → 加一页: the toolbar has no ＋ (owner 2026-12-10)
      assert.equal(await f.evaluate(() => pad.printInfo().pages.length), n, `page ${n} added`); };
    await ink(); await page.waitForTimeout(400); await type('page one');
    await add(2);
    await ink(); await page.waitForTimeout(400); await type('page two');
    await add(3);   // p3: blank, on screen
    await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
    await openMore(); await tap('.panf-menu [data-panf=print]');
    await f.waitForFunction(() => document.querySelector('dialog.paprr') && document.querySelector('dialog.paprr').open);
    await tap('.paprr [data-q=note]');   // one tap prints (v5.58.2)
    await page.waitForFunction(() => window.__printed > 0 || (document.getElementById('actConfirm') && document.getElementById('actConfirm').open), null, { timeout: 30000 })
      .catch(() => { /* asserted below with the dialog's own words */ });
    if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, 'print-demo-guest.png') }); }
    assert.doesNotMatch(await f.evaluate(() => document.querySelector('.paprr-msg').textContent), /empty|空白|date range/);
    if (await page.evaluate(() => window.__printed === 0)) await page.locator('#acOk').click();   // the shell's own extra tap when the first went stale
    await page.waitForFunction(() => window.__printed > 0, null, { timeout: 10000 });
    assert.equal(await page.evaluate(() => document.querySelectorAll('#printRoot img').length), 3, 'all 3 pages, the blank one too');
    const mine = fs.readdirSync(root).filter((d) => d.startsWith('workspace-')).map((d) => path.join(root, d, 'apps', 'notes', 'index.html')).filter((p) => fs.existsSync(p));
    assert.equal(mine.length, 1, 'one guest workspace');
    assert.equal(sha(fs.readFileSync(mine[0])), sha(fs.readFileSync(path.join(ROOT, REL))), "the guest's Journal is this release's");
  } finally { await ctx.close(); }
});
