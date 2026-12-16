// 上下滚动：内存放不下时页面不跳 · Scroll view: a day whose copy left memory moves no page (owner iPhone and iPad
// 2026-12-13, v5.68.1: "when a scroll settles, the page AND the page number jump several pages"). The visited-note
// cache was full: the idle fill kept reading notes in, each one pushing another day's copy out, and the day next to the
// open one went first. A day without a copy stood as ONE placeholder sheet whatever its page count, so the pages after
// it moved up by whole pages, and a view whose top page was one of that day's later pages was sent to the open page.
// Four cases: (1) the column keeps a day's pages when its copy goes; (2) a full memory is left alone (no read, the
// days next to the reader keep their copies); (3) a copy landing between a scroll and its scroll event does not
// swallow the scroll; (4) a day that finishes opening while the reader scrolls on keeps the place.
// Throwaway root, never the live node. PA_E2E_ENGINE=webkit runs it in Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

const Y = new Date().getFullYear(), at = (m, d) => new Date(Y, m - 1, d, 8).getTime();
const DAYS = 10, PAGES = 3, CACHE_NOTES = 6;   // the open day + its four neighbours + one more fit; four notes do not
const tooEarly = Date.now() < at(1, DAYS + 1) ? `needs ${DAYS} earlier days in this year` : false;
const ink = (k) => [0.15, 0.5, 0.8].map((y) => ({ t: 'pen', c: '#000', w: 0.004, p: [[0.1, y, 0.5], [0.5, y + 0.03 * (k % 3), 0.5], [0.9, y, 0.5]] }));
const NOTES = Array.from({ length: DAYS }, (_, i) => ({ id: 'ev' + (i + 1), created: at(1, i + 1), updated: at(1, i + 1) + 1,
  pages: Array.from({ length: PAGES }, (_, j) => ({ id: `ev${i + 1}p${j}`, strokes: ink(i + j), images: [], pageHtml: `<div>D${i + 1}P${j + 1}</div>` })) }));
const KEY = (day, i) => at(1, day) + ':' + i;
const MOVE_MAX_PX = 1;          // a page may sit one px off after a relayout (scrollTop is whole px, page tops are not)
const REST_MS = 1500;           // > IDLE_MS (120) + DAY_IDLE_MS (400) + one relayout; the fill waits 1000 ms after a scroll

before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '', pc: n.pages.length })) })); });   // pc: the page count a real saved row carries
after(teardown);

// The Journal with the scroll view on. cacheNotes: the visited-note cache holds only that many notes (the app's own
// cache, its cap made small: a real journal fills 64 MB the same way).
async function open({ cacheNotes = 0, cacheBytesOf = 0, viewport = { width: 1032, height: 1376 } } = {}) {
  const ctx = await newContext({ viewport, hasTouch: true }); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame: no storage */ } });
  if (cacheNotes) await ctx.addInitScript((n) => { let v;
    Object.defineProperty(window, 'PANoteVisits', { configurable: true, get: () => v, set: (x) => { const c = x.create; x.create = (o) => c({ ...(o || {}), maxNotes: n }); v = x; } }); }, cacheNotes);
  // cacheBytesOf: the BYTE cap holds that many of these notes (the owner's real case: 64 MB full, the note cap far away).
  if (cacheBytesOf) await ctx.addInitScript(({ n, sample }) => { let v;
    Object.defineProperty(window, 'PANoteVisits', { configurable: true, get: () => v, set: (x) => { const c = x.create; x.create = (o) => c({ ...(o || {}), maxBytes: Math.ceil(x.sizeOf(sample) * (n + 0.5)) }); v = x; } }); }, { n: cacheBytesOf, sample: { pages: NOTES[0].pages } });
  const f = await openJournal(p);
  await f.waitForFunction(() => document.querySelector('.pan').classList.contains('pans-on') && document.querySelector('.pans-col'), null, { timeout: 60000 });
  return { ctx, p, f };
}
// Where every page picture in view sits on screen, by its key (day:page), and what the counter says.
const marks = (f) => f.evaluate(() => { const st = document.querySelector('.pan-stage'), sr = st.getBoundingClientRect(), m = {};
  for (const c of document.querySelectorAll('canvas.pans-pg')) { const r = c.getBoundingClientRect(); if (r.bottom > sr.top && r.top < sr.bottom) m[c.dataset.key] = r.top; }
  return { m, label: document.querySelector('.pan-lbl').textContent, top: st.scrollTop }; });
function same(a, b, what) {
  for (const k of Object.keys(a.m)) { assert.ok(k in b.m, `${what}: page ${k} is still in view (in view now: ${Object.keys(b.m)})`);
    assert.ok(Math.abs(b.m[k] - a.m[k]) <= MOVE_MAX_PX, `${what}: page ${k} moved ${Math.round(b.m[k] - a.m[k])} px`); }
  assert.equal(b.label, a.label, `${what}: the page number stayed`);
}

test('a day whose copy leaves memory keeps its pages: the view and the page number do not move', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const { ctx, p, f } = await open();
  await f.waitForFunction((n) => document.querySelectorAll('canvas.pans-pg[data-d="-1"][data-ready="1"]').length === n, PAGES, { timeout: 15000 });
  // The top of the view is 60% into the LAST page of the day before; the middle of the view is in the open day, so no day opens.
  await f.evaluate((key) => { const st = document.querySelector('.pan-stage'), c = [...document.querySelectorAll('canvas.pans-pg')].find((x) => x.dataset.key === key), r = c.getBoundingClientRect();
    st.scrollTop += r.top + r.height * 0.6 - st.getBoundingClientRect().top; }, KEY(DAYS - 1, PAGES - 1));
  await p.waitForTimeout(REST_MS);
  const a = await marks(f);
  assert.ok(KEY(DAYS - 1, PAGES - 1) in a.m && KEY(DAYS, 0) in a.m, `CONTROL: the day before's last page and the open day's first are in view (${Object.keys(a.m)})`);
  // The copy goes (what a full cache does), and the reader moves one px so the column looks again.
  await f.evaluate((id) => { VISITS.drop(id); document.querySelector('.pan-stage').scrollTop += 1; }, 'ev' + (DAYS - 1));
  await f.waitForFunction(() => [...document.querySelectorAll('canvas.pans-pg[data-d="-1"]')].every((c) => c.dataset.ready === '0'), null, { timeout: 5000 });   // CONTROL (R14): the column saw the copy gone
  const b = await marks(f); for (const k of Object.keys(b.m)) b.m[k] += 1;   // the reader's own one px
  assert.equal(await f.evaluate(() => document.querySelectorAll('canvas.pans-pg[data-d="-1"]').length), PAGES, 'the day keeps all its pages without its copy');
  same(a, b, 'copy gone');
  await ctx.close();
});

test('a full memory is left alone: the idle fill reads nothing more, and the days next to the reader keep their copies', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const { ctx, p, f } = await open({ cacheNotes: CACHE_NOTES });
  const held = () => f.evaluate(() => VISITS.ids().slice().sort().join(','));
  const near = (day) => [1, 2, 3, 4].map((d) => 'ev' + (day - d)).filter((id) => Number(id.slice(2)) >= 1);
  await f.waitForFunction((n) => VISITS.ids().length === n, CACHE_NOTES, { timeout: 20000 });   // CONTROL: memory is full
  let reads = 0; p.on('request', (r) => { if (/entry-ev\d+/.test(decodeURIComponent(r.url()))) reads++; });
  await p.waitForTimeout(1500);   // the fill's own idle wait (1000 ms), then anything it still does
  const h0 = await held(), r0 = reads;
  for (let i = 0; i < 20; i++) { await p.waitForTimeout(150); assert.equal(await held(), h0, 'the copies held do not change while nothing is touched'); }
  assert.equal(reads, r0, 'no note is read from the node while memory is full and nothing is touched');
  for (const id of near(DAYS)) assert.ok(h0.split(',').includes(id), `the open day's neighbour ${id} is held (${h0})`);
  // Three days back, one settle: the days next to the NEW open day are held, whatever else had to go.
  await f.evaluate((key) => { const st = document.querySelector('.pan-stage'), c = [...document.querySelectorAll('canvas.pans-pg')].find((x) => x.dataset.key === key);
    st.scrollTop += c.getBoundingClientRect().top - st.getBoundingClientRect().top; }, KEY(DAYS - 3, 0));
  await f.waitForFunction((t) => document.querySelector('.pan-textlayer').textContent.includes(t), `D${DAYS - 3}P`, { timeout: 20000 });   // CONTROL: that day opened (one day per step; a day entered from below opens on its last page)
  await f.waitForFunction((ids) => ids.every((id) => VISITS.has(id)), near(DAYS - 3), { timeout: 10000 });
  await p.waitForTimeout(2500);
  const h1 = await held(); for (const id of near(DAYS - 3)) assert.ok(h1.split(',').includes(id), `after the fill ran again, neighbour ${id} is still held (${h1})`);
  await ctx.close();
});

test('a memory full by BYTES is left alone too, and the fill reads again once room is free', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const { ctx, p, f } = await open({ cacheBytesOf: CACHE_NOTES });
  await f.waitForFunction((n) => VISITS.ids().length === n, CACHE_NOTES, { timeout: 20000 });   // CONTROL: the byte cap is what filled (10 notes, far under the note cap)
  let reads = 0; p.on('request', (r) => { if (/entry-ev\d+/.test(decodeURIComponent(r.url()))) reads++; });
  await p.waitForTimeout(2500);   // the fill's idle wait (1000 ms) and the one read that finds no room
  const r0 = reads, h0 = await f.evaluate(() => VISITS.ids().slice().sort().join(','));
  await f.evaluate(() => fillSoon(0)); await p.waitForTimeout(1500);
  assert.equal(reads, r0, 'asked to fill while full: no note is read from the node');
  assert.equal(await f.evaluate(() => VISITS.ids().slice().sort().join(',')), h0, 'and no copy was dropped');
  const gone = await f.evaluate((keep) => { const id = VISITS.ids().find((x) => !keep.includes(x)); VISITS.drop(id); fillSoon(0); return id; }, [1, 2, 3, 4].map((d) => 'ev' + (DAYS - d)).concat('ev' + DAYS));
  await f.waitForFunction((n) => VISITS.ids().length === n, CACHE_NOTES, { timeout: 15000 });
  // Proven by the copies held, not by a network request: the shell may answer the read from its own mirror (CI WebKit, run 49139514569).
  assert.ok(gone, 'room was freed, and the wait above saw the fill hold a note again');
  await ctx.close();
});

test('with memory full, flicks across days settle with every page where it was', { skip: skip || tooEarly, timeout: 180000 }, async () => {
  const { ctx, p, f } = await open({ cacheNotes: CACHE_NOTES });
  await f.waitForFunction((n) => VISITS.ids().length === n, CACHE_NOTES, { timeout: 20000 });
  // Flicks of several lengths, mostly back in time, one of them resumed 600 ms after it stopped (a day is opening then).
  for (const [dir, frames, px, again] of [[-1, 30, 120, 0], [-1, 45, 160, 600], [-1, 12, 90, 0], [1, 40, 140, 0], [-1, 50, 190, 600], [-1, 20, 60, 0]]) {
    await f.evaluate(async ({ dir, frames, px, again }) => { const st = document.querySelector('.pan-stage'), raf = () => new Promise((r) => requestAnimationFrame(r));
      const fling = async (n) => { for (let i = 0; i < n; i++) { st.scrollTop += dir * px; await raf(); } };
      await fling(frames); if (again) { await new Promise((r) => setTimeout(r, again)); await fling(Math.ceil(frames / 3)); } }, { dir, frames, px, again });
    const a = await marks(f);
    await p.waitForTimeout(3000);   // every day on the way opens, one per step
    same(a, await marks(f), `flick ${dir}x${frames}x${px}${again ? ' resumed' : ''} from ${a.top}`);
  }
  await ctx.close();
});

// The race behind CI run 49156801933 (WebKit, the next test timed out waiting for the day to start opening): a copy
// lands (the idle fill) after the reader's scroll moved the view but before its scroll event. Without the column's
// unseen() check that relayout ran at once and took the new place as its own write, so the scroll event counted as
// no scroll, and the settle never opened the day under the middle. Forced here in one task: scroll, then a copy lands.
test('a copy that lands between a scroll and its scroll event does not swallow the scroll: the day in the middle opens', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const { ctx, p, f } = await open();
  await f.waitForFunction((n) => document.querySelectorAll('canvas.pans-pg[data-d="-1"][data-ready="1"]').length === n, PAGES, { timeout: 15000 });
  const far = DAYS - 5;   // a day far above the view: its copy going moves no page in view (its heights are remembered)
  await f.waitForFunction((id) => VISITS.has(id), 'ev' + far, { timeout: 20000 });   // CONTROL: its copy is there to go
  await p.waitForTimeout(REST_MS);   // the column is still: a copy landing now is laid out at once, not left to a waiting settle
  const r = await f.evaluate(({ key, id }) => { const st = document.querySelector('.pan-stage'), sr = st.getBoundingClientRect(), c = [...document.querySelectorAll('canvas.pans-pg')].find((x) => x.dataset.key === key), r = c.getBoundingClientRect(), t0 = st.scrollTop;
    st.scrollTop += r.top + r.height / 2 - (sr.top + sr.height / 2);   // the day before's last page under the middle
    const moved = st.scrollTop - t0;
    VISITS.drop(id); pad.warmPeek(null);   // the host's "a copy changed" call, in the same task: before the scroll event
    return { moved, held: VISITS.has(id) }; }, { key: KEY(DAYS - 1, PAGES - 1), id: 'ev' + far });
  assert.ok(r.moved < -100 && !r.held, `CONTROL: the view moved up and the copy left in one task (${JSON.stringify(r)})`);
  await f.waitForFunction((t) => document.querySelector('.pan-textlayer').textContent.includes(t), `D${DAYS - 1}P`, { timeout: 10000 });
  await ctx.close();
});

test('a day that finishes opening while the reader scrolls on keeps the place (the relayout that waited is not a jump)', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const { ctx, p, f } = await open();
  await f.waitForFunction((n) => document.querySelectorAll('canvas.pans-pg[data-d="-1"][data-ready="1"]').length === n, PAGES, { timeout: 15000 });
  // A finger lands at the very moment the day starts to open (the column counts fingers by the touch list of
  // touchstart / touchend, so a plain event carrying a list is what it reads), and stays down, scrolling.
  await f.evaluate(() => { const pan = document.querySelector('.pan'), touch = (type, n) => { const e = new Event(type); e.touches = Array.from({ length: n }, () => ({})); window.dispatchEvent(e); };
    window.__lift = () => touch('touchend', 0);
    const mo = new MutationObserver(() => { if (pan.classList.contains('pans-busy')) { mo.disconnect(); window.__busy = true; touch('touchstart', 1); } }); mo.observe(pan, { attributes: true, attributeFilter: ['class'] }); });
  // The day before's last page under the middle of the view: once the view is still, that day opens.
  await f.evaluate((key) => { const st = document.querySelector('.pan-stage'), sr = st.getBoundingClientRect(), c = [...document.querySelectorAll('canvas.pans-pg')].find((x) => x.dataset.key === key), r = c.getBoundingClientRect();
    st.scrollTop += r.top + r.height / 2 - (sr.top + sr.height / 2); }, KEY(DAYS - 1, PAGES - 1));
  await f.waitForFunction(() => window.__busy === true, null, { timeout: 10000 });   // the day began to open, and the finger is down
  // The finger scrolls on, slowly, until the day has opened, then lifts.
  const r = await f.evaluate(async () => { const st = document.querySelector('.pan-stage'), pan = document.querySelector('.pan'), raf = () => new Promise((res) => requestAnimationFrame(res));
    let n = 0, after = 0; while (after < 4 && n < 600) { st.scrollTop -= 6; await raf(); n++; if (!pan.classList.contains('pans-busy')) after++; }
    const text = document.querySelector('.pan-textlayer').textContent; window.__lift(); return { n, text }; });
  assert.ok(r.n < 600, 'CONTROL: the day finished opening while the finger was down');
  assert.match(r.text, new RegExp(`D${DAYS - 1}P`), `CONTROL (R14): the pad holds the day before now (${r.text.slice(0, 40)})`);
  const a = await marks(f);
  await p.waitForTimeout(2000);   // the relayout that waited runs once the finger is up and the view is still
  same(a, await marks(f), 'day opened under a scrolling finger');
  await ctx.close();
});
