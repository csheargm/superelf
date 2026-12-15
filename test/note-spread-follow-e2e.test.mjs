// 双页翻页跟手 · In the two-page spread, the turning leaf FOLLOWS a slow finger on every move, also to another day.
// Owner iPad video 2026-12-15 (v5.69.15, landscape spread, photo and handwriting pages): "the flipping of the page
// animation does not follow the finger most of the time". A Journal day of 1-2 pages is ONE spread, so most turns go to
// another day, and the spread had no leaf for those (drag() returned null past the note's edge): the page stood still
// under the finger and turned only after the lift. Measured before the fix: 0 of 30 cross-day drags followed.
// This drives slow drags (about 1.3 s, even speed) on heavy pages (two 2400x1800 photos and 120 handwriting strokes per
// page) in a 1180x820 spread: forward and back, in a day and across days, starting on a photo, on ink and on the left
// page, one right after a turn landed. INVARIANT on every check from the moment the finger has travelled FLIP_ARM_PX
// (where the swipe is decided) until the lift: a leaf is on screen and its outer edge is under the fingertip (gap at most
// FOLLOW_PX). Then the turn lands on the right day and spread, and pen strokes written after each turn are all saved.
// Chromium drives REAL touches (CDP Input.dispatchTouchEvent). WebKit (PA_E2E_ENGINE=webkit) has no touch injection in
// Playwright: PointerEvents are sent in the page from a rAF loop, as the other swipe suites do. Not a real iPad (R14).
// Throwaway root (helpers-note-link: real web.mjs, temp folder, generated data), never a live node.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';
import { installPen, journalStored, journalSettled } from './helpers-pen-replay.mjs';

const ENGINE = process.env.PA_E2E_ENGINE || 'chromium';
const Y = new Date().getFullYear(), at = (m, d, h) => new Date(Y, m - 1, d, h).getTime();
const tooEarly = Date.now() < at(1, 4, 0) ? 'needs three earlier days in this year (runs from Jan 4)' : false;
const FLIP_ARM_PX = 30;    // note-ui's FLIP_ARM_PX: the travel at which a swipe is decided
const FOLLOW_PX = 30;      // the leaf's edge may trail the fingertip by one input sample at most (about 34 ms at 0.45 px/ms is 15 px; chosen with room)
const MIN_CHECKS = 15;     // a drag checked fewer times than this proves nothing (R14): ~1.2 s of travel gives ~70 frames
const SEED_STROKES = 120, PEN_PER_TURN = 6;

// ── Seed: a Continuous book of three days. d1: 2 pages, d2: 4 pages, d3: 2 pages. Every page carries two photos and
// handwriting. The photo is made by the browser itself (a JPEG of 2400x1800), as test/note-curl-e2e does.
let rs = 7919; const rnd = () => { rs = (rs * 16807) % 2147483647; return rs / 2147483647; };
const hand = (tag) => Array.from({ length: SEED_STROKES }, (_, i) => { const x0 = 0.08 + (i % 14) * 0.06, y0 = 0.62 + (Math.floor(i / 14) % 6) * 0.05, p = [];
  for (let j = 0; j < 10; j++) p.push([x0 + j * 0.005, y0 + Math.sin(j * 0.9 + i) * 0.008, 0.4 + rnd() * 0.3]);
  return { id: `${tag}s${i}`, t: 'pen', c: '#1a1a3a', w: 0.004, p }; });
const DAYS = [['d1', 2], ['d2', 4], ['d3', 2]];
function seed(jpg) {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  const up = path.join(d, '..', '..', 'uploads'); fs.mkdirSync(up, { recursive: true });
  fs.writeFileSync(path.join(up, 'follow-a.jpg'), jpg); fs.writeFileSync(path.join(up, 'follow-b.jpg'), jpg);
  const rows = DAYS.map(([id, n], i) => {
    const created = at(1, 1 + i, 9), updated = at(1, 1 + i, 10);
    const pages = Array.from({ length: n }, (_, j) => ({ id: `${id}p${j}`, created, updated: created, strokes: hand(`${id}p${j}`), pageHtml: '',
      images: ['a', 'b'].map((k, m) => ({ id: `${id}p${j}${k}`, path: `uploads/follow-${k}.jpg`, x: 0.08 + m * 0.45, y: 0.08, w: 0.38, h: 0.28 })) }));
    fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created, updated, pages }));
    return { id, title: '', created, updated, preview: '', pc: n };
  });
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: rows }));
}
before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);

// In the page: the follow check. Every pointermove (capture) records the finger; check() compares it with the leaf.
const CHECKER = ([ARM, FOLLOW]) => {
  const F = window.__FT = { on: false, down: false, x0: 0, y0: 0, x: 0, y: 0, checks: 0, bad: [], maxGap: 0, gap0: null };
  const rec = (e) => { if (e.pointerType !== 'touch' || !F.on) return; if (e.type === 'pointerdown') { F.down = true; F.x0 = e.clientX; F.y0 = e.clientY; } F.x = e.clientX; F.y = e.clientY; };
  for (const t of ['pointerdown', 'pointermove']) window.addEventListener(t, rec, true);
  // The fingertip to the outer page edge mirrored across the fold (web/note-curl puts that edge ON the finger: 0 px when the
  // finger grabbed the turning page; a finger on the OTHER page grabs it at the spine, a fixed offset). Following = that
  // offset stays within FOLLOW of its value at the first check: a leaf left behind grows it by the finger's travel.
  const gapOf = (leaf, f) => { const r = leaf.getBoundingClientRect(), Wp = parseFloat(leaf.style.width) || r.width, k = r.width / Wp;
    const o = JSON.parse(f.dataset.fold), a = o.a * Math.PI / 180, nx = Math.cos(a), ny = Math.sin(a), gx = nx > 0 ? Wp : 0, gy = (F.y0 - r.top) / k;
    const s = 2 * ((gx - o.x) * nx + (gy - o.y) * ny), qx = gx - s * nx, qy = gy - s * ny;
    return Math.hypot(r.left + qx * k - F.x, r.top + qy * k - F.y); };
  F.check = () => { if (!F.on || !F.down || Math.abs(F.x - F.x0) < ARM) return;
    F.checks++; const leaf = document.querySelector('.pnsp-leaf'), f = leaf && leaf.querySelector('canvas[data-fold]');
    if (!f) { F.bad.push({ travel: Math.round(Math.abs(F.x - F.x0)), why: 'no leaf' }); return; }
    const g0 = gapOf(leaf, f); if (F.gap0 == null) F.gap0 = g0; const g = Math.abs(g0 - F.gap0);
    F.maxGap = Math.max(F.maxGap, g); if (g > FOLLOW) F.bad.push({ travel: Math.round(Math.abs(F.x - F.x0)), why: `gap ${g.toFixed(1)} px` }); };
  F.start = () => { F.on = true; F.down = false; F.gap0 = null; F.checks = 0; F.bad = []; F.maxGap = 0; const tick = () => { if (!F.on) return; F.check(); requestAnimationFrame(tick); }; requestAnimationFrame(tick); };
  F.stop = () => { F.on = false; return { checks: F.checks, bad: F.bad.slice(0, 5), nBad: F.bad.length, maxGap: Math.round(F.maxGap), gap0: F.gap0 == null ? null : Math.round(F.gap0) }; };
  // WebKit's finger: one move per due step, sent from rAF, then checked at once (the leaf must already be where it is).
  F.drag = (p) => new Promise((done) => {
    const ev = (ty, x, y) => new PointerEvent(ty, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 77, isPrimary: true, clientX: x, clientY: y, width: 40, height: 40, pressure: ty === 'pointerup' ? 0 : 0.5, buttons: ty === 'pointerup' ? 0 : 1 });
    const t0 = performance.now(), tgt = document.elementFromPoint(p.x0, p.y0), xAt = (t) => p.x0 - p.dir * p.len * Math.max(0, Math.min(1, (t - t0 - p.dwell) / p.dur));
    tgt.dispatchEvent(ev('pointerdown', p.x0, p.y0));
    const end = t0 + p.dwell + p.dur, step = p.dur / p.moves; let next = t0 + p.dwell + step;
    const tick = () => { const t = performance.now();
      if (t >= end) { tgt.dispatchEvent(ev('pointermove', xAt(end), p.y0)); F.check(); const r = F.stop(); tgt.dispatchEvent(ev('pointerup', xAt(end), p.y0)); done(r); return; }
      if (t >= next) { tgt.dispatchEvent(ev('pointermove', xAt(t), p.y0)); F.check(); while (next <= t) next += step; }
      requestAnimationFrame(tick); };
    requestAnimationFrame(tick); });
};

test(`[webkit-ci] ${ENGINE} spread 1180x820: the leaf follows a slow finger on every move, in a day and across days, on photo pages`, { skip: skip || tooEarly, timeout: 240000 }, async () => {
  const ctx = await newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, hasTouch: true });
  try {
    const page = await ctx.newPage();
    const jpg = Buffer.from(await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 2400; c.height = 1800; const x = c.getContext('2d');
      for (let i = 0; i < 4000; i++) { x.fillStyle = `hsl(${i % 360},70%,${30 + (i % 50)}%)`; x.fillRect((i * 97) % 2400, (i * 61) % 1800, 60, 40); }
      return c.toDataURL('image/jpeg', 0.9).split(',')[1]; }), 'base64');
    seed(jpg);
    await page.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* the app's sandboxed frame has no storage */ } });
    const frame = await openJournal(page, { touch: true });
    await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) })).catch(() => { /* no tips module */ });
    await frame.evaluate(() => document.querySelector('.pan-tool[data-tool=pen]').click());   // an iPad opens on the pen
    await frame.waitForFunction(() => { const p = document.querySelector('.pnsp-pic'); return p && p.style.display === 'block'; }, null, { timeout: 15000 });
    await frame.evaluate(CHECKER, [FLIP_ARM_PX, FOLLOW_PX]);
    await installPen(frame);
    const seeded = journalStored().length;
    assert.equal(seeded, SEED_STROKES * 8, 'control: every seeded stroke is on disk');
    const cdp = ENGINE === 'chromium' ? await ctx.newCDPSession(page) : null;
    const off = await page.evaluate(() => { const r = document.querySelector('#fr').getBoundingClientRect(); return { x: r.left, y: r.top }; });
    const where = () => frame.evaluate(() => ({ id: curId, lbl: document.querySelector('.pan-lbl').textContent }));
    const quiet = () => frame.waitForFunction(() => !document.querySelector('.pnsp-leaf') && !(pad.turning && pad.turning()) && !document.querySelector('.pan-lock.on'), null, { timeout: 15000, polling: 20 });
    await frame.evaluate(async () => { await openEntry('d1'); await pad.goPage(0); });
    await quiet();
    // Control (R14): the photos are decoded and drawn on the facing picture before any drag, so "heavy" is real.
    await frame.waitForFunction(() => { const cv = document.querySelector('.pnsp-pic'), x = cv.getContext('2d'); let n = 0;
      for (let i = 0; i < 20; i++) for (let j = 0; j < 20; j++) { const d = x.getImageData(Math.floor(cv.width * i / 20), Math.floor(cv.height * j / 40), 1, 1).data;
        if (Math.max(d[0], d[1], d[2]) - Math.min(d[0], d[1], d[2]) > 60) n++; } return n >= 10; }, null, { timeout: 15000 });   // colour pixels: a photo, not grey placeholders

    // One spot on screen (frame px): the right or left page, on a photo or on the handwriting.
    const spot = (side, what) => frame.evaluate(([side, what]) => {
      const ink = document.querySelector('.pan-ink').getBoundingClientRect(), pr = document.querySelector('.pnsp-pic').getBoundingClientRect();
      const L = pr.left < ink.left ? pr : ink, R = pr.left < ink.left ? ink : pr, P = side === 'R' ? R : L;
      return { x: P.left + P.width * (what === 'photo' ? 0.27 : side === 'R' ? 0.7 : 0.6), y: P.top + P.width * (what === 'photo' ? 0.2 : 0.75), stageW: document.querySelector('.pan-stage').getBoundingClientRect().width };
    }, [side, what]);
    async function drag(p) {
      await frame.evaluate(() => __FT.start());
      if (!cdp) return frame.evaluate((q) => __FT.drag(q), p);
      const tp = (x) => [{ x: x + off.x, y: p.y0 + off.y, radiusX: 20, radiusY: 20, force: 0.5, id: 1 }], xAt = (t) => p.x0 - p.dir * p.len * Math.max(0, Math.min(1, (t - t0 - p.dwell) / p.dur));
      const t0 = Date.now(); await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: tp(p.x0) });
      const end = t0 + p.dwell + p.dur, step = p.dur / p.moves; let next = t0 + p.dwell + step;
      for (;;) { const t = Date.now();
        if (t >= end) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: tp(xAt(end)) });
          await frame.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
          const r = await frame.evaluate(() => { __FT.check(); return __FT.stop(); });
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); return r; }
        if (t >= next) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: tp(xAt(t)) }); while (next <= t) next += step; }
        await new Promise((r) => setTimeout(r, 4)); }
    }
    // A slow even drag, about 1.3 s: 0.35-0.45 px/ms, above note-ui's FLIP_MIN_SPEED (0.25) so the palm guard passes it.
    const slow = (s, dir) => ({ x0: s.x, y0: s.y, dir, dwell: 80, dur: 1300, moves: 40, len: Math.min(s.stageW * 0.42, dir > 0 ? s.x - 20 : s.stageW - s.x - 20) });
    // write: pen strokes on the page the turn landed on, then the pen's own guard (FLIP_PEN_RECENT_MS, 1 s) runs out before
    // the next swipe. The first turn writes nothing, so the second starts right after it landed.
    const STEPS = [
      ['forward to another day, from a photo on the right page', 'R', 'photo', 1, 'd2', '1–2 / 4', false],
      ['forward in the day, on ink, right after the last turn landed', 'R', 'hand', 1, 'd2', '3–4 / 4', true],
      ['forward to another day, from the left page', 'L', 'hand', 1, 'd3', '1–2 / 2', true],
      ['back to another day, from a photo on the left page', 'L', 'photo', -1, 'd2', '3–4 / 4', true],
      ['back in the day, on ink', 'L', 'hand', -1, 'd2', '1–2 / 4', true],
    ];
    const PEN_GUARD_MS = 1100;   // note-ui FLIP_PEN_RECENT_MS (1000) plus a margin
    const report = []; let written = 0;
    for (const [what, side, on, dir, id, lbl, write] of STEPS) {
      const before = await where(), s = await spot(side, on), r = await drag(slow(s, dir)), lift = Date.now();
      await frame.waitForFunction(([id, lbl]) => curId === id && document.querySelector('.pan-lbl').textContent === lbl && !document.querySelector('.pnsp-leaf'), [id, lbl], { timeout: 15000 }).catch(() => { /* asserted below */ });
      const turnMs = Date.now() - lift, now = await where();
      report.push({ what, ...r, turnMs });
      assert.ok(r.checks >= MIN_CHECKS, `${what}: the drag was checked ${r.checks} times (at least ${MIN_CHECKS}), from ${JSON.stringify(before)}`);
      assert.equal(r.nBad, 0, `${what}: the leaf follows the finger on every check from ${FLIP_ARM_PX} px of travel; ${r.nBad} of ${r.checks} did not: ${JSON.stringify(r.bad)}`);
      assert.deepEqual(now, { id, lbl }, `${what}: the turn lands on ${id} ${lbl}`);
      await quiet();
      if (!write) continue;
      // A writing replay on the page the turn landed on: every stroke must be kept.
      const box = await frame.evaluate(() => { const r = document.querySelector('.pan-ink').getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width }; });
      for (let k = 0; k < PEN_PER_TURN; k++) { const x = box.l + box.w * (0.2 + k * 0.1), y = box.t + box.w * 0.45;
        await frame.evaluate(([x, y, k]) => __pen.stroke({ pts: [[x, y], [x + 8, y + 3], [x + 16, y + 6], [x + 24, y + 4]], id: 300 + k, dt: 12 }, (a, b) => [a, b]), [x, y, k]); written++; }
      await page.waitForTimeout(PEN_GUARD_MS);
    }
    console.log(JSON.stringify({ engine: ENGINE, report }));
    const stored = await journalSettled(frame);
    assert.ok(written > 0, 'control: strokes were written');
    assert.equal(stored.length, seeded + written, `every pen stroke written after a turn is saved (${stored.length - seeded} of ${written})`);
  } finally { await ctx.close(); }
});

// GPT review 2026-12-15: the scroll-view pref arriving (or toggled) while a finger drags a spread leaf. scroll.set() used to
// drop the swipe bare: the leaf went, but the spread's `turning` stayed true, so every later pen stroke and swipe was
// refused until a reload. Now a cross-day swipe (most Journal swipes) holds a live leaf, so this got common. pad.scroll.set
// is the hook web/note-scroll calls; here it is called mid-drag with null (flip view stays), as a pref that arrives does.
test(`[webkit-ci] ${ENGINE} spread: the scroll-view switch mid-swipe ends the leaf; the pen writes and the next swipe turns`, { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, hasTouch: true });
  try {
    const page = await ctx.newPage();
    seed(Buffer.from(await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 64; c.height = 48; return c.toDataURL('image/jpeg').split(',')[1]; }), 'base64'));
    await page.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* the app's sandboxed frame has no storage */ } });
    const frame = await openJournal(page, { touch: true });
    await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) })).catch(() => { /* no tips module */ });
    await frame.evaluate(() => document.querySelector('.pan-tool[data-tool=pen]').click());
    await frame.waitForFunction(() => { const p = document.querySelector('.pnsp-pic'); return p && p.style.display === 'block'; }, null, { timeout: 15000 });
    await installPen(frame);
    const quiet = () => frame.waitForFunction(() => !document.querySelector('.pnsp-leaf') && !pad.turning() && !document.querySelector('.pan-lock.on'), null, { timeout: 15000, polling: 20 });
    await frame.evaluate(async () => { await openEntry('d1'); await pad.goPage(0); });
    await quiet();
    const cdp = ENGINE === 'chromium' ? await ctx.newCDPSession(page) : null;
    const off = await page.evaluate(() => { const r = document.querySelector('#fr').getBoundingClientRect(); return { x: r.left, y: r.top }; });
    const s = await frame.evaluate(() => { const a = document.querySelector('.pan-ink').getBoundingClientRect(), b = document.querySelector('.pnsp-pic').getBoundingClientRect();
      const R = a.left > b.left ? a : b; return { x: R.left + R.width * 0.85, y: R.top + R.width * 0.75 }; });   // near the right page's outer edge: room for a long swipe
    // A finger: real CDP touches on Chromium; in-page PointerEvents on WebKit (no touch injection in Playwright).
    const touch = async (type, x) => {
      if (cdp) return cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: x + off.x, y: s.y + off.y, radiusX: 20, radiusY: 20, force: 0.5, id: 1 }] });
      return frame.evaluate(([type, x, y]) => { const ty = { touchStart: 'pointerdown', touchMove: 'pointermove', touchEnd: 'pointerup' }[type];
        window.__ftT = window.__ftT || document.elementFromPoint(x, y);
        window.__ftT.dispatchEvent(new PointerEvent(ty, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 78, isPrimary: true, clientX: x, clientY: y, width: 40, height: 40, pressure: ty === 'pointerup' ? 0 : 0.5, buttons: ty === 'pointerup' ? 0 : 1 }));
        if (ty === 'pointerup') window.__ftT = null; }, [type, x, s.y]);
    };
    const swipe = async (n, mid) => {   // n moves of 12 px, ~16 ms apart: about 0.5-0.7 px/ms, above FLIP_MIN_SPEED (0.25)
      await touch('touchStart', s.x);
      for (let i = 1; i <= n; i++) { await touch('touchMove', s.x - i * 12); await page.waitForTimeout(16); }
      if (mid) await mid();
      await touch('touchEnd', s.x - n * 12);
    };
    let held = null;
    await swipe(16, async () => {   // 192 px: the leaf is live, the turn not yet decided
      held = await frame.evaluate(() => ({ leaf: !!document.querySelector('.pnsp-leaf'), turning: pad.turning() }));
      await frame.evaluate(() => pad.scroll.set(null));
    });
    assert.deepEqual(held, { leaf: true, turning: true }, 'control (R14): a cross-day leaf was live when the switch came');
    await quiet();
    assert.equal(await frame.evaluate(() => curId), 'd1', 'the dropped swipe turns nothing');
    const seeded = journalStored().length;
    const box = await frame.evaluate(() => { const r = document.querySelector('.pan-ink').getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width }; });
    await frame.evaluate(([x, y]) => __pen.stroke({ pts: [[x, y], [x + 8, y + 3], [x + 16, y + 6], [x + 24, y + 4]], id: 400, dt: 12 }, (a, b) => [a, b]), [box.l + box.w * 0.3, box.t + box.w * 0.45]);
    assert.equal((await journalSettled(frame)).length, seeded + 1, 'a pen stroke after the switch is kept (not refused as mid-turn)');
    await page.waitForTimeout(1100);   // note-ui FLIP_PEN_RECENT_MS (1000) plus a margin
    await swipe(40, null);   // 480 px, past the fold: the turn commits
    await frame.waitForFunction(() => curId === 'd2', null, { timeout: 15000 }).catch(() => { /* asserted below */ });
    assert.equal(await frame.evaluate(() => curId), 'd2', 'the next swipe turns to the next day');
  } finally { await ctx.close(); }
});
