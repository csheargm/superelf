// Smart Notebook turns its pages with the Journal's paper curl (owner 2026-12-19: "Turn on curl"), in a REAL browser:
// the real web.mjs on a throwaway root, the shipped app (workspace.example/apps/smart-notebook), a 3-page notebook
// seeded on disk, never the live node. PA_E2E_ENGINE=webkit runs iPad Safari's engine (Chromium by default).
//   1. iPad 820x1180: a finger swipe left turns forward and a swipe right turns back, and both use the curl layer
//      (.pnc-back, the fold on .pan-flip), not the slide; the right page shows after each turn; pen ink written before
//      and after a turn is on disk and on screen after a reload;
//   2. a pen stroke that lands during a turn is kept: mid-swipe (the turn is called off, the ink stays on the live page)
//      and during the release tween (the turn settles, the ink goes on the page turned to);
//   3. reduced motion: the same swipe slides (no curl layer), as in the Journal;
//   4. iPhone 390x844 with the REAL defaults (a new device, no stored choice): a finger swipe turns with the curl and
//      draws nothing (CURL_SHOT=<folder> saves the mid-turn screenshots at both sizes);
//   5. a phone whose device stored "finger draws" keeps it: the same swipe inks and turns nothing;
//   6. the Journal's hand / pen control shows at 390 px under Draw, says what it does, and switched on lets a finger ink;
//   7. the swipe-turn tip (sn-swipe-turn) shows beside the page bar on a phone and on an iPad, once.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, notesDir, port } from './helpers-note-link.mjs';
import { installPen } from './helpers-pen-replay.mjs';
import { waitFor } from './helpers-web.mjs';
import { readNoteJson } from '../lib/page-store.mjs';

const ENGINE = process.env.PA_E2E_ENGINE || 'chromium';
const SLUG = 'smart-notebook', PAGES = 3, BOOKS = ['nb1', 'nb2', 'nb3', 'nb4', 'nb5', 'nb6', 'nb7', 'nb8'];   // one notebook per test: no test reads another's ink
const SHOT = process.env.CURL_SHOT || '';
const SHOW_MS = 15000;   // the first open under a loaded machine (as test/note-curl-e2e.test.mjs)
const PEN_GUARD_MS = 1100;   // the pad refuses a swipe for 1 s after a pen stroke (FLIP_PEN_RECENT_MS, 1000) plus 100 ms margin: a user's pause (guessed)
const IPAD = { viewport: { width: 820, height: 1180 }, hasTouch: true, deviceScaleFactor: 2 };
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
const nbFile = (id) => path.join(notesDir(SLUG), 'nb', `${id}.json`);
// The phone's notebook is handwritten: on a phone a page with ink fits the screen width, a text-only page keeps a
// readable minimum width and pans (note-ui kFitOf, PHONE FIT-WIDTH).
const PHONE_BOOKS = ['nb4', 'nb5', 'nb6'], INKED = (id) => ({ id: `${id}s`, t: 'pen', c: '#111111', w: 0.004, p: [[0.1, 0.1, 0.5], [0.3, 0.12, 0.5]] });

function seed() {
  const d = notesDir(SLUG), now = Date.now(); fs.mkdirSync(path.join(d, 'nb'), { recursive: true });
  for (const id of BOOKS) fs.writeFileSync(nbFile(id), JSON.stringify({ v: 2, id, created: now, updated: now, template: 'college',
    pages: [...Array(PAGES)].map((_, i) => ({ id: `${id}p${i}`, created: now, updated: now, strokes: PHONE_BOOKS.includes(id) ? [INKED(`${id}p${i}`)] : [], pageHtml: `<div>Page ${i + 1}</div>`, images: [] })) }));
  fs.writeFileSync(path.join(d, 'notebooks.json'), JSON.stringify({ notebooks: BOOKS.map((id) => ({ id, title: `Biology ${id}`, course: 'BIO 101', color: 0, template: 'college', created: now, updated: now, opened: now, pages: PAGES, preview: '' })) }));
}
before(async () => { if (skip) return; await setup({ slugs: [SLUG], from: path.join('workspace.example', 'apps', SLUG) }); seed(); });
after(teardown);

// The shell and the app frame, on the home screen. keepTips: leave the first-use tips alone (the tip test).
async function openShell(page) {
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'));
  await page.evaluate((s) => openApp('owner', s, 'Smart Notebook'), SLUG);
  let frame = null;
  for (let i = 0; i < 300 && !frame; i++) { frame = page.frames().find((f) => f.url().includes(`/app/owner/${SLUG}/`)) || null; if (!frame) await page.waitForTimeout(50); }
  assert.ok(frame, 'the Smart Notebook frame loaded');
  return frame;
}
async function openSN(page, id, { keepTips = false } = {}) {
  const frame = await openShell(page);
  await frame.waitForFunction((id) => typeof openNb === 'function' && document.querySelector(`[data-open="${id}"]`), id, { timeout: SHOW_MS });
  await frame.evaluate(([id, keep]) => { if (window.PATips && !keep) PATips.dismiss(); openNb(id, 0); }, [id, keepTips]);
  await frame.waitForFunction(() => { const l = document.querySelector('.pan-lbl'); return window.PANoteCurl && l && /^1 \/ 3$/.test(l.dataset.page || '') && !document.querySelector('.pan-lock.on'); }, null, { timeout: SHOW_MS });
  await page.waitForTimeout(300);
  if (!keepTips) await frame.evaluate(async () => { if (window.PATips) { await PATips.whenIdle(); if (PATips.current()) PATips.dismiss(); } });
  // The shell's own prefs push (sendAppPrefs, as on every frame load), sent once more so the pad has surely applied the
  // device's real choice before the first touch: none on a new device, or the stored one. Never a forced value.
  await page.evaluate(() => sendAppPrefs(false)); await page.waitForTimeout(300);
  await installPen(frame);
  await frame.evaluate(FINGER);
  return frame;
}
const lbl = (frame) => frame.evaluate(() => document.querySelector('.pan-lbl').dataset.page);
// The turn is over: no curl layer, no flip picture. On a timeout the state goes into the error (what is still up).
const settle = (frame) => frame.waitForFunction(() => !document.querySelector('.pnc-back') && document.querySelector('.pan-flip').style.display !== 'block', null, { timeout: 3000 })
  .catch(async (e) => { throw new Error(e.message + ' ' + JSON.stringify(await frame.evaluate(() => ({ back: !!document.querySelector('.pnc-back'), flip: document.querySelector('.pan-flip').style.display, lbl: document.querySelector('.pan-lbl').dataset.page, fold: document.querySelector('.pan-flip').dataset.fold || '' })))); });

// One finger held across several evaluate calls (as test/note-curl-e2e.test.mjs): down(fx, fy) on the ink box, to(dx, dy)
// in 8 moves, up() lifts. pose(): the curl layer's state and the slide's transform.
const FINGER = () => {
  const pose = () => { const b = document.querySelector('.pnc-back'), f = document.querySelector('.pan-flip[data-fold]');
    return { curl: !!(b && b.style.visibility !== 'hidden' && /polygon/.test(b.style.clipPath) && /matrix/.test(b.style.transform)), fold: !!f,
      slide: (document.querySelector('.pan-pageInner') || {}).style?.transform || '' }; };
  window.__f = {
    down(fx, fy) { const r = document.querySelector('.pan-ink').getBoundingClientRect(), l = Math.max(0, r.left), t = Math.max(0, r.top);   // the page's part on screen (a phone page is wider than the screen)
      this.x = l + (Math.min(innerWidth, r.right) - l) * fx; this.y = t + (Math.min(innerHeight, r.bottom) - t) * fy;
      this.t = document.elementFromPoint(this.x, this.y); this.pending = true; },
    fire(type) { if (this.pending) { this.pending = false; this.fire('pointerdown'); } this.t.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 81, isPrimary: true, clientX: this.x, clientY: this.y, width: 20, height: 20 })); },
    to(dx, dy) { const x0 = this.x, y0 = this.y; for (let i = 1; i <= 8; i++) { this.x = x0 + dx * i / 8; this.y = y0 + dy * i / 8; this.fire('pointermove'); } return pose(); },
    up() { this.fire('pointerup'); }, pose };
};
// A full swipe: dir 1 = right to left (forward), -1 = left to right (back). Returns the pose seen mid-swipe.
async function swipe(frame, dir, vw) {
  await frame.evaluate((d) => __f.down(d > 0 ? 0.85 : 0.15, 0.5), dir);
  const mid = await frame.evaluate((dx) => __f.to(dx, 0), -dir * vw * 0.6);
  await frame.evaluate(() => __f.up()); await settle(frame);
  return mid;
}
// A short pen stroke at a fraction of the ink box; returns where it was, in the ink canvas's device px.
const penAt = (frame, fx, fy, id) => frame.evaluate(async ([fx, fy, id]) => {
  const c = document.querySelector('.pan-ink'), r = c.getBoundingClientRect(), x = r.left + r.width * fx, y = r.top + r.height * fy;
  await __pen.stroke({ pts: [[x, y], [x + 10, y + 4], [x + 20, y + 8], [x + 30, y + 6]], id, dt: 12 }, (a, b) => [a, b]);
  return { dx: (x + 15 - r.left) * c.width / r.width, dy: (y + 6 - r.top) * c.height / r.height };
}, [fx, fy, id]);
const inkAt = (frame, p) => frame.evaluate((p) => __pen.inked(document.querySelector('.pan-ink'), p.dx, p.dy, 6), p);
const strokesOnDisk = (id) => { try { return readNoteJson(nbFile(id)).pages.map((p) => (p.strokes || []).length); } catch { return null; /* mid-write: read again */ } };
const disk = (id, want, what) => waitFor(() => { const s = strokesOnDisk(id); return s && JSON.stringify(s) === JSON.stringify(want) ? s : false; }, what, { timeoutMs: 10000 });

test(`[webkit-ci] ${ENGINE} iPad 820x1180: swipes curl both ways, land on the right page, and ink survives a reload`, { skip, timeout: 120000 }, async () => {
  const ctx = await newContext(IPAD), page = await ctx.newPage();
  try {
    const frame = await openSN(page, 'nb1'), vw = IPAD.viewport.width;
    const a = await penAt(frame, 0.3, 0.3, 11);                       // ink BEFORE the turn, page 1
    await page.waitForTimeout(PEN_GUARD_MS);
    const fwd = await swipe(frame, 1, vw);
    assert.ok(fwd.curl && fwd.fold, `forward swipe: the curl layer is up mid-turn ${JSON.stringify(fwd)}`);
    assert.doesNotMatch(fwd.slide, /translateX\((?!0)/, 'and the page did not slide');
    assert.equal(await lbl(frame), '2 / 3', 'a forward swipe shows page 2');
    const b = await penAt(frame, 0.5, 0.5, 12);                       // ink AFTER the turn, page 2
    await disk('nb1', [1, 1, 0], 'both strokes saved on their own pages');
    if (SHOT) {                                                       // mid-turn picture: the finger holds the fold
      await page.waitForTimeout(PEN_GUARD_MS);
      await frame.evaluate(() => __f.down(0.85, 0.6)); await frame.evaluate((dx) => __f.to(-dx, -40), vw * 0.35);
      await page.screenshot({ path: path.join(SHOT, `sn-curl-${ENGINE}-820.png`) });
      await frame.evaluate((dx) => __f.to(dx, 40), vw * 0.35); await frame.evaluate(() => __f.up()); await settle(frame);
    }
    await page.waitForTimeout(PEN_GUARD_MS);
    const back = await swipe(frame, -1, vw);
    assert.ok(back.curl && back.fold, `backward swipe: the curl layer is up mid-turn ${JSON.stringify(back)}`);
    assert.equal(await lbl(frame), '1 / 3', 'a backward swipe shows page 1');
    // Reload the whole shell, open the notebook again: both strokes are drawn on their pages.
    await page.reload(); const again = await openSN(page, 'nb1');
    assert.ok(await inkAt(again, a), 'page 1 ink (written before the turn) is there after a reload');
    await page.waitForTimeout(300);
    const fwd2 = await swipe(again, 1, vw);
    assert.ok(fwd2.curl, 'the curl after a reload too');
    assert.equal(await lbl(again), '2 / 3');
    assert.ok(await inkAt(again, b), 'page 2 ink (written after the turn) is there after a reload');
    assert.deepEqual(strokesOnDisk('nb1'), [1, 1, 0], 'nothing lost or doubled on disk');
  } finally { await ctx.close(); }
});

test(`[webkit-ci] ${ENGINE} iPad: a pen stroke during a turn is kept (mid-swipe and during the release)`, { skip, timeout: 120000 }, async () => {
  const ctx = await newContext(IPAD), page = await ctx.newPage();
  try {
    const frame = await openSN(page, 'nb2'), vw = IPAD.viewport.width;
    // Mid-swipe: the fold is up under the finger, the nib lands; the turn is called off and the ink stays on page 1.
    await frame.evaluate(() => __f.down(0.85, 0.5));
    const mid = await frame.evaluate((dx) => __f.to(-dx, 0), vw * 0.3);
    assert.ok(mid.curl, 'the curl is up when the pen lands');
    const p1 = await penAt(frame, 0.2, 0.7, 21);
    await frame.evaluate(() => __f.up()); await settle(frame);
    assert.equal(await lbl(frame), '1 / 3', 'the pen called the turn off');
    assert.ok(await inkAt(frame, p1), 'the stroke is on the page');
    await disk('nb2', [1, 0, 0], 'the mid-swipe stroke is saved on page 1');
    // During the release tween: › starts the curl, the nib lands at once; the turn settles and the ink is on page 2.
    await page.waitForTimeout(PEN_GUARD_MS);
    await frame.evaluate(() => document.querySelector('.pan-next').click());
    await frame.waitForFunction(() => !!document.querySelector('.pnc-back'), null, { timeout: 2000 });
    const p2 = await penAt(frame, 0.6, 0.3, 22);
    await settle(frame);
    assert.equal(await lbl(frame), '2 / 3', 'the turn finished');
    assert.ok(await inkAt(frame, p2), 'the stroke written during the release is on the page turned to');
    await disk('nb2', [1, 1, 0], 'the release-time stroke is saved, none lost');
  } finally { await ctx.close(); }
});

test(`[webkit-ci] ${ENGINE} reduced motion: the swipe slides, no curl (as the Journal)`, { skip, timeout: 90000 }, async () => {
  const ctx = await newContext({ ...IPAD, reducedMotion: 'reduce' }), page = await ctx.newPage();
  try {
    const frame = await openSN(page, 'nb3');
    const mid = await swipe(frame, 1, IPAD.viewport.width);
    assert.ok(!mid.curl && !mid.fold, `no curl layer ${JSON.stringify(mid)}`);
    assert.match(mid.slide, /translateX\(-?\d/, 'the page slides');
    assert.equal(await lbl(frame), '2 / 3');
  } finally { await ctx.close(); }
});

// The phone's hand / pen control (note-ui FINGER_TXT, the Journal's): its pressed state and what it says.
const fingerBtn = (frame) => frame.evaluate(() => { const b = document.querySelector('.pan-fingerbtn'), r = b.getBoundingClientRect();
  return { on: b.classList.contains('on'), pressed: b.getAttribute('aria-pressed'), label: b.getAttribute('aria-label'), shown: getComputedStyle(b).display !== 'none' && r.width > 0,
    l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height, vw: innerWidth, vh: innerHeight }; });
const SAVE_WAIT_MS = 1500;   // the pad's save debounce (SAVE_DEBOUNCE_MS, 700) and the write, with margin (guessed): long enough for a stray stroke to reach disk
const PHONE_INK = [1, 1, 1];   // the seeded phone notebooks: one stroke per page

test(`[webkit-ci] ${ENGINE} iPhone 390x844, real defaults: a finger swipe turns with the curl and draws nothing`, { skip, timeout: 90000 }, async () => {
  const ctx = await newContext(PHONE), page = await ctx.newPage();
  try {
    const frame = await openSN(page, 'nb4'), vw = PHONE.viewport.width;
    assert.equal((await fingerBtn(frame)).on, false, 'a new phone device: the finger turns pages, as in the Journal');
    await frame.evaluate(() => __f.down(0.85, 0.5));
    const mid = await frame.evaluate((dx) => __f.to(-dx, -30), vw * 0.35);
    assert.ok(mid.curl && mid.fold, `the curl layer is up ${JSON.stringify(mid)}`);
    if (SHOT) await page.screenshot({ path: path.join(SHOT, `sn-curl-${ENGINE}-390.png`) });
    await frame.evaluate((dx) => __f.to(-dx, 0), vw * 0.4); await frame.evaluate(() => __f.up()); await settle(frame);
    assert.equal(await lbl(frame), '2 / 3', 'the swipe turned to page 2');
    await page.waitForTimeout(SAVE_WAIT_MS);
    assert.deepEqual(strokesOnDisk('nb4'), PHONE_INK, 'the swipe drew no ink on any page');
  } finally { await ctx.close(); }
});

test(`[webkit-ci] ${ENGINE} iPhone: a device that stored "finger draws" keeps it (the swipe inks, no turn)`, { skip, timeout: 90000 }, async () => {
  const ctx = await newContext(PHONE);
  await ctx.addInitScript(() => { try { localStorage.setItem('pa_fingerdraw', '1'); } catch { /* the app's sandboxed frame has no storage */ } });
  const page = await ctx.newPage();
  try {
    const frame = await openSN(page, 'nb5'), vw = PHONE.viewport.width;
    assert.equal((await fingerBtn(frame)).on, true, 'the stored choice is applied');
    const mid = await swipe(frame, 1, vw);
    assert.ok(!mid.curl && !mid.fold, `no curl under a drawing finger ${JSON.stringify(mid)}`);
    assert.equal(await lbl(frame), '1 / 3', 'no turn');
    await disk('nb5', [2, 1, 1], 'the finger stroke is saved on page 1');
  } finally { await ctx.close(); }
});

test(`[webkit-ci] ${ENGINE} iPhone 390: the hand / pen control shows in Draw’s menu, says what it does, and lets a finger write`, { skip, timeout: 90000 }, async () => {
  const ctx = await newContext(PHONE), page = await ctx.newPage();
  try {
    const frame = await openSN(page, 'nb6');
    await frame.locator('.panf-more').tap();
    await frame.waitForFunction(() => { const b = document.querySelector('[data-panf=finger]'); return b && b.getBoundingClientRect().width > 0; }, null, { timeout: 3000 });
    const off = await fingerBtn(frame);
    const item=frame.locator('[data-panf=finger]');
    const hit=await item.boundingBox();
    assert.ok(hit.x>=0 && hit.y>=0 && hit.x+hit.width<=390 && hit.y+hit.height<=844 && hit.width>=44 && hit.height>=44, `inside 390 px, a 44 px target ${JSON.stringify(off)}`);
    assert.equal(off.pressed, 'false');
    assert.match(off.label, /手指滚动|Finger scrolls/, 'the Journal\'s wording for the off state');
    await page.waitForTimeout(300);
    await frame.evaluate(async () => { if (window.PATips) { await PATips.whenIdle(); if (PATips.current()) PATips.dismiss(); } });   // the control's own tip (note-finger-pen) may cover the page
    await item.tap();
    const on = await fingerBtn(frame);
    assert.equal(on.pressed, 'true', 'switched on');
    assert.match(on.label, /手指书写|Finger writes/, 'the Journal\'s wording for the on state');
    await frame.evaluate(() => __f.down(0.3, 0.5)); await frame.evaluate(() => __f.to(80, 20)); await frame.evaluate(() => __f.up());
    assert.equal(await lbl(frame), '1 / 3', 'the finger wrote, it did not turn');
    await disk('nb6', [2, 1, 1], 'the finger stroke is saved on page 1');
  } finally { await ctx.close(); }
});

// The swipe-turn tip, as a new visitor sees it: every other tip already seen (each takes the one-per-open slot first).
const TIP_RE = /翻页|turn/i;
const tipShown = (frame) => frame.evaluate((re) => { const t = [...document.querySelectorAll('.pat-tip')].find((e) => new RegExp(re, 'i').test(e.textContent));
  const bar = document.querySelector('.panf').getBoundingClientRect(); if (!t) return null; const r = t.getBoundingClientRect();
  return { text: t.textContent, l: r.left, r: r.right, t: r.top, b: r.bottom, vw: innerWidth, vh: innerHeight, gap: Math.max(bar.top - r.bottom, r.top - bar.bottom) }; }, TIP_RE.source);
for (const [name, dev] of [['iPhone 390x844', PHONE], ['iPad 820x1180', IPAD]]) {
  test(`[webkit-ci] ${ENGINE} ${name}: the swipe-turn tip shows beside the page bar, once`, { skip, timeout: 120000 }, async () => {
    const ctx = await newContext(dev), page = await ctx.newPage();
    try {
      let frame = await openShell(page);
      await frame.waitForFunction(() => window.PATips && window.PAAppPrefs && PATips.registered().some((t) => t.id === 'sn-swipe-turn'), null, { timeout: SHOW_MS });
      await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id).filter((id) => id !== 'sn-swipe-turn') }));
      frame = await openSN(page, 'nb7', { keepTips: true });   // a fresh page load reads the account's seen list
      const tip = await waitFor(() => tipShown(frame), 'the swipe-turn tip shows on the open notebook', { timeoutMs: 10000 });
      if (SHOT) { await page.waitForTimeout(300); await page.screenshot({ path: path.join(SHOT, `sn-swipe-tip-${ENGINE}-${dev.viewport.width}.png`) }); }
      assert.ok(tip.l >= 0 && tip.r <= tip.vw && tip.t >= 0 && tip.b <= tip.vh, `inside the screen ${JSON.stringify(tip)}`);
      // Not over the bar, and near it. 160 px: on the phone the tip sits 140 px up because the tips component counts the
      // home's cover buttons under the full-screen pad as controls in the way (docs/TODO.md); at 820 px it sits right on top of the bar. Seen in WebKit screenshots.
      assert.ok(tip.gap >= 0 && tip.gap <= 160, `beside the page bar, not over it ${JSON.stringify(tip)}`);
      await frame.locator('.pat-x').tap();
      await frame.waitForFunction(() => !document.querySelector('.pat-tip'), null, { timeout: 3000 });
      await frame.waitForFunction(() => PATips.seen()?.includes('sn-swipe-turn'), null, { timeout: 3000 });
      await frame.evaluate(() => PAAppPrefs.whenIdle());   // the account write is through before the reload
      frame = await openSN(page, 'nb7', { keepTips: true });   // the next open: told once, so not again
      await frame.evaluate(() => PATips.whenIdle()); await page.waitForTimeout(1000);
      assert.equal(await tipShown(frame), null, 'the tip does not show a second time');
    } finally { await ctx.close(); }
  });
}

test('[webkit-ci] Smart Notebook keeps airplane mode handwriting, syncs on reconnect and reopens with ink', { skip, timeout: 60000 }, async () => {
  const ctx = await newContext(IPAD), page = await ctx.newPage();
  try {
    const frame = await openSN(page, 'nb8');
    await ctx.setOffline(true);
    await page.waitForFunction(() => PAOffline.offline());
    const stroke = await penAt(frame, 0.4, 0.4, 88);
    await frame.evaluate(() => pad.flush());
    await waitFor(() => page.evaluate(() => PALocalSave.pending()), 'offline edit stored on this device');
    assert.ok(await inkAt(frame, stroke));
    assert.deepEqual(strokesOnDisk('nb8'), [0, 0, 0]);
    const start = Date.now();
    await ctx.setOffline(false);
    await disk('nb8', [1, 0, 0], 'offline stroke on server');
    console.log('Smart Notebook reconnect to disk (ms)', Date.now() - start);
    const again = await openSN(page, 'nb8');
    assert.ok(await inkAt(again, stroke));
  } finally { await ctx.close(); }
});
