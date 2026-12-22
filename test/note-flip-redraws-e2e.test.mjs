// 翻页只画一次 · A page turn draws the incoming page ONCE (owner iPad 2026-12-14: turns onto pages of dense handwriting
// felt sluggish; the investigation measured each turn drawing the incoming page in full twice, three times on a
// snap-back). Counted here by wrapping the full-page painters (rebuildCommitted, the spread's printPage, the day
// preview's renderPeek) in the served page, a test-only route: the product files are not changed. Each turn also
// checks the page shown is complete: the canvases after the turn equal a full redraw of the same page.
// Throwaway root (helpers-note-link), generated data, never the live node. PA_E2E_ENGINE=webkit runs iPad Safari's engine.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, routeJournal } from './helpers-note-link.mjs';

const Y = new Date().getFullYear(), at = (m, d, h) => new Date(Y, m - 1, d, h).getTime();
const tooEarly = Date.now() < at(1, 4, 0) ? 'needs three earlier days in this year (runs from Jan 4)' : false;
const STROKES = 60;   // enough ink that a page's draw is real work, few enough to keep the suite quick
function strokes(tag) {
  const out = [];
  for (let i = 0; i < STROKES; i++) {
    const x = 0.08 + (i % 12) * 0.07, y = 0.1 + Math.floor(i / 12) * 0.08;
    out.push({ id: `${tag}s${i}`, t: 'pen', c: '#1a1a1a', w: 0.004, p: [[x, y, 0.5], [x + 0.03, y + 0.01, 0.5], [x + 0.05, y + 0.03, 0.5]] });
  }
  return out;
}
// Saved as the app saves a note: ids and stamps on the note and each page (a copy without them is re-stamped at every read).
const page = (id, t) => ({ id, created: t, updated: t, strokes: strokes(id), images: [], pageHtml: `<div>${id}</div>` });
const DAYS = ['d1', 'd2', 'd3'];
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  const rows = DAYS.map((id, i) => {
    const created = at(1, 1 + i, 9), updated = at(1, 1 + i, 10);
    fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created, updated, pages: [0, 1, 2, 3].map((j) => page(`${id}p${j}`, created)) }));
    return { id, title: '', created, updated, preview: '', pc: 4 };
  });
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: rows }));
}
before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); seed(); });
after(teardown);

// The counted painters: each is wrapped where it is declared in the served page, so every call is seen. noteArrived is the
// pad's warmPeek hook (it queues the preview paint until no turn runs); warmPeek is that paint running.
// drawCommitted: any draw of a page's ink (the live page's, or a neighbour's drawn ahead at idle); not a turn's draw by itself.
const COUNTED = ['rebuildCommitted', 'printPage', 'renderPeek', 'decodeEntry', 'warmPeek', 'noteArrived', 'drawCommitted', 'redrawPage', 'captureOutgoing', 'copyOutgoing'];
// Each call counts in window.__N (zeroed per turn), in window.__T (never zeroed: queued against run), and, made while a turn
// is under way (the pad's own turning(), the gate its idle work waits on), as `<name>@turn` too.
const COUNT = `(window.__cnt||(window.__cnt=function(k){const N=window.__N||(window.__N={}),T=window.__T||(window.__T={});N[k]=(N[k]||0)+1;T[k]=(T[k]||0)+1;
  if(window.__turning&&window.__turning())N[k+'@turn']=(N[k+'@turn']||0)+1;}))`;
function instrument(html) {
  html = html.replace('function rebuildCommitted(){', 'window.__nb=()=>NB; function rebuildCommitted(){');   // the open note, for a test to add a photo to
  for (const n of COUNTED) {
    const re = new RegExp(`(^|[\\n;{}])([ \\t]*)function[ \\t]+${n}\\(`, 'g');
    html = html.replace(re, (m, a, ws) => `${a}${ws}function ${n}(...__a){${COUNT}('${n}');return ${n}__o.apply(this,__a);}\n${ws}function ${n}__o(`);
  }
  return html;
}
async function openCounted({ viewport }) {
  const ctx = await newContext({ viewport, deviceScaleFactor: 2, hasTouch: true });
  await routeJournal(ctx, instrument);
  const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* the app's sandboxed frame has no storage */ } });   // the Continuous book: days turn like pages
  const frame = await openJournal(p, { touch: true });
  await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) })).catch(() => { /* no tips module: nothing to dismiss */ });
  await frame.evaluate(() => { const b = document.querySelector('.pan-tool[data-tool=pen]'); if (b) b.click(); });
  await frame.evaluate(() => { window.__turning = () => !!(pad && pad.turning && pad.turning()); });   // the Journal's pad (a page-level binding)
  return { ctx, frame };
}
const counts = (f) => f.evaluate(() => ({ ...(window.__N || {}) }));
const zero = (f) => f.evaluate(() => { window.__N = {}; });
const draws = (n) => (n.rebuildCommitted || 0) + (n.printPage || 0) + (n.renderPeek || 0);
// Every day preview the pad was handed has been painted (or found warm): its idle work is done, not merely likely done.
const warmsDone = (f) => f.waitForFunction(() => { const T = window.__T || {}; return !pad.turning() && (T.noteArrived || 0) === (T.warmPeek || 0); }, null, { timeout: 30000 });
const where = (f) => f.evaluate(() => ({ id: curId, lbl: document.querySelector('.pan-lbl').dataset.page }));

// One finger swipe, one pointermove per frame (as iOS delivers touches), then wait until the turn has settled.
// Resolves with the counts at the moment it settled: the previews painted at idle AFTER a turn (for the next one) are not
// part of the turn.
const swipe = (f, dir, frac = 0.55) => f.evaluate(({ dir, frac }) => new Promise((done) => {
  const c = document.querySelector('.pan-ink'), r = c.getBoundingClientRect(), y = r.top + r.height * 0.45;
  const vw = Math.min(r.width, document.querySelector('.pan-stage').clientWidth), x0 = r.left + vw * (dir > 0 ? 0.85 : 0.15);
  const ev = (t, x) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 71, isPrimary: true, clientX: x, clientY: y, width: 40, height: 40 });
  const N = 12; let i = 0, at = null;
  const landed = () => !document.querySelector('.pnsp-leaf') && document.querySelector('.pan-flip').style.display !== 'block';
  const still = () => landed() && !document.querySelector('.pan-lock.on');
  const tick = () => {
    if (i === 0) c.dispatchEvent(ev('pointerdown', x0));
    else if (i <= N) c.dispatchEvent(ev('pointermove', x0 - dir * vw * frac * (i / N)));
    else if (i === N + 1) c.dispatchEvent(ev('pointerup', x0 - dir * vw * frac));
    else if (i > N + 1 && !at && landed()) { at = { ...(window.__N || {}) }; i++; requestAnimationFrame(tick); return; }   // the turn's overlay is down: the turn is over
    else if (i > N + 40 && still()) { setTimeout(() => done(at), 400); return; }
    else if (i > N + 600) { done(null); return; }
    i++; requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}), { dir, frac });
// What the live page's canvases (paper and ink) and the spread's facing picture show, as one string. The bottom device-pixel row is left out: the paper's
// fill ends at a fractional height there, and a paper drawn over an earlier one leaves a different partial alpha in that
// one row than a paper drawn on a cleared canvas (measured in WebKit: alpha 172 against 132), with nothing else changed.
const shown = (f) => f.evaluate(() => [...document.querySelectorAll('.pan-pageInner canvas, .pnsp-pic')].filter((c) => c.width && c.offsetParent)
  .map((c) => { const x = c.getContext('2d'), d = x.getImageData(0, 0, c.width, c.height - 1).data; let h = 0; for (let i = 0; i < d.length; i += 97) h = (h * 31 + d[i]) | 0; return `${c.width}x${c.height}:${h}`; }).join('|'));
// The page drawn again in full (the resize path), to compare the turn's result with.
const full = (f) => f.evaluate(() => pad.resize());

// The pad's idle draws (the open's, the neighbours drawn ahead) are over: no page drawn for 20 frames.
const drawsOver = (f) => f.waitForFunction(() => { const n = (window.__T || {}).drawCommitted || 0, q = window.__q || (window.__q = { n, f: 0 });
  if (q.n !== n) { q.n = n; q.f = 0; } return ++q.f > 20; }, null, { polling: 'raf', timeout: 15000 }).then(() => f.evaluate(() => { window.__q = null; }));

// Since v5.69.9 the page a turn uncovers is drawn ahead at idle (owner iPad 2026-12-14, the flicker): the turn itself draws
// it only when no such copy is ready, so at most once.
test('[webkit-ci] a page turn draws the incoming page at most once, and it is complete', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const { ctx, frame } = await openCounted({ viewport: { width: 820, height: 1180 } });
  try {
    const a = await where(frame);
    await drawsOver(frame);
    await zero(frame);
    await swipe(frame, -1);   // the book opens the newest day at its last page: the page before is in the same note
    const b = await where(frame), n = await counts(frame);
    assert.equal(b.id, a.id, 'the turn stayed in the note'); assert.notEqual(b.lbl, a.lbl, 'the page turned');
    assert.equal(n.redrawPage, 1, 'without a selection only the incoming page needs a redraw');
    assert.equal(n.copyOutgoing, 1, 'the outgoing page is copied once');
    assert.equal(n.captureOutgoing || 0, 0, 'an ordinary flip needs no temporary full-page canvas');
    assert.equal(draws(n), 0, `the page drawn ahead at idle is shown, not drawn again in the turn, got ${JSON.stringify(n)}`);
    const after = await shown(frame); await full(frame);
    assert.equal(after, await shown(frame), 'the page after the turn is the page a full redraw gives');
    // A short drag that springs back: the outgoing page is drawn back once (the turn drew the incoming one).
    await zero(frame);
    await swipe(frame, -1, 0.08);
    assert.equal((await where(frame)).lbl, b.lbl, 'a short drag does not turn');
    assert.ok(draws(await counts(frame)) <= 2, 'a snap-back draws at most the incoming page and the page it returns to');
    const back = await shown(frame); await full(frame);
    assert.equal(back, await shown(frame), 'the page after a snap-back is complete');
  } finally { await ctx.close(); }
});

test('[webkit-ci] a turn to another day draws that day\'s page once, and it is complete', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const { ctx, frame } = await openCounted({ viewport: { width: 820, height: 1180 } });
  try {
    // The idle fill holds every other day first, so the read-ahead finds the next days already held (owner's case:
    // a whole journal in memory); their previews must still be ready before the finger reaches them.
    await frame.waitForFunction(() => VISITS && VISITS.ids().length >= 2, null, { timeout: 30000 });
    for (const [day, back] of [['d2', 3], ['d1', 3]]) {
      for (let i = 0; i < back; i++) await swipe(frame, -1);   // to this day's first page
      assert.equal((await where(frame)).lbl, '1 / 4');
      // Between reading two days the pad paints the day before's preview at idle. Waited for as such (CI chromium
      // 2026-12-14: a fixed pause raced it on a loaded runner): a preview still unpainted here is a bug the turn shows.
      await warmsDone(frame);
      await zero(frame);
      await swipe(frame, -1);
      await frame.waitForFunction((d) => curId === d && !document.querySelector('.pan-lock.on'), day, { timeout: 10000 });
      await warmsDone(frame);                                  // the previews for the NEXT turn, painted at idle after this one
      await frame.waitForTimeout(600);                         // a fresh read landing late would draw the page again: counted
      // The turn's own draws: the incoming page, and any day preview painted WHILE the turn ran (inside the drag). The
      // previews painted at idle after it are not part of the turn: on a loaded runner they ran before the swipe
      // helper's next frame and were counted as the turn's (CI chromium 2026-12-14, renderPeek 2 = both new neighbours).
      const n = await counts(frame), turn = { rebuildCommitted: n.rebuildCommitted || 0, printPage: n.printPage || 0, renderPeek: n['renderPeek@turn'] || 0 };
      const lbl = (await where(frame)).lbl;
      // The page is checked whatever the count says (a failed count must not hide a wrong page).
      const after = await shown(frame); await full(frame);
      const complete = after === await shown(frame);
      assert.equal(lbl, '4 / 4', 'the turn back lands on the last page of the day before');
      assert.ok(complete, `${day}: the page after the turn is the page a full redraw gives`);
      assert.equal(draws(turn), 1, `${day}: one full draw of the incoming day\'s page, got ${JSON.stringify(turn)} (all: ${JSON.stringify(n)})`);
    }
  } finally { await ctx.close(); }
});

test('[webkit-ci] a two-page spread turn draws each new page once, and both are complete', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const { ctx, frame } = await openCounted({ viewport: { width: 1180, height: 820 } });
  try {
    await frame.waitForFunction(() => !!document.querySelector('.pnsp-pic') && document.querySelector('.pnsp-pic').style.display === 'block', null, { timeout: 15000 });
    assert.equal(await frame.evaluate(() => document.querySelector('.pan-lbl').textContent), '3–4 / 4', 'the book opens on the last spread');
    await zero(frame);
    await swipe(frame, -1);
    const back = await counts(frame);
    assert.equal(await frame.evaluate(() => document.querySelector('.pan-lbl').textContent), '1–2 / 4', 'a swipe back turns the spread');
    // Back: the leaf (the live page going away), the page under it, then the new live page and its facing picture.
    assert.ok(draws(back) <= 4, `a turn back draws at most four pages, got ${JSON.stringify(back)}`);
    let after = await shown(frame); await full(frame);
    assert.equal(after, await shown(frame), 'both pages after the turn back are complete');
    await zero(frame);
    await swipe(frame, 1);
    const fwd = await counts(frame);
    assert.equal(await frame.evaluate(() => document.querySelector('.pan-lbl').textContent), '3–4 / 4', 'a swipe forward turns the spread');
    // Forward: the leaf is the facing picture (copied); the page it uncovers, the new live page and the new facing picture
    // are drawn (the uncovered page is not reused at landing: a photo decoded during the turn would stay a placeholder).
    assert.equal(draws(fwd), 3, `a turn forward draws three pages, the leaf is copied, got ${JSON.stringify(fwd)}`);
    after = await shown(frame); await full(frame);
    assert.equal(after, await shown(frame), 'both pages after the turn forward are complete');
  } finally { await ctx.close(); }
});

// The page moves in the frame the swipe is decided, and nothing is drawn in the turn: the incoming page was drawn ahead.
// (v5.69.3 drew it two frames later instead, and those frames showed bare paper under the leaf: test/note-flip-under-e2e.)
test('[webkit-ci] the page moves in the frame the swipe is decided, over the incoming page drawn ahead', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const { ctx, frame } = await openCounted({ viewport: { width: 820, height: 1180 } });
  try {
    // The opening draws and the pages drawn ahead are over (none for 20 frames): on a loaded runner one landed after zero()
    // and was counted as the decide move's (WebKit, load ~400: drawsInMove 2).
    await drawsOver(frame);
    await zero(frame);
    const r = await frame.evaluate(() => new Promise((done) => {
      const c = document.querySelector('.pan-ink'), b = c.getBoundingClientRect(), y = b.top + b.height * 0.45, x0 = b.left + b.width * 0.15;
      const ev = (t, x) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 72, isPrimary: true, clientX: x, clientY: y, width: 40, height: 40 });
      const fl = document.querySelector('.pan-flip'); let k = 0, decided = null;
      const draws = () => (window.__N.rebuildCommitted || 0);
      // Down and the deciding move (past FLIP_ARM_PX) in one frame: the classifier times the swipe with Date.now(), so a
      // decision spread over two frames read as a slow slide when one frame took >100 ms (CI webkit 2/3, run 49310399916),
      // was refused (correctly: a slow slide is a hand), and this loop moved on until the 120 s test timeout.
      const tick = () => {
        if (k === 0) { c.dispatchEvent(ev('pointerdown', x0)); c.dispatchEvent(ev('pointermove', x0 + 40));
          if (fl.style.display !== 'block') { done({ refused: true }); return; } decided = { k, drawsInMove: draws() }; }
        else if (k - decided.k === 4) { const after = draws(); c.dispatchEvent(ev('pointerup', x0 + 40 + k * 15)); done({ ...decided, drawsAfter: after }); return; }
        else c.dispatchEvent(ev('pointermove', x0 + 40 + k * 15));
        k++; requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }));
    assert.ok(!r.refused, 'a quick swipe is decided at its first move past the arm distance');
    assert.equal(r.drawsInMove, 0, 'the move that decides the swipe does not draw the incoming page');
    assert.equal(r.drawsAfter, 0, 'nor do the frames after it: the page drawn ahead is shown');
    await frame.waitForFunction(() => document.querySelector('.pan-flip').style.display !== 'block', null, { timeout: 5000 });
    await frame.waitForTimeout(400);
    const after = await shown(frame); await full(frame);
    assert.equal(after, await shown(frame), 'the page after the turn is complete');
  } finally { await ctx.close(); }
});

// Photos answer after `ms` (the shell's attach-url answer), as a red picture generated here.
const slowPhotos = (f, ms) => f.evaluate((ms) => {
  const cv = document.createElement('canvas'); cv.width = 40; cv.height = 40; const x = cv.getContext('2d'); x.fillStyle = '#f00'; x.fillRect(0, 0, 40, 40);
  const url = cv.toDataURL('image/png'); window.paAttachUrl = () => new Promise((r) => setTimeout(() => r({ ok: true, dataUrl: url }), ms));
}, ms);
const label = (f) => f.evaluate(() => document.querySelector('.pan-lbl').textContent);
const openSpread = async () => { const o = await openCounted({ viewport: { width: 1180, height: 820 } });
  await o.frame.waitForFunction(() => !!document.querySelector('.pnsp-pic') && document.querySelector('.pnsp-pic').style.display === 'block', null, { timeout: 15000 }); return o; };

// Review 2026-12-14: a forward spread turn copied the page it uncovered into the facing picture at landing; a photo that
// decoded during the turn stayed a grey placeholder there until some later relayout.
for (const [how, ms] of [['a swipe held half a second', 120], ['the next-page button', 60]]) {
  test(`[webkit-ci] a spread turn by ${how} onto a photo that decodes during the turn shows the photo`, { skip: skip || tooEarly, timeout: 120000 }, async () => {
    const { ctx, frame } = await openSpread();
    try {
      await swipe(frame, -1);
      assert.equal(await label(frame), '1–2 / 4');
      await slowPhotos(frame, ms);
      // A photo on page 4 this device has not drawn yet (added on another device, or first seen today).
      await frame.evaluate((id) => { window.__nb().pages[3].images.push({ id, path: `uploads/flip-${id}.png`, x: 0.1, y: 0.5, w: 0.5, h: 0.3 }); }, `ph${ms}`);
      if (ms === 120) await frame.evaluate(() => new Promise((done) => {
        const c = document.querySelector('.pan-ink'), r = c.getBoundingClientRect(), y = r.top + r.height * 0.45, vw = document.querySelector('.pan-stage').clientWidth, x0 = r.left + vw * 0.85;
        const ev = (t, x) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 73, isPrimary: true, clientX: x, clientY: y, width: 40, height: 40 });
        let i = 0; const tick = () => { const x = x0 - vw * 0.55 * Math.min(1, i / 12);
          c.dispatchEvent(ev(i === 0 ? 'pointerdown' : i < 42 ? 'pointermove' : 'pointerup', x)); if (i++ < 42) requestAnimationFrame(tick); else done(); };
        requestAnimationFrame(tick);
      }));
      else await frame.evaluate(() => document.querySelector('.pan-next').click());
      await frame.waitForFunction(() => !document.querySelector('.pnsp-leaf'), null, { timeout: 5000 });
      await frame.waitForTimeout(500);
      assert.equal(await label(frame), '3–4 / 4');
      const px = await frame.evaluate(() => { const c = document.querySelector('.pnsp-pic'); return [...c.getContext('2d').getImageData(Math.round(c.width * 0.35), Math.round(c.width * 0.65), 1, 1).data]; });
      assert.deepEqual(px.slice(0, 3), [255, 0, 0], 'the facing page shows the photo, not its placeholder');
      const after = await shown(frame); await full(frame);
      assert.equal(after, await shown(frame), 'both pages after the turn are complete');
    } finally { await ctx.close(); }
  });
}

// Review 2026-12-14: the spread's day turn never shows a day preview, yet each landscape day turn painted two and kept them
// (page-sized canvases). In the spread no preview is painted.
test('[webkit-ci] a spread turn to another day paints no day previews', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const { ctx, frame } = await openSpread();
  try {
    await frame.waitForFunction(() => VISITS && VISITS.ids().length >= 2, null, { timeout: 30000 });
    await swipe(frame, -1);
    assert.equal(await label(frame), '1–2 / 4');
    await zero(frame);
    await swipe(frame, -1);   // to the day before
    await frame.waitForFunction(() => curId === 'd2' && !document.querySelector('.pan-lock.on'), null, { timeout: 10000 });
    await frame.waitForTimeout(1500);   // the read-ahead after the turn and its idle work
    assert.equal((await counts(frame)).renderPeek || 0, 0, 'no preview painted in the spread');
  } finally { await ctx.close(); }
});
