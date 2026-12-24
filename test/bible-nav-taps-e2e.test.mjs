// Chapter Next / Previous never drop a tap (owner iPad 2026-12-18: "sometimes the next and previous page buttons
// don't respond"), end to end in a REAL browser (R6): the real web.mjs on a throwaway root (never the live node),
// the real shell and the SHIPPED Bible. 100 taps on #end-next / #end-prev, mixed the way a Pencil writer meets them:
// a finger tap right after a pen stroke (inside the 600 ms palm window), after a Pencil contact whose lift was lost,
// a Pencil tap on the button itself, and plain finger taps. EVERY tap must turn the chapter.
// Pen input is dispatched as PointerEvents (the engine sends no Pencil); finger taps are the engine's own touch taps.
// PA_E2E_ENGINE=webkit runs it in WebKit (iPad Safari's engine). [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';

let port, web, browser, root;
const SLUG = 'bible';
const TAPS = 100;
const TURN_MS = 5000;   // a turn is a local read of one chapter: far under this on any machine; a miss means dropped
before(async () => {
  if (skip) return;
  port = await freePort(); root = mkWebRoot({ port });
  fs.symlinkSync(path.join(ROOT, 'bible-data'), path.join(root, 'bible-data'));
  const d = path.join(root, 'workspace', 'apps', SLUG); fs.mkdirSync(d, { recursive: true });
  for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'shared-apps', 'bible', f), path.join(d, f));
  fs.mkdirSync(path.join(root, 'workspace', 'data', SLUG, 'notes'), { recursive: true });
  web = startWeb(root); await waitReady(port, { timeoutMs: 60000 });   // bounded (R19)
  browser = await chromium.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); });

async function open() {
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true });
  await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed frame has no storage */ } }, OWNER_TOKEN);
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'));
  await page.evaluate((s) => openApp(UID, s, s), SLUG);
  let frame = null;
  for (let i = 0; i < 200 && !frame; i++) { frame = page.frames().find((f) => f.url().includes(`/app/owner/${SLUG}/`)) || null; if (!frame) await page.waitForTimeout(50); }
  assert.ok(frame, 'bible frame loaded');
  await frame.waitForFunction(() => document.querySelectorAll('.verse').length > 5 && !ANN_LOADING && typeof drawPad !== 'undefined' && drawPad);
  await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: [...new Set(['app-own-bar', 'settings-openAi', ...PATips.registered().map((t) => t.id)])] }));
  return { ctx, frame };
}
const ready = (frame) => frame.waitForFunction(() => document.getElementById('end-next') && !ANN_LOADING, null, { timeout: TURN_MS });
// A Pencil contact at an element ('@sel': inside the last verse): down, two moves, and (unless the lift is lost) up + the click the engine sends.
function pen(frame, sel, { lift = true, click = false } = {}) {
  return frame.evaluate(([s, l, c]) => {
    const vs = document.querySelectorAll('.verse'), el = s[0] === '@' ? vs[vs.length - 1].querySelector(s.slice(1)) : document.querySelector(s); el.scrollIntoView({ block: 'nearest' });
    const r = el.getBoundingClientRect(), x = r.left + Math.min(40, r.width / 2), y = r.top + r.height / 2;
    const ev = (t, dx, b) => new PointerEvent(t, { pointerType: 'pen', pointerId: 7, isPrimary: true, bubbles: true, cancelable: true, composed: true,
      clientX: x + dx, clientY: y, buttons: b, pressure: b ? 0.5 : 0 });
    const at = document.elementFromPoint(x, y) || el;
    at.dispatchEvent(ev('pointerdown', 0, 1));
    for (const dx of c ? [] : [6, 14]) window.dispatchEvent(ev('pointermove', dx, 1));
    if (!l) return;
    at.dispatchEvent(ev('pointerup', c ? 0 : 14, 0));
    if (c) at.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y }));
  }, [sel, lift, click]);
}
const where = (frame) => frame.evaluate(() => `${bookIdx}.${chapter}`);

test(`${TAPS} mixed taps on Next / Previous: none is dropped`, { skip, timeout: 600000 }, async () => {
  const { ctx, frame } = await open();
  try {
    await frame.evaluate(() => goChapter(42, 7)); await ready(frame);   // John 7 (53 bilingual verses)
    const kinds = ['finger', 'pen50', 'pen300', 'pen500', 'lostLift', 'penTap', 'pen150', 'finger'];
    const dropped = [];
    for (let i = 0; i < TAPS; i++) {
      await ready(frame);
      const btn = i % 2 ? '#end-prev' : '#end-next', kind = kinds[i % kinds.length], before = await where(frame);
      if (kind.startsWith('pen') && kind !== 'penTap') { await pen(frame, '@.ven'); await frame.waitForTimeout(+kind.slice(3)); }
      if (kind === 'lostLift') await pen(frame, '@.vzh', { lift: false });
      if (kind === 'penTap') await pen(frame, btn, { click: true });
      else await frame.locator(btn).tap({ timeout: TURN_MS });
      const moved = await frame.waitForFunction((b) => `${bookIdx}.${chapter}` !== b, before, { timeout: TURN_MS }).then(() => true, () => false);
      if (!moved) dropped.push(`${i}:${kind}`);
      if (kind === 'lostLift') await frame.evaluate(() => window.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'pen', pointerId: 7, bubbles: true })));   // the next test step starts clean
    }
    assert.deepEqual(dropped, [], `taps that did not turn the chapter (index:kind): ${dropped.join(' ')}`);
  } finally { await ctx.close(); }
});

test('two quick taps on Next turn two chapters (the second is queued behind the first, never merged into it)', { skip, timeout: 120000 }, async () => {
  const { ctx, frame } = await open();
  try {
    await frame.evaluate(() => goChapter(42, 7)); await ready(frame);
    await frame.evaluate(() => { const b = document.getElementById('end-next'); b.click(); b.click(); });
    await frame.waitForFunction(() => chapter === 9 && document.getElementById('end-next'), null, { timeout: TURN_MS });
  } finally { await ctx.close(); }
});

test('a chapter whose text fails to load says so and keeps Next / Previous working', { skip, timeout: 120000 }, async () => {
  const { ctx, frame } = await open();
  try {
    await frame.evaluate(() => { window._realBible = paBible; paBible = () => Promise.resolve(null); return goChapter(42, 7); });
    const seen = await frame.evaluate(() => ({ text: document.getElementById('verses').textContent, next: !!document.getElementById('end-next') }));
    assert.match(seen.text, /无法加载/); assert.match(seen.text, /Could not load/);
    assert.equal(seen.next, true, 'the buttons stay after a failed load');
    await frame.evaluate(() => { paBible = window._realBible; });
    await frame.locator('#end-next').tap({ timeout: TURN_MS });
    await frame.waitForFunction(() => chapter === 8 && document.querySelectorAll('.verse').length > 5 && !ANN_LOADING, null, { timeout: TURN_MS });
  } finally { await ctx.close(); }
});

test('Bible notes offer Curl and Slide alongside Continuous', { skip, timeout: 60000 }, async () => {
  const { ctx, frame } = await open();
  try {
    await frame.locator('.pag-gear').click({ timeout: 5000 });
    const curl = frame.locator('.pag-ov.on .pag-dev-pageTurn');
    const scroll = frame.locator('.pag-ov.on .pag-dev-noteScroll');
    await curl.check({ timeout: TURN_MS });
    await curl.uncheck();
    assert.equal(await frame.evaluate(() => PAAppPrefs.get().pageTurn), 'slide');
    await scroll.check({ timeout: TURN_MS });
    assert.equal(await curl.isChecked({ timeout: 3000 }), false);
    await curl.check();
    assert.equal(await scroll.isChecked(), false);
    assert.equal(await frame.evaluate(() => PAAppPrefs.get().pageTurn), 'curl');
    await frame.locator('.pag-ov.on .pag-btn:not(.pag-go)').click();
    await frame.locator('#top-note').click();
    await frame.locator('.panf-more').click({ timeout: TURN_MS });
    await frame.locator('.panf-menu [data-panf=add]').click({ timeout: TURN_MS });
    await frame.waitForFunction(() => document.querySelector('.pan-flip[data-fold]') && document.querySelector('.pnc-back'), null, { timeout: TURN_MS });
    await frame.waitForFunction(() => !document.querySelector('.pnc-back') && document.querySelector('.pan-lbl').dataset.page === '2 / 2', null, { timeout: TURN_MS });
  } finally { await ctx.close(); }
});

test('Bible curls only on chapter changes and respects reduced motion', { skip, timeout: 60000 }, async () => {
  const { ctx, frame } = await open();
  try {
    // The notes test saves Curl on this same account. Exercise the system default here.
    assert.ok(await frame.evaluate(async () => (await PAAppPrefs.patch({ pageTurn: null })).ok));
    await frame.evaluate(() => { document.getElementById('verses').scrollTop = 100; });
    const turns = frame.locator('.pbf-turn');
    assert.equal(await turns.count(), 0);
    for (const dir of [1, -1]) {
      await frame.evaluate(d => stepChapter(d), dir);
      await frame.waitForFunction(() => {
        const leaf = document.querySelector('.pbf-turn [data-fold]');
        return leaf && JSON.parse(leaf.dataset.fold).d > 0 && leaf.querySelector('.pbf-verse') && document.querySelector('.pbf-turn .pnc-back');
      }, null, { timeout: TURN_MS });
      await ready(frame);
      await turns.waitFor({ state: 'detached', timeout: TURN_MS });
    }
    await frame.page().emulateMedia({ reducedMotion: 'reduce' });
    await frame.evaluate(() => goChapter(bookIdx, chapter + 1));
    assert.equal(await turns.count(), 0);
  } finally { await ctx.close(); }
});

test('an unavailable curl leaves chapter navigation usable and reports the failure', { skip, timeout: 60000 }, async () => {
  const { ctx, frame } = await open();
  try {
    const before = await where(frame);
    await frame.evaluate(() => {
      PANoteCurl.make = () => { throw new Error('No drawing surface'); };
      return goChapter(bookIdx, chapter + 1);
    });
    assert.notEqual(await where(frame), before);
    assert.equal(await frame.locator('.pbf-turn').count(), 0);
    assert.match(await frame.locator('body').innerText(), /无法播放翻页动画|Page animation unavailable/);
  } finally { await ctx.close(); }
});
