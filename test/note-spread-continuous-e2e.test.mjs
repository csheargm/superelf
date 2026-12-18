// 连续的页 · Continuous pages (owner 2026-12-18; docs/adr/0065): in the landscape spread the Journal reads as ONE notebook
// irrespective of days. A day's first page takes the side its place in the notebook gives it, so the next day's page shown
// on the right STAYS on the right when it is opened (no jump, no slide), and a stroke that opened it is kept there.
// Generated days d0, d1, d2 (Jan 1-3 of this year) of 1, 2 and 3 pages; every page inked in its own colour, so what each
// side of the spread shows is read from pixels. The notebook: (d0#1 | d1#1), (d1#2 | d2#1), (d2#2 | d2#3).
// Results are read from the notes ON DISK. Engines: Chromium (default) and WebKit (PA_E2E_ENGINE=webkit). Throwaway root,
// generated data, never a live node.
// INVARIANTS: opening the next day from its page on the right (a pen stroke, a Text click) keeps that page's rect and side,
// with no slide; the stroke lands on that day's page where drawn, once, and nowhere else; the day before's page on the
// left opens the same way, mirrored; turning forward and back across the three days (‹ ›, swipes) shows each spread once,
// in notebook order, never a page twice and none skipped, with the counter naming the live day's pages; a press on the
// same day's right page still edits it on the first press.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, textMode } from './helpers-note-link.mjs';
import { readNoteJson } from '../lib/page-store.mjs';

const ENGINE = process.env.PA_E2E_ENGINE || 'chromium';
const Y = new Date().getFullYear();
const tooEarly = Date.now() < new Date(Y, 0, 5).getTime() ? 'needs three earlier days in this year (runs from Jan 5)' : false;
const PCS = [1, 2, 3], ids = PCS.map((_, i) => `d${i}`);
const COLS = [[208, 16, 16], [16, 160, 16], [16, 48, 208], [208, 160, 0], [160, 16, 160], [0, 160, 160]];   // one per notebook page, in order
const hex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
const WAIT_MS = 15000;   // a day's open, a save, a read-ahead under load: as the other spread suites (guessed margin)
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const f of fs.readdirSync(d)) if (/^entry-.*\.json$/.test(f)) fs.unlinkSync(path.join(d, f));   // throwaway root only
  let k = 0;
  const rows = PCS.map((n, i) => { const id = ids[i], created = new Date(Y, 0, 1 + i, 9).getTime();
    const pages = Array.from({ length: n }, (_, j) => { const c = hex(COLS[k++]);
      return { id: `${id}p${j}`, created, updated: created, images: [], pageHtml: `<p>Day ${i + 1}, page ${j + 1}.</p>`,
        strokes: [0.3, 0.45, 0.6].map((y, s) => ({ id: `${id}p${j}s${s}`, c, w: 0.02, p: [[0.1, y, 0.5], [0.5, y + 0.01, 0.5], [0.9, y, 0.5]] })) }; });
    fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created, updated: created, pages }));
    return { id, title: '', created, updated: created, preview: '', pc: n }; });
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: rows }));
}
const disk = (id) => readNoteJson(path.join(notesDir(), `entry-${id}.json`)).pages.map((p) => p.strokes || []);
async function diskWait(page, pred, what) { let last = null;
  for (const t0 = Date.now(); Date.now() - t0 < WAIT_MS;) { try { last = ids.map(disk); if (pred(last)) return last; } catch { /* a half-written file */ } await page.waitForTimeout(200); }
  assert.fail(`${what}: ${JSON.stringify(last && last.map((d) => d.map((p) => p.length)))}`); }

before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);

// In the page: window.__sides(cols) → for the left and right slot, which element shows there ('pic' or 'ink'), its screen
// rect, and the notebook page (colour index) it shows (-1: no colour there).
const INSTALL = () => { window.__sides = (cols) => {
  const pic = document.querySelector('.pnsp-pic'), ink = document.querySelector('.pan-ink');
  const els = [ink, pic && pic.style.display === 'block' ? pic : null].filter(Boolean)
    .map((el) => ({ el, r: el.getBoundingClientRect() })).sort((a, b) => a.r.left - b.r.left);
  const colourOf = (cv) => { const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data, hits = cols.map(() => 0);
    for (let i = 0; i < d.length; i += 4 * 7) cols.forEach((c, k) => { if (d[i + 3] > 0 && Math.abs(d[i] - c[0]) + Math.abs(d[i + 1] - c[1]) + Math.abs(d[i + 2] - c[2]) < 60) hits[k]++; });
    const m = Math.max(...hits); return m > 150 ? hits.indexOf(m) : -1; };
  return els.map(({ el, r }) => ({ what: el === ink ? 'ink' : 'pic', col: colourOf(el), r: { x: r.left, y: r.top, w: r.width, h: r.height } }));
}; };

async function open(ctx) {
  const page = await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(String(e && e.message || e)));
  await page.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* the app's sandboxed frame has no storage */ } });
  const frame = await openJournal(page);
  await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) })).catch(() => { /* no tips module */ });
  await frame.evaluate(INSTALL);
  const fr = await page.locator('#fr').boundingBox();
  const quiet = () => frame.waitForFunction(() => !document.querySelector('.pnsp-leaf') && !pad.turning() && !document.querySelector('.pan-lock.on'), null, { timeout: WAIT_MS, polling: 30 });
  const sides = () => frame.evaluate((c) => window.__sides(c), COLS);
  const label = () => frame.evaluate(() => curId + ' ' + document.querySelector('.pan-lbl').textContent);
  // Wait until both sides show the notebook pages [a, b] (and the live day / counter), then assert it.
  async function shows(a, b, lbl, what) {
    await frame.waitForFunction(([c, a, b, lbl]) => { const s = window.__sides(c);
      return s.length === 2 && s[0].col === a && s[1].col === b && (curId + ' ' + document.querySelector('.pan-lbl').textContent) === lbl; }, [COLS, a, b, lbl], { timeout: WAIT_MS, polling: 100 }).catch(() => { /* asserted below */ });
    await quiet(); const s = await sides();
    assert.deepEqual([s.map((x) => x.col), await label()], [[a, b], lbl], `${what}: (${JSON.stringify(s.map((x) => [x.what, x.col]))})`);
    return s; }
  const tool = (t) => frame.evaluate((t) => document.querySelector(`.pan-tool[data-tool=${t}]`).click(), t);
  const toScreen = (r, fx, fy) => ({ x: fr.x + r.x + r.w * fx, y: fr.y + r.y + r.h * fy });
  const stroke = async (p0, p1) => { await page.mouse.move(p0.x, p0.y); await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(p0.x + (p1.x - p0.x) * i / 10, p0.y + (p1.y - p0.y) * i / 10);
    await page.mouse.up(); };
  // No slide while a day opens in place: the live page's box never moves (a transform) and the flip layer never shows.
  const watch = () => frame.evaluate(() => { const w = window.__moved = { n: 0 }; const pi = document.querySelector('.pan-pageInner'), fl = document.querySelector('.pan-flip');
    const tick = () => { if (w.stop) return; const t = pi.style.transform; if ((t && t !== 'none' && !/translateX\(0(px|%)?\)/.test(t)) || (fl && fl.style.display === 'block')) w.n++; requestAnimationFrame(tick); }; tick(); });
  const moved = () => frame.evaluate(() => { window.__moved.stop = true; return window.__moved.n; });
  const swipe = (dir) => frame.evaluate(async (d) => { const st = document.querySelector('.pan-stage').getBoundingClientRect();
    const x0 = d > 0 ? st.left + st.width * 0.85 : st.left + st.width * 0.15, y0 = st.top + st.height * 0.5, tgt = document.elementFromPoint(x0, y0);
    const ev = (ty, x) => new PointerEvent(ty, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 93, isPrimary: true, clientX: x, clientY: y0, width: 40, height: 40, pressure: ty === 'pointerup' ? 0 : 0.5, buttons: ty === 'pointerup' ? 0 : 1 });
    tgt.dispatchEvent(ev('pointerdown', x0)); const N = 14, len = st.width * 0.5;   // ~14 frames over half the stage: a deliberate swipe
    for (let i = 1; i <= N; i++) { await new Promise((r) => requestAnimationFrame(r)); tgt.dispatchEvent(ev('pointermove', x0 - d * len * i / N)); }
    tgt.dispatchEvent(ev('pointerup', x0 - d * len)); }, dir);
  const btn = (dir) => frame.evaluate((d) => document.querySelector(d > 0 ? '.pan-next' : '.pan-prev').click(), dir);
  const openDay = async (id) => { await frame.evaluate((id) => openEntry(id), id); await frame.waitForFunction((id) => curId === id, id, { timeout: WAIT_MS }); await quiet(); };
  return { page, frame, errs, quiet, sides, shows, tool, toScreen, stroke, watch, moved, swipe, btn, openDay };
}
const near = (a, b, what) => { for (const k of ['x', 'y', 'w']) assert.ok(Math.abs(a[k] - b[k]) <= 1.5, `${what}: ${k} ${a[k]} vs ${b[k]}`); };

test(`${ENGINE} the next day's page on the right stays there when a stroke opens it; the stroke is kept there; the day before's page opens in place too`, { skip: skip || tooEarly, timeout: 300000 }, async () => {
  seed(); const ctx = await newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
  try {
    const A = await open(ctx);
    await A.openDay('d0'); await A.tool('pen');
    const s0 = await A.shows(0, 1, 'd0 1 / 1', 'd0 open: d1\'s first page painted on its right');
    assert.equal(s0[1].what, 'pic', 'control: the right side is the next day\'s picture');
    const R = s0[1].r, L = s0[0].r;
    await A.watch();
    await A.stroke(A.toScreen(R, 0.2, 0.7), A.toScreen(R, 0.6, 0.72));
    await A.frame.waitForFunction(() => curId === 'd1', null, { timeout: WAIT_MS }); await A.quiet();
    const s1 = await A.shows(0, 1, 'd1 1 / 2', 'd1 open: the same spread, d1 live');
    assert.equal(await A.moved(), 0, 'no slide while d1 opened');
    assert.equal(s1[1].what, 'ink', 'd1\'s page is the live page now, on the RIGHT');
    near(s1[1].r, R, 'd1\'s live page has the rect its picture had'); near(s1[0].r, L, 'd0\'s page stays where it was, now a picture');
    assert.equal(await A.frame.evaluate(() => (document.querySelector('.pan-tool.on') || {}).dataset.tool), 'pen', 'the pen is kept');
    // The stroke: once, on d1's first page, where drawn (page units: x by width, y by width too); d0 and d1#2 untouched.
    const got = await diskWait(A.page, (d) => d[1][0].length === 4, 'the stroke reaches d1#1 on disk');
    assert.deepEqual(got.map((d) => d.map((p) => p.length)), [[3], [4, 3], [3, 3, 3]], 'one new stroke, on d1#1 only');
    const s = got[1][0][3], want = [0.2, 0.7 * R.h / R.w];
    assert.ok(Math.abs(s.p[0][0] - want[0]) < 0.01 && Math.abs(s.p[0][1] - want[1]) < 0.01, `it starts where it was drawn (${s.p[0]} vs ${want})`);
    assert.ok(s.p.length >= 5, 'the whole stroke, not a dot');
    // Mirrored: d0's page on the left (a picture now) opens d0 in place; in Text mode only the open, no caret, nothing written.
    await textMode(A.frame); await A.watch();
    await A.page.mouse.click(A.toScreen(L, 0.5, 0.8).x, A.toScreen(L, 0.5, 0.8).y);
    await A.frame.waitForFunction(() => curId === 'd0', null, { timeout: WAIT_MS }); await A.quiet();
    const s2 = await A.shows(0, 1, 'd0 1 / 1', 'd0 open again: the same spread');
    assert.equal(await A.moved(), 0, 'no slide while d0 opened'); assert.equal(s2[0].what, 'ink'); near(s2[0].r, L, 'd0\'s live page has the rect its picture had');
    await A.frame.evaluate(() => pad.flush()); await A.page.waitForTimeout(800);
    assert.deepEqual(ids.map(disk).map((d) => d.map((p) => p.length)), [[3], [4, 3], [3, 3, 3]], 'the Text click wrote nothing');
    assert.match(await A.frame.evaluate(() => PATips.registered().find((t) => t.id === 'note-spread-day-open').text), /文字模式.* · .*in Text mode/, 'the hint says it is for Text mode');
    assert.deepEqual(A.errs, [], 'no page error');
  } finally { await ctx.close(); }
});

test(`${ENGINE} turning across three days of 1, 2 and 3 pages shows each spread once, in order (‹ › and swipes); a same-day right page edits on the first press`, { skip: skip || tooEarly, timeout: 300000 }, async () => {
  seed(); const ctx = await newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
  try {
    const A = await open(ctx);
    await A.openDay('d0'); await A.tool('pen');
    const S1 = [0, 1], S2 = [2, 3], S3 = [4, 5];
    await A.shows(...S1, 'd0 1 / 1', 'start');
    await A.btn(1); await A.shows(...S2, 'd1 2 / 2', '› from (d0#1|d1#1): d1 opens in place, the turn goes on to (d1#2|d2#1)');
    await A.btn(1); await A.shows(...S3, 'd2 2–3 / 3', '› to (d2#2|d2#3)');
    await A.swipe(-1); await A.shows(...S2, 'd2 1 / 3', 'a swipe back to (d1#2|d2#1), d2 live on the right');
    await A.swipe(-1); await A.shows(...S1, 'd1 1 / 2', 'a swipe back to (d0#1|d1#1), d1 live on the right');
    await A.swipe(1); await A.shows(...S2, 'd1 2 / 2', 'a swipe forward to (d1#2|d2#1)');
    await A.swipe(1); await A.shows(...S3, 'd2 2–3 / 3', 'a swipe forward to (d2#2|d2#3)');
    await A.btn(-1); await A.shows(...S2, 'd2 1 / 3', '‹ to (d1#2|d2#1)');
    await A.btn(-1); await A.shows(...S1, 'd1 1 / 2', '‹ to (d0#1|d1#1)');
    // Same day: on (d2#2|d2#3) the right page is d2's own: the first stroke there draws there.
    await A.btn(1); await A.shows(...S2, 'd1 2 / 2', '› again'); await A.btn(1); const s = await A.shows(...S3, 'd2 2–3 / 3', 'back at the last spread');
    await A.stroke(A.toScreen(s[1].r, 0.2, 0.75), A.toScreen(s[1].r, 0.6, 0.77));
    await A.frame.evaluate(() => pad.flush());
    const got = await diskWait(A.page, (d) => d[2][2].length === 4, 'the stroke reaches d2#3');
    assert.deepEqual(got.map((d) => d.map((p) => p.length)), [[3], [3, 3], [3, 3, 4]], 'on d2#3 only, at the first press');
    assert.deepEqual(A.errs, [], 'no page error');
  } finally { await ctx.close(); }
});
