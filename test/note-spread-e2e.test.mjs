// The Journal's 横屏双页 · Two pages in landscape in a REAL WebKit (R6), real web.mjs on a throwaway root, never live data.
// Needs PA_PLAYWRIGHT (WebKit); without it the file FAILS (R14) unless PA_E2E_SKIP=1.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers-app.mjs';
import { drawMode } from './helpers-note-link.mjs';
import { missingReason, resolveSkip } from './helpers-e2e-gate.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, waitFor, OWNER_TOKEN } from './helpers-web.mjs';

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
  for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'shared-apps', 'notes', f), path.join(app, f));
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
const lbl = (frame) => frame.evaluate(() => document.querySelector('.pan-lbl').textContent);
const rect = (frame, sel) => frame.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
  return { x: r.left, y: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height, shown: cs.display !== 'none' && r.width > 0, vw: innerWidth, vh: innerHeight }; }, sel);
const onDisk = () => JSON.parse(fs.readFileSync(path.join(dataDir(), 'entry-a.json'), 'utf8'));
// The frame's own offset in the page, so page.mouse / touchscreen hit frame coordinates.
const at = async (page, frame, x, y) => { const b = await page.locator('#fr').boundingBox(); return [b.x + x, b.y + y]; };

test('WebKit iPad landscape: two pages side by side, both writable, curl by the spread, zoom to one page and back', { skip, timeout: 180000 }, async () => {
  const { ctx, page, frame } = await open(LAND);
  try {
    await frame.waitForFunction(() => { const p = document.querySelector('.pnsp-pic'); return p && p.style.display !== 'none'; }, null, { timeout: 5000 });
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
    const pose = await frame.evaluate(() => new Promise((res) => { document.querySelector('.pan-next').click();
      setTimeout(() => { const l = document.querySelector('.pnsp-leaf'); res(l ? l.style.transform : ''); }, 120); }));
    assert.match(pose, /rotateY\(-180deg\)/, `the leaf turns over the spine (${pose})`);
    await page.waitForTimeout(600);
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

    // The ⋯ switch turns it off (one page) and on again.
    await frame.locator('.pan-hmore').click();
    await frame.locator('.pnsp-cb').click();
    await frame.waitForFunction(() => document.querySelector('.pnsp-pic').style.display === 'none');
    await frame.locator('.pnsp-cb').click();
    await frame.waitForFunction(() => document.querySelector('.pnsp-pic').style.display !== 'none');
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
