// 每次有意的翻页都翻 · Every deliberate swipe turns the page (owner iPad 2026-12-14: "sometimes swiping does not flip the
// page, not sure if it is loading content or not"). Replayed in the browser, as iOS delivers touches (one move per frame,
// timed from the real clock), the swipes the review found lost:
//   · a fast, short swipe after the finger rested a moment (221 px in 160 ms after 100 ms down): it slid back, because the
//     flick rule counted time from touch-down;
//   · a swipe begun 100 ms after the previous one lifted: refused while the last turn settled (FLIP_MS+40 ms);
//   · a swipe to another day while the day just turned to is still being read: it slid back with no word.
// And what turning pages on a day's shown copy must not do: when the day's read lands, the reader stays on the page turned
// to, and the next stroke lands on THAT page (it went to the day's last page).
// Throwaway root (helpers-note-link), generated data, never the live node. PA_E2E_ENGINE=webkit runs iPad Safari's engine.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readNoteJson } from '../lib/page-store.mjs';
import { DRAG } from './helpers-select-drag.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, journalContext as newContext, openJournal, notesDir, textMode, routeJournal } from './helpers-note-link.mjs';

const Y = new Date().getFullYear(), at = (m, d, h) => new Date(Y, m - 1, d, h).getTime();
const DAYS = ['d1', 'd2', 'd3'], PAGES = 4;
const strokes = (tag) => Array.from({ length: 80 }, (_, i) => { const x = 0.06 + (i % 10) * 0.085, y = 0.08 + Math.floor(i / 10) * 0.12;
  return { id: `${tag}s${i}`, t: 'pen', c: '#222222', w: 0.004, p: [[x, y, 0.5], [x + 0.04, y + 0.02, 0.5]] }; });
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  const rows = DAYS.map((id, i) => {
    const created = at(1, 1 + i, 9), updated = at(1, 1 + i, 10);
    const pages = Array.from({ length: PAGES }, (_, j) => ({ id: `${id}p${j}`, created, updated: created, strokes: strokes(`${id}p${j}`), images: [], pageHtml: `<div>${id.toUpperCase()}-P${j + 1}</div>` }));
    fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created, updated, pages }));
    return { id, title: '', created, updated, preview: '', pc: PAGES };
  });
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: rows }));
}
before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); seed(); });
after(teardown);

// Test-only hook in the served page (the product file is not changed): the open note, to count strokes per page.
// And a hold on the Journal's reads (window.__hold(path) → a promise to wait for, or null): its reader keeps the function
// it was given, so the function itself waits.
const instrument = (html) => html.replace('function rebuildCommitted(){', 'window.__nb=()=>NB; function rebuildCommitted(){')
  .replace('function paLoad(path,fresh){', 'function paLoad(path,fresh){ const h=window.__hold&&window.__hold(path); return h?h.then(()=>paLoad0(path,fresh)):paLoad0(path,fresh); }\nfunction paLoad0(path,fresh){');
// A late Journal refresh can still be inside route.fetch after the last swipe.
// Stop intercepting new requests and let the current handler finish before closing.
async function closeJournal(ctx) {
  try { await ctx.unrouteAll({ behavior: 'wait' }); }
  finally { await ctx.close(); }
}

async function open(device = 'iPad') {
  const phone = device.startsWith('iPhone');
  const viewport = phone ? { width: 390, height: 844 } :
    device === 'iPad landscape' ? { width: 1180, height: 820 } : { width: 820, height: 1180 };
  const ctx = await newContext({ isMobile: phone, viewport, deviceScaleFactor: 2, hasTouch: device !== 'desktop' });
  await routeJournal(ctx, instrument);
  const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* the app's sandboxed frame has no storage */ } });   // the Continuous book
  const frame = await openJournal(p, { touch: true });
  await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) })).catch(() => { /* no tips module */ });
  await frame.evaluate(() => { const b = document.querySelector('.pan-tool[data-tool=pen]'); if (b) b.click(); });
  await frame.evaluate(DRIVER);
  await frame.waitForFunction(() => VISITS && VISITS.ids().length >= 2, null, { timeout: 30000 });   // the days before are read ahead
  await frame.waitForTimeout(800);
  return { ctx, frame };
}
// In the page. __swipe(o): one finger swipe, o = {dir (+1 next, -1 back), dwell ms still after down, len px, dur ms},
// a sample every SAMPLE_MS along a straight line at even speed, timed by the clock. __swipes(list, gaps): several, the next
// one starting gaps[i] ms after the previous lift. __pen(): a short Pencil stroke on the page.
// A STALLED FRAME LOSES NO SAMPLE（卡顿不丢触点）: as a touch screen does, every sample the finger made while the page was
// busy is delivered when it is free, each stamped (timeStamp) with the time the finger was there; the lift too. The driver
// used to send one move per frame stamped "now", so a 300 ms task during the rest jumped the finger to its end and made
// a 100 ms rest look like 400 (CI 2026-12-15: the first swipe lost on a loaded runner).
const DRIVER = () => {
  const q = (s) => document.querySelector(s), SAMPLE_MS = 1000 / 60;   // a 60 Hz touch screen (an iPad's is 120 Hz at most)
  let sw = 0;
  window.__swipe = (o) => new Promise((done) => {
    const c = q('.pan-ink'), r = c.getBoundingClientRect(), y = r.top + r.height * 0.4, x0 = r.left + r.width * (o.dir > 0 ? 0.8 : 0.2);
    const id = 600 + (++sw), ev = (t, x) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: id, isPrimary: true, clientX: x, clientY: y, width: 40, height: 40 });
    const tgt = document.elementFromPoint(x0, y) || c, t0 = performance.now(), end = o.dwell + o.dur;
    const at = (t) => x0 - o.dir * o.len * Math.max(0, Math.min(1, (t - o.dwell) / o.dur));
    const send = (t, type) => { const e = ev(type, at(t)); Object.defineProperty(e, 'timeStamp', { value: t0 + t }); tgt.dispatchEvent(e); };
    send(0, 'pointerdown');
    let sent = 0, stalled = !o.stall;   // the finger time of the last sample delivered; o.stall: one main-thread task of that many ms at o.stallAt
    const tick = () => { if (!stalled && performance.now() - t0 >= o.stallAt) { stalled = true; const e = performance.now() + o.stall; while (performance.now() < e) { /* the page is busy */ } }
      const now = Math.min(performance.now() - t0, end);
      while (sent + SAMPLE_MS <= now) { sent += SAMPLE_MS; send(sent, 'pointermove'); }
      if (now < end) { requestAnimationFrame(tick); return; }
      send(end, 'pointermove'); send(end, 'pointerup'); done(); };
    requestAnimationFrame(tick);
  });
  window.__swipes = async (list, gaps) => { for (let i = 0; i < list.length; i++) { if (i) await new Promise((r) => setTimeout(r, gaps[i - 1])); await __swipe(list[i]); } };
  window.__pen = () => { const c = q('.pan-ink'), r = c.getBoundingClientRect(), x = r.left + r.width * 0.5, y = r.top + r.height * 0.3;
    const ev = (t, xx) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'pen', pointerId: 91, isPrimary: true, clientX: xx, clientY: y, pressure: t === 'pointerup' ? 0 : 0.5, buttons: t === 'pointerup' ? 0 : 1 });
    const el = document.elementFromPoint(x, y) || c; el.dispatchEvent(ev('pointerdown', x)); for (let k = 1; k <= 8; k++) el.dispatchEvent(ev('pointermove', x + k * 6)); el.dispatchEvent(ev('pointerup', x + 48)); };
  window.__quiet = () => !q('.pnsp-leaf') && q('.pan-flip').style.display !== 'block' && !q('.pan-lock.on') && !(pad.turning && pad.turning());
};
const where = (f) => f.evaluate(() => ({ id: curId, lbl: document.querySelector('.pan-lbl').dataset.page, text: document.querySelector('.pan-textlayer').textContent }));
const quiet = (f) => f.waitForFunction(() => __quiet(), null, { timeout: 30000 }).then(() => f.waitForTimeout(500));
// The swipes (px and ms at 820 px wide). FAST_SHORT: 27% of the width, under the 35% a slow drag needs.
const FAST_SHORT = { dwell: 100, len: 220, dur: 160 }, QUICK = { dwell: 20, len: 330, dur: 140 }, LONG = { dwell: 30, len: 420, dur: 500 };

test('[webkit-ci] every deliberate swipe turns the page: fast and short, back to back, slow and long', { skip, timeout: 180000 }, async () => {
  const { ctx, frame } = await open();
  try {
    const lost = [];
    const expect = async (what, want) => { const w = await where(frame); if (w.id !== want.id || w.lbl !== want.lbl) lost.push(`${what}: on ${w.id} ${w.lbl}, wanted ${want.id} ${want.lbl}`); };
    assert.deepEqual(await where(frame).then((w) => [w.id, w.lbl]), ['d3', '4 / 4'], 'the book opens the newest day at its last page');
    await frame.evaluate((o) => __swipe({ ...o, dir: -1 }), FAST_SHORT); await quiet(frame);
    await expect('fast short swipe back after a rest', { id: 'd3', lbl: '3 / 4' });
    await frame.evaluate((o) => __swipes([{ ...o, dir: -1 }, { ...o, dir: -1 }], [100]), QUICK); await quiet(frame);
    await expect('two quick swipes back, the second 100 ms after the first lifted', { id: 'd3', lbl: '1 / 4' });
    await frame.evaluate((o) => __swipe({ ...o, dir: -1 }), LONG); await quiet(frame);
    await expect('a slow long swipe back to the day before', { id: 'd2', lbl: '4 / 4' });
    await frame.evaluate((o) => __swipe({ ...o, dir: -1 }), QUICK); await quiet(frame);
    await frame.evaluate((o) => __swipe({ ...o, dir: 1 }), FAST_SHORT); await quiet(frame);
    await expect('fast short swipe forward after a rest', { id: 'd2', lbl: '4 / 4' });
    await frame.evaluate((o) => __swipe({ ...o, dir: 1 }), QUICK);
    await frame.waitForFunction(() => curId === 'd3', null, { timeout: 10000 });   // the next day shows; its turn may still be settling
    await frame.evaluate((o) => __swipe({ ...o, dir: -1 }), QUICK); await quiet(frame);
    await expect('forward to the next day, then straight back as it shows', { id: 'd2', lbl: '4 / 4' });
    // A task during the rest (400 ms: past FLIP_HOLD_MS, within the 300-700 ms stalls measured on a loaded runner).
    // Keep the completion marker in this document across the simulated stall. A navigation
    // loses it and fails the test. No Playwright evaluation has to hold the gesture promise.
    await frame.evaluate((o) => {
      window.__stallDone = false;
      __swipe({ ...o, dir: -1, stallAt: 30, stall: 400 }).then(() => { window.__stallDone = true; });
    }, FAST_SHORT);
    await frame.waitForFunction(() => window.__stallDone, null, { timeout: 30000 });
    await quiet(frame);
    await expect('fast short swipe back while a 400 ms task holds its moves back', { id: 'd2', lbl: '3 / 4' });
    assert.deepEqual(lost, [], 'no deliberate swipe is lost');
  } finally { await closeJournal(ctx); }
});

// The day before's read is held in the page (its read-ahead copy shows at once), then let go.
const holdRead = (f, id) => f.evaluate((id) => { let open; const gate = new Promise((x) => { open = x; });
  window.__letRead = () => { window.__hold = null; open(); }; window.__hold = (p) => (String(p).includes(`entry-${id}`) ? gate : null); }, id);
// Control: the day's shown copy is on screen and its read has not landed (the pad marks the copy read-only).
const reading = (f) => f.evaluate(() => !!document.querySelector('.pan.pans-ro'));

test('[webkit-ci] pages turned on a day\'s shown copy stay turned when its read lands, and a stroke lands on the page shown', { skip, timeout: 180000 }, async () => {
  const { ctx, frame } = await open();
  try {
    for (let i = 0; i < 3; i++) { await frame.evaluate((o) => __swipe({ ...o, dir: -1 }), QUICK); await quiet(frame); }
    assert.equal((await where(frame)).lbl, '1 / 4');
    await holdRead(frame, 'd2');
    await frame.evaluate((o) => __swipe({ ...o, dir: -1 }), QUICK);   // to the day before: its copy shows, its read is held
    await frame.waitForFunction(() => curId === 'd2' && document.querySelector('.pan-flip').style.display !== 'block', null, { timeout: 10000 });
    await frame.waitForTimeout(500);
    for (let i = 0; i < 2; i++) { await frame.evaluate((o) => __swipe({ ...o, dir: -1 }), QUICK); await frame.waitForTimeout(700); }
    const mid = await where(frame);
    assert.equal(mid.lbl, '2 / 4', `two pages turned on the shown copy (${JSON.stringify(mid)})`);
    assert.ok(await reading(frame), 'control: the read of the day has not landed yet');
    await frame.evaluate(() => __letRead());
    await quiet(frame);
    const w = await where(frame);
    assert.deepEqual([w.id, w.lbl, w.text], ['d2', '2 / 4', 'D2-P2'], 'the read landed: still on the page turned to, label and text agree');
    const before = await frame.evaluate(() => __nb().pages.map((p) => p.strokes.length));
    await frame.evaluate(() => __pen()); await frame.waitForTimeout(300);
    const afterPen = await frame.evaluate(() => __nb().pages.map((p) => p.strokes.length));
    assert.deepEqual(afterPen, before.map((n, i) => (i === 1 ? n + 1 : n)), `the stroke went onto page 2, the page shown (${before} -> ${afterPen})`);
  } finally { await closeJournal(ctx); }
});

test('[webkit-ci] a swipe to another day while the day just turned to is still read waits, then turns', { skip, timeout: 180000 }, async () => {
  const { ctx, frame } = await open();
  try {
    for (let i = 0; i < 3; i++) { await frame.evaluate((o) => __swipe({ ...o, dir: -1 }), QUICK); await quiet(frame); }
    await holdRead(frame, 'd2');
    await frame.evaluate((o) => __swipe({ ...o, dir: -1 }), QUICK);   // to the day before (shown copy, read held)
    await frame.waitForFunction(() => curId === 'd2' && document.querySelector('.pan-flip').style.display !== 'block', null, { timeout: 10000 });
    await frame.waitForTimeout(500);
    await frame.evaluate((o) => __swipe({ ...o, dir: 1 }), QUICK);    // straight back to the next day, while d2 is still read
    await frame.waitForTimeout(800);
    assert.ok(await reading(frame), 'control: the read of the day has not landed yet');
    assert.equal(await frame.evaluate(() => document.querySelector('.pan-flip').style.display), 'block', 'the page waits where the finger left it (not slid back)');
    await frame.evaluate(() => __letRead());
    await quiet(frame);
    assert.deepEqual(await where(frame).then((w) => [w.id, w.lbl]), ['d3', '1 / 4'], 'once the read landed, the swipe turned to the next day');
  } finally { await closeJournal(ctx); }
});

test('[webkit-ci] 无页可翻时横扫不清除选择 · a sideways selection with no page to turn to keeps its selection', { skip, timeout: 90000 }, async () => {
  const { ctx, frame } = await open();
  try {
    await frame.evaluate(() => openEntry('d1'));   // eslint-disable-line no-undef
    await frame.waitForFunction(() => curId === 'd1');   // eslint-disable-line no-undef
    await frame.evaluate(() => pad.goPage(0)); await quiet(frame);   // eslint-disable-line no-undef
    assert.deepEqual(await where(frame).then((w) => [w.id, w.lbl]), ['d1', '1 / 4'], 'control: the first page of the book, no page before it');
    await frame.locator('.pan-tool[data-tool=select]:visible').first().click();
    await frame.evaluate(DRAG);
    // A fast level sweep to the right (a swipe to the page before, and there is none), then down around the top row.
    const sel = await frame.evaluate(async () => {
      const pts = [[.03, .075], [.12, .075], [.21, .075], [.3, .075], [.39, .075], [.5, .085], [.62, .1], [.75, .112]];
      await __drag.run(pts.map(([x, y]) => __drag.at(x, y)));   // eslint-disable-line no-undef
      return pad.inkBoxes().sel; });   // eslint-disable-line no-undef
    assert.ok(sel && sel.w > 0.3, 'the row inside the box is selected: ' + JSON.stringify(sel));
    assert.deepEqual(await where(frame).then((w) => [w.id, w.lbl]), ['d1', '1 / 4'], 'and no page turned');
  } finally { await closeJournal(ctx); }
});
for (const mode of ['select', 'text']) test(`[webkit-ci] ${mode} stays active when swiping within and across Journal entries`, { skip, timeout: 90000 }, async () => {
  const { ctx, frame } = await open();
  try {
    if (mode === 'text') await textMode(frame);
    else await frame.locator('.pan-tool[data-tool=select]:visible').first().click();
    for (const [id, label] of [['d3', '3 / 4'], ['d3', '2 / 4'], ['d3', '1 / 4'], ['d2', '4 / 4']]) {
      await frame.evaluate(o => __swipe({ ...o, dir: -1 }), QUICK);
      await quiet(frame);
      const page = await where(frame);
      assert.deepEqual([page.id, page.lbl], [id, label]);
      const active = mode === 'text' ? '.pan-textlayer.pan-txted' : '.pan-tool[data-tool=select].on';
      assert.ok(await frame.locator(active).count(), `${mode} on ${id} ${label}`);
    }
    if (mode === 'select') {
      await frame.evaluate(DRAG);
      const moved = await frame.evaluate(async () => {
        await __drag.run([__drag.at(.2, .24), __drag.at(.45, .45)]);
        const before = pad.inkBoxes().sel;
        await __drag.run([__drag.at(.32, .34), __drag.at(.62, .34)]);
        return pad.inkBoxes().sel.x - before.x;
      });
      assert.ok(Math.abs(moved - .30) < .005, 'horizontal drag inside a selection moves the ink');
      assert.equal((await where(frame)).lbl, '4 / 4');
    }
  } finally { await closeJournal(ctx); }
});

for (const device of ['iPhone', 'iPhone typing', 'iPad', 'iPad landscape', 'desktop']) test(`[webkit-ci] ${device} Text curl crosses dates`, { skip, timeout: 60000 }, async () => {
  const { ctx, frame } = await open(device);
  try {
    await frame.evaluate(() => pad.goPage(0));
    await quiet(frame);
    await textMode(frame);
    if (device === 'iPad landscape') assert.ok(await frame.locator('.pnsp-pic').first().isVisible(), 'a facing page');
    const layer = frame.locator('.pan-textlayer.pan-txted').first();
    if (device === 'iPhone typing') {
      await layer.tap({ position: { x: 90, y: 145 } });
      await frame.waitForSelector('.pnt-edit:not([hidden])', { timeout: 3000 });
      await layer.fill('Keep my draft');
    }
    await frame.evaluate(() => {
      window.foldSeen = false;
      new MutationObserver((_, observer) => {
        if (document.querySelector('.pnc-back,.pnsp-leaf')) { window.foldSeen = true; observer.disconnect(); }
      }).observe(document.body, { childList: true, subtree: true });
    });
    if (device === 'desktop') await frame.locator('.pan-prev:visible').first().click({ timeout: 3000 });
    else if (ctx.browser().browserType().name() === 'chromium') {
      const cdp = await ctx.newCDPSession(frame.page());
      const send = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x ? [{ x, y: 340 }] : [] });
      await send('touchStart', 70);
      for (let i = 1; i <= 14; i++) await send('touchMove', 70 + i * 16);
      await send('touchEnd');
    } else await frame.evaluate(() => __swipe({ dir: -1, dwell: 20, len: 220, dur: 210 }));
    await quiet(frame);
    assert.equal((await where(frame)).id, 'd2');
    assert.ok(await frame.evaluate(() => window.foldSeen), 'the paper curled');
    assert.ok(await layer.isVisible());
    if (device === 'iPhone typing') {
      assert.match(readNoteJson(path.join(notesDir(), 'entry-d3.json')).pages[0].pageHtml, /Keep my draft/);
      assert.doesNotMatch(await layer.textContent(), /Keep my draft/);
      await frame.evaluate(() => __swipe({ dir: 1, dwell: 20, len: 220, dur: 210 }));
      await quiet(frame);
      assert.equal((await where(frame)).id, 'd3');
      assert.match(await layer.textContent(), /Keep my draft/);
    }
  } finally { await closeJournal(ctx); }
});

test('[webkit-ci] iPhone Text keeps short drags on the page and accepts deliberate thumb turns across dates', { skip, timeout: 60000 }, async () => {
  const { ctx, frame } = await open('iPhone');
  try {
    await frame.evaluate(() => pad.goPage(0));
    await quiet(frame);
    await textMode(frame);
    for (const [dir, len, dur, expected] of [
      [-1, 85, 300, ['d3', '1 / 4']],
      [-1, 160, 950, ['d2', '4 / 4']],
      [1, 115, 380, ['d3', '1 / 4']],
    ]) {
      await frame.evaluate(o => __swipe(o), { dir, len, dur, dwell: 20 });
      await quiet(frame);
      const { id, lbl } = await where(frame);
      assert.deepEqual([id, lbl], expected, len + 'px in ' + dur + 'ms');
    }
  } finally { await closeJournal(ctx); }
});

test('[webkit-ci] iPhone heading selection leaves room for the handle and can include opening punctuation', { skip, timeout: 60000 }, async () => {
  const { ctx, frame } = await open('iPhone');
  try {
    await textMode(frame);
    await frame.evaluate(() => {
      const layer = document.querySelector('.pan-textlayer.pan-txted');
      layer.focus();
      layer.innerHTML = '<div>Before</div><b>【Morning 晨间】</b><br>After';
      const n = layer.querySelector('b').firstChild;
      getSelection().setBaseAndExtent(n, n.length, n, 1);
    });
    const bar = frame.locator('.panf-range');
    await bar.waitFor({ timeout: 3000 });
    const gap = await bar.evaluate(el => {
      const b = el.getBoundingClientRect(), s = getSelection().getRangeAt(0).getBoundingClientRect();
      return Math.max(s.top - b.bottom, b.top - s.bottom);
    });
    assert.ok(gap >= 44, 'handle clearance ' + gap);
    await bar.locator('.panf-start').tap({timeout:2000});
    assert.equal(await frame.evaluate(() => String(getSelection())), '【Morning 晨间】');
    const before = await where(frame);
    await frame.evaluate(o => __swipe({ ...o, dir: -1 }), QUICK);
    await quiet(frame);
    assert.deepEqual(await where(frame), before);
    assert.equal(await frame.evaluate(() => String(getSelection())), '【Morning 晨间】');
  } finally { await closeJournal(ctx); }
});
