// A tap on a tip's ✕ closes the tip and does NOTHING else · 点提示的 ✕ 只关提示 (press audit 2026-12-14).
// The ✕ removes the tip at pointerdown (so a host's capture click handler cannot swallow the close), and the same
// tap's click then landed on whatever lay under the ✕: on the Bible a verse got selected. Every tip host is pressed
// with a REAL touch tap on its ✕: the shell home, the Journal (notes) and the Bible, in Chromium AND WebKit, at
// iPhone 390x844 and iPad 820x1180. After the tap no click may reach the page, and no verse may be selected.
// CONTROL (R14): at least one ✕ sat over a verse, so the Bible case really had something to pass through to.
// Without Playwright the browser test FAILS unless PA_E2E_SKIP=1.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { skip, chromium, localed } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { skipIf } from './helpers-skip.mjs';
import { engineFiltered } from './helpers-e2e-gate.mjs';

const PW = process.env.PA_PLAYWRIGHT ? await import(process.env.PA_PLAYWRIGHT).catch(() => null) : null;
const wkType = PW && (PW.webkit || (PW.default && PW.default.webkit));
const wkOff = engineFiltered(wkType);
const webkit = wkOff ? null : localed(wkType);
const UA_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const DEVICES = {
  iphone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, userAgent: UA_IOS },
  ipad: { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, userAgent: UA_IOS.replace('iPhone; CPU iPhone OS', 'iPad; CPU OS') },
};
const TIP_WAIT_MS = 6000, OPENS_MAX = 8;
// A tip sits near its control (press audit 2026-12-14; the same bound as test/home-fit-e2e.test.mjs): tip box to anchor box.
const TIP_NEAR_PX = 96;
const SETTLE_MS = 700;   // past the tips' TAP_SETTLE_MS (350) and the Bible's own click handling: a late click would be in
const READY_MS = 60000;   // a loaded machine (parallel suites) took over 10 s to start the node: measured 2026-12-14
let port, root, web;
const browsers = {};
before(async () => {
  if (skip) return;
  port = await freePort(); root = mkWebRoot({ port });
  fs.cpSync(path.join(ROOT, 'workspace.example'), path.join(root, 'workspace.example'), { recursive: true });
  for (const slug of ['notes', 'bible']) fs.cpSync(path.join(ROOT, 'shared-apps', slug), path.join(root, 'workspace', 'apps', slug), { recursive: true });   // as shipped
  fs.symlinkSync(path.join(ROOT, 'bible-data'), path.join(root, 'bible-data'));   // the chapter text, so verses lie under the tips
  web = startWeb(root); await waitReady(port, { timeoutMs: READY_MS });
  browsers.chromium = await chromium.launch(); if (webkit) browsers.webkit = await webkit.launch();
});
after(async () => { for (const b of Object.values(browsers)) await b.close(); if (web) await stopWeb(web); if (root) rmTemp(root); });

const put = (body) => fetch(`http://127.0.0.1:${port}/api/profile`, { method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${OWNER_TOKEN}` }, body: JSON.stringify(body) });
async function context(engine, dev) {
  const ctx = await browsers[engine].newContext(DEVICES[dev]);
  await ctx.addInitScript((t) => {
    try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed app frame has no storage */ }
    // Every click that reaches the page (bubble phase on the document) is recorded with its target.
    window.__clicks = []; document.addEventListener('click', (e) => window.__clicks.push(e.target && (e.target.className || e.target.tagName)));
    // Each tip's registered anchor, recorded by wrapping PATips.register as the page defines it (test-only, no product hook).
    let real; Object.defineProperty(window, 'PATips', { configurable: true, get: () => real, set(v) {
      real = v; window.__tipAnchors = {}; const reg = v.register; v.register = (o) => { if (o && o.id) window.__tipAnchors[o.id] = o.anchor; return reg(o); }; } });
  }, OWNER_TOKEN);
  return ctx;
}
async function shell(ctx) {
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'));
  return page;
}
async function openIn(page, slug) {
  await page.evaluate((s) => openApp('owner', s, s), slug);
  let frame = null;
  for (let i = 0; i < 200 && !frame; i++) { frame = page.frames().find((x) => x.url().includes(`/app/owner/${slug}/`)) || null; if (!frame) await page.waitForTimeout(50); }
  assert.ok(frame, `${slug} frame loaded`); await frame.waitForFunction(() => !!window.PATips);
  return frame;
}
// The tip's ✕ centre, and what lies under it once the tip is out of the way.
const xSpot = (f) => f.waitForSelector('.pat-tip.on', { timeout: TIP_WAIT_MS }).then(async () => {
  await f.waitForTimeout(250);   // a re-place after a slide
  return f.evaluate(() => { const t = document.querySelector('.pat-tip'); const r = t.querySelector('.pat-x').getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2; t.style.visibility = 'hidden'; const u = document.elementFromPoint(x, y); t.style.visibility = '';
    const a0 = (window.__tipAnchors || {})[t.dataset.tip], ae = typeof a0 === 'function' ? a0() : typeof a0 === 'string' ? document.querySelector(a0) : a0;
    const tb = t.getBoundingClientRect(), ab = ae && ae.getBoundingClientRect();
    const gap = ab ? Math.round(Math.max(tb.top - ab.bottom, ab.top - tb.bottom, tb.left - ab.right, ab.left - tb.right, 0)) : null;
    window.__clicks.length = 0;
    return { id: t.dataset.tip, gap, x, y, under: u && (u.className || u.tagName), verses: document.querySelectorAll('.verse').length, overVerse: !!(u && u.closest && u.closest('.verse')) }; }); }, () => null);
// THIS tip is gone (the shell hands its one slot to the next queued tip at once).
const after1 = (f, id) => f.evaluate((id) => ({ clicks: [...window.__clicks], tip: [...document.querySelectorAll('.pat-tip')].some((t) => t.dataset.tip === id), selected: document.querySelectorAll('.verse.selected').length }), id);

async function pressX(page, f, frameSel, spot) {
  const o = frameSel ? await page.locator(frameSel).boundingBox() : { x: 0, y: 0 };
  await page.touchscreen.tap(o.x + spot.x, o.y + spot.y); await page.waitForTimeout(SETTLE_MS);
  return after1(f, spot.id);
}

for (const engine of ['chromium', 'webkit']) for (const dev of ['iphone', 'ipad']) {
  test(`${engine} ${dev}: a tap on a tip's ✕ closes it and reaches nothing under it (shell, Journal, Bible)`, { skip: skip || skipIf(engine === 'webkit' && wkOff, 'other-engine', wkOff) || skipIf(engine === 'webkit' && !webkit, 'no-browser', 'this Playwright has no WebKit'), timeout: 300000 }, async () => {
    await put({ tipsSeen: [], appPrefs: {} });
    const pressed = [];
    { const ctx = await context(engine, dev); const page = await shell(ctx);   // the shell's own tip (home ⋯ or the camera tip)
      const s = await xSpot(page); assert.ok(s, 'a shell tip shows');
      const r = await pressX(page, page, null, s); pressed.push({ host: 'shell', ...s, ...r });
      await page.evaluate(() => window.PATips.whenIdle()); await ctx.close(); }
    await put({ tipsSeen: ['tip:home-more', 'tip:main-chat-camera', 'tip:lang-switch'] });
    for (const slug of ['notes', 'bible']) for (let i = 0; i < OPENS_MAX; i++) {
      const ctx = await context(engine, dev); const page = await shell(ctx); const f = await openIn(page, slug);
      if (slug === 'bible') await f.waitForSelector('.verse', { timeout: TIP_WAIT_MS }).catch(() => null);   // the chapter, under the tips
      // Exercise click-through on a verse as well as the new chapter heading.
      if (slug === 'bible' && i === 1) await f.evaluate(() => {
        PAAppBar.hold(true);
        const list = document.querySelector('#verses');
        list.scrollTop = list.querySelector('.verse').offsetTop;
      });
      const s = await xSpot(f); if (!s) { await ctx.close(); break; }
      const r = await pressX(page, f, '#fr', s); pressed.push({ host: slug, ...s, ...r });
      await f.evaluate(() => window.PATips.whenIdle()); await ctx.close();
      if (r.tip && r.clicks.length) break;   // a broken ✕ would loop on the same tip
    }
    for (const p of pressed) {
      assert.equal(p.tip, false, `${p.host} ${p.id}: the ✕ closed the tip`);
      assert.deepEqual(p.clicks, [], `${p.host} ${p.id}: the ✕ tap's click reached the page (${p.clicks})`);
      assert.equal(p.selected, 0, `${p.host} ${p.id}: a verse got selected through the ✕`);
      assert.ok(p.gap !== null && p.gap <= TIP_NEAR_PX, `${p.host} ${p.id}: the tip sits near its control (gap ${p.gap} px)`);
    }
    assert.ok(pressed.some((p) => p.host === 'bible' && p.overVerse), `CONTROL: a Bible tip's ✕ sat over a verse (${JSON.stringify(pressed.map((p) => [p.host, p.id, p.under, p.verses, p.overVerse]))})`);
  });
}
