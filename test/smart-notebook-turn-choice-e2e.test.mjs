// Smart Notebook's page turn can be CHOSEN, as in the Journal (owner iPad v5.86.0: "No curl paging"; the turn slid).
// Smart Notebook runs the curl alone (PANote curl:true, no book) and under reduced motion (iOS Reduce Motion) the
// default is Slide; before this fix it had no Settings row, so such a user could never pick Curl. In a REAL browser:
// the real web.mjs on a throwaway root, the shipped app (workspace.example/apps/smart-notebook), never the live node.
// PA_E2E_ENGINE=webkit runs iPad Safari's engine (Chromium by default). SHOT=<folder> saves the Settings row pictures.
//   1. reduced motion, iPad landscape 1180x820 and portrait 820x1180: a swipe slides; the user closes the notebook,
//      opens ⚙ Settings, ticks "Page turn: Curl" (the Journal's row and wording); the next swipe and the › button
//      curl; after a reload the row is still ticked and the swipe still curls;
//   2. reduced motion off: the row shows ticked (Curl) with no pick, and a swipe curls;
//   3. the one-time tip names where to switch, only while reduced motion makes the turn slide;
//   4. the Settings row fits at 390 px (a phone) and at 1180 px.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, notesDir, port } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';

const ENGINE = process.env.PA_E2E_ENGINE || 'chromium';
const SLUG = 'smart-notebook', PAGES = 3, BOOKS = ['nb1', 'nb2', 'nb3', 'nb4', 'nb5'];   // one notebook per test
const SHOT = process.env.SHOT || '';
const SHOW_MS = 15000;   // the first open under a loaded machine (as test/smart-notebook-curl-e2e.test.mjs)
const LAND = { viewport: { width: 1180, height: 820 }, hasTouch: true, deviceScaleFactor: 2 };
const PORT = { viewport: { width: 820, height: 1180 }, hasTouch: true, deviceScaleFactor: 2 };
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
// The Journal's row (PANoteBook.TXT.turn); PALang shows one side of it (this harness runs zh-CN), so either half matches.
const TURN_LABEL = /翻页：卷页（不勾选为平移）|Page turn: Curl \(off: Slide\)/;

function seed() {
  const d = notesDir(SLUG), now = Date.now(); fs.mkdirSync(path.join(d, 'nb'), { recursive: true });
  for (const id of BOOKS) fs.writeFileSync(path.join(d, 'nb', `${id}.json`), JSON.stringify({ v: 2, id, created: now, updated: now, template: 'college',
    pages: [...Array(PAGES)].map((_, i) => ({ id: `${id}p${i}`, created: now, updated: now, strokes: [], pageHtml: `<div>Page ${i + 1} ${id}</div>`, images: [] })) }));
  fs.writeFileSync(path.join(d, 'notebooks.json'), JSON.stringify({ notebooks: BOOKS.map((id) => ({ id, title: `Biology ${id}`, course: 'BIO 101', color: 0, template: 'college', created: now, updated: now, opened: now, pages: PAGES, preview: '' })) }));
}
before(async () => { if (skip) return; await setup({ slugs: [SLUG], from: path.join('workspace.example', 'apps', SLUG) }); seed(); });
after(teardown);

async function openShell(page) {
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'));
  await page.evaluate((s) => openApp('owner', s, 'Smart Notebook'), SLUG);
  let frame = null;
  for (let i = 0; i < 300 && !frame; i++) { frame = page.frames().find((f) => f.url().includes(`/app/owner/${SLUG}/`)) || null; if (!frame) await page.waitForTimeout(50); }
  assert.ok(frame, 'the Smart Notebook frame loaded');
  await frame.waitForFunction(() => typeof openNb === 'function' && window.PAAppPrefs && document.querySelector('[data-open]'), null, { timeout: SHOW_MS });
  return frame;
}
// The stored prefs are read (PAAppPrefs) before the pad is used, as on a real open.
async function openNotebook(page, frame, id, { keepTips = false } = {}) {
  await frame.evaluate(() => PAAppPrefs.read());
  // Every tip already seen (except in the tip tests): a tip that shows late takes the next press, which is not a turn.
  if (!keepTips) await frame.evaluate(() => window.PATips && PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));
  await frame.evaluate(([id, keep]) => { if (window.PATips && !keep) PATips.dismiss(); openNb(id, 0); }, [id, keepTips]);
  await frame.waitForFunction(() => { const l = document.querySelector('.pan-lbl'); return window.PANoteCurl && l && /^1 \/ 3$/.test(l.dataset.page || '') && !document.querySelector('.pan-lock.on'); }, null, { timeout: SHOW_MS });
  await page.waitForTimeout(300);
  if (!keepTips) await frame.evaluate(async () => { if (window.PATips) { await PATips.whenIdle(); if (PATips.current()) PATips.dismiss(); } });
  await frame.evaluate(FINGER);
}
const lbl = (frame) => frame.evaluate(() => document.querySelector('.pan-lbl').dataset.page);
const settle = (frame) => frame.waitForFunction(() => !document.querySelector('.pnc-back') && document.querySelector('.pan-flip').style.display !== 'block', null, { timeout: 3000 });
// One touch finger (as test/smart-notebook-curl-e2e.test.mjs); pose(): the curl layer's state and the slide's transform.
const FINGER = () => {
  const pose = () => { const b = document.querySelector('.pnc-back'), f = document.querySelector('.pan-flip[data-fold]');
    return { curl: !!(b && b.style.visibility !== 'hidden' && /polygon/.test(b.style.clipPath)), fold: !!f, slide: (document.querySelector('.pan-pageInner') || {}).style?.transform || '' }; };
  window.__f = {
    down(fx, fy) { const r = document.querySelector('.pan-ink').getBoundingClientRect(), l = Math.max(0, r.left), t = Math.max(0, r.top);
      this.x = l + (Math.min(innerWidth, r.right) - l) * fx; this.y = t + (Math.min(innerHeight, r.bottom) - t) * fy;
      this.t = document.elementFromPoint(this.x, this.y); this.pending = true; },
    fire(type) { if (this.pending) { this.pending = false; this.fire('pointerdown'); } this.t.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 81, isPrimary: true, clientX: this.x, clientY: this.y, width: 20, height: 20 })); },
    to(dx, dy) { const x0 = this.x, y0 = this.y; for (let i = 1; i <= 8; i++) { this.x = x0 + dx * i / 8; this.y = y0 + dy * i / 8; this.fire('pointermove'); } return pose(); },
    up() { this.fire('pointerup'); }, pose };
};
async function swipe(frame, vw) {   // forward, right to left; the pose seen mid-swipe
  await frame.evaluate(() => __f.down(0.85, 0.5));
  const mid = await frame.evaluate((dx) => __f.to(dx, 0), -vw * 0.6);
  Object.assign(mid, await frame.evaluate(() => ({ tip: (document.querySelector('.pat-tip') || {}).textContent || '', at: String(__f.t && __f.t.className), lbl: document.querySelector('.pan-lbl').dataset.page, ov: !!document.querySelector('.pag-ov.on') })));   // on a failure: what was on screen
  await frame.evaluate(() => __f.up()); await settle(frame);
  return mid;
}
// The initial fold is flat and hidden until the first animation frame. Capture a visible
// polygon in the browser, even when WebKit paints its first frame after the old 60ms sample.
async function nextBtn(frame) {
  await frame.evaluate(() => document.querySelector('.pan-next').click());
  const visible = await frame.waitForFunction(() => {
    const pose = __f.pose();
    return pose.fold && pose.curl && pose;
  }, null, { timeout: 3000 });
  const mid = await visible.jsonValue();
  await visible.dispose();
  await settle(frame);
  return mid;
}
// Back to the shelf (the pad's ✕), then ⚙: the dialog with the device rows.
async function openSettings(frame) {
  if (await frame.evaluate(() => !!document.querySelector('.pan-hx') && document.querySelector('.pan-hx').getClientRects().length > 0)) await frame.locator('.pan-hx').first().click();
  await frame.waitForFunction(() => { const g = document.querySelector('.pag-gear'); if (!g) return false; const r = g.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === g; }, null, { timeout: 5000 });
  await frame.locator('.pag-gear').click();
  await frame.waitForFunction(() => document.querySelector('.pag-ov.on .pag-dev-pageTurn'), null, { timeout: 3000 });
}
const row = (frame) => frame.evaluate(() => { const cb = document.querySelector('.pag-ov.on .pag-dev-pageTurn'), lab = cb && cb.closest('label'), r = lab.getBoundingClientRect(), s = lab.querySelector('span');
  return { checked: cb.checked, text: lab.textContent.trim(), l: r.left, r: r.right, t: r.top, b: r.bottom, h: r.height, vw: innerWidth, vh: innerHeight, clipped: s.scrollWidth > s.clientWidth + 1 }; });
// Cancel (the device row applies at once; Cancel leaves the JSON box alone), then the dialog is gone.
async function closeSettings(frame) {
  await frame.locator('.pag-ov.on .pag-btn:not(.pag-go)').click();
  await frame.waitForFunction(() => !document.querySelector('.pag-ov.on'), null, { timeout: 3000 });
}

for (const [name, dev] of [['iPad landscape 1180x820', LAND], ['iPad portrait 820x1180', PORT]]) {
  const id = dev === LAND ? 'nb1' : 'nb2';
  test(`[webkit-ci] ${ENGINE} ${name}, reduced motion: slides, the user ticks Curl in Settings, then swipes and › curl, kept after a reload`, { skip, timeout: 150000 }, async () => {
    const ctx = await newContext({ ...dev, reducedMotion: 'reduce' }), page = await ctx.newPage(), vw = dev.viewport.width;
    try {
      let frame = await openShell(page);
      await frame.evaluate(() => PAAppPrefs.patch({ pageTurn: '' }));   // no stored pick (another test may have left one on this disk)
      await openNotebook(page, frame, id);
      const before = await swipe(frame, vw);
      assert.ok(!before.curl && !before.fold, `reduced motion, no pick: no curl ${JSON.stringify(before)}`);
      assert.match(before.slide, /translateX\(-?\d/, 'the page slides (the owner\'s report)');
      assert.equal(await lbl(frame), '2 / 3');
      await openSettings(frame);
      const r0 = await row(frame);
      assert.match(r0.text, TURN_LABEL, "the Journal's row and wording");
      assert.equal(r0.checked, false, 'it shows the turn that runs: Slide (unticked)');
      if (SHOT && dev === LAND) await page.screenshot({ path: path.join(SHOT, `sn-turn-row-${ENGINE}-1180.png`) });
      await frame.locator('.pag-ov.on .pag-dev-pageTurn').click();
      await frame.evaluate(() => PAAppPrefs.whenIdle());
      assert.equal(await frame.evaluate(() => PAAppPrefs.get().pageTurn), 'curl', 'stored as the app pref pageTurn');
      await closeSettings(frame);
      await openNotebook(page, frame, id);
      const sw = await swipe(frame, vw);
      assert.ok(sw.curl && sw.fold, `after the pick the swipe curls ${JSON.stringify(sw)}`);
      assert.equal(await lbl(frame), '2 / 3');
      await page.waitForTimeout(1100);   // the pad refuses a turn right after another settles (guessed margin, as the curl suite)
      const bt = await nextBtn(frame);
      assert.ok(bt.curl, `› curls too ${JSON.stringify(bt)}`);
      assert.equal(await lbl(frame), '3 / 3');
      await page.reload(); frame = await openShell(page);
      await openSettings(frame);
      assert.equal((await row(frame)).checked, true, 'the pick survives a reload');
      await closeSettings(frame);
      await openNotebook(page, frame, id);
      const again = await swipe(frame, vw);
      assert.ok(again.curl, `and the swipe still curls after the reload ${JSON.stringify(again)}`);
    } finally { await ctx.close(); }
  });
}

test(`[webkit-ci] ${ENGINE} reduced motion off: Curl by default, the row ticked with no pick`, { skip, timeout: 90000 }, async () => {
  const ctx = await newContext(LAND), page = await ctx.newPage();
  try {
    const frame = await openShell(page);
    await frame.evaluate(() => PAAppPrefs.patch({ pageTurn: '' }));
    await openSettings(frame);
    assert.equal((await row(frame)).checked, true, 'Curl, the default that runs');
    await closeSettings(frame);
    await openNotebook(page, frame, 'nb3');
    const mid = await swipe(frame, LAND.viewport.width);
    assert.ok(mid.curl && mid.fold, `curls ${JSON.stringify(mid)}`);
  } finally { await ctx.close(); }
});

// The tip as a new visitor sees it: every other tip already seen (each takes the one-per-open slot first).
const tipText = (frame) => frame.evaluate(() => { const t = [...document.querySelectorAll('.pat-tip')].find((e) => /Reduce Motion|减弱动态效果/.test(e.textContent)); if (!t) return null;
  const r = t.getBoundingClientRect(); return { text: t.textContent, in: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight }; });
for (const reduce of [true, false]) {
  test(`[webkit-ci] ${ENGINE} the reduced-motion tip shows ${reduce ? 'while the turn slides' : 'never when the turn curls'}`, { skip, timeout: 90000 }, async () => {
    const ctx = await newContext({ ...LAND, reducedMotion: reduce ? 'reduce' : 'no-preference' }), page = await ctx.newPage();
    try {
      const frame = await openShell(page);
      await frame.waitForFunction(() => window.PATips && PATips.registered().some((t) => t.id === 'note-curl-reduced'), null, { timeout: SHOW_MS });
      await frame.evaluate(() => PAAppPrefs.patch({ pageTurn: '', tipsSeen: PATips.registered().map((t) => t.id).filter((x) => x !== 'note-curl-reduced') }));
      await openNotebook(page, frame, reduce ? 'nb4' : 'nb5', { keepTips: true });
      await frame.evaluate(() => PATips.check());
      if (reduce) {
        const t = await waitFor(() => tipText(frame), 'the tip shows on the open notebook', { timeoutMs: 10000 });
        assert.match(t.text, /Reduce Motion is on.*⚙ Settings.*Curl|减弱动态效果.*⚙ 设置.*卷页/, 'says why and where to switch (English first: the unit test)');
        assert.ok(t.in, 'inside the screen');
        if (SHOT) await page.screenshot({ path: path.join(SHOT, `sn-turn-tip-${ENGINE}-1180.png`) });
      } else { await page.waitForTimeout(1500); assert.equal(await tipText(frame), null, 'no tip when the turn curls'); }
    } finally { await ctx.close(); }
  });
}

test(`[webkit-ci] ${ENGINE} phone 390: the Settings row fits, 44 px tall, text not cut`, { skip, timeout: 90000 }, async () => {
  const ctx = await newContext(PHONE), page = await ctx.newPage();
  try {
    const frame = await openShell(page);
    await frame.evaluate(() => { if (window.PATips) PATips.dismiss(); });
    await openSettings(frame);
    await frame.evaluate(() => document.querySelector('.pag-ov.on .pag-dev-pageTurn').scrollIntoView({ block: 'center' }));
    const r = await row(frame);
    assert.ok(r.l >= 0 && r.r <= r.vw && r.t >= 0 && r.b <= r.vh && r.h >= 44 && !r.clipped, `inside 390 px ${JSON.stringify(r)}`);
    if (SHOT) await page.screenshot({ path: path.join(SHOT, `sn-turn-row-${ENGINE}-390.png`) });
  } finally { await ctx.close(); }
});

test(`[webkit-ci] ${ENGINE} Smart Notebook scrolls through its pages and switches back to Curl`, { skip, timeout: 60000 }, async () => {
  const ctx = await newContext(PORT), page = await ctx.newPage();
  try {
    const frame = await openShell(page);
    await openNotebook(page, frame, 'nb1');
    await openSettings(frame);
    const scroll = frame.locator('.pag-ov.on .pag-dev-noteScroll');
    const curl = frame.locator('.pag-ov.on .pag-dev-pageTurn');
    await scroll.check({ timeout: 5000 });
    assert.equal(await curl.isChecked(), false);
    await closeSettings(frame);
    await openNotebook(page, frame, 'nb1');
    await frame.waitForFunction(() => document.querySelectorAll('.pans-col .pans-pg').length >= 2, null, { timeout: 5000 });
    await frame.waitForFunction(() => [...document.querySelectorAll('.pans-pg')].some(c => c._b.i === 1 && c._painted));
    await frame.evaluate(async () => {
      window.firstPicture = [...document.querySelectorAll('.pans-pg')].find(c => c._b.i === 1).toDataURL();
      await pad.hide();
      const req = PA.req;
      PA.req = async (...args) => {
        if (args[0] === 'data' && args[1].path === 'nb/nb2.json') {
          pad.resize();
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        }
        return req(...args);
      };
      try { await openNb('nb2'); } finally { PA.req = req; }
    });
    await frame.waitForFunction(() => [...document.querySelectorAll('.pans-pg')].some(c =>
      c._b.i === 1 && c._painted && c.toDataURL() !== window.firstPicture), null, { timeout: 5000 });
    await frame.evaluate(() => { const s = document.querySelector('.pan-stage'); s.scrollTop = s.scrollHeight; });
    await frame.waitForFunction(() => document.querySelector('.pan-lbl').textContent === '3 / 3', null, { timeout: 5000 });
    await openSettings(frame);
    assert.equal(await scroll.isChecked(), true);
    await curl.check();
    assert.equal(await scroll.isChecked(), false);
    await closeSettings(frame);
    await openNotebook(page, frame, 'nb1');
    assert.equal(await frame.locator('.pans-col').count(), 0);
    assert.ok((await swipe(frame, PORT.viewport.width)).curl);
  } finally { await ctx.close(); }
});
