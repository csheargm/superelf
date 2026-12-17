// The Bible note's selection drag is the Journal's (one PANote, R3): no stroke or paper drawn per move, and the moved
// writing is drawn where it was dropped. Real web.mjs on a throwaway root (never a live node), the real shell and the
// shipped Bible, iPad 12.9" landscape 1366x1024 at scale 2, touch. Counted, never timed. PA_E2E_ENGINE=webkit runs it
// in iPad Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';
import { PROBE, DRAG } from './helpers-select-drag.mjs';

let port, web, browser;
const SLUG = 'bible';
before(async () => {
  if (skip) return;
  port = await freePort(); const root = mkWebRoot({ port });
  fs.symlinkSync(path.join(ROOT, 'bible-data'), path.join(root, 'bible-data'));
  const d = path.join(root, 'workspace', 'apps', SLUG); fs.mkdirSync(d, { recursive: true });
  for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'workspace.example', 'apps', 'bible', f), path.join(d, f));
  web = startWeb(root); await waitReady(port);
  browser = await chromium.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); });

async function openNote() {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 1024 }, deviceScaleFactor: 2, hasTouch: true });
  await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed app frame has no storage */ } }, OWNER_TOKEN);
  await ctx.addInitScript(PROBE);
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'));
  await page.evaluate((s) => openApp(UID, s, s), SLUG);   // eslint-disable-line no-undef -- the shell's own user id
  let frame = null;
  for (let i = 0; i < 200 && !frame; i++) { frame = page.frames().find((f) => f.url().includes(`/app/owner/${SLUG}/`)) || null; if (!frame) await page.waitForTimeout(50); }
  assert.ok(frame, 'bible frame loaded');
  /* eslint-disable no-undef -- the Bible app's own globals */
  await frame.waitForFunction(() => document.querySelectorAll('.verse').length > 5 && typeof drawPad !== 'undefined' && drawPad && !ANN_LOADING);
  await frame.evaluate(() => { bookIdx = 42; chapter = 3; document.getElementById('book-sel').value = 42; return load(); });
  await frame.waitForFunction(() => document.querySelectorAll('.verse').length > 5 && !ANN_LOADING);
  await frame.locator('#verses .verse[data-n="16"]').click();
  await frame.locator('#top-note').click();
  await frame.waitForFunction(() => typeof rail !== 'undefined' && rail && !rail.isCollapsed('note'));
  await frame.evaluate(() => { if (!rail.isMaxed('note')) rail.toggleMax('note'); });
  await frame.waitForFunction(() => rail.isMaxed('note') && document.querySelector('.pan-ink') && document.querySelector('.pan-ink').width > 0);
  /* eslint-enable no-undef */
  await frame.evaluate(() => { if (window.PATips) PATips.dismiss(); });
  if (await frame.evaluate(() => !!document.querySelector('.pan-textlayer.pan-txted'))) await frame.locator('.panf-mode').click();   // Draw, as a user switches
  await frame.waitForFunction(() => !document.querySelector('.pan-textlayer.pan-txted'));
  await frame.evaluate(DRAG);
  return { ctx, frame };
}

test('Bible note: 120 written strokes selected and dragged; no stroke or paper drawn per move; drawn where dropped', { skip, timeout: 240000 }, async () => {
  const { ctx, frame } = await openNote();
  try {
    // 120 short pen strokes in 4 lines, as a user writes them.
    await frame.evaluate(async () => {
      const ink = document.querySelector('.pan-ink');
      const pe = (t, [x, y]) => ink.dispatchEvent(new PointerEvent(t, { pointerId: 5, pointerType: 'pen', isPrimary: true, bubbles: true, cancelable: true, composed: true,
        clientX: x, clientY: y, buttons: t === 'pointerup' ? 0 : 1, pressure: t === 'pointerup' ? 0 : 0.5 }));
      for (let L = 0; L < 4; L++) for (let s = 0; s < 30; s++) { const x = 0.15 + s * 0.022, y = 0.2 + L * 0.06;
        pe('pointerdown', __drag.at(x, y)); for (let i = 1; i <= 6; i++) pe('pointermove', __drag.at(x + i * 0.003, y + 0.006 * Math.sin(i))); pe('pointerup', __drag.at(x + 0.018, y));
        await new Promise((r) => requestAnimationFrame(r)); }
    });
    await new Promise((r) => setTimeout(r, 1500));   // the pen is put down: a finger right after a pen is read as the palm
    await frame.evaluate(() => document.querySelector('.pan-tool[data-tool="select"]').click());
    await frame.evaluate(() => __drag.run([__drag.at(0.1, 0.15), __drag.at(0.5, 0.3), __drag.at(0.9, 0.42)]));
    const pts = await frame.evaluate(() => Array.from({ length: 61 }, (_, i) => __drag.at(0.4 + 0.1 * i / 60, 0.28 + 0.1 * i / 60)));
    const r = await frame.evaluate((pts) => __drag.run(pts), pts);
    assert.ok(r.first.quad > 0, 'CONTROL (R14): the counter counts (the first move draws the page once)');
    assert.equal(r.during.quad, 0, `no stroke drawn per move (got ${r.during.quad} in ${r.moves} moves)`);
    assert.equal(r.during.bgFill, 0, 'no paper drawn per move');
    assert.ok(await frame.evaluate(([x, y]) => __drag.inkAt(x, y), [0.15 + 0.009 + r.dx, 0.2 + r.dy]), 'the first stroke is drawn where it was dropped');
    assert.equal(await frame.evaluate(([x, y]) => __drag.inkAt(x, y), [0.15 + 0.009, 0.2 + 0.06 * 3 + 0.003]), false, 'CONTROL: nothing left behind at the last line\'s old place');
    assert.deepEqual(await frame.evaluate(() => window.__errs), []);
  } finally { await ctx.close(); }
});
