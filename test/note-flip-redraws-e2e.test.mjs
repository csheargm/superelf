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
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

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

// The counted painters: each is wrapped where it is declared in the served page, so every call is seen.
const COUNTED = ['rebuildCommitted', 'printPage', 'renderPeek', 'decodeEntry', 'warmPeek'];
function instrument(html) {
  for (const n of COUNTED) {
    const re = new RegExp(`(^|[\\n;{}])([ \\t]*)function[ \\t]+${n}\\(`, 'g');
    html = html.replace(re, (m, a, ws) => `${a}${ws}function ${n}(...__a){(window.__N||(window.__N={}))['${n}']=(window.__N['${n}']||0)+1;return ${n}__o.apply(this,__a);}\n${ws}function ${n}__o(`);
  }
  return html;
}
async function openCounted({ viewport }) {
  const ctx = await newContext({ viewport, deviceScaleFactor: 2, hasTouch: true });
  await ctx.route(/\/app\/owner\/notes\/(index\.html)?(\?.*)?$/, async (route) => {
    const resp = await route.fetch(); const body = instrument(await resp.text());
    await route.fulfill({ response: resp, body, headers: { ...resp.headers(), 'content-length': String(Buffer.byteLength(body)) } });
  });
  const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* the app's sandboxed frame has no storage */ } });   // the Continuous book: days turn like pages
  const frame = await openJournal(p, { touch: true });
  await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) })).catch(() => { /* no tips module: nothing to dismiss */ });
  await frame.evaluate(() => { const b = document.querySelector('.pan-tool[data-tool=pen]'); if (b) b.click(); });
  return { ctx, frame };
}
const counts = (f) => f.evaluate(() => ({ ...(window.__N || {}) }));
const zero = (f) => f.evaluate(() => { window.__N = {}; });
const draws = (n) => (n.rebuildCommitted || 0) + (n.printPage || 0) + (n.renderPeek || 0);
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

test('[webkit-ci] a page turn draws the incoming page once, and it is complete', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const { ctx, frame } = await openCounted({ viewport: { width: 820, height: 1180 } });
  try {
    const a = await where(frame);
    await zero(frame);
    await swipe(frame, -1);   // the book opens the newest day at its last page: the page before is in the same note
    const b = await where(frame), n = await counts(frame);
    assert.equal(b.id, a.id, 'the turn stayed in the note'); assert.notEqual(b.lbl, a.lbl, 'the page turned');
    assert.equal(draws(n), 1, `one full draw of the incoming page per turn, got ${JSON.stringify(n)}`);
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
      await frame.waitForTimeout(1500);                        // a pause, as between reading two days
      await zero(frame);
      const settled = await swipe(frame, -1);
      await frame.waitForFunction((d) => curId === d && !document.querySelector('.pan-lock.on'), day, { timeout: 10000 });
      await frame.waitForTimeout(600);                         // a fresh read landing late would draw the page again: counted
      const n = await counts(frame), turn = { rebuildCommitted: n.rebuildCommitted || 0, printPage: n.printPage || 0, renderPeek: (settled || {}).renderPeek || 0 };
      assert.equal((await where(frame)).lbl, '4 / 4', 'the turn back lands on the last page of the day before');
      assert.equal(draws(turn), 1, `${day}: one full draw of the incoming day\'s page, got ${JSON.stringify(turn)} (all: ${JSON.stringify(n)})`);
      const after = await shown(frame); await full(frame);
      assert.equal(after, await shown(frame), `${day}: the page after the turn is the page a full redraw gives`);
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
    // Forward: the leaf is the facing picture (copied), the page it uncovers becomes the facing picture (copied); only the
    // uncovered page and the new live page are drawn.
    assert.equal(draws(fwd), 2, `a turn forward draws each new page once, got ${JSON.stringify(fwd)}`);
    after = await shown(frame); await full(frame);
    assert.equal(after, await shown(frame), 'both pages after the turn forward are complete');
  } finally { await ctx.close(); }
});
