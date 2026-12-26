// v5.58.1 iPad check fixes in a REAL WebKit (R6), real web.mjs on a throwaway root, never live data. [webkit-ci]
// A: the 1210x834 spread with 3, 4 and 5 page notes: the counter names both pages, every turn moves by a whole spread to a
//    spread's left page, ‹ is off on the first spread; rotate (portrait and back) then ‹ goes back a spread.
// B: Print 这篇笔记 prints the note on screen, every page, blank ones too; never the date-range words. C: a lined template in the spread changes only the active page. D: the Bible Note floats first on an iPad.
// Needs PA_PLAYWRIGHT (WebKit); without it the file FAILS (R14) unless PA_E2E_SKIP=1.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers-app.mjs';
import { missingReason, resolveSkip } from './helpers-e2e-gate.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';

async function loadWebkit() {
  const spec = process.env.PA_PLAYWRIGHT;
  if (spec) return (await import(pathToFileURL(spec).href)).webkit;
  try { return (await import('playwright')).webkit; } catch { return null; /* reported by missingReason() */ }
}
const webkit = await loadWebkit();
const skip = resolveSkip(await missingReason(webkit));
const LAND = { viewport: { width: 1210, height: 834 }, hasTouch: true, deviceScaleFactor: 2 };
const PORT = { width: 834, height: 1210 };
const SHOW_MS = 15000;   // the first spread after an open, as test/note-spread-e2e.test.mjs (measured there under load)
const YEAR = new Date().getFullYear();
let port, root, web, browser;
const notes = () => path.join(root, 'workspace', 'data', 'notes');
const inkStroke = { c: '#0000d0', w: 0.02, p: [[0.1, 0.1, 0.5], [0.3, 0.1, 0.5]] };
const TYPED = '<div>Same size both pages</div>';
const pg = (id, i, ink) => ({ id: `${id}${i}`, created: 1, updated: 1, strokes: ink === true || ink === 'first' ? [inkStroke] : [], pageHtml: ink === 'text' ? TYPED : '', images: [] });
const NOTES = [['n3', 3, true], ['n4', 4, true], ['n5', 5, true], ['blank4', 4, false], ['ink2', 2, 'first'], ['txt2', 2, 'text']];

before(async () => {
  if (skip) return;
  port = await freePort(); root = mkWebRoot({ port });
  fs.symlinkSync(path.join(ROOT, 'bible-data'), path.join(root, 'bible-data'));
  for (const slug of ['notes', 'bible']) {
    const app = path.join(root, 'workspace', 'apps', slug); fs.mkdirSync(app, { recursive: true });
    for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'workspace', 'apps', slug, f), path.join(app, f)); }
  fs.mkdirSync(notes(), { recursive: true });
  const created = new Date(YEAR, 0, 3).getTime();
  NOTES.forEach(([id, n, ink], j) => fs.writeFileSync(path.join(notes(), `entry-${id}.json`), JSON.stringify({ v: 2, id, created: created + j, updated: 1, template: id === 'txt2' ? 'ruled' : 'plain',
    pages: [...Array(n)].map((_, i) => pg(id, i, ink === 'first' ? (i === 0 ? 'first' : false) : ink)) })));
  fs.writeFileSync(path.join(notes(), 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map(([id, n], j) => ({ id, title: id, created: created + j, updated: Date.now() - j, preview: '', pc: n })) }));
  web = startWeb(root); await waitReady(port);
  browser = await webkit.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); });

async function shell(opts) {
  const ctx = await browser.newContext(opts);
  await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed app frame has no storage */ } }, OWNER_TOKEN);
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'));
  return { ctx, page };
}
const frameOf = async (page, slug) => { let f = null;
  for (let i = 0; i < 200 && !f; i++) { f = page.frames().find((x) => x.url().includes(`/app/owner/${slug}/`)) || null; if (!f) await page.waitForTimeout(50); }
  assert.ok(f, `${slug} frame loaded`); return f; };
async function journal(id) {
  const { ctx, page } = await shell(LAND);
  await page.evaluate(() => openApp('owner', 'notes', 'Journal'));
  const frame = await frameOf(page, 'notes');
  await frame.waitForFunction(() => window.PANoteBook && document.querySelector('.pnb-count') && !document.querySelector('.pan-lock.on'));
  await frame.evaluate(() => window.PANotesBoot);
  await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));
  // Open the note; under load the boot's own first open can land after ours, so open again until it is the one on screen.
  const n = NOTES.find((r) => r[0] === id)[1];
  for (let i = 0; i < 6; i++) {
    await frame.evaluate(async (x) => { await openEntry(x); const h = document.querySelector('.pac-drawerhost.on'); if (h) h.classList.remove('on'); }, id);
    const ok = await frame.waitForFunction((x) => typeof pad !== 'undefined' && pad && pad.printInfo().pages.length === x.n && curId === x.id, { n, id }, { timeout: 10000 }).then(() => true, () => false);
    if (ok) { await frame.waitForTimeout(300); if (await frame.evaluate((x) => curId === x, id)) break; }
  }
  assert.equal(await frame.evaluate(() => curId), id, 'the note is open');
  await frame.evaluate(() => { if (window.PATips && PATips.current()) PATips.dismiss(); });
  return { ctx, page, frame };
}
const spreadOn = (frame) => frame.waitForFunction(() => { const p = document.querySelector('.pnsp-pic'); return p && p.style.display !== 'none'; }, null, { timeout: SHOW_MS });
const view = (frame) => frame.evaluate(() => { const ink = document.querySelector('.pan-ink').getBoundingClientRect(), p = document.querySelector('.pnsp-pic');
  const pr = p && p.style.display !== 'none' ? p.getBoundingClientRect() : null;
  return { lbl: document.querySelector('.pan-lbl').textContent, liveLeft: !pr || ink.left < pr.left, prevOff: document.querySelector('.pan-prev').disabled,
    nextOff: document.querySelector('.pan-next').disabled }; });
const press = async (frame, sel) => { await frame.evaluate((s) => document.querySelector(s).click(), sel);
  await frame.waitForFunction(() => !document.querySelector('.pnsp-leaf') && !(window.PANoteSpread && 0), null, { timeout: 5000 });
  await frame.waitForTimeout(400); };

for (const [id, n] of [['n3', 3], ['n4', 4], ['n5', 5]]) {
  test(`A: ${n}-page note at 1210x834: the counter names the spread and every turn moves by a whole spread`, { skip, timeout: 120000 }, async () => {
    const { ctx, frame } = await journal(id);
    try {
      await spreadOn(frame);
      await frame.evaluate(() => pad.goPage(1)); await frame.waitForTimeout(300);   // the RIGHT page live (the live check's state)
      let v = await view(frame);
      assert.equal(v.lbl, `1–2 / ${n}`, 'the right page live: the counter names the spread'); assert.equal(v.prevOff, true, '‹ is off on the first spread');
      const seen = [v.lbl];
      for (let a = 3; a <= n; a += 2) {
        await press(frame, '.pan-next'); v = await view(frame);
        assert.equal(v.lbl, a + 1 <= n ? `${a}–${a + 1} / ${n}` : `${a} / ${n}`, 'a whole spread forward'); assert.ok(v.liveLeft, 'the live page is the spread\'s left page');
        seen.push(v.lbl); }
      assert.equal(v.nextOff, true, '› is off on the last spread');
      for (let i = seen.length - 2; i >= 0; i--) { await press(frame, '.pan-prev'); v = await view(frame); assert.equal(v.lbl, seen[i], 'a whole spread back'); }
    } finally { await ctx.close(); }
  });
}

test('A: rotate to portrait and back, then ‹ goes back a whole spread', { skip, timeout: 120000 }, async () => {
  const { ctx, page, frame } = await journal('n5');
  try {
    await spreadOn(frame);
    await press(frame, '.pan-next'); assert.equal((await view(frame)).lbl, '3–4 / 5');
    await page.setViewportSize(PORT); await frame.waitForFunction(() => document.querySelector('.pan-lbl').textContent === '3 / 5', null, { timeout: SHOW_MS });
    assert.equal((await view(frame)).prevOff, false, 'portrait: ‹ on');
    await page.setViewportSize(LAND.viewport); await spreadOn(frame);
    await frame.waitForFunction(() => document.querySelector('.pan-lbl').textContent === '3–4 / 5', null, { timeout: SHOW_MS });
    assert.equal((await view(frame)).prevOff, false, 'after the rotation ‹ is on');
    await press(frame, '.pan-prev');
    assert.equal((await view(frame)).lbl, '1–2 / 5', '‹ went back a spread');
  } finally { await ctx.close(); }
});

test('C: a lined template in the spread changes only the active page', { skip, timeout: 120000 }, async () => {
  const { ctx, frame } = await journal('n4');
  try {
    await spreadOn(frame);
    // Each horizontal pixel row's darkness down the middle of the facing page: lines add many darker rows.
    const sig = selector => frame.evaluate(sel => { const c = document.querySelector(sel), x = c.getContext('2d'), col = Math.round(c.width / 2);
      const d = x.getImageData(col, 0, 1, c.height).data; let rows = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 3 * 245) rows++; return rows; }, selector);
    const before = await sig('.pnsp-pic'), live = await sig('.pan-bg');
    await frame.evaluate(() => document.querySelector('.pan-tpl[data-tpl="ruled"],.pan-tpl[data-tpl="college"],.pan-tpl[data-tpl="notebook"],.pan-tpl[data-tpl="lined"]').click());
    await frame.waitForTimeout(400);
    assert.ok(await sig('.pan-bg') > live + 10, 'the active page gained the lines');
    assert.equal(await sig('.pnsp-pic'),before,'the facing page kept its original paper');
  } finally { await ctx.close(); }
});

async function printThisNote(page, frame) {
  await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  await frame.evaluate(() => { document.querySelector('.panf-more').click(); });
  await frame.evaluate(() => document.querySelector('.panf-menu [data-panf=print]').click());
  await frame.waitForFunction(() => document.querySelector('dialog.paprr') && document.querySelector('dialog.paprr').open);
  await frame.evaluate(() => document.querySelector('.paprr [data-q=note]').click());   // prints at once (v5.58.2 NOTE_TAP_PRINTS)
}
test('B: Print 这篇笔记 on a 4-page note with no ink prints its 4 blank pages, never the date-range message', { skip, timeout: 120000 }, async () => {
  const { ctx, page, frame } = await journal('blank4');
  try {
    await printThisNote(page, frame);
    await page.waitForFunction(() => window.__printed > 0 || (document.getElementById('actConfirm') && document.getElementById('actConfirm').open), null, { timeout: 30000 });
    assert.doesNotMatch(await frame.evaluate(() => document.querySelector('.paprr-msg').textContent), /date range|日期/);
    if (await page.evaluate(() => window.__printed === 0)) await page.locator('#acOk').click();
    await page.waitForFunction(() => window.__printed > 0, null, { timeout: 10000 });
    assert.equal(await page.evaluate(() => document.querySelectorAll('#printRoot img').length), 4, 'all four pages');
  } finally { await ctx.close(); }
});
test('B: Print 这篇笔记 on a note with a blank second page prints both pages', { skip, timeout: 120000 }, async () => {
  const { ctx, page, frame } = await journal('ink2');
  try {
    await printThisNote(page, frame);
    await page.waitForFunction(() => window.__printed > 0 || (document.getElementById('actConfirm') && document.getElementById('actConfirm').open), null, { timeout: 30000 });
    if (await page.evaluate(() => window.__printed === 0)) await page.locator('#acOk').click();
    await page.waitForFunction(() => window.__printed > 0, null, { timeout: 10000 });
    assert.equal(await page.evaluate(() => document.querySelectorAll('#printRoot img').length), 2, 'both pages, the blank one too');
  } finally { await ctx.close(); }
});

test('D: the Bible Note opens floating on an iPad in landscape (a first open), not across the screen', { skip, timeout: 120000 }, async () => {
  const { ctx, page } = await shell(LAND);
  try {
    await page.evaluate(() => openApp('owner', 'bible', 'bible'));
    const frame = await frameOf(page, 'bible');
    await frame.waitForFunction(() => document.querySelectorAll('.verse').length > 5 && !ANN_LOADING && typeof rail !== 'undefined' && rail);
    await frame.evaluate(() => document.querySelector('#top-note').click());
    await frame.waitForFunction(() => !rail.isCollapsed('note'));
    const s = await frame.evaluate(() => { const w = rail.win('note'), r = w.el.getBoundingClientRect(); return { st: w.state(), w: r.width, h: r.height, vw: innerWidth, vh: innerHeight }; });
    assert.equal(s.st.mode, 'float', JSON.stringify(s)); assert.equal(!!s.st.max, false);
    assert.ok(s.w < s.vw * 0.6 && s.h < s.vh, `a window, not the screen (${JSON.stringify(s)})`);
    // A page to write on, not a toolbar in a card: ~45% x 70% of the screen and the pad's stage at least 300 px tall.
    assert.ok(s.w >= s.vw * 0.44 && s.h >= s.vh * 0.69, `big enough to write in (${JSON.stringify(s)})`);
    await frame.waitForFunction(() => rail.win('note').el.querySelector('.pan-stage'));
    const stage = await frame.evaluate(() => rail.win('note').el.querySelector('.pan-stage').getBoundingClientRect().height);
    assert.ok(stage >= 300, `the writing area is ${stage} px tall`);
  } finally { await ctx.close(); }
});

// E: the same typed text is the same size on both pages of the spread (the left page drew it ~2x the right, iPad check
// 2026-12-10; a ruled note, rotated portrait and back, text typed live). Screen font px: the live page's computed size x its zoom; the picture's from the fillText it paints with.
test('E: typed text is the same screen size on the live page and the facing picture at 1210x834', { skip, timeout: 120000 }, async () => {
  const { ctx, frame } = await journal('txt2');
  try {
    await frame.evaluate(() => { const P = CanvasRenderingContext2D.prototype, f = P.fillText; window.__fonts = [];
      P.fillText = function (...a) { if (this.canvas.classList.contains('pnsp-pic')) window.__fonts.push({ font: this.font, a: this.getTransform().a }); return f.apply(this, a); }; });
    await spreadOn(frame);
    const sizes = () => frame.evaluate(() => {
      const pic = document.querySelector('.pnsp-pic'), layer = document.querySelector('.pan-textlayer'), page = layer.closest('[style*="zoom"]');
      const t = [...layer.querySelectorAll('div')].find((d) => /Same size/.test(d.textContent));
      const live = t ? parseFloat(getComputedStyle(t).fontSize) * (parseFloat(page.style.zoom) || 1) : 0;
      const f = window.__fonts[window.__fonts.length - 1], perCss = pic.width / pic.getBoundingClientRect().width;
      const picPx = f ? parseFloat(/(\d+(?:\.\d+)?)px/.exec(f.font)[1]) * f.a / perCss : 0;
      return { live, picPx, left: layer.getBoundingClientRect().left < pic.getBoundingClientRect().left }; });
    { const pg0 = ctx.pages()[0]; await pg0.setViewportSize(PORT); await frame.waitForTimeout(800); await pg0.setViewportSize(LAND.viewport); await spreadOn(frame); await frame.waitForTimeout(800); }
    { const pg2 = ctx.pages()[0];
      await frame.evaluate(() => { const b = document.querySelector('.pan-hmode[data-mode="text"]') || document.querySelector('[data-mode="text"]'); b.click(); });
      await frame.waitForTimeout(400);
      const r = await frame.evaluate(() => { const q = document.querySelector('.pan-ink').getBoundingClientRect(); return { x: q.left + 80, y: q.top + 200 }; });
      const fr = await (await frame.frameElement()).boundingBox();
      await pg2.mouse.click(fr.x + r.x, fr.y + r.y); await pg2.keyboard.type('Typed live words'); await frame.waitForTimeout(600); }
    for (const step of ['first', 'second']) {
      if (step === 'second') { await frame.evaluate(() => { window.__fonts = []; document.querySelector('.pnsp-pic').dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse', bubbles: true, clientX: 1, clientY: 1 })); }); await frame.waitForTimeout(600); }
      await frame.evaluate(() => { window.__fonts = []; });
      await frame.evaluate(() => document.querySelector('.pnsp-pic') && window.dispatchEvent(new Event('resize'))); await frame.waitForTimeout(600);
      const s = await sizes();
      assert.ok(s.live > 4 && s.picPx > 4, `both pages drew the text (${JSON.stringify(s)})`);
      assert.ok(Math.abs(s.live - s.picPx) / s.live < 0.15, `${step} side live: the same text size on both pages (${JSON.stringify(s)})`);
    }
  } finally { await ctx.close(); }
});
