// A Pencil stroke on a LONG chapter does no whole-chapter work at the pen lift, in a REAL browser (R6), on a
// throwaway web root (never the live node) with the shipped Bible and the real stroke renderer. [webkit-ci]
// SCAR (owner, 2026-12-13, iPad + Apple Pencil, John 4): "Pencil writing strokes on Bible verses is slow and
// delayed". Measured in the iPad Simulator (iOS 27.2, 1024x1234, dpr 2, 60 synthetic pen strokes on John 4):
// 64 frame gaps of 50 ms or more before, 5 after. The stall is in the browser's presenting of the canvas, so
// a time bound here would be machine-dependent; this suite pins the three causes as invariants instead:
//   1. the ink canvas (at its 16-megapixel cap on this chapter) is not resized or re-allocated by a stroke, nor by
//      the shell re-sending an unchanged {pa:'prefs'} (a CI flake 2026-12-14..16 was that push landing mid-test);
//   2. a stroke repaints a small box, and the canvas then holds the SAME pixels as a whole repaint;
//   3. a stroke writes no verse number that did not change.
// Strokes are PointerEvents with pointerType 'pen'. Without Playwright the file FAILS, unless PA_E2E_SKIP=1.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';

const IPAD = { width: 1024, height: 1366 };
const SMALL_PART = 0.05;   // a stroke's repaint box against the canvas; guessed: a written word is far under it, a whole repaint is 1
let port, web, browser;
before(async () => {
  if (skip) return;
  port = await freePort(); const root = mkWebRoot({ port });
  fs.symlinkSync(path.join(ROOT, 'bible-data'), path.join(root, 'bible-data'));
  const d = path.join(root, 'workspace', 'apps', 'bible'); fs.mkdirSync(d, { recursive: true });
  for (const f of ['index.html', 'meta.json']) { const s = path.join(ROOT, 'shared-apps', 'bible', f); if (fs.existsSync(s)) fs.copyFileSync(s, path.join(d, f)); }
  web = startWeb(root); await waitReady(port);
  browser = await chromium.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); });

async function open() {
  const ctx = await browser.newContext({ viewport: IPAD, deviceScaleFactor: 2 });
  await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed app frame has no storage */ } }, OWNER_TOKEN);
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'));
  await page.evaluate(() => openApp(UID, 'bible', 'bible'));
  let frame = null;
  for (let i = 0; i < 200 && !frame; i++) { frame = page.frames().find((f) => f.url().includes('/app/owner/bible/')) || null; if (!frame) await page.waitForTimeout(50); }
  assert.ok(frame, 'bible frame loaded');
  await frame.waitForFunction(() => typeof INK === 'object' && document.querySelectorAll('.verse').length > 30 && !ANN_LOADING, null, { timeout: 90000 });   // John 3, the app's first chapter: 36 verses
  await frame.evaluate(() => PATips.dismiss());
  return { ctx, page, frame };
}
// A small written mark (a hook: down, then right) on verse k's Chinese line, `dx` px from its left edge.
const stroke = (frame, k, dx) => frame.evaluate(([i, x]) => {
  const v = document.querySelectorAll('#verses .verse')[i], el = v.querySelector('.vzh') || v.querySelector('.ven');
  el.scrollIntoView({ block: 'center' });
  const r = el.getBoundingClientRect(), x0 = r.left + x, y0 = r.top + 4;
  const ev = (t, px, py) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'pen', buttons: t === 'pointerup' ? 0 : 1, pointerId: 30, isPrimary: true, clientX: px, clientY: py, pressure: 0.5 });
  el.dispatchEvent(ev('pointerdown', x0, y0));
  for (let n = 1; n <= 12; n++) window.dispatchEvent(ev('pointermove', x0 + (n > 6 ? (n - 6) * 2 : 0), y0 + Math.min(n, 6) * 2));
  window.dispatchEvent(ev('pointerup', x0 + 12, y0 + 12));
}, [k, dx]);
// What changed on the canvas element and on the verse numbers since watch() (MutationObserver records).
const watch = (frame) => frame.evaluate(() => { const w = window.__w = { canvas: 0, dots: 0 };
  new MutationObserver((m) => { w.canvas += m.length; }).observe(INK.canvas, { attributes: true });
  new MutationObserver((m) => { w.dots += m.filter((x) => x.target.closest && x.target.closest('.vnum')).length; }).observe(document.getElementById('verses'), { childList: true, subtree: true, characterData: true }); });
// The shell's own prefs push again, with the SAME scale (its models push lands up to MODELS_WAIT_MS after load, so in CI
// it often fell inside the strokes below: the flake). Waits until the frame got it and two frames ran (a relaid() repaints in one).
const repush = async (page, frame) => {
  await frame.evaluate(() => { window.__pushed = new Promise((res) => addEventListener('message', (e) => { if (e.data && e.data.pa === 'prefs') res(); })); });
  await page.evaluate(() => sendAppPrefs());
  await frame.evaluate(() => window.__pushed.then(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)))));
};
const seen = (frame) => frame.evaluate(() => new Promise((res) => setTimeout(() => res({ ...window.__w, ...INK.painted(), cw: INK.canvas.width, ch: INK.canvas.height, sw: parseFloat(INK.canvas.style.width), sh: parseFloat(INK.canvas.style.height), n: INK.groups().length }), 0)));
// The canvas pixels, as one number per band of rows (a whole 16-megapixel read, summed in the page).
const pixels = (frame) => frame.evaluate(() => { const c = INK.canvas, x = c.getContext('2d'), out = []; let inked = 0;
  for (let y = 0; y < c.height; y += 512) { const d = x.getImageData(0, y, c.width, Math.min(512, c.height - y)).data; let h = 0; for (let i = 0; i < d.length; i++) { if (d[i]) { h = (h * 31 + d[i] + i) | 0; inked++; } } out.push(h); }
  return { bands: out, inked }; });

test('a Pencil stroke on a long chapter: the capped canvas is not resized (not even by the shell re-sending the same text scale), only a small box is repainted, the pixels match a whole repaint, no unchanged verse number is written', { skip, timeout: 180000 }, async () => {
  const { ctx, page, frame } = await open();
  try {
    await frame.evaluate(() => INK.clear());   // a known start on this throwaway server
    await stroke(frame, 20, 30);               // the verse's first ink: its dot appears (one number written, by design)
    const s0 = await seen(frame);
    assert.ok(s0.cw * s0.ch > 0.9 * 16e6, `the chapter is long enough to put the canvas at its cap: ${s0.cw}x${s0.ch}`);
    await watch(frame);
    await repush(page, frame);                 // the shell re-sends the same scale: nothing to re-lay out
    for (let i = 1; i <= 5; i++) await stroke(frame, 20, 30 + i * 26);   // more writing on the same verse
    const s1 = await seen(frame);
    assert.equal(s1.n, 6, 'six strokes kept');
    assert.equal(s1.canvas, 0, 'the canvas element was not touched: no resize of its box, no new backing store');
    assert.equal(s1.dots, 0, 'no verse number was rewritten (the verse already had its dot)');
    assert.equal(s1.full, false, 'the last pen lift did not repaint the whole canvas');
    const part = (s1.box.r - s1.box.l) * (s1.box.b - s1.box.t) / (s1.sw * s1.sh);
    assert.ok(part > 0 && part < SMALL_PART, `the repaint box is a small part of the canvas: ${part}`);
    await stroke(frame, 4, 40);                // another verse, far up the chapter
    const s2 = await seen(frame);
    assert.equal(s2.canvas, 0, 'still untouched after writing on another verse');
    assert.equal(s2.dots, 1, 'ONE number written: that verse got its dot');
    await frame.evaluate(() => INK.undo()); await frame.evaluate(() => INK.redo());
    assert.equal((await seen(frame)).full, false, 'undo and redo repaint a box too');
    const partial = await pixels(frame);
    assert.ok(partial.inked > 100, 'ink is on the canvas');
    await frame.evaluate(() => INK.render());   // the whole repaint, as before the change
    assert.equal((await seen(frame)).full, true, 'render() is the whole repaint');
    assert.deepEqual(await pixels(frame), partial, 'box repaints left exactly the pixels a whole repaint makes');
  } finally { await ctx.close(); }
});
