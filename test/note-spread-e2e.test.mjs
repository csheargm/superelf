// The Journal's 横屏双页 · Two pages in landscape in a REAL WebKit (R6), real web.mjs on a throwaway root, never live data.
// [webkit-ci]: runs in the macOS WebKit job (it launches WebKit itself, which the job selection does not otherwise see).
// Needs PA_PLAYWRIGHT (WebKit); without it the file FAILS (R14) unless PA_E2E_SKIP=1.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers-app.mjs';
import { drawMode, showTopBar } from './helpers-note-link.mjs';
import { missingReason, resolveSkip } from './helpers-e2e-gate.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, waitFor, OWNER_TOKEN } from './helpers-web.mjs';
import { readNoteJson } from '../lib/page-store.mjs';   // a note saved by pages reads as written (ADR 0056)

async function loadWebkit() {
  const spec = process.env.PA_PLAYWRIGHT;
  if (spec) return (await import(pathToFileURL(spec).href)).webkit;
  try { return (await import('playwright')).webkit; } catch { return null; /* reported by missingReason() */ }
}
const webkit = await loadWebkit();
const skip = resolveSkip(await missingReason(webkit));
const LAND = { viewport: { width: 1210, height: 834 }, hasTouch: true, deviceScaleFactor: 2 };
const PORT = { viewport: { width: 834, height: 1210 }, hasTouch: true, deviceScaleFactor: 2 };
const SHOT = process.env.SPREAD_SHOT || '';   // optional folder for screenshots to look at
// The first spread after an open: 5 s passed alone but timed out with 2 suites running at once (measured 2026-12-09,
// release run), so the open gets 15 s, as the other first-open waits in these suites do (guessed margin).
const SHOW_MS = 15000;
const YEAR = new Date().getFullYear();
let port, root, web, browser;
const dataDir = () => path.join(root, 'workspace', 'data', 'notes');
const pg = (id, i) => ({ id: `${id}${i}`, created: 1, updated: 1, strokes: [], pageHtml: `<div>${id} page ${i + 1}</div>`, images: [] });

function seed() {
  const d = dataDir(); fs.mkdirSync(d, { recursive: true });
  const created = new Date(YEAR, 0, 3).getTime();
  fs.writeFileSync(path.join(d, 'entry-a.json'), JSON.stringify({ v: 2, id: 'a', created, updated: 1, template: 'plain', pages: [...Array(4)].map((_, i) => pg('a', i)) }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [{ id: 'a', title: 'a', created, updated: Date.now(), preview: '', pc: 4 }] }));
}
before(async () => {
  if (skip) return;
  port = await freePort(); root = mkWebRoot({ port });
  const app = path.join(root, 'workspace', 'apps', 'notes'); fs.mkdirSync(app, { recursive: true });
  for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'workspace', 'apps', 'notes', f), path.join(app, f));
  seed(); web = startWeb(root); await waitReady(port);
  browser = await webkit.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); });

async function open(opts) {
  const ctx = await browser.newContext(opts);
  await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed app frame has no storage */ } }, OWNER_TOKEN);
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'));
  await page.evaluate(() => openApp('owner', 'notes', 'Journal'));
  let frame = null;
  for (let i = 0; i < 200 && !frame; i++) { frame = page.frames().find((f) => f.url().includes('/app/owner/notes/')) || null; if (!frame) await page.waitForTimeout(50); }
  assert.ok(frame, 'the Journal frame loaded');
  await frame.waitForFunction(() => window.PANoteBook && document.querySelector('.pnb-count') && !document.querySelector('.pan-lock.on'));
  await frame.evaluate(() => { if (window.PATips) PATips.dismiss(); if (window.PAAppBar && PAAppBar.state().mounted) PAAppBar.hold(true); });
  // A Journal with notes opens with its list beside the page; one tap on the backdrop puts it away, as a user does.
  await frame.waitForFunction(() => !!document.querySelector('.pac-drawerhost.on'), null, { timeout: 3000 }).catch(() => { /* this screen opens without the list */ });
  if (await frame.evaluate(() => !!document.querySelector('.pac-drawerhost.on'))) {
    const b = await page.locator('#fr').boundingBox();
    await frame.evaluate(() => window.PANotesBoot);   // the list docks at the end of boot: look only after it
    await page.touchscreen.tap(b.x + b.width - 60, b.y + b.height / 2);   // empty paper beside the list, clear of the edge-swipe strip
    await frame.waitForFunction(() => !document.querySelector('.pac-drawerhost.on'));
  }
  await page.waitForTimeout(300);
  await frame.evaluate(async () => { if (window.PATips) { await PATips.whenIdle(); if (PATips.current()) PATips.dismiss(); } });   // a first-use tip on top of the page
  return { ctx, page, frame };
}
// The LIVE page (data-page): in the spread the counter itself names both pages ("1–2 / 4", v5.58.1).
const lbl = (frame) => frame.evaluate(() => document.querySelector('.pan-lbl').dataset.page);
const rect = (frame, sel) => frame.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
  return { x: r.left, y: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height, shown: cs.display !== 'none' && r.width > 0, vw: innerWidth, vh: innerHeight }; }, sel);
const onDisk = () => readNoteJson(path.join(dataDir(), 'entry-a.json'));
// The frame's own offset in the page, so page.mouse / touchscreen hit frame coordinates.
const at = async (page, frame, x, y) => { const b = await page.locator('#fr').boundingBox(); return [b.x + x, b.y + y]; };

test('WebKit iPad landscape: two pages side by side, both writable, curl by the spread, zoom to one page and back', { skip, timeout: 180000 }, async () => {
  const { ctx, page, frame } = await open(LAND);
  try {
    await frame.waitForFunction(() => { const p = document.querySelector('.pnsp-pic'); return p && p.style.display !== 'none'; }, null, { timeout: SHOW_MS });
    await frame.evaluate(() => pad.goPage(0)); await page.waitForTimeout(100);   // the drawer-closing tap landed on page 2's picture (a tap makes it live)
    const live = await rect(frame, '.pan-ink'), pic = await rect(frame, '.pnsp-pic');
    assert.equal(await lbl(frame), '1 / 4');
    assert.ok(pic.x > live.r, `page 2 sits right of page 1 ${JSON.stringify({ live, pic })}`);
    for (const r of [live, pic]) { assert.ok(r.x >= 0 && r.r <= r.vw, 'inside the screen across'); assert.ok(r.w >= 380, `readable width ${r.w}`); }
    assert.ok(Math.abs(live.w - pic.w) < 2, 'the same scale');
    if (SHOT) await page.screenshot({ path: path.join(SHOT, 'spread-1210.png') });

    // A pen (mouse) stroke on the RIGHT page: it becomes live in place and keeps the stroke, in full-page coordinates.
    await drawMode(frame); await frame.evaluate(() => document.querySelector('.pan-tool[data-tool="pen"]').click());
    const before = onDisk().pages[1].strokes.length;
    const [x0, y0] = await at(page, frame, pic.x + pic.w * 0.3, pic.y + pic.h * 0.3);
    await page.mouse.move(x0, y0); await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(x0 + i * 12, y0 + i * 6);
    await page.mouse.up();
    assert.equal(await lbl(frame), '2 / 4', 'the right page is live');
    const nowLive = await rect(frame, '.pan-ink');
    assert.ok(Math.abs(nowLive.x - pic.x) < 2, 'it went live where it was (the view did not move)');
    await frame.evaluate(() => pad.flush());
    await waitFor(() => { try { return onDisk().pages[1].strokes.length === before + 1; } catch { return false; } }, 'the stroke is saved on page 2', { timeoutMs: 10000 });
    const pts = onDisk().pages[1].strokes.at(-1).p;
    assert.ok(pts.every((p) => p[0] > 0.25 && p[0] < 0.5), `x in full-page units, where the pen was (${JSON.stringify(pts[0])})`);

    // ‹ › move by the spread and the right page curls over onto the left.
    // The pose is caught when the turn draws it (state), not at a fixed 120 ms: the turn is a 300 ms wall-clock tween.
    const pose = await frame.evaluate(() => new Promise((res) => { let done = false;
      const fin = (v) => { if (!done) { done = true; mo.disconnect(); res(v); } };
      const mo = new MutationObserver(() => { const l = document.querySelector('.pnsp-leaf>canvas'); if (l && /polygon\(/.test(l.style.clipPath)) fin(l.style.clipPath); });
      mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] });
      document.querySelector('.pan-next').click(); setTimeout(() => fin(''), 3000); }));
    assert.match(pose, /polygon\(/, `the leaf folds over the spine (${pose})`);
    await frame.waitForFunction(() => document.querySelectorAll('.pnsp-leaf').length === 0, null, { timeout: 3000 });
    assert.equal(await lbl(frame), '3 / 4', 'the next spread: pages 3 and 4');
    assert.equal(await frame.evaluate(() => document.querySelectorAll('.pnsp-leaf').length), 0, 'the leaf is gone');
    assert.match(await frame.locator('.pnb-count').textContent(), /^3 \/ 4 · /, 'the year count follows');

    // A finger double-tap zooms page 3 to full width; the pill returns to the spread.
    const L3 = await rect(frame, '.pan-ink');
    const [tx, ty] = await at(page, frame, L3.x + L3.w / 2, L3.y + 200);
    await page.touchscreen.tap(tx, ty); await page.waitForTimeout(80); await page.touchscreen.tap(tx, ty);
    await frame.waitForFunction(() => document.querySelector('.pnsp-pill.on'));
    const z = await rect(frame, '.pan-ink');
    assert.ok(z.w > L3.w * 1.5, `one page at full width (${z.w} vs ${L3.w})`);
    assert.equal((await rect(frame, '.pnsp-pic')).shown, false, 'no picture beside it');
    if (SHOT) await page.screenshot({ path: path.join(SHOT, 'spread-zoom.png') });
    await frame.locator('.pnsp-pill').click();
    await frame.waitForFunction(() => document.querySelector('.pnsp-pic').style.display !== 'none' && !document.querySelector('.pnsp-pill.on'));

    // The ⚙ Settings switch (PANoteDevice.spread, the row's host) turns it off (one page) and on again.
    await frame.evaluate(() => PANoteDevice.spread.set(false));
    await frame.waitForFunction(() => document.querySelector('.pnsp-pic').style.display === 'none');
    await frame.evaluate(() => PANoteDevice.spread.set(true));
    await frame.waitForFunction(() => document.querySelector('.pnsp-pic').style.display !== 'none');
    // A server pref shared by this file's tests: a close mid-write left "off" saved and later landscape opens one page.
    await frame.evaluate(() => PAAppPrefs.whenIdle());
    assert.equal(await frame.evaluate(async () => { const r = await PAAppPrefs.read(); return r.ok && r.prefs.spread; }), true, 'the spread pref is saved back on');
  } finally { await ctx.close(); }
});

test('WebKit iPad portrait: one page, no spread', { skip, timeout: 60000 }, async () => {
  const { ctx, frame } = await open(PORT);
  try {
    await frame.waitForTimeout(300);
    const p = await rect(frame, '.pnsp-pic');
    assert.ok(!p || !p.shown, 'no partner picture in portrait');
  } finally { await ctx.close(); }
});

// Owner build review 2026-12-09: two › taps during one curl ran two curls (two leaves, a page skipped), and a tap on
// the other page's picture mid-turn made a page live under the leaf. One turn at a time; the picture waits it out.
test('WebKit iPad landscape: a second › during the curl is ignored, and a tap on the picture mid-turn does nothing', { skip, timeout: 90000 }, async () => {
  const created = new Date(YEAR, 0, 3).getTime();   // six pages: a second turn WOULD have a spread to reach
  fs.writeFileSync(path.join(dataDir(), 'entry-a.json'), JSON.stringify({ v: 2, id: 'a', created, updated: 1, template: 'plain', pages: [...Array(6)].map((_, i) => pg('a', i)) }));
  const { ctx, page, frame } = await open(LAND);
  try {
    await frame.waitForFunction(() => { const p = document.querySelector('.pnsp-pic'); return p && p.style.display !== 'none'; }, null, { timeout: SHOW_MS });
    await frame.evaluate(() => pad.goPage(0)); await page.waitForTimeout(100);
    // The extra taps go in while the leaf is up (checked: during), not at fixed 60/140 ms a loaded runner stretches past the turn.
    const seen = await frame.evaluate(() => new Promise((res) => { const nx = document.querySelector('.pan-next'); let most = 0, during = 0;
      const mo = new MutationObserver(() => { most = Math.max(most, document.querySelectorAll('.pnsp-leaf').length); });
      mo.observe(document.body, { subtree: true, childList: true });
      let k = 0; const tapTwice = () => { if (!document.querySelector('.pnsp-leaf') && ++k < 120) { requestAnimationFrame(tapTwice); return; }
        for (const _ of [1, 2]) { if (document.querySelector('.pnsp-leaf')) during++; nx.click(); } requestAnimationFrame(wait); };
      const wait = () => { if (document.querySelector('.pnsp-leaf')) { requestAnimationFrame(wait); return; }
        setTimeout(() => { mo.disconnect(); res({ most, during, lbl: document.querySelector('.pan-lbl').dataset.page }); }, 200); };
      nx.click(); tapTwice(); }));
    assert.equal(seen.during, 2, 'control: both extra taps came while the leaf was turning');
    assert.equal(seen.most, 1, 'never more than one leaf');
    assert.equal(seen.lbl, '3 / 6', 'one spread forward, not two');
    assert.equal(await frame.evaluate(() => document.querySelectorAll('.pnsp-leaf,.pnsp-under').length), 0, 'the turn cleaned up');

    // Back to the first spread, then tap the picture while the leaf turns: the live page stays the one the turn chose.
    // The tap lands in the same task that sees the leaf, so it is mid-turn by construction (a real tap after a 150 ms wait missed the
    // 300 ms turn on a loaded CI runner and legitimately made page 2 live).
    const mid = await frame.evaluate(() => new Promise((res) => { document.querySelector('.pan-prev').click(); let n = 0;
      const tap = () => { const leaf = !!document.querySelector('.pnsp-leaf'); if (!leaf && ++n < 120) { requestAnimationFrame(tap); return; }
        const cv = document.querySelector('.pnsp-pic'), b = cv.getBoundingClientRect();
        const ev = (t) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 83, isPrimary: true, clientX: b.left + b.width / 2, clientY: b.top + 200 });
        cv.dispatchEvent(ev('pointerdown')); cv.dispatchEvent(ev('pointerup')); res(leaf); };
      tap(); }));
    assert.ok(mid, 'control: the picture was tapped while the leaf turned');
    await frame.waitForFunction(() => document.querySelectorAll('.pnsp-leaf').length === 0, null, { timeout: 3000 });
    assert.equal(await lbl(frame), '1 / 6', 'the mid-turn tap on page 2\'s picture did not make it live');
  } finally { await ctx.close(); seed(); }
});

// GPT review (v5574): a Pencil that lands during the 300 ms curl after a turn must not write on the page that is
// leaving (the turn changes the live page at its end). Control: the same pen strokes after the turn settles do write.
test('WebKit iPad landscape: the Pencil cannot write while the spread curl runs; it writes once the turn settles', { skip, timeout: 90000 }, async () => {
  const created = new Date(YEAR, 0, 3).getTime();
  fs.writeFileSync(path.join(dataDir(), 'entry-a.json'), JSON.stringify({ v: 2, id: 'a', created, updated: 1, template: 'plain', pages: [...Array(6)].map((_, i) => pg('a', i)) }));
  const { ctx, page, frame } = await open(LAND);
  try {
    await frame.waitForFunction(() => { const p = document.querySelector('.pnsp-pic'); return p && p.style.display !== 'none'; }, null, { timeout: SHOW_MS });
    await drawMode(frame); await frame.evaluate(() => document.querySelector('.pan-tool[data-tool="pen"]').click());
    await frame.evaluate(() => pad.goPage(0)); await page.waitForTimeout(100);
    const pen = () => { const ink = document.querySelector('.pan-ink'), r = ink.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + 200;
      const ev = (t, dx) => ink.dispatchEvent(new PointerEvent(t, { pointerId: 7, pointerType: 'pen', isPrimary: true, bubbles: true, cancelable: true, clientX: x + dx, clientY: y, pressure: 0.5, buttons: t === 'pointerup' ? 0 : 1 }));
      ev('pointerdown', 0); for (let i = 1; i <= 5; i++) ev('pointermove', i * 8); ev('pointerup', 40); };
    const strokes = () => { try { return onDisk().pages.reduce((n, p) => n + (p.strokes || []).length, 0); } catch { return -1; } };
    const mid = await frame.evaluate((penSrc) => new Promise((res) => { const pen = eval('(' + penSrc + ')');
      document.querySelector('.pan-next').click(); setTimeout(() => { const turning = !!document.querySelector('.pnsp-leaf'); pen(); res(turning); }, 60); }), pen.toString());
    assert.equal(mid, true, 'the pen landed while the leaf was turning (not a vacuous pass)');
    await page.waitForTimeout(700);
    await frame.evaluate((penSrc) => eval('(' + penSrc + ')')(), pen.toString());
    await waitFor(() => strokes() >= 1, 'control: the same pen strokes write once the turn has settled', { timeoutMs: 10000 });
    await page.waitForTimeout(1500);   // any mid-turn stroke would be saved with it
    assert.equal(strokes(), 1, 'only the settled stroke: no ink from the pen that landed mid-turn');
  } finally { await ctx.close(); seed(); }
});

// A finger double-tap on a PHOTO of the live page selects the photo (PANote's rule), never zooms the spread.
test('WebKit iPad landscape: a double-tap on a photo selects it and does not zoom to one page', { skip, timeout: 90000 }, async () => {
  const d = dataDir(), created = new Date(YEAR, 0, 3).getTime();
  const IMG = { path: 'missing.jpg', x: 0.2, y: 0.5, w: 0.4, h: 0.3 };
  const pages = [...Array(4)].map((_, i) => pg('a', i)); pages[0].images = [IMG];
  fs.writeFileSync(path.join(d, 'entry-a.json'), JSON.stringify({ v: 2, id: 'a', created, updated: 1, template: 'plain', pages }));
  const { ctx, page, frame } = await open(LAND);
  try {
    await frame.waitForFunction(() => { const p = document.querySelector('.pnsp-pic'); return p && p.style.display !== 'none'; }, null, { timeout: SHOW_MS });
    await frame.evaluate(() => pad.goPage(0)); await page.waitForTimeout(100);
    await drawMode(frame); await frame.evaluate(() => document.querySelector('.pan-tool[data-tool="pen"]').click());
    const ink = await rect(frame, '.pan-ink');
    const [tx, ty] = await at(page, frame, ink.x + (IMG.x + IMG.w / 2) * ink.w, ink.y + (IMG.y + IMG.h / 2) * ink.w);
    await page.touchscreen.tap(tx, ty); await page.waitForTimeout(80); await page.touchscreen.tap(tx, ty);
    await frame.waitForFunction(() => (document.querySelector('.pan-tool.on') || {}).dataset?.tool === 'select', null, { timeout: 3000 }).catch(() => { /* asserted below (R14) */ });
    await page.waitForTimeout(150);
    assert.equal(await frame.evaluate(() => (document.querySelector('.pan-tool.on') || {}).dataset?.tool), 'select', 'the photo double-tap picked Select');
    assert.equal(await frame.evaluate(() => !!document.querySelector('.pnsp-pill.on')), false, 'no zoom to one page');
    assert.equal((await rect(frame, '.pnsp-pic')).shown, true, 'still two pages');
  } finally { await ctx.close(); seed(); }
});

// Owner iPad 2026-12-09 (live v5.57.1): a FINGER swipe in the Journal slid flat and showed one page, because the
// owner's own Journal copy (workspace/apps/notes) never passed opts.book. This runs that copy at iPad 11-inch
// landscape and swipes with a finger: two pages show, and the curl leaf is turning while the finger is still down.
test('WebKit iPad landscape: a finger swipe on the owner Journal copy curls mid-swipe over a two-page spread', { skip, timeout: 90000 }, async () => {
  const { ctx, frame } = await open(LAND);
  try {
    await frame.waitForFunction(() => { const p = document.querySelector('.pnsp-pic'); return p && p.style.display !== 'none'; }, null, { timeout: SHOW_MS });
    await frame.evaluate(() => pad.goPage(0));
    const live = await rect(frame, '.pan-ink'), pic = await rect(frame, '.pnsp-pic');
    assert.ok(live.shown && pic.shown && pic.x > live.r, `two pages side by side ${JSON.stringify({ live, pic })}`);
    const mid = await frame.evaluate(() => new Promise((res) => {
      const c = document.querySelector('.pan-ink'), r = c.getBoundingClientRect(), y = r.top + r.height / 2, x0 = r.left + r.width * 0.8;
      const ev = (t, x) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 61, isPrimary: true, clientX: x, clientY: y });
      // One task, no timers: note-ui judges a swipe by Date.now (still over 350 ms = a resting hand, under 0.25 px/ms =
      // slow), and timers between the moves stretched past both on a loaded CI runner (run 48472777912).
      c.dispatchEvent(ev('pointerdown', x0)); let i = 0;
      while (++i <= 6) c.dispatchEvent(ev('pointermove', x0 - i * 30));
      const l = document.querySelector('.pnsp-leaf>canvas'); const t = l ? l.style.clipPath : '';
      c.dispatchEvent(ev('pointerup', x0 - 6 * 30)); res(t);
    }));
    assert.match(mid, /polygon\(/, `the leaf folds while the finger is down (${mid})`);
    await frame.waitForFunction(() => document.querySelectorAll('.pnsp-leaf').length === 0, null, { timeout: 3000 });
    assert.equal(await lbl(frame), '3 / 4', 'the swipe turned the spread');
  } finally { await ctx.close(); }
});

// Owner iPad 2026-12-09 (live v5.57.2, landscape): the facing page was an empty dark box. A tall photo-heavy page made
// a canvas past iOS WebKit's area limit (it then draws nothing over the dark card colour), and an odd note's last page
// had no partner at all. Now: the picture stays under the limit and paints paper; an odd note shows blank paper beside it.
test('WebKit iPad landscape: the facing page is paper with content, photo-heavy or past the last page', { skip, timeout: 90000 }, async () => {
  const d = dataDir(), created = new Date(YEAR, 0, 3).getTime();
  const pages = [...Array(3)].map((_, i) => pg('a', i));
  pages[1].images = [...Array(8)].map((_, i) => ({ path: `missing${i}.jpg`, x: 0.05, y: 0.1 + i * 1.1, w: 0.9, h: 1 }));   // ~9 sheets tall
  fs.writeFileSync(path.join(d, 'entry-a.json'), JSON.stringify({ v: 2, id: 'a', created, updated: 1, template: 'plain', pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [{ id: 'a', title: 'a', created, updated: Date.now(), preview: '', pc: 3 }] }));
  const { ctx, page, frame } = await open({ ...LAND, colorScheme: 'dark' });
  const paper = () => frame.evaluate(() => { const c = document.querySelector('.pnsp-pic'); if (!c || c.style.display === 'none') return null;
    const px = c.getContext('2d').getImageData(Math.floor(c.width * 0.9), 10, 1, 1).data;
    return { area: c.width * c.height, a: px[3], lum: (px[0] + px[1] + px[2]) / 3 }; });
  try {
    await frame.waitForFunction(() => { const p = document.querySelector('.pnsp-pic'); return p && p.style.display !== 'none'; }, null, { timeout: SHOW_MS });
    await frame.evaluate(() => pad.goPage(0)); await page.waitForTimeout(200);
    const tall = await paper();
    assert.ok(tall && tall.area <= 16e6, `the photo page's picture stays under the iOS canvas limit (${JSON.stringify(tall)})`);
    assert.ok(tall.a === 255 && tall.lum > 200, `it is painted paper, not an empty box (${JSON.stringify(tall)})`);
    if (SHOT) await page.screenshot({ path: path.join(SHOT, 'spread-photo.png') });
    await frame.evaluate(() => pad.goPage(2)); await page.waitForTimeout(200);
    assert.equal(await lbl(frame), '3 / 3');
    const blank = await paper();
    assert.ok(blank && blank.a === 255 && blank.lum > 200, `the odd note's last page has blank paper beside it (${JSON.stringify(blank)})`);
    if (SHOT) await page.screenshot({ path: path.join(SHOT, 'spread-odd.png') });
  } finally { await ctx.close(); seed(); }
});

// Owner Simulator road test 2026-12-09: in the landscape spread, a forward swipe that STARTED ON THE RIGHT-HAND PAGE (the
// picture, the natural Apple Books way) did nothing; the same swipe begun on the left page turned. A finger swipe begun
// on either page now turns, forward and back, and the leaf that curls is the right page turning over.
test('WebKit iPad landscape: a finger swipe begun on either page turns the spread, forward and back', { skip, timeout: 90000 }, async () => {
  const { ctx, frame } = await open(LAND);
  const swipe = (sel, dir) => frame.evaluate(({ sel, dir }) => new Promise((res) => {
    const c = document.querySelector(sel), r = c.getBoundingClientRect(), y = r.top + r.height / 2, x0 = r.left + r.width * (dir < 0 ? 0.8 : 0.2);
    const at = (x) => document.elementFromPoint(x, y) || c;
    const tgt = at(x0); const ev = (t, x) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 71, isPrimary: true, clientX: x, clientY: y });
    // One task, no timers (see the finger swipe test above: the swipe classifier is wall-clock).
    tgt.dispatchEvent(ev('pointerdown', x0)); let origin = '';
    for (let i = 1; i <= 6; i++) { tgt.dispatchEvent(ev('pointermove', x0 + dir * i * 30));
      const l = document.querySelector('.pnsp-leaf'); if (l && !origin) origin = 'leaf|' + l.style.left; }
    tgt.dispatchEvent(ev('pointerup', x0 + dir * 6 * 30)); res({ cls: tgt.className, origin });
  }), { sel, dir });
  const settle = () => frame.waitForFunction(() => document.querySelectorAll('.pnsp-leaf').length === 0, null, { timeout: 3000 });
  try {
    await frame.waitForFunction(() => { const p = document.querySelector('.pnsp-pic'); return p && p.style.display !== 'none'; }, null, { timeout: SHOW_MS });
    await frame.evaluate(() => pad.goPage(0));
    const picLeft = await frame.evaluate(() => parseFloat(document.querySelector('.pnsp-pic').style.left));
    const fwd = await swipe('.pnsp-pic', -1);
    assert.match(fwd.cls, /pnsp-pic/, `control: the swipe started on the right-hand page (${fwd.cls})`);
    const leafLeft = parseFloat(fwd.origin.split('|')[1]);
    assert.ok(Math.abs(leafLeft - picLeft) < 2, `the right page turns over the spine (${fwd.origin}, pic left ${picLeft})`);
    await settle(); assert.equal(await lbl(frame), '3 / 4', 'a swipe begun on the right page turns forward');
    const back = await swipe('.pnsp-pic', 1);
    assert.match(back.cls, /pnsp-pic/, 'control: the back swipe started on the right-hand page');
    await settle(); assert.equal(await lbl(frame), '1 / 4', 'a back swipe begun on the right page turns back');
    await swipe('.pan-ink', -1); await settle();
    assert.equal(await lbl(frame), '3 / 4', 'a swipe begun on the left page still turns');
    await swipe('.pan-ink', 1); await settle();
    assert.equal(await lbl(frame), '1 / 4', 'a back swipe begun on the left page turns back');
  } finally { await ctx.close(); }
});

// Nightly 2026-12-10: with no live leaf (Slide, or reduced motion) a spread swipe turned the page the moment its
// direction was known, finger still down. It now waits for the release and note-ui's one release rule (FLIP_THRESH).
test('WebKit iPad landscape: with Slide a spread swipe turns only on release past the threshold; a short swipe turns nothing', { skip, timeout: 90000 }, async () => {
  const { ctx, page, frame } = await open(LAND);
  // The moves run in one task (the swipe classifier is wall-clock, see above); the finger then stays down.
  const down = (px) => frame.evaluate((px) => { const c = document.querySelector('.pan-ink'), r = c.getBoundingClientRect(), y = r.top + r.height / 2, x0 = r.left + r.width * 0.8;
    const ev = (t, x) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 91, isPrimary: true, clientX: x, clientY: y });
    c.dispatchEvent(ev('pointerdown', x0)); for (let i = 1; i <= 5; i++) c.dispatchEvent(ev('pointermove', x0 - (px * i) / 5));
    window.__lift = () => c.dispatchEvent(ev('pointerup', x0 - px)); return px / r.width; }, px);
  const HOLD_MS = 500;   // longer than the old early turn took (a save flush, then an instant move) and than FLICK_MS (250): guessed
  try {
    await frame.waitForFunction(() => { const p = document.querySelector('.pnsp-pic'); return p && p.style.display !== 'none'; }, null, { timeout: SHOW_MS });
    await frame.evaluate(() => PANoteDevice.pageTurn.set(false));               // Slide: the spread has no live leaf
    await frame.evaluate(() => pad.goPage(0));
    assert.equal(await lbl(frame), '1 / 4');
    const short = await down(45);
    assert.ok(short < 0.12, `control: the short swipe is under every release rule (${short} of the page width)`);
    await page.waitForTimeout(HOLD_MS);
    assert.equal(await lbl(frame), '1 / 4', 'finger still down on a short swipe: no turn');
    await frame.evaluate(() => window.__lift()); await page.waitForTimeout(HOLD_MS);
    assert.equal(await lbl(frame), '1 / 4', 'a short swipe let go turns nothing');
    const full = await down(320);
    assert.ok(full > 0.35 && full < 0.8, `control: the full swipe is past the release threshold and stays on the page (${full})`);
    await page.waitForTimeout(HOLD_MS);
    assert.equal(await lbl(frame), '1 / 4', 'finger still down on a full swipe: no turn before the release');
    await frame.evaluate(() => window.__lift());
    await frame.waitForFunction(() => document.querySelector('.pan-lbl').dataset.page === '3 / 4', null, { timeout: 5000 });
  } finally { await frame.evaluate(() => PANoteDevice.pageTurn.set(true)).catch(() => { /* the context may already be gone */ }); await ctx.close(); }
});

test('moving a page to the live index repaints its partner even when the spread number stays fixed',{skip,timeout:60000},async()=>{
  seed();
  const {ctx,frame}=await open(LAND);
  try {
    await drawMode(frame);
    const picture=()=>frame.locator('.pnsp-pic').evaluate(canvas=>canvas.toDataURL());
    const go=i=>frame.evaluate(i=>pad.goPage(i),i);
    const action=async (name,at)=>{
      await frame.locator('.panf-more').click();
      await frame.locator('[data-panf=advanced]').click();
      const d=frame.locator('.pan-page-dialog');
      if(at) await d.locator('input').fill(String(at));
      await d.locator('button[value="'+name+'"]').click();
      await d.waitFor({state:'detached'});
      await frame.evaluate(()=>flushAll());
    };
    await go(2);
    await action('cut');
    await go(0);
    const before=await picture();
    await action('paste',1);
    assert.match(await frame.locator('.pan-textlayer').first().textContent(),/a page 3/);
    assert.ok((await picture())!==before,'page one replaced page two on the right');
  }finally{await ctx.close();seed();}
});
