// Smart Notebook turns its pages with the Journal's paper curl (owner 2026-12-19: "Turn on curl"), in a REAL browser:
// the real web.mjs on a throwaway root, the shipped app (workspace.example/apps/smart-notebook), a 3-page notebook
// seeded on disk, never the live node. PA_E2E_ENGINE=webkit runs iPad Safari's engine (Chromium by default).
//   1. iPad 820x1180: a finger swipe left turns forward and a swipe right turns back, and both use the curl layer
//      (.pnc-back, the fold on .pan-flip), not the slide; the right page shows after each turn; pen ink written before
//      and after a turn is on disk and on screen after a reload;
//   2. a pen stroke that lands during a turn is kept: mid-swipe (the turn is called off, the ink stays on the live page)
//      and during the release tween (the turn settles, the ink goes on the page turned to);
//   3. reduced motion: the same swipe slides (no curl layer), as in the Journal;
//   4. iPhone 390x844: the curl is up mid-turn (CURL_SHOT=<folder> saves the mid-turn screenshots at both sizes).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, notesDir, port } from './helpers-note-link.mjs';
import { installPen } from './helpers-pen-replay.mjs';
import { waitFor } from './helpers-web.mjs';
import { readNoteJson } from '../lib/page-store.mjs';

const ENGINE = process.env.PA_E2E_ENGINE || 'chromium';
const SLUG = 'smart-notebook', PAGES = 3, BOOKS = ['nb1', 'nb2', 'nb3', 'nb4'];   // one notebook per test: no test reads another's ink
const SHOT = process.env.CURL_SHOT || '';
const SHOW_MS = 15000;   // the first open under a loaded machine (as test/note-curl-e2e.test.mjs)
const PEN_GUARD_MS = 1100;   // the pad refuses a swipe for 1 s after a pen stroke (FLIP_PEN_RECENT_MS, 1000) plus 100 ms margin: a user's pause (guessed)
const IPAD = { viewport: { width: 820, height: 1180 }, hasTouch: true, deviceScaleFactor: 2 };
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
const nbFile = (id) => path.join(notesDir(SLUG), 'nb', `${id}.json`);
// The phone's notebook is handwritten: on a phone a page with ink fits the screen width, a text-only page keeps a
// readable minimum width and pans (note-ui kFitOf, PHONE FIT-WIDTH).
const PHONE_NB = 'nb4', INKED = (id) => ({ id: `${id}s`, t: 'pen', c: '#111111', w: 0.004, p: [[0.1, 0.1, 0.5], [0.3, 0.12, 0.5]] });

function seed() {
  const d = notesDir(SLUG), now = Date.now(); fs.mkdirSync(path.join(d, 'nb'), { recursive: true });
  for (const id of BOOKS) fs.writeFileSync(nbFile(id), JSON.stringify({ v: 2, id, created: now, updated: now, template: 'college',
    pages: [...Array(PAGES)].map((_, i) => ({ id: `${id}p${i}`, created: now, updated: now, strokes: id === PHONE_NB ? [INKED(`${id}p${i}`)] : [], pageHtml: `<div>Page ${i + 1}</div>`, images: [] })) }));
  fs.writeFileSync(path.join(d, 'notebooks.json'), JSON.stringify({ notebooks: BOOKS.map((id) => ({ id, title: `Biology ${id}`, course: 'BIO 101', color: 0, template: 'college', created: now, updated: now, opened: now, pages: PAGES, preview: '' })) }));
}
before(async () => { if (skip) return; await setup({ slugs: [SLUG], from: path.join('workspace.example', 'apps', SLUG) }); seed(); });
after(teardown);

async function openSN(page, id) {
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'));
  await page.evaluate((s) => openApp('owner', s, 'Smart Notebook'), SLUG);
  let frame = null;
  for (let i = 0; i < 300 && !frame; i++) { frame = page.frames().find((f) => f.url().includes(`/app/owner/${SLUG}/`)) || null; if (!frame) await page.waitForTimeout(50); }
  assert.ok(frame, 'the Smart Notebook frame loaded');
  await frame.waitForFunction((id) => typeof openNb === 'function' && document.querySelector(`[data-open="${id}"]`), id, { timeout: SHOW_MS });
  await frame.evaluate((id) => { if (window.PATips) PATips.dismiss(); openNb(id); }, id);
  await frame.waitForFunction(() => { const l = document.querySelector('.pan-lbl'); return window.PANoteCurl && l && /^1 \/ 3$/.test(l.dataset.page || '') && !document.querySelector('.pan-lock.on'); }, null, { timeout: SHOW_MS });
  await page.waitForTimeout(300);
  await frame.evaluate(async () => { if (window.PATips) { await PATips.whenIdle(); if (PATips.current()) PATips.dismiss(); } });
  // A phone whose device never chose inks with the finger by default (not a book: note-ui fingerDefaulted). This user
  // chose "finger turns pages": the shell's prefs push says so, as it does on load for a device with that choice stored.
  // The shell's own push on load may come after ours and set the phone default again: post until it holds (300 ms apart).
  const fingerOff = () => frame.evaluate(() => { const b = document.querySelector('.pan-fingerbtn'); return !b || !b.classList.contains('on'); });
  for (let i = 0, held = 0; i < 20 && held < 2; i++) {
    if (!(await fingerOff())) { held = 0; await page.evaluate(() => document.querySelector('#fr').contentWindow.postMessage({ pa: 'prefs', fingerDraw: false, fingerDrawSet: true }, '*')); }
    else held++;
    await page.waitForTimeout(300); }
  assert.ok(await fingerOff(), 'the finger turns pages (finger drawing off)');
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

test(`[webkit-ci] ${ENGINE} iPhone 390x844: the curl is up mid-turn and the turn lands`, { skip, timeout: 90000 }, async () => {
  const ctx = await newContext(PHONE), page = await ctx.newPage();
  try {
    const frame = await openSN(page, PHONE_NB), vw = PHONE.viewport.width;
    await frame.evaluate(() => __f.down(0.85, 0.5));
    const mid = await frame.evaluate((dx) => __f.to(-dx, -30), vw * 0.35);
    assert.ok(mid.curl && mid.fold, `the curl layer is up ${JSON.stringify(mid)}`);
    if (SHOT) await page.screenshot({ path: path.join(SHOT, `sn-curl-${ENGINE}-390.png`) });
    await frame.evaluate((dx) => __f.to(-dx, 0), vw * 0.4); await frame.evaluate(() => __f.up()); await settle(frame);
    assert.equal(await lbl(frame), '2 / 3', 'the swipe turned to page 2');
  } finally { await ctx.close(); }
});
