// The Journal's paper page fold (web/note-curl) in a REAL WebKit (R6), real web.mjs on a throwaway root, never live data.
// [webkit-ci]: runs in the macOS WebKit job (it launches WebKit itself, which the job selection does not otherwise see).
//   1. iPhone 390x844 and iPad portrait 834x1210: a finger drag folds the page where the finger is, a drag up or down
//      tilts the fold, the back layer shows, the pose HOLDS while the finger rests 1 s, a short drag springs back
//      and a long one turns the page;
//   2. iPad landscape 1210x834: the same on the spread, begun on the RIGHT page (forward) and back;
//   3. frame times while a finger drags a photo page at the largest size (reported, with the conditions).
// Needs PA_PLAYWRIGHT (WebKit); without it the file FAILS (R14) unless PA_E2E_SKIP=1.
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
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
const PORT = { viewport: { width: 834, height: 1210 }, hasTouch: true, deviceScaleFactor: 2 };
const LAND = { viewport: { width: 1210, height: 834 }, hasTouch: true, deviceScaleFactor: 2 };
const SHOT = process.env.CURL_SHOT || '';   // optional folder for screenshots to look at
const SHOW_MS = 15000;                      // the first open under a loaded machine (as test/note-spread-e2e.test.mjs)
const YEAR = new Date().getFullYear();
let port, root, web, browser;
const dataDir = () => path.join(root, 'workspace', 'data', 'notes');
const pg = (i) => ({ id: `a${i}`, created: 1, updated: 1, strokes: [], pageHtml: `<div>Page ${i + 1} — the quick brown fox</div>`, images: [] });

function seed() {
  const d = dataDir(); fs.mkdirSync(d, { recursive: true });
  const created = new Date(YEAR, 0, 3).getTime();
  fs.writeFileSync(path.join(d, 'entry-a.json'), JSON.stringify({ v: 2, id: 'a', created, updated: 1, template: 'plain', pages: [...Array(4)].map((_, i) => pg(i)) }));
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

// TODO(R3 seam): this open() is the third copy (note-book-e2e, note-spread-e2e); the seam is a shared helpers-journal-e2e.mjs.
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
  await frame.waitForFunction(() => window.PANoteCurl && document.querySelector('.pnb-count') && !document.querySelector('.pan-lock.on'), null, { timeout: SHOW_MS });
  await frame.evaluate(() => { if (window.PATips) PATips.dismiss(); if (window.PAAppBar && PAAppBar.state().mounted) PAAppBar.hold(true); });
  await frame.waitForFunction(() => !!document.querySelector('.pac-drawerhost.on'), null, { timeout: 3000 }).catch(() => { /* this screen opens without the list */ });
  if (await frame.evaluate(() => !!document.querySelector('.pac-drawerhost.on'))) {
    const b = await page.locator('#fr').boundingBox();
    await frame.evaluate(() => window.PANotesBoot);
    await page.touchscreen.tap(b.x + b.width - 60, b.y + b.height / 2);
    await frame.waitForFunction(() => !document.querySelector('.pac-drawerhost.on'));
  }
  await page.waitForTimeout(300);
  await frame.evaluate(async () => { if (window.PATips) { await PATips.whenIdle(); if (PATips.current()) PATips.dismiss(); } });
  return { ctx, page, frame };
}
const lbl = (frame) => frame.evaluate(() => document.querySelector('.pan-lbl').textContent);

// A finger held on the page across several evaluate calls: down(sel, fx, fy) at a fraction of the element's box,
// to(fx, fy) moves in 8 steps and returns the pose, up() lifts. The pose: the fold (data-fold, page px), the front's
// clip-path, and whether the back layer is showing.
const FINGER = () => {
  const foldEl = () => document.querySelector('.pnsp-leaf>canvas[data-fold]') || document.querySelector('.pan-flip[data-fold]');
  const poseNow = () => { const f = foldEl(), b = document.querySelector('.pnc-back');
    return { fold: f ? JSON.parse(f.dataset.fold) : null, clip: f ? f.style.clipPath : '',
      back: !!(b && b.style.visibility !== 'hidden' && /polygon/.test(b.style.clipPath) && /matrix/.test(b.style.transform)) }; };
  window.__f = {
    down(sel, fx, fy) { const c = document.querySelector(sel), r = c.getBoundingClientRect();
      this.x = r.left + r.width * fx; this.y = r.top + Math.min(r.height, innerHeight - r.top) * fy; this.r = r;
      this.t = document.elementFromPoint(this.x, this.y) || c; this.fire('pointerdown'); },
    fire(type) { this.t.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 81, isPrimary: true, clientX: this.x, clientY: this.y, width: 20, height: 20 })); },
    to(dx, dy) { const x0 = this.x, y0 = this.y; for (let i = 1; i <= 8; i++) { this.x = x0 + dx * i / 8; this.y = y0 + dy * i / 8; this.fire('pointermove'); } return poseNow(); },
    up() { this.fire('pointerup'); }, pose: poseNow };
};
const settle = (frame) => frame.waitForFunction(() => !document.querySelector('.pnc-back,.pnsp-leaf') && document.querySelector('.pan-flip').style.display !== 'block', null, { timeout: 3000 });

for (const [name, dev] of [['iPhone 390x844', PHONE], ['iPad portrait 834x1210', PORT]])
test(`WebKit ${name}: the fold follows the finger in 2D, holds still, springs back short and turns long`, { skip, timeout: 120000 }, async () => {
  const { ctx, page, frame } = await open(dev);
  try {
    await frame.evaluate(() => pad.goPage(0)); await page.waitForTimeout(400);
    await frame.evaluate(FINGER);
    const vw = dev.viewport.width;
    await frame.evaluate(() => __f.down('.pan-ink', 0.85, 0.5));
    const a = await frame.evaluate((d) => __f.to(-d, 0), vw * 0.2);
    assert.ok(a.fold && a.back, `${name}: the fold and the back layer are up mid-drag ${JSON.stringify(a)}`);
    assert.ok(Math.abs(a.fold.a) < 1, `a level drag: an upright fold (${a.fold.a}°)`);
    const b = await frame.evaluate((d) => __f.to(-d, 0), vw * 0.15);
    assert.ok(b.fold.x < a.fold.x - 5, `further left, the fold follows (${a.fold.x} → ${b.fold.x})`);
    // 1:1: the fold sits halfway between where the finger landed and where it is (page px = screen px / k).
    const k = await frame.evaluate(() => __f.r.width / parseFloat(document.querySelector('.pan-flip').style.width));
    const landed = (await frame.evaluate(() => __f.r.width * 0.85)) / k, now = landed - (vw * 0.35) / k;
    assert.ok(Math.abs(b.fold.x - (landed + now) / 2) < 3, `the paper stays under the finger: fold ${b.fold.x}, expected ${(landed + now) / 2}`);
    const up = await frame.evaluate((d) => __f.to(0, -d), 120);
    const down = await frame.evaluate((d) => __f.to(0, d), 240);
    assert.ok(up.fold.a * down.fold.a < 0 && Math.abs(up.fold.a) > 3 && Math.abs(down.fold.a) > 3, `up and down tilt the fold opposite ways (${up.fold.a}°, ${down.fold.a}°)`);
    if (SHOT) await page.screenshot({ path: path.join(SHOT, `curl-${vw}.png`) });
    await page.waitForTimeout(1000);   // the finger rests: nothing may move
    const held = await frame.evaluate(() => __f.pose());
    assert.deepEqual(held, down, 'the pose holds still while the finger rests 1 s');
    // Back to a short drag and lift: it springs back to the same page.
    await frame.evaluate((d) => __f.to(d, -120), vw * 0.3);
    await frame.evaluate(() => __f.up()); await settle(frame);
    assert.match(await lbl(frame), /^1 \//, 'a short drag springs back');
    // A long drag turns forward; a long drag to the right turns back.
    await frame.evaluate(() => __f.down('.pan-ink', 0.85, 0.6)); await frame.evaluate((d) => __f.to(-d, -60), vw * 0.6);
    await frame.evaluate(() => __f.up()); await settle(frame);
    assert.match(await lbl(frame), /^2 \//, 'a long drag turns the page');
    await frame.evaluate(() => __f.down('.pan-ink', 0.15, 0.4));
    const bk = await frame.evaluate((d) => __f.to(d, 40), vw * 0.3);
    assert.ok(bk.fold && bk.back && bk.fold.x > 0, `backward: the fold comes from the left edge ${JSON.stringify(bk)}`);
    await frame.evaluate((d) => __f.to(d, 0), vw * 0.3);
    await frame.evaluate(() => __f.up()); await settle(frame);
    assert.match(await lbl(frame), /^1 \//, 'a long drag right turns back');
    // ‹ › run the same fold.
    const btn = await frame.evaluate(() => new Promise((res) => { document.querySelector('.pan-next').click();
      setTimeout(() => res(window.__f.pose()), 120); }));
    assert.ok(btn.fold && btn.back, `› folds the page too ${JSON.stringify(btn)}`);
    await settle(frame); assert.match(await lbl(frame), /^2 \//);
  } finally { await ctx.close(); }
});

test('WebKit iPad landscape 1210x834: the spread folds from the right page, holds, turns forward and back', { skip, timeout: 120000 }, async () => {
  const { ctx, page, frame } = await open(LAND);
  try {
    await frame.waitForFunction(() => { const p = document.querySelector('.pnsp-pic'); return p && p.style.display !== 'none'; }, null, { timeout: SHOW_MS });
    await frame.evaluate(() => pad.goPage(0)); await page.waitForTimeout(300);
    await frame.evaluate(FINGER);
    await frame.evaluate(() => __f.down('.pnsp-pic', 0.8, 0.5));
    assert.match(await frame.evaluate(() => __f.t.className), /pnsp-pic/, 'control: the finger is on the right-hand page');
    const a = await frame.evaluate(() => __f.to(-200, 0));
    const b = await frame.evaluate(() => __f.to(-150, -100));
    assert.ok(a.fold && a.back && b.back, `the leaf folds with its back showing ${JSON.stringify(a)}`);
    assert.ok(b.fold.x < a.fold.x && Math.abs(b.fold.a) > 3, `the fold follows across and tilts with the height ${JSON.stringify([a.fold, b.fold])}`);
    if (SHOT) await page.screenshot({ path: path.join(SHOT, 'curl-1210.png') });
    await page.waitForTimeout(1000);
    assert.deepEqual(await frame.evaluate(() => __f.pose()), b, 'the leaf holds still while the finger rests 1 s');
    await frame.evaluate(() => __f.up()); await settle(frame);
    assert.equal(await lbl(frame), '3 / 4', 'a long drag turns the spread');
    await frame.evaluate(() => __f.down('.pnsp-pic', 0.2, 0.5)); await frame.evaluate(() => __f.to(60, 0));
    await frame.evaluate(() => __f.up()); await settle(frame);
    assert.equal(await lbl(frame), '3 / 4', 'a short drag springs back');
    await frame.evaluate(() => __f.down('.pan-ink', 0.3, 0.5)); const bk = await frame.evaluate(() => __f.to(500, 30));
    assert.ok(bk.fold && bk.back, 'backward from the left page folds too');
    await frame.evaluate(() => __f.up()); await settle(frame);
    assert.equal(await lbl(frame), '1 / 4', 'a long drag right turns back');
    const btn = await frame.evaluate(() => new Promise((res) => { document.querySelector('.pan-next').click(); setTimeout(() => res(window.__f.pose()), 120); }));
    assert.ok(btn.fold && btn.back, `› folds the leaf too ${JSON.stringify(btn)}`);
    await settle(frame); assert.equal(await lbl(frame), '3 / 4');
    // A Pencil arriving mid-drag: the leaf is gone and the spread is back AT ONCE (same task), so its stroke starts on
    // the page it was on, never on the target spread the drag had moved to (review: the 200 ms spring-back let ink land there).
    await frame.evaluate(() => __f.down('.pan-ink', 0.3, 0.5)); await frame.evaluate(() => __f.to(200, 0));   // at the last spread: back is the way
    const pen = await frame.evaluate(() => { const midDrag = !!document.querySelector('.pnsp-leaf');
      document.querySelector('.pan-ink').dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerType: 'pen', pointerId: 82, clientX: 10, clientY: 10 }));
      return { midDrag, leaf: !!document.querySelector('.pnsp-leaf,.pnc-back'), lbl: document.querySelector('.pan-lbl').textContent }; });
    assert.ok(pen.midDrag, 'control: the leaf was up before the pen');
    assert.deepEqual({ leaf: pen.leaf, lbl: pen.lbl }, { leaf: false, lbl: '3 / 4' }, 'the pen drops the turn synchronously');
  } finally { await ctx.close(); }
});

// Frame times: a 2400x1800 photo ×3 on the page, the finger moving on every animation frame for 120 frames.
// Reported, not pinned (a CI machine's numbers are not the iPad's); the assert only catches a broken loop.
for (const [name, dev, sel] of [['iPad portrait 834x1210', PORT, '.pan-ink'], ['iPad landscape spread 1210x834', LAND, '.pnsp-pic']])
test(`WebKit ${name}: frame times while a finger drags a photo page`, { skip, timeout: 180000 }, async () => {
  // Real photo files in the throwaway workspace (attach-url serves workspace/uploads), made by WebKit itself.
  const maker = await browser.newPage();
  const jpg = Buffer.from(await maker.evaluate(() => { const c = document.createElement('canvas'); c.width = 2400; c.height = 1800; const x = c.getContext('2d');
    for (let i = 0; i < 4000; i++) { x.fillStyle = `hsl(${i % 360},70%,${30 + (i % 50)}%)`; x.fillRect((i * 97) % 2400, (i * 61) % 1800, 60, 40); }
    return c.toDataURL('image/jpeg', 0.9).split(',')[1]; }), 'base64');
  await maker.close();
  const up = path.join(root, 'workspace', 'uploads'); fs.mkdirSync(up, { recursive: true });
  const created = new Date(YEAR, 0, 3).getTime(), pages = [...Array(4)].map((_, i) => pg(i));
  for (const i of [0, 1]) pages[i].images = [0, 1, 2].map((j) => { fs.writeFileSync(path.join(up, `curl-${i}${j}.jpg`), jpg);
    return { path: `uploads/curl-${i}${j}.jpg`, x: 0.05 + j * 0.1, y: 0.08 + j * 0.28, w: 0.8, h: 0.6 }; });
  fs.writeFileSync(path.join(dataDir(), 'entry-a.json'), JSON.stringify({ v: 2, id: 'a', created, updated: 1, template: 'plain', pages }));
  const { ctx, page, frame } = await open(dev);
  try {
    if (sel === '.pnsp-pic') await frame.waitForFunction(() => { const p = document.querySelector('.pnsp-pic'); return p && p.style.display !== 'none'; }, null, { timeout: SHOW_MS });
    await frame.evaluate(() => pad.goPage(0));
    // Control (R14): the photos are really drawn on the page, not placeholders.
    await frame.waitForFunction(() => { const c = document.querySelector('.pan-ink'), bg = document.querySelector('.pan-bg');
      for (const cv of [bg, c]) { const x = cv.getContext('2d'); for (let i = 1; i < 10; i++) { const d = x.getImageData(Math.floor(cv.width * 0.5), Math.floor(cv.height * i / 10), 1, 1).data;
        if (d[3] > 0 && d[0] + d[1] + d[2] < 600) return true; } } return false; }, null, { timeout: SHOW_MS });
    await page.waitForTimeout(500);
    await frame.evaluate(FINGER);
    const r = await frame.evaluate((s) => new Promise((res) => {
      __f.down(s, 0.85, 0.5); let n = 0, last = 0; const gaps = [], work = [];
      const step = (t) => { if (last) gaps.push(t - last); last = t;
        const w0 = performance.now(); __f.x -= 4; __f.y += (n % 60 < 30 ? -1 : 1); __f.fire('pointermove'); work.push(performance.now() - w0);
        if (++n < 120) requestAnimationFrame(step); else { __f.up(); res({ gaps, work, dpr: devicePixelRatio }); } };
      requestAnimationFrame(step); }), sel);
    const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(2); };
    const out = { device: name, frames: r.gaps.length, p50: q(r.gaps, 0.5), p95: q(r.gaps, 0.95), max: q(r.gaps, 1), over25ms: r.gaps.filter((g) => g > 25).length,
      handlerP95: q(r.work, 0.95), fps: +(1000 / (r.gaps.reduce((s, g) => s + g, 0) / r.gaps.length)).toFixed(1) };
    console.log('CURL FRAME TIMES', JSON.stringify(out));
    assert.ok(out.frames >= 100 && out.p50 > 0, `the drag ran on every frame ${JSON.stringify(out)}`);
    await settle(frame);
  } finally { await ctx.close(); seed(); }
});
