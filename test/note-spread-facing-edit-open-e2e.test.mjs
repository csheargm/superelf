// 双页：按下一天的页打开它 · A press on the NEXT DAY's page in the landscape spread opens that day in place (continuous
// pages, docs/adr/0066). In Text it only opens it; the next press edits. In Draw its own stroke is kept on that page (not
// replayed: the carried press of 2026-12-17 failed two review rounds; test/note-spread-continuous-e2e pins the rect).
// Generated days d0 (1 page), d1 (2 pages), d2 (1 page, today), each page with one seeded stroke and the line
// "Day i, page j.". While a case needs the open still running, the shell's fresh read of d1 is held HOLD_MS (its own fetch,
// in the page: Playwright's route() does not see the shell's data reads in WebKit) and the test ASSERTS the hold was hit
// and still running when the press and the keys were over. Results are read from the notes ON DISK. Engines: Chromium
// (default) and WebKit (PA_E2E_ENGINE=webkit). Throwaway root, generated data, never a live node.
// INVARIANTS: a Text press that opens the day writes nothing anywhere and keeps the tool; a Draw press writes its one stroke
// on the opened day's page only; words typed right after it, or after
// the open finished, land on no page (never the day left behind); the next press edits the opened day, and typed text goes where the click fell
// inside existing text (not the end); unsaved text on the day left is saved before the switch; the one-time hint shows.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, textMode } from './helpers-note-link.mjs';
import { readNoteJson } from '../lib/page-store.mjs';

const ENGINE = process.env.PA_E2E_ENGINE || 'chromium';
let PCS = [1, 2, 1];                             // pages per day, oldest first; the last day is today
const ids = [0, 1, 2].map((i) => `d${i}`);
const today = new Date(); today.setHours(9, 0, 0, 0);
const createdOf = (i) => today.getTime() - (PCS.length - 1 - i) * 864e5;
const tooEarly = new Date(createdOf(0)).getFullYear() !== today.getFullYear() ? 'needs three days of this year (runs from Jan 3)' : false;
const WAIT_MS = 15000;   // a day's open, a save, under load: as the other spread suites (guessed margin)
const HOLD_MS = 3000;    // d1's fresh read held back: longer than a press and a typed word take (the reviewer's 2.5 s, plus margin)
const KEY_MS = 60;       // a fast typist's key gap (the reviewer's 60 ms)
const HINT_ID = 'note-spread-day-open';
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const f of fs.readdirSync(d)) if (/^entry-.*\.json$/.test(f)) fs.unlinkSync(path.join(d, f));   // throwaway root only
  const rows = PCS.map((n, i) => { const id = ids[i], created = createdOf(i);
    const pages = Array.from({ length: n }, (_, j) => ({ id: `${id}p${j}`, created, updated: created, images: [], pageHtml: `<p>Day ${i + 1}, page ${j + 1}.</p>`,
      strokes: [{ id: `${id}p${j}s0`, c: '#2040c0', w: 0.01, p: [[0.1, 0.3, 0.5], [0.5, 0.31, 0.5], [0.9, 0.3, 0.5]] }] }));
    fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created, updated: created, pages }));
    return { id, title: '', created, updated: created, preview: '', pc: n }; });
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: rows }));
}
const text = (html) => String(html || '').replace(/<[^>]*>/g, '');
// id → ['<strokes>s|<page text>', …] per page, from disk.
function disk() { const out = {};
  for (const f of fs.readdirSync(notesDir())) { if (!/^entry-.*\.json$/.test(f)) continue;
    try { const j = readNoteJson(path.join(notesDir(), f)); out[j.id] = (j.pages || []).map((p) => `${(p.strokes || []).length}s|${text(p.pageHtml)}`); }
    catch { /* a half-written file: read again on the next poll */ } }
  return out; }
const SEEDED = () => Object.fromEntries(ids.map((id, i) => [id, Array.from({ length: PCS[i] }, (_, j) => `1s|Day ${i + 1}, page ${j + 1}.`)]));
async function diskIs(page, want, what) { let got = null;
  for (const t0 = Date.now(); Date.now() - t0 < WAIT_MS;) { got = disk(); if (JSON.stringify(got) === JSON.stringify(want)) return; await page.waitForTimeout(200); }
  assert.deepEqual(got, want, what); }
// Nothing may change: the disk is read again after the saves had time to land, and must still equal want.
async function diskStays(page, want, what) { await page.waitForTimeout(1500); assert.deepEqual(disk(), want, what); }

before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);

async function open(ctx, { hint = false } = {}) {
  const page = await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(String(e && e.message || e)));
  await page.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* the app's sandboxed frame has no storage */ } });
  // The shell's own fetch of d1, held while window.__hold is set; __held counts holds begun, __holding those still running.
  await page.addInitScript((ms) => { const f = window.fetch; window.__held = 0; window.__holding = 0;
    window.fetch = async (u, o) => { if (window.__hold && /entry-d1\.json/.test(String(u))) { window.__held++; window.__holding++;
      try { await new Promise((x) => setTimeout(x, ms)); } finally { window.__holding--; } } return f(u, o); }; }, HOLD_MS);
  let frame = await openJournal(page);
  // Every tip marked seen, so none covers the page; with hint, all but the one under test, and the Journal opened again so
  // the one tip a page open shows was not already spent on another tip before the mark (account prefs, kept by the node).
  await frame.evaluate((keep) => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id).filter((id) => id !== keep) }), hint ? HINT_ID : '').catch(() => { /* no tips module */ });
  if (hint) { frame = await openJournal(page);
    assert.deepEqual(await frame.evaluate((id) => ({ shown: !!document.querySelector('.pat-tip'), seen: (PATips.seen() || []).includes(id) }), HINT_ID), { shown: false, seen: false }, 'control: no tip on screen, the hint not yet seen'); }
  const fr = await page.locator('#fr').boundingBox();
  const quiet = () => frame.waitForFunction(() => !document.querySelector('.pnsp-leaf') && !document.querySelector('.pan-lock.on'), null, { timeout: WAIT_MS, polling: 50 });
  // A day opened from the list at its first page, laid out as a spread, its facing picture showing the next day's copy (its stroke).
  const day = async (id) => { await frame.evaluate((id) => openEntry(id), id); await frame.waitForFunction((id) => curId === id && pad.inkBoxes().cur === 0, id, { timeout: WAIT_MS });
    await frame.waitForFunction(() => { const p = document.querySelector('.pnsp-pic'); if (!p || p.style.display !== 'block') return false;
      const w = p.width, cx = p.getContext('2d'), d = cx.getImageData(Math.round(w * 0.3), Math.round(w * 0.29), Math.round(w * 0.4), Math.max(1, Math.round(w * 0.03))).data;
      for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 140 && d[i] < 110 && d[i + 3] > 0) return true; return false; }, null, { timeout: WAIT_MS, polling: 100 });
    await quiet(); await page.waitForTimeout(400); };
  const tool = (t) => frame.evaluate((t) => document.querySelector(`.pan-tool[data-tool=${t}]`).click(), t);
  const toolNow = () => frame.evaluate(() => document.querySelector('.pan-textlayer.pan-txted') ? 'text' : ((document.querySelector('.pan-tool.on') || {}).dataset || {}).tool || '');
  const at = async (side, fx, fy) => { const b = await frame.evaluate((s) => { const el = document.querySelector(s ? '.pnsp-pic' : '.pan-ink'), r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }, side);
    return { x: fr.x + b.x + b.w * fx, y: fr.y + b.y + b.h * fy }; };
  const stroke = async (p0, p1) => { await page.mouse.move(p0.x, p0.y); await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(p0.x + (p1.x - p0.x) * i / 10, p0.y + (p1.y - p0.y) * i / 10);
    await page.mouse.up(); };
  const hold = (v) => page.evaluate((v) => { window.__hold = v; }, v);
  const holdState = () => page.evaluate(() => ({ held: window.__held, holding: window.__holding }));
  const opened = (id) => frame.waitForFunction((id) => curId === id && pad.inkBoxes().cur === 0 && !document.querySelector('.pnsp-leaf') && !document.querySelector('.pan-lock.on'), id, { timeout: WAIT_MS, polling: 50 });
  // The screen point (page coords) just before character k of the first line holding `needle` on the live text layer.
  const charAt = async (needle, k) => { const p = await frame.evaluate(([needle, k]) => { const tl = document.querySelector('.pan-textlayer'), w = document.createTreeWalker(tl, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) { const i = n.data.indexOf(needle); if (i < 0) continue;
        const r = document.createRange(), box = (a) => { r.setStart(n, a); r.setEnd(n, a + 1); return r.getBoundingClientRect(); };
        const a = box(i + k - 1), b = k < needle.length ? box(i + k) : null;   // k = the needle's length: just past its end
        return { x: b ? (a.right + b.left) / 2 : a.right, y: (a.top + a.bottom) / 2 }; } return null; }, [needle, k]);
    assert.ok(p, `"${needle}" is on the live page`); return { x: fr.x + p.x, y: fr.y + p.y }; };
  const blurText = () => frame.evaluate(() => { const t = document.querySelector('.pan-textlayer'); if (t) t.blur(); });
  return { page, frame, errs, day, tool, toolNow, at, stroke, hold, holdState, opened, charAt, blurText, flush: () => frame.evaluate(() => pad.flush()) };
}

test(`${ENGINE} Draw: a stroke on the next day's page opens it and is kept there, once (the pen kept, no hint); the next stroke draws there`, { skip: skip || tooEarly, timeout: 300000 }, async () => {
  PCS = [1, 2, 1]; seed(); const ctx = await newContext({ viewport: { width: 1280, height: 800 } });
  try {
    const A = await open(ctx, { hint: true }); const want = SEEDED();
    await A.day('d0'); await A.tool('pen');
    const p0 = await A.at(1, 0.2, 0.55), p1 = await A.at(1, 0.7, 0.57);
    await A.hold(true); await A.stroke(p0, p1);
    const h = await A.holdState(); assert.ok(h.held >= 1 && h.holding >= 1, `control: d1's read was held and still running when the stroke ended (${JSON.stringify(h)})`);
    await A.opened('d1'); await A.hold(false);
    assert.equal(await A.toolNow(), 'pen', 'the opened day keeps the pen the press was made with');
    want.d1[0] = want.d1[0].replace('1s', '2s');
    await A.flush(); await diskIs(A.page, want, 'the press\'s stroke on d1#1 only; nothing on d0');
    await diskStays(A.page, want, 'and only once');
    assert.equal(await A.frame.evaluate(() => !!document.querySelector('.pat-tip.on')), false, 'no Text hint after a Draw press');
    // The next stroke, on d1's first page (live now, on the RIGHT where its picture was), draws there.
    await A.stroke(await A.at(0, 0.2, 0.6), await A.at(0, 0.7, 0.62));
    want.d1[0] = want.d1[0].replace('2s', '3s');
    await A.flush(); await diskIs(A.page, want, 'the second stroke on d1#1; d0 untouched');
    assert.deepEqual(A.errs, [], 'no page error');
  } finally { await ctx.close(); }
});

for (const [W, H] of [[1280, 800], [1920, 1080]]) {
  test(`${ENGINE} ${W}x${H} T: words typed right after the press land nowhere; the next click inside the text types at the click`, { skip: skip || tooEarly, timeout: 300000 }, async () => {
    PCS = [1, 2, 1]; seed(); const ctx = await newContext({ viewport: { width: W, height: H } });
    try {
      const A = await open(ctx); const want = SEEDED();
      await A.day('d0'); await textMode(A.frame);
      const p = await A.at(1, 0.3, 0.45);
      await A.hold(true); await A.page.mouse.click(p.x, p.y); await A.page.keyboard.type('QzEarly', { delay: KEY_MS });
      const h = await A.holdState(); assert.ok(h.held >= 1 && h.holding >= 1, `control: the word was typed while d1's read was still held (${JSON.stringify(h)})`);
      await A.opened('d1'); await A.hold(false); await A.page.waitForTimeout(300);
      assert.equal(await A.toolNow(), 'text', 'the opened day keeps the T tool');
      // No caret: neither focus nor a selection left inside the text layer (WebKit types into a selection with no focus).
      assert.deepEqual(await A.frame.evaluate(() => { const a = document.activeElement, s = getSelection(), n = s && s.rangeCount ? s.anchorNode : null;
        return { focus: !!(a && a.closest && a.closest('.pan-textlayer')), sel: !!(n && document.querySelector('.pan-textlayer').contains(n)) }; }), { focus: false, sel: false }, 'no caret from the press');
      // Words typed once the open is over (the reviewer's 500 ms) land nowhere either.
      await A.page.waitForTimeout(500); await A.page.keyboard.type('QzAfter', { delay: KEY_MS });
      await A.flush(); await diskStays(A.page, want, 'QzEarly and QzAfter on no page: not on d0 (left behind), not on d1');
      // The next click, between "Day " and "2" of d1's first line, then a word: it goes in at the click.
      const c = await A.charAt('Day 2, page 1.', 4); await A.page.mouse.click(c.x, c.y);
      await A.frame.waitForFunction(() => { const a = document.activeElement; return !!(a && a.closest && a.closest('.pan-textlayer')); }, null, { timeout: WAIT_MS, polling: 50 });
      await A.page.keyboard.type('Qzmid', { delay: KEY_MS }); await A.blurText(); await A.flush();
      want.d1[0] = '1s|Day Qzmid2, page 1.';
      await diskIs(A.page, want, 'the word at the click inside d1#1\'s text, not at its end; d0 untouched');
      assert.deepEqual(A.errs, [], 'no page error');
    } finally { await ctx.close(); }
  });
}

test(`${ENGINE} T: unsaved text on the day left is saved before the next day opens, and only there; the Text hint shows`, { skip: skip || tooEarly, timeout: 300000 }, async () => {
  PCS = [1, 2, 1]; seed(); const ctx = await newContext({ viewport: { width: 1280, height: 800 } });
  try {
    const A = await open(ctx, { hint: true }); const want = SEEDED();
    await A.day('d0'); await textMode(A.frame);
    const c = await A.charAt('Day 1, page 1.', 14); await A.page.mouse.click(c.x + 4, c.y);   // just past the line's end
    await A.frame.waitForFunction(() => { const a = document.activeElement; return !!(a && a.closest && a.closest('.pan-textlayer')); }, null, { timeout: WAIT_MS, polling: 50 });
    await A.page.keyboard.type(' Qzleft', { delay: KEY_MS });
    const p = await A.at(1, 0.3, 0.45); await A.page.mouse.click(p.x, p.y);   // at once: no flush, the word still in the text layer's draft
    await A.opened('d1');
    {   // the one-time hint, Chinese first, on screen, saying it is for Text mode
      const tip = await A.frame.waitForFunction(() => { const t = document.querySelector('.pat-tip.on'); if (!t) return null; const r = t.getBoundingClientRect();
        return { text: t.textContent, inView: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight }; }, null, { timeout: WAIT_MS, polling: 100 }).then((x) => x.jsonValue());
      assert.match(tip.text, /^已打开这一天；文字模式下再按一下放置光标/); assert.ok(tip.inView, 'the hint lies inside the viewport');
      assert.equal(await A.frame.evaluate((id) => PATips.registered().find((t) => t.id === id).text, HINT_ID), '已打开这一天；文字模式下再按一下放置光标 · Opened this day; in Text mode, press again to place the caret'); }
    want.d0[0] = '1s|Day 1, page 1. Qzleft';
    await diskIs(A.page, want, 'the word typed on d0 reached d0 with the switch; d1 untouched');
    assert.deepEqual(A.errs, [], 'no page error');
  } finally { await ctx.close(); }
});

test(`${ENGINE} with no 2D context for the picture, a press on the note's own page goes there, never to the next day`, { skip: skip || tooEarly, timeout: 300000 }, async () => {
  // The SAME picture first shows the next day ('day'), then, painted with no 2D context, this note's own page: a press
  // there must follow what the slot holds now (picKind is set before the context check), not the stale next day.
  PCS = [1, 2, 1]; seed(); const ctx = await newContext({ viewport: { width: 1280, height: 800 } });
  try {
    const A = await open(ctx); const want = SEEDED();
    await A.day('d0');                             // waits until the picture shows a seeded stroke
    const was = await A.frame.evaluate(() => { const b = pad.inkBoxes(), p = document.querySelector('.pnsp-pic').getBoundingClientRect(), k = document.querySelector('.pan-ink').getBoundingClientRect();
      return { pages: b.pages, cur: b.cur, picRight: p.left > k.left }; });
    // d0 has one page, live on the left; the picture on its right lies past the note and shows a stroke (an empty sheet has
    // none): it painted the next day's first page ('day').
    assert.deepEqual(was, { pages: 1, cur: 0, picRight: true }, 'control: the picture first showed the next day (\'day\')');
    await A.frame.evaluate(() => { const g = HTMLCanvasElement.prototype.getContext;   // iOS under canvas-memory pressure (CTX_NULL_WHITE)
      window.__nullCtx = 0; HTMLCanvasElement.prototype.getContext = function (...a) { if (this.classList && this.classList.contains('pnsp-pic')) { window.__nullCtx++; return null; } return g.apply(this, a); }; });
    await A.frame.evaluate(() => pad.addPage());   // d0's page 2, live on the right: the picture is d0's own page 1 now ('page')
    await A.frame.waitForFunction(() => pad.inkBoxes().cur === 1 && !document.querySelector('.pnsp-leaf') && !document.querySelector('.pan-lock.on'), null, { timeout: WAIT_MS, polling: 50 });
    await A.page.waitForTimeout(800); await A.tool('pen');
    const now = await A.frame.evaluate(() => { const p = document.querySelector('.pnsp-pic').getBoundingClientRect(), k = document.querySelector('.pan-ink').getBoundingClientRect();
      return { n: window.__nullCtx, shown: document.querySelector('.pnsp-pic').style.display === 'block', picLeft: p.right <= k.left + 1 }; });
    assert.ok(now.n >= 1 && now.shown && now.picLeft, `control: the picture, now d0's own page 1 on the left, was painted with no 2D context (${JSON.stringify(now)})`);
    await A.stroke(await A.at(1, 0.2, 0.6), await A.at(1, 0.7, 0.62));
    await A.page.waitForTimeout(800);
    assert.equal(await A.frame.evaluate(() => curId), 'd0', 'still d0: the press did not open the next day');
    assert.equal(await A.frame.evaluate(() => pad.inkBoxes().cur), 0, 'the press made d0\'s page 1 live');
    await A.flush();
    let got = null; for (const t0 = Date.now(); Date.now() - t0 < WAIT_MS;) { got = disk(); if (got.d0 && got.d0[0] === want.d0[0].replace('1s', '2s')) break; await A.page.waitForTimeout(200); }
    assert.equal(got.d0[0], want.d0[0].replace('1s', '2s'), 'the stroke on d0#1');
    assert.deepEqual([got.d1, got.d2], [want.d1, want.d2], 'nothing on the next day, nor the one after');
    assert.deepEqual(A.errs, [], 'no page error');
  } finally { await ctx.close(); }
});
