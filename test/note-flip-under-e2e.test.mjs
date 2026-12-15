// 翻开的页每一帧都对 · The page a turn uncovers is right in EVERY frame (owner iPad 2026-12-14, after v5.69.4: "when flipping
// the page from left to right, the background page flickers"). v5.69.3 moved the leaf first and drew the page under it two
// frames later: the first frames of every finger turn showed bare ruled paper there (portrait) or a white sheet (the
// two-page spread), then the ink popped in. Here every animation frame of a backward turn (left to right) is sampled
// after it was painted, and the layer under the leaf must already be the incoming page: in-note by finger (with the page
// drawn ahead at idle, and without), by the button, to the day before, and in the spread.
// Throwaway root (helpers-note-link), generated data, never the live node. PA_E2E_ENGINE=webkit runs iPad Safari's engine.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

const Y = new Date().getFullYear(), at = (m, d, h) => new Date(Y, m - 1, d, h).getTime();
const tooEarly = Date.now() < at(1, 4, 0) ? 'needs three earlier days in this year (runs from Jan 4)' : false;
const STROKES = 220;   // dense enough that a page without its ink is plainly another picture (checked: INK_MIN), quick to draw
// Each page its own pattern, so the outgoing and the incoming page differ as pictures too.
function strokes(tag, seed) {
  let s = seed * 7919 + 13; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  return Array.from({ length: STROKES }, (_, i) => { const x = 0.05 + rnd() * 0.8, y = 0.05 + rnd() * 1.1;
    return { id: `${tag}s${i}`, t: 'pen', c: '#111111', w: 0.012, p: [[x, y, 0.5], [x + 0.05, y + rnd() * 0.02, 0.5], [x + 0.1, y + 0.01, 0.5]] }; });
}
const DAYS = ['d1', 'd2', 'd3'], PAGES = 3;
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  const rows = DAYS.map((id, i) => {
    const created = at(1, 1 + i, 9), updated = at(1, 1 + i, 10);
    const pages = Array.from({ length: PAGES }, (_, j) => ({ id: `${id}p${j}`, created, updated: created, strokes: strokes(`${id}p${j}`, i * PAGES + j + 1), images: [], pageHtml: '' }));
    fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created, updated, pages }));
    return { id, title: '', created, updated, preview: '', pc: PAGES };
  });
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: rows }));
}
before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); seed(); });
after(teardown);

// Test-only hook in the served page (the product file is not changed): drop the pages drawn ahead, so a turn finds none.
const instrument = (html) => html.replace('function dropPageShots(){', 'window.__dropShots=()=>dropPageShots(); function dropPageShots(){');
async function open(viewport) {
  const ctx = await newContext({ viewport, deviceScaleFactor: 2, hasTouch: true });
  await ctx.route(/\/app\/owner\/notes\/(index\.html)?(\?.*)?$/, async (route) => {
    const resp = await route.fetch(); const body = instrument(await resp.text());
    await route.fulfill({ response: resp, body, headers: { ...resp.headers(), 'content-length': String(Buffer.byteLength(body)) } });
  });
  const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* the app's sandboxed frame has no storage */ } });   // the Continuous book
  const frame = await openJournal(p, { touch: true });
  await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) })).catch(() => { /* no tips module */ });
  await frame.evaluate(() => { const b = document.querySelector('.pan-tool[data-tool=pen]'); if (b) b.click(); });
  await frame.evaluate(SAMPLER);
  return { ctx, frame };
}

// In the page: one backward turn (finger: down, 12 moves, up, one per frame as iOS delivers touches; or the ‹ button), and
// after every frame a 60x86 thumbnail of the layer under the leaf: the live page (paper + ink), the day preview over the
// "Opening" paper in a day turn, or the spread's under canvas ('W' = never painted). Resolves when the turn is over.
const SAMPLER = () => {
  const TW = 60, TH = 86, tc = document.createElement('canvas'); tc.width = TW; tc.height = TH;
  const tx = tc.getContext('2d', { willReadFrequently: true }), q = (s) => document.querySelector(s);
  const put = (el) => { if (el && el.width && el.height) tx.drawImage(el, 0, 0, el.width, Math.min(el.height, el.width * TH / TW), 0, 0, TW, TH); };
  function thumb() {
    tx.fillStyle = '#ffffff'; tx.fillRect(0, 0, TW, TH);
    const under = q('.pnsp-under');
    if (under) { if (under.width === 300 && under.height === 150) return 'W'; put(under); return tx.getImageData(0, 0, TW, TH).data; }
    const pi = q('.pan-pageInner');
    if (pi.classList.contains('pan-edgeblank')) { const shot = pi.querySelector('.pan-peek:not(.pan-peekpaper) canvas'); if (!shot) return 'paper'; put(shot); }
    else { put(q('.pan-bg')); put(q('.pan-ink')); }
    return tx.getImageData(0, 0, TW, TH).data;
  }
  // The spread's LEFT page as the spread itself shows it once the turn is over (a backward turn uncovers the left side):
  // the facing picture when the live page is the right one, else the live page.
  function leftPage() {
    tx.fillStyle = '#ffffff'; tx.fillRect(0, 0, TW, TH);
    const pic = q('.pnsp-pic'), ink = q('.pan-ink');
    if (pic.getBoundingClientRect().left < ink.getBoundingClientRect().left) put(pic); else { put(q('.pan-bg')); put(ink); }
    return tx.getImageData(0, 0, TW, TH).data;
  }
  const spread = () => { const pic = q('.pnsp-pic'); return !!pic && pic.style.display === 'block'; };
  const diff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); return s / (a.length / 4) / 3; };
  const turning = () => !!q('.pnsp-leaf') || q('.pan-flip').style.display === 'block';
  window.__turnBack = (how) => new Promise((done) => {
    const c = q('.pan-ink'), r = c.getBoundingClientRect(), st = q('.pan-stage'), vw = Math.min(r.width, st.clientWidth);
    const y = r.top + Math.min(r.height * 0.45, innerHeight * 0.4), x0 = Math.max(r.left, st.getBoundingClientRect().left) + vw * 0.15;
    const ev = (t, x) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 81, isPrimary: true, clientX: x, clientY: y, width: 40, height: 40 });
    const S = []; let f = 0, end = -1, quiet = 0;
    const frame = () => setTimeout(() => {   // after this frame's rAF work and paint: what the frame showed
      if (turning()) S.push(thumb());
      if (end < 0) {
        if (how === 'button') { q('.pan-prev').click(); end = f; }
        else if (f === 0) c.dispatchEvent(ev('pointerdown', x0));
        else if (f <= 12) c.dispatchEvent(ev('pointermove', x0 + vw * 0.5 * (f / 12)));
        else { c.dispatchEvent(ev('pointerup', x0 + vw * 0.5)); end = f; }
      }
      f++;
      if (end >= 0) quiet = turning() || q('.pan-lock.on') ? 0 : quiet + 1;
      if ((end >= 0 && quiet > 15) || f > 900) {
        // The spread's under canvas is gone after the turn: every frame is compared with the page the turn landed on, as
        // the spread shows it now. Never with the under canvas's own last frame: a wrong page shown in every frame
        // equals itself, and the test passed (nightly review 2026-12-15).
        const last = spread() ? leftPage() : thumb(), white = new Uint8ClampedArray(last.length).fill(255);
        done({ frames: S.length, ink: Math.round(diff(last, white)), labels: S.map((s) => typeof s === 'string' ? s : diff(s, last) <= 6 ? 'I' : 'X').join('') });
        return;
      }
      requestAnimationFrame(frame);
    }, 0);
    requestAnimationFrame(frame);
  });
};
const INK_MIN = 15;   // a page's thumbnail differs from white paper by at least this: the ink is really there (a control)
const where = (f) => f.evaluate(() => ({ id: curId, lbl: document.querySelector('.pan-lbl').dataset.page }));
// The idle work after an open or a turn (the pages drawn ahead) has run: no draw for a while.
const idle = (f) => f.waitForTimeout(900);
function assertUnder(r, what) {
  assert.ok(r.frames >= 3, `${what}: the turn was on screen (${r.frames} frames)`);
  assert.ok(r.ink >= INK_MIN, `${what}: control: the incoming page has visible ink (${r.ink})`);
  assert.match(r.labels, /^I+$/, `${what}: every frame shows the incoming page under the leaf (I), never paper, white or another page: ${r.labels}`);
}

test('[webkit-ci] a backward turn shows the incoming page under the leaf from the first frame (portrait)', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const { ctx, frame } = await open({ width: 820, height: 1180 });
  try {
    await idle(frame);
    const a = await where(frame);
    assertUnder(await frame.evaluate(() => __turnBack('finger')), 'finger turn, page drawn ahead');
    const b = await where(frame);
    assert.equal(b.id, a.id); assert.notEqual(b.lbl, a.lbl, 'the page turned');
    await idle(frame);
    await frame.evaluate(() => window.__dropShots && window.__dropShots());   // nothing drawn ahead: the turn draws it itself
    assertUnder(await frame.evaluate(() => __turnBack('finger')), 'finger turn, nothing drawn ahead');
    assert.equal((await where(frame)).lbl, '1 / 3');
    await frame.waitForFunction(() => VISITS && VISITS.ids().length >= 1, null, { timeout: 30000 });
    await idle(frame);
    assertUnder(await frame.evaluate(() => __turnBack('finger')), 'finger turn to the day before');
    assert.deepEqual(await where(frame), { id: 'd2', lbl: '3 / 3' }, 'landed on the last page of the day before');
    await idle(frame);
    assertUnder(await frame.evaluate(() => __turnBack('button')), 'the ‹ button');
    assert.equal((await where(frame)).lbl, '2 / 3');
  } finally { await ctx.close(); }
});

test('[webkit-ci] a backward spread turn shows the incoming page under the leaf from the first frame (landscape)', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const { ctx, frame } = await open({ width: 1180, height: 820 });
  try {
    await frame.waitForFunction(() => !!document.querySelector('.pnsp-pic') && document.querySelector('.pnsp-pic').style.display === 'block', null, { timeout: 15000 });
    await idle(frame);
    assert.equal(await frame.evaluate(() => document.querySelector('.pan-lbl').textContent), '3 / 3', 'the book opens on the last spread (page 3 alone)');
    assertUnder(await frame.evaluate(() => __turnBack('finger')), 'spread finger turn');
    assert.equal(await frame.evaluate(() => document.querySelector('.pan-lbl').textContent), '1–2 / 3');
    await frame.evaluate(() => document.querySelector('.pan-next').click());
    await frame.waitForFunction(() => !document.querySelector('.pnsp-leaf'), null, { timeout: 5000 });
    await idle(frame);
    assertUnder(await frame.evaluate(() => __turnBack('button')), 'spread ‹ button');
  } finally { await ctx.close(); }
});
