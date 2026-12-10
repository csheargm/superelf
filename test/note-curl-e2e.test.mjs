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
// The LIVE page (data-page): in the spread the counter itself names both pages ("1–2 / 4", v5.58.1).
const lbl = (frame) => frame.evaluate(() => document.querySelector('.pan-lbl').dataset.page);

// A finger held on the page across several evaluate calls: down(sel, fx, fy) at a fraction of the element's box,
// to(fx, fy) moves in 8 steps and returns the pose, up() lifts. The pose: the fold (data-fold, page px), the front's
// clip-path, and whether the back layer is showing.
const FINGER = () => {
  const foldEl = () => document.querySelector('.pnsp-leaf>canvas[data-fold]') || document.querySelector('.pan-flip[data-fold]');
  // gap: screen px from the fingertip to the outer page edge point (touch height) mirrored across the fold (Apple Books: 0).
  const edgeGap = (f) => { const box = f.closest('.pnsp-leaf') || f, r = box === f ? window.__f.r : box.getBoundingClientRect(),   // one page: the ink box (WebKit's rect of the zoomed flip is not the page)
    Wp = parseFloat(box.style.width) || r.width, k = r.width / Wp;
    const o = JSON.parse(f.dataset.fold), a = o.a * Math.PI / 180, nx = Math.cos(a), ny = Math.sin(a), gx = nx > 0 ? Wp : 0, gy = (window.__f.y0 - r.top) / k;
    const s = 2 * ((gx - o.x) * nx + (gy - o.y) * ny), qx = gx - s * nx, qy = gy - s * ny;
    return +Math.hypot(r.left + qx * k - window.__f.x, r.top + qy * k - window.__f.y).toFixed(1); };
  const poseNow = () => { const f = foldEl(), b = document.querySelector('.pnc-back');
    return { fold: f ? JSON.parse(f.dataset.fold) : null, clip: f ? f.style.clipPath : '', gap: f ? edgeGap(f) : null,
      back: !!(b && b.style.visibility !== 'hidden' && /polygon/.test(b.style.clipPath) && /matrix/.test(b.style.transform)) }; };
  window.__f = {
    down(sel, fx, fy) { const c = document.querySelector(sel), r = c.getBoundingClientRect();
      this.x = r.left + r.width * fx; this.y = r.top + Math.min(r.height, innerHeight - r.top) * fy; this.r = r;
      this.y0 = this.y;
      this.t = document.elementFromPoint(this.x, this.y) || c; this.pending = true; },
    // The press lands in the SAME task as the first move: note-ui reads a finger still for over 350 ms
    // (FLIP_HOLD_MS, by Date.now) as a resting hand, and an evaluate round trip on a loaded CI runner can take that long.
    fire(type) { if (this.pending) { this.pending = false; this.fire('pointerdown'); } this.t.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 81, isPrimary: true, clientX: this.x, clientY: this.y, width: 20, height: 20 })); },
    to(dx, dy) { const x0 = this.x, y0 = this.y; for (let i = 1; i <= 8; i++) { this.x = x0 + dx * i / 8; this.y = y0 + dy * i / 8; this.fire('pointermove'); } return poseNow(); },
    up() { this.fire('pointerup'); }, pose: poseNow };
};
// › tapped, and the pose caught the moment the turn draws a folded frame (state, not a fixed 120 ms: the turn is a
// 300 ms wall-clock tween, and a loaded CI runner can wake a timer after it has ended). Resolves the first pose with
// the fold and its back up, or the last one seen when the turn ends.
const midTurnPose = (frame) => frame.evaluate(() => new Promise((res) => { let last = null, done = false;
  const finish = (p) => { if (done) return; done = true; mo.disconnect(); res(p); };
  const mo = new MutationObserver(() => { const p = window.__f.pose(); if (p.fold) last = p; if (p.fold && p.back) finish(p); });
  mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'data-fold'] });
  document.querySelector('.pan-next').click(); setTimeout(() => finish(last || window.__f.pose()), 3000); }));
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
    assert.ok(a.gap < 4 && b.gap < 4, `the page edge sits under the fingertip: ${a.gap}, ${b.gap} px`);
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
    const btn = await midTurnPose(frame);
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
    assert.ok(a.gap < 4 && b.gap < 4, `spread: the leaf edge sits under the fingertip: ${a.gap}, ${b.gap} px`);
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
    const btn = await midTurnPose(frame);
    assert.ok(btn.fold && btn.back, `› folds the leaf too ${JSON.stringify(btn)}`);
    await settle(frame); assert.equal(await lbl(frame), '3 / 4');
    // A Pencil arriving mid-drag: the leaf is gone and the spread is back AT ONCE (same task), so its stroke starts on
    // the page it was on, never on the target spread the drag had moved to (review: the 200 ms spring-back let ink land there).
    await frame.evaluate(() => __f.down('.pan-ink', 0.3, 0.5)); await frame.evaluate(() => __f.to(200, 0));   // at the last spread: back is the way
    const pen = await frame.evaluate(() => { const midDrag = !!document.querySelector('.pnsp-leaf');
      document.querySelector('.pan-ink').dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, pointerType: 'pen', pointerId: 82, clientX: 10, clientY: 10 }));
      return { midDrag, leaf: !!document.querySelector('.pnsp-leaf,.pnc-back'), lbl: document.querySelector('.pan-lbl').dataset.page }; });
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
      // The first move is a quick 40 px flick: note-ui's swipeVerdict turns a page only for a move of 30 px or more at
      // 0.25 px/ms or more, and 4 px per 16.7 ms frame is 0.24 px/ms, refused as 'slow' (found 2026-12-10: no curl ever
      // started here, the frame times were an idle page's). After the flick the finger moves 4 px on every frame.
      const FLICK_PX = 40;
      __f.down(s, 0.85, 0.5); let n = 0, last = 0, folded = 0; const gaps = [], work = [];
      // The curl is really up on this frame: the fold on the page (or the leaf) and the back layer. Counted outside the
      // timed handler; two selector lookups, no layout read.
      const curled = () => !!((document.querySelector('.pnsp-leaf>canvas[data-fold]') || document.querySelector('.pan-flip[data-fold]')) && document.querySelector('.pnc-back'));
      const step = (t) => { if (last) gaps.push(t - last); last = t;
        if (!n) __f.fire('pointermove');   // the press lands at the start point (fire() sends the pointerdown where the finger is), in the same task as the flick
        const w0 = performance.now(); __f.x -= (n ? 4 : FLICK_PX); __f.y += (n % 60 < 30 ? -1 : 1); __f.fire('pointermove'); work.push(performance.now() - w0);
        if (curled()) folded++;
        if (++n < 120) requestAnimationFrame(step); else { const pose = __f.pose(); __f.up(); res({ gaps, work, folded, pose, dpr: devicePixelRatio }); } };
      requestAnimationFrame(step); }), sel);
    const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(2); };
    const out = { device: name, frames: r.gaps.length, p50: q(r.gaps, 0.5), p95: q(r.gaps, 0.95), max: q(r.gaps, 1), over25ms: r.gaps.filter((g) => g > 25).length,
      handlerP95: q(r.work, 0.95), fps: +(1000 / (r.gaps.reduce((s, g) => s + g, 0) / r.gaps.length)).toFixed(1) };
    // Nightly review 2026-12-10: a gesture that starts no curl still fills `gaps` (the loop runs on bare animation
    // frames), so the numbers below would be an idle page's. The curl must be up for the drag: at most the first few
    // frames may pass before the fold starts (CURL_START_SLACK: measured 120 of 120 curled frames on both devices, 2 frames of slack guessed).
    const CURL_START_SLACK = 2;
    assert.ok(r.folded >= r.work.length - CURL_START_SLACK, `the page curl was up while the frames were timed: ${r.folded} of ${r.work.length} frames`);
    assert.ok(r.pose.fold && r.pose.back, `the fold and its back layer are still up on the last frame ${JSON.stringify(r.pose)}`);
    out.curlFrames = r.folded;
    console.log('CURL FRAME TIMES', JSON.stringify(out));
    assert.ok(out.frames >= 100 && out.p50 > 0, `the drag ran on every frame ${JSON.stringify(out)}`);
    await settle(frame);
  } finally { await ctx.close(); seed(); }
});

// Simulator road test 2026-12-09 (iPad Air 13", landscape): one slow drag turned several spreads and ended on 5/5, the
// counter moved mid-drag, and rotating from portrait page 2 played a turn. Exactly one turn per release, the counter
// moves only when the turn commits, and a rotation never turns a page.
const seed5 = () => { const created = new Date(YEAR, 0, 3).getTime();
  fs.writeFileSync(path.join(dataDir(), 'entry-a.json'), JSON.stringify({ v: 2, id: 'a', created, updated: 1, template: 'plain', pages: [...Array(5)].map((_, i) => pg(i)) })); };
const slowDrag = (frame, sel, fx, dx, ms) => frame.evaluate(([s, f, d, t]) => new Promise((res) => {
  __f.down(s, f, 0.5); const x0 = __f.x, t0 = performance.now(), seen = new Set(), leaves = [], gaps = [];
  const step = () => { const e = Math.min(1, (performance.now() - t0) / t); __f.x = x0 + d * e; __f.fire('pointermove');
    seen.add(document.querySelector('.pan-lbl').dataset.page); leaves.push(document.querySelectorAll('.pnsp-leaf').length); const g = __f.pose().gap; if (g != null) gaps.push(g);
    if (e < 1) requestAnimationFrame(step); else res({ seen: [...seen], maxLeaves: Math.max(...leaves), pose: __f.pose(), gaps }); };
  requestAnimationFrame(step); }), [sel, fx, dx, ms]);
test('WebKit 1210x834: a slow 2 s drag turns exactly one spread, the counter waits for the release; rotation keeps the page', { skip, timeout: 120000 }, async () => {
  seed5();
  const { ctx, page, frame } = await open(PORT);
  try {
    await frame.evaluate(() => pad.goPage(1)); await page.waitForTimeout(300);
    assert.equal(await lbl(frame), '2 / 5', 'control: portrait on page 2');
    await frame.evaluate(() => { window.__leaves = 0; new MutationObserver((m) => { for (const r of m) for (const n of r.addedNodes) if (n.classList && (n.classList.contains('pnsp-leaf') || n.classList.contains('pnc-back'))) window.__leaves++; })
      .observe(document.body, { childList: true, subtree: true }); });
    await page.setViewportSize({ width: 1210, height: 834 });
    await frame.waitForFunction(() => { const p = document.querySelector('.pnsp-pic'); return p && p.style.display !== 'none'; }, null, { timeout: SHOW_MS });
    await page.waitForTimeout(800);
    assert.equal(await lbl(frame), '2 / 5', 'rotating to landscape keeps the page');
    assert.equal(await frame.evaluate(() => window.__leaves), 0, 'rotating plays no turn');
    await frame.evaluate(() => pad.goPage(0)); await page.waitForTimeout(300);
    await frame.evaluate(FINGER);
    const fwd = await slowDrag(frame, '.pnsp-pic', 0.85, -700, 2000);
    assert.deepEqual(fwd.seen, ['1 / 5'], `the counter holds mid-drag ${JSON.stringify(fwd.seen)}`);
    assert.equal(fwd.maxLeaves, 1, 'one leaf, never a second turn');
    assert.ok(fwd.pose.back, 'the leaf shows its back');
    assert.ok(fwd.gaps.length > 20 && Math.max(...fwd.gaps) < 4, `the edge stays under the fingertip all the way: max ${Math.max(...fwd.gaps)} px over ${fwd.gaps.length} frames`);
    await frame.evaluate(() => __f.up()); await settle(frame);
    assert.equal(await lbl(frame), '3 / 5', 'exactly one spread turned');
    await page.waitForTimeout(500); assert.equal(await lbl(frame), '3 / 5', 'and nothing more after it');
    // Over halfway forward, then back most of the way before the release: it springs back to 1/5, one leaf throughout.
    await frame.evaluate(() => pad.goPage(0)); await page.waitForTimeout(300);
    const out = await slowDrag(frame, '.pnsp-pic', 0.85, -600, 1000);
    const back = await frame.evaluate(() => new Promise((res) => { let n = 0; const step = () => { __f.x += 25; __f.fire('pointermove');
      if (++n < 22) requestAnimationFrame(step); else res({ lbl: document.querySelector('.pan-lbl').dataset.page, leaves: document.querySelectorAll('.pnsp-leaf').length }); }; requestAnimationFrame(step); }));
    assert.deepEqual([out.seen, out.maxLeaves, back], [['1 / 5'], 1, { lbl: '1 / 5', leaves: 1 }], 'one leaf, the counter still');
    await frame.evaluate(() => __f.up()); await settle(frame);
    assert.equal(await lbl(frame), '1 / 5', 'dragged back before the release: it springs back');
    await frame.evaluate(() => pad.goPage(2)); await page.waitForTimeout(300);
    await page.setViewportSize({ width: 834, height: 1210 }); await page.waitForTimeout(500);
    await page.setViewportSize({ width: 1210, height: 834 }); await page.waitForTimeout(800);
    assert.equal(await lbl(frame), '3 / 5', 'portrait and back keeps the page');
  } finally { await ctx.close(); seed(); }
});
