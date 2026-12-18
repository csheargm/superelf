// 最后一页旁是同样纸张的新页 · In the landscape spread, the page beside a note's LAST page is an empty page on the note's own
// paper, and a left swipe turns to it. Owner iPad 2026-12-16 (v5.74.7, landscape Journal, pen tool): "Swiping left should
// create a new page, an empty page, with the same template as the left page. Right now it stays blank on the right side."
// Before the fix the slot past the last page was plain white (web/note-spread paintInto: no next day's copy = white) and a
// left swipe there turned nothing (note-ui: the spread's release turn went to a page past the note, and flipTo refused it).
// INVARIANTS, for every paper template the app offers (on a cream ground, so white is told apart from the paper):
//   1. at the last page the right-hand picture is pixel for pixel the empty left page's own paper (never plain white);
//   2. nothing reached the node while it was only shown (the notes folder is byte for byte the same);
//   3. a left swipe adds that page: the spread now holds 2 pages, the new one live on the right, and the picture of the
//      (empty) left page is the same paper as the sheet shown before, so the new page sits beside it on the same template.
// And with the Continuous book on (portrait's rule past the year's last written day: today's blank page, unsaved until
// written, on the paper of the day before): the sheet shows that paper; the swipe opens today's blank page on it; a second
// swipe adds its page 2; nothing is written to the node at any step.
// Both engines: Chromium (default) and WebKit (PA_E2E_ENGINE=webkit). The finger is in-page PointerEvents from rAF, as the
// other spread swipe suites send on WebKit. Throwaway root, generated data, never a live node.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readNoteJson } from '../lib/page-store.mjs';   // a note saved by pages reads as written (ADR 0056)
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

const ENGINE = process.env.PA_E2E_ENGINE || 'chromium';
const Y = new Date().getFullYear();
const tooEarly = Date.now() < new Date(Y, 0, 4).getTime() ? 'needs two earlier days in this year (runs from Jan 4)' : false;
const CREAM = '#fbf5e6';   // a ground of the app's paper picker (PAPER_BGS in web/note-ui): plain white would not tell
const TEMPLATES = ['plain', 'ruled', 'grid', 'dot', 'notebook', 'college'];   // VALID_TPL in web/note-ui, every one offered
const SHOW_MS = 15000;     // a picture painted, a turn landed: 15 s, as the other spread suites' waits under two suites at once (guessed margin)
const ids = ['d0', 'd1'];
// Day d0 holds an inked page; d1 (the year's last written day) one EMPTY page on template `tpl`, cream.
function seed(tpl) {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  const rows = ids.map((id, i) => {
    const created = new Date(Y, 0, 1 + i, 9).getTime();
    const pages = [{ id: `${id}p0`, created, updated: created, images: [], pageHtml: '',
      strokes: i ? [] : [{ id: `${id}s0`, t: 'pen', c: '#202020', w: 0.02, p: [[0.1, 0.3, 0.5], [0.9, 0.31, 0.5]] }] }];
    fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created, updated: created, template: tpl, bgColor: CREAM, pages }));
    return { id, title: '', created, updated: created, preview: '', pc: 1 };
  });
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: rows }));
}
// Every file under the notes folder → its bytes, so "nothing reached the node" is a plain comparison.
function snapshot() {
  const out = {};
  const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else out[path.relative(notesDir(), p)] = fs.readFileSync(p, 'utf8'); } };
  walk(notesDir()); return out;
}
before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);

// In the page: the right-hand picture's pixels (when the live page is on the left) and the live page.
const INSTALL = () => {
  window.__pic = () => { const pic = document.querySelector('.pnsp-pic');
    if (!pic || pic.style.display !== 'block' || !pic.width) return null;
    const d = pic.getContext('2d').getImageData(0, 0, pic.width, pic.height).data;
    let cream = 0, white = 0, other = 0; const rows = new Array(pic.height).fill(0), cols = new Array(pic.width).fill(0);
    for (let i = 0; i < d.length; i += 4) { const v = d[i] + d[i + 1] + d[i + 2], q = i / 4;
      rows[Math.floor(q / pic.width)] += v; cols[q % pic.width] += v;
      if (Math.abs(d[i] - 0xfb) + Math.abs(d[i + 1] - 0xf5) + Math.abs(d[i + 2] - 0xe6) < 6) cream++;
      else if (d[i] > 250 && d[i + 1] > 250 && d[i + 2] > 250) white++; else other++; }
    // Row and column sums: the paper's lines, dots and margin, compact enough to bring out of the page.
    return { w: pic.width, h: pic.height, n: pic.width * pic.height, left: pic.getBoundingClientRect().left, cream, white, other, rows, cols }; };
  window.__where = () => (curId || 'blank') + ' ' + document.querySelector('.pan-lbl').dataset.page;
};
// The share of rows and columns whose sums differ by more than 2 levels a pixel on average (1 = not the same size at all).
const same = (a, b) => { if (!a || !b || a.w !== b.w || a.h !== b.h) return 1; let n = 0;
  a.rows.forEach((v, i) => { if (Math.abs(v - b.rows[i]) > 2 * a.w) n++; }); a.cols.forEach((v, i) => { if (Math.abs(v - b.cols[i]) > 2 * a.h) n++; });
  return n / (a.h + a.w); };
const brief = (p) => p && { w: p.w, h: p.h, cream: p.cream, white: p.white, other: p.other };

async function open(page, W, H, book) {
  if (book) await page.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* the app's sandboxed frame has no storage */ } });
  const frame = await openJournal(page, { touch: true });
  await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) })).catch(() => { /* no tips module */ });
  await frame.evaluate(() => document.querySelector('.pan-tool[data-tool=pen]').click());   // an iPad opens on the pen (the owner's report)
  await frame.evaluate(INSTALL);
  return frame;
}
const helpers = (page, frame) => {
  const quiet = () => frame.waitForFunction(() => !document.querySelector('.pnsp-leaf') && !pad.turning() && !document.querySelector('.pan-lock.on'), null, { timeout: SHOW_MS, polling: 20 });
  const swipe = () => frame.evaluate(async () => { const st = document.querySelector('.pan-stage').getBoundingClientRect();
    const x0 = st.left + st.width * 0.85, y0 = st.top + st.height * 0.5, tgt = document.elementFromPoint(x0, y0);
    const ev = (ty, x) => new PointerEvent(ty, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 94, isPrimary: true, clientX: x, clientY: y0, width: 40, height: 40, pressure: ty === 'pointerup' ? 0 : 0.5, buttons: ty === 'pointerup' ? 0 : 1 });
    tgt.dispatchEvent(ev('pointerdown', x0)); const N = 14, len = st.width * 0.5;   // ~14 frames over half the stage: a deliberate swipe
    for (let i = 1; i <= N; i++) { await new Promise((r) => requestAnimationFrame(r)); tgt.dispatchEvent(ev('pointermove', x0 - len * i / N)); }
    tgt.dispatchEvent(ev('pointerup', x0 - len)); });
  const where = () => frame.evaluate(() => window.__where());
  const reach = async (to, what) => {
    await frame.waitForFunction((to) => window.__where() === to, to, { timeout: SHOW_MS }).catch(() => { /* asserted below */ });
    await quiet(); assert.equal(await where(), to, what); };
  // The right-hand picture once painted (the live page on the left).
  const pic = async () => { await frame.waitForFunction(() => { const p = window.__pic(); return p && p.left > document.querySelector('.pan-ink').getBoundingClientRect().left; }, null, { timeout: SHOW_MS }).catch(() => { /* asserted by the caller */ });
    await page.waitForTimeout(300); return frame.evaluate(() => window.__pic()); };
  return { quiet, swipe, where, reach, pic };
};

for (const [W, H] of [[1180, 820], [1366, 1024]]) {
  test(`[webkit-ci] ${ENGINE} spread ${W}x${H}: beside the last page an empty page on the same paper, and a left swipe turns to it`, { skip: skip || tooEarly, timeout: 300000 }, async () => {
    for (const tpl of TEMPLATES) {
      seed(tpl);
      const ctx = await newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, hasTouch: true });
      try {
        const disk = snapshot();   // before the Journal opens: a save made while the sheet comes up counts too
        const page = await ctx.newPage(), frame = await open(page, W, H, false), h = helpers(page, frame);
        await frame.evaluate(async () => { await openEntry('d1'); await pad.goPage(0); });
        await h.reach('d1 1 / 1', `${tpl}: d1 open on its only page`);
        const sheet = await h.pic();
        assert.ok(sheet, `${tpl}: the spread shows a right-hand picture`);
        assert.ok(sheet.cream > sheet.n * 0.5, `${tpl}: the page beside the last page is on the note's cream paper, not plain white (${JSON.stringify(brief(sheet))})`);
        if (tpl !== 'plain') assert.ok(sheet.other > 200, `${tpl}: the page beside the last page carries the template's lines or dots (${JSON.stringify(brief(sheet))})`);
        await page.waitForTimeout(800);   // a save that a mere showing would schedule has had its time
        assert.deepEqual(snapshot(), disk, `${tpl}: nothing is written while the sheet is only shown`);
        await h.swipe();
        await h.reach('d1 2 / 2', `${tpl}: a left swipe at the last page adds the page and turns to it`);
        const left = await frame.evaluate(() => window.__pic());   // now the picture is the (empty) LEFT page; the new page is live on the right
        assert.ok(left && left.left < (await frame.evaluate(() => document.querySelector('.pan-ink').getBoundingClientRect().left)), `${tpl}: the new page is live on the right`);
        const diff = same(sheet, left);
        assert.ok(diff < 0.002, `${tpl}: the sheet shown before is the same paper as the empty left page (differs in ${(diff * 100).toFixed(2)}% of bytes; ${JSON.stringify(brief(sheet))} vs ${JSON.stringify(brief(left))})`);
        // The page the swipe turned to is a page of THIS note: on disk with the note's template, two pages.
        let saved = null;
        for (let i = 0; i < 100 && !(saved && saved.pages && saved.pages.length === 2); i++) { await page.waitForTimeout(100);
          try { saved = readNoteJson(path.join(notesDir(), 'entry-d1.json')); } catch { saved = null; /* mid-write: read again */ } }
        assert.equal(saved && saved.pages && saved.pages.length, 2, `${tpl}: the note holds the new page on disk after the turn`);
        assert.equal(saved.template, tpl, `${tpl}: the note keeps its template`);
        // A second swipe on the new EMPTY last page adds nothing (no pile of empty pages).
        await h.swipe(); await page.waitForTimeout(600); await h.quiet();
        assert.equal(await h.where(), 'd1 2 / 2', `${tpl}: a swipe past an empty last page adds no further page`);
      } finally { await ctx.close(); }
    }
  });

  test(`[webkit-ci] ${ENGINE} spread ${W}x${H}: Continuous book, past the year's last day today's blank page on the same paper, nothing stored`, { skip: skip || tooEarly, timeout: 180000 }, async () => {
    seed('ruled');   // continuous pages (docs/adr/0065): d0 left, d1 right; today's blank page then starts on the left
    const ctx = await newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, hasTouch: true });
    try {
      const disk = snapshot();   // before the Journal opens: showing the sheet must write nothing either
      const page = await ctx.newPage(), frame = await open(page, W, H, true), h = helpers(page, frame);
      await frame.evaluate(async () => { await openEntry('d1'); await pad.goPage(0); });
      await h.reach('d1 1 / 1', 'd1 open on its only page');
      assert.ok(await frame.evaluate(() => document.querySelector('.pnsp-pic').getBoundingClientRect().left < document.querySelector('.pan-ink').getBoundingClientRect().left), 'd1 (after d0\'s one page) is on the right');
      await h.swipe();
      await frame.waitForFunction(() => curId === null && !document.querySelector('.pan-lock.on'), null, { timeout: SHOW_MS }).catch(() => { /* asserted below */ });
      await h.quiet();
      assert.equal(await h.where(), 'blank 1 / 1', 'the swipe opens today\'s blank page (the book\'s rule, as portrait)');
      await page.waitForTimeout(1500);   // the read-ahead has had its time: what shows now is what stays
      const sheet = await h.pic();
      assert.ok(sheet && sheet.left > await frame.evaluate(() => document.querySelector('.pan-ink').getBoundingClientRect().left), 'today\'s blank page is on the left, the sheet beside it');
      assert.ok(sheet.cream > sheet.n * 0.5 && sheet.other > 200, `beside today's blank page, the next sheet on d1's ruled cream paper (${JSON.stringify(brief(sheet))})`);
      await h.swipe();
      await h.reach('blank 2 / 2', 'a left swipe on today\'s blank page adds its page 2');
      const left = await frame.evaluate(() => window.__pic());
      assert.ok(same(sheet, left) < 0.002, `today's blank page is on the same paper as the sheet shown beside it (${JSON.stringify(brief(left))})`);
      await page.waitForTimeout(800);
      assert.deepEqual(snapshot(), disk, 'nothing is written to the node: today\'s blank page is stored only once written on');
    } finally { await ctx.close(); }
  });
}
