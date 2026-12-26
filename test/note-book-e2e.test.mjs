// The Journal as a book, in a REAL WebKit (R6: Safari's engine, not Chromium) · 日记本的书本感（WebKit 实测）
// [webkit-ci]: runs in the macOS WebKit job (it launches WebKit itself, which the job selection does not otherwise see).
// Real web.mjs on a throwaway root (never the live node, never live data), the shipped Journal, phone + iPad:
//   1. "4 / 5 · 2026" counts every page written in the year across notes, inside the screen, 16 px, 44 px tall;
//   2. the ribbon bookmarks the page; the bookmark lands in the note file AND the index row;
//   3. a turn curls (the outgoing page swings, the incoming one lies still); Slide and reduced motion slide;
//   4. the scrubber jumps to another note's page; the ⋯ Bookmarks row jumps back.
// Needs Playwright with WebKit: PA_PLAYWRIGHT=/path/to/node_modules/playwright/index.mjs. Without it the
// file FAILS (R14), unless PA_E2E_SKIP=1, which turns it into a visible skip.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers-app.mjs';
import { showTopBar } from './helpers-note-link.mjs';
import { missingReason, resolveSkip } from './helpers-e2e-gate.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, waitFor, OWNER_TOKEN } from './helpers-web.mjs';
import { readNoteJson } from '../lib/page-store.mjs';   // a note saved by pages reads as written (ADR 0056)

async function loadWebkit() {
  const spec = process.env.PA_PLAYWRIGHT;
  if (spec) return (await import(pathToFileURL(spec).href)).webkit;
  try { return (await import('playwright')).webkit; } catch { return null; /* reported by missingReason() */ }
}
const webkit = await loadWebkit();
const skip = resolveSkip(await missingReason(webkit));
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
const IPAD = { viewport: { width: 820, height: 1180 }, hasTouch: true, deviceScaleFactor: 2 };
const SHOT = process.env.BOOK_SHOT || '';   // optional folder for screenshots to look at
const YEAR = new Date().getFullYear();
let port, root, web, browser;
const dataDir = () => path.join(root, 'workspace', 'data', 'notes');
const pg = (id, i) => ({ id: `${id}${i}`, created: 1, updated: 1, strokes: [], pageHtml: `<div>${id} page ${i + 1}</div>`, images: [] });

function seed() {
  const d = dataDir(); fs.mkdirSync(d, { recursive: true });
  const notes = { a: [new Date(YEAR, 0, 3).getTime(), 3, 1], b: [new Date(YEAR, 1, 1).getTime(), 2, 2] };   // [created, pages, updated]
  const entries = [];
  for (const [id, [created, n, upd]] of Object.entries(notes)) {
    fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created, updated: upd, template: 'plain', pages: [...Array(n)].map((_, i) => pg(id, i)) }));
    entries.push({ id, title: id, created, updated: Date.now() - (id === 'a' ? 1e6 : 0), preview: '', pc: n });
  }
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries }));
}
before(async () => {
  if (skip) return;
  port = await freePort(); root = mkWebRoot({ port });
  const app = path.join(root, 'workspace', 'apps', 'notes'); fs.mkdirSync(app, { recursive: true });
  for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'workspace', 'apps', 'notes', f), path.join(app, f));
  seed(); web = startWeb(root); await waitReady(port);
  browser = await webkit.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); });

async function open(opts) {
  const ctx = await browser.newContext(opts);
  await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed app frame has no storage */ } }, OWNER_TOKEN);
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'));
  await page.evaluate(() => openApp('owner', 'notes', 'Journal'));
  let frame = null;
  for (let i = 0; i < 200 && !frame; i++) { frame = page.frames().find((f) => f.url().includes('/app/owner/notes/')) || null; if (!frame) await page.waitForTimeout(50); }
  assert.ok(frame, 'the Journal frame loaded');
  await frame.waitForFunction(() => window.PANoteBook && document.querySelector('.pnb-count') && !document.querySelector('.pan-lock.on'));
  await frame.evaluate(() => { if (window.PATips) PATips.dismiss(); if (window.PAAppBar && PAAppBar.state().mounted) PAAppBar.hold(true); });
  // A Journal with notes opens with its list beside the page; one tap on the backdrop puts it away, as a user does.
  await frame.waitForFunction(() => !!document.querySelector('.pac-drawerhost.on'), null, { timeout: 3000 }).catch(() => { /* this screen opens without the list */ });
  if (await frame.evaluate(() => !!document.querySelector('.pac-drawerhost.on'))) {
    const b = await page.locator('#fr').boundingBox();
    await frame.evaluate(() => window.PANotesBoot);   // the list docks at the end of boot: look only after it
    await page.touchscreen.tap(b.x + b.width - 60, b.y + b.height / 2);   // empty paper beside the list, clear of the edge-swipe strip
    await frame.waitForFunction(() => !document.querySelector('.pac-drawerhost.on'));
  }
  await page.waitForTimeout(300);
  await frame.evaluate(async () => { if (window.PATips) { await PATips.whenIdle(); if (PATips.current()) PATips.dismiss(); } });   // a first-use tip on top of the page
  return { ctx, page, frame };
}
const count = (frame) => frame.evaluate(() => document.querySelector('.pnb-count').textContent);
const box = (frame, sel) => frame.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom, h: r.height, fs: parseFloat(getComputedStyle(document.querySelector(s)).fontSize), vw: innerWidth, vh: innerHeight }; }, sel);
// Start a button turn and read the overlay's pose one frame in.
// A button turn (‹ ›): pad.goPage is the instant jump (the scrubber, the year book), not a turn.
const turnPose = (frame, n) => frame.evaluate((k) => new Promise((res) => { const at = parseInt(document.querySelector('.pan-lbl').textContent, 10) - 1;
  document.querySelector(k > at ? '.pan-next' : '.pan-prev').click();
  setTimeout(() => res({ flip: (document.querySelector('.pan-flip').style.clipPath || '') + '|' + document.querySelector('.pan-flip').style.transform, inner: document.querySelector('.pan-pageInner').style.transform }), 60); }), n);
// Bookmarks: the float ⋯ menu's Bookmarks row opens the list sheet. Page turn: the ⚙ Settings row's host.
const openBookmarks = async (frame) => { await frame.locator('.panf-more').click(); await frame.locator('[data-panf=bookmarks]').click(); };
const setCurl = (frame, on) => frame.evaluate((v) => PANoteDevice.pageTurn.set(v), on);
const settle = (page) => page.waitForTimeout(450);

test('WebKit: the year count, the ribbon, the curl turn, the scrubber and the ⋯ bookmarks', { skip, timeout: 180000 }, async () => {
  for (const [name, opts] of [['phone', PHONE], ['ipad', IPAD]]) {
    const { ctx, page, frame } = await open(opts);
    try {
      assert.equal(await frame.evaluate(() => curId), 'b', 'the note written last opens');
      assert.equal(await count(frame), `4 / 5 · ${YEAR}`, `${name}: a's 3 pages, then b's first`);
      for (const sel of ['.pnb-count', '.pnb-rib']) {
        const b = await box(frame, sel);
        assert.ok(b.x >= 0 && b.r <= b.vw && b.y >= 0 && b.b <= b.vh, `${name}: ${sel} inside the screen ${JSON.stringify(b)}`);
        assert.ok(b.h >= 44, `${name}: ${sel} is a 44 px target`);
      }
      assert.ok((await box(frame, '.pnb-count')).fs >= 16, 'count text is 16 px');
      if (SHOT) await page.screenshot({ path: path.join(SHOT, `book-${name}.png`) });

      if (name === 'phone') {   // the bookmark round trip once; the disk is shared by both runs
        await frame.locator('.pnb-rib').click();
        assert.ok(await frame.evaluate(() => document.querySelector('.pnb-rib').classList.contains('on')));
        await waitFor(() => { try { const nb = readNoteJson(path.join(dataDir(), 'entry-b.json')); return !!(nb.pages[0].bm && nb.pages[0].bm.th.startsWith('data:image/jpeg')); } catch { return false; } }, 'the bookmark is in the note file', { timeoutMs: 10000 });
        await waitFor(() => { try { return readNoteJson(path.join(dataDir(), 'journal.json')).entries.find((e) => e.id === 'b').bms.length === 1; } catch { return false; } }, 'the index row lists it', { timeoutMs: 10000 });
      }

      const curl = await turnPose(frame, 1);
      assert.match(curl.flip, /polygon\(/, `${name}: the outgoing page folds (${curl.flip})`);
      assert.match(curl.inner, /^translateX\(0(px)?\)$/, 'the incoming page lies still underneath');
      await settle(page);
      assert.equal(await count(frame), `5 / 5 · ${YEAR}`);
      if (SHOT) { await frame.evaluate(() => { pad.goPage(0); }); await page.waitForTimeout(120); await page.screenshot({ path: path.join(SHOT, `book-${name}-curl.png`) }); await settle(page); await frame.evaluate(() => pad.goPage(1)); await settle(page); }

      await frame.locator('.pnb-count').click();
      assert.ok(await frame.evaluate(() => document.querySelector('.pnb-sheet').classList.contains('on')), 'the scrubber opens');
      assert.equal(await frame.evaluate(() => document.querySelectorAll('.pnb-tick').length), 1, 'the bookmark is a tick');
      if (SHOT) await page.screenshot({ path: path.join(SHOT, `book-${name}-scrub.png`) });
      await frame.evaluate(() => { const r = document.querySelector('.pnb-range'); r.value = '2'; r.dispatchEvent(new Event('change')); });
      assert.equal(await frame.locator('.pnb-sheet.on .pj-near input').inputValue(),'2');
      await frame.locator('.pj-jump').click();
      await frame.waitForFunction(() => curId === 'a'); await settle(page);
      assert.equal(await count(frame), `2 / 5 · ${YEAR}`, 'the scrubber opened note a at its page 2');

      await openBookmarks(frame);
      assert.equal(await frame.evaluate(() => document.querySelectorAll('.pnb-bmpop.on .pnb-bm').length), 1, 'the Bookmarks sheet lists the bookmark');
      if (SHOT) await page.screenshot({ path: path.join(SHOT, `book-${name}-menu.png`) });
      await frame.locator('.pnb-bm').click();
      await frame.waitForFunction(() => curId === 'b'); await settle(page);
      assert.equal(await count(frame), `4 / 5 · ${YEAR}`, 'the bookmark row jumped back to b page 1');

      await setCurl(frame, false);
      const slide = await turnPose(frame, 1);
      assert.match(slide.flip, /translateX\(/, `${name}: Slide slides (${slide.flip})`);
      await settle(page);
      await setCurl(frame, true);
    } finally { await ctx.close(); }
  }
});

// Nightly 2026-12-10: once a style was picked in this Journal, a later change of the stored pref (another pane or
// window writing PAAppPrefs pageTurn) was ignored until a reopen: the pick was cached and beat the pref.
test('WebKit: a page-turn pref changed elsewhere after a pick here is honored by the open Journal', { skip, timeout: 60000 }, async () => {
  const { ctx, page, frame } = await open(PHONE);
  try {
    await setCurl(frame, false);                                                // the pick made in this Journal: Slide
    assert.equal(await frame.evaluate(() => PANoteDevice.pageTurn.get()), false, 'control: Slide is picked');
    const r = await frame.evaluate(() => PAAppPrefs.patch({ pageTurn: 'curl' }));   // the stored pref changes, not through this Journal's switch
    assert.notEqual(r && r.ok, false, `control: the pref was written (${JSON.stringify(r)})`);
    const cur = await frame.evaluate(() => [...document.querySelectorAll('.pan-lbl')][0].textContent);
    const p = await turnPose(frame, cur.startsWith('1') ? 1 : 0);
    assert.match(p.flip, /polygon\(/, `the next turn curls, as the stored pref now says (${p.flip})`);
    await settle(page);
    assert.equal(await frame.evaluate(() => PANoteDevice.pageTurn.get()), true, 'Settings shows Curl, the stored pref');
  } finally { await frame.evaluate(() => PAAppPrefs.patch({ pageTurn: 'curl' })).catch(() => { /* the context may already be gone; the next test sets its own pref */ }); await ctx.close(); }
});

test('WebKit: reduced motion never curls', { skip, timeout: 60000 }, async () => {
  const { ctx, page, frame } = await open({ ...PHONE, reducedMotion: 'reduce' });
  try {
    await frame.evaluate(() => PAAppPrefs.patch({ pageTurn: '' }));   // no stored pick (the first test left Curl picked on this shared disk)
    const cur = await frame.evaluate(() => [...document.querySelectorAll('.pan-lbl')][0].textContent);
    const target = cur.startsWith('1') ? 1 : 0;
    const p = await turnPose(frame, target);
    assert.match(p.flip, /translateX\(/); assert.doesNotMatch(p.flip, /polygon/);
    await settle(page);
    // ⋯ shows the turn that runs (Slide), and an explicit Curl pick curls even with Reduce Motion on (owner iPad 2026-12-09).
    assert.equal(await frame.evaluate(() => PANoteDevice.pageTurn.get()), false, 'Settings shows Slide (unticked), the turn that runs');
    await setCurl(frame, true);
    const c = await turnPose(frame, 1 - target);
    assert.match(c.flip, /polygon\(/, `a picked Curl folds under reduced motion (${c.flip})`);
    await settle(page);
  } finally { await ctx.close(); }
});

// iPhone report (2026-12-09): a finger swipe on a 390 px phone turned the page with no curl. The swipe, not a ‹ › button:
// a touch drag on the page, read mid-drag (not released), must show the curl pose, the outgoing page swung part way.
const IPAD_PORTRAIT = { viewport: { width: 834, height: 1210 }, hasTouch: true, deviceScaleFactor: 2 };
for (const [name, dev] of [['phone 390x844', PHONE], ['iPad portrait 834x1210', IPAD_PORTRAIT]])
test(`WebKit ${name}: a finger swipe curls the page mid-swipe`, { skip, timeout: 60000 }, async () => {
  const { ctx, page, frame } = await open(dev);
  try {
    const mid = await frame.evaluate(() => {
      const c = document.querySelector('.pan-ink'), r = c.getBoundingClientRect(), vw = innerWidth, y = r.top + Math.min(r.height, innerHeight - r.top) / 2;
      const x0 = vw * 0.8, ev = (t, x) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 61, isPrimary: true, clientX: x, clientY: y, width: 20, height: 20 });
      window.__sw = { c, ev, x: x0 - vw * 0.4 };
      c.dispatchEvent(ev('pointerdown', x0));
      for (const k of [0.1, 0.2, 0.3, 0.4]) c.dispatchEvent(ev('pointermove', x0 - vw * k));
      const fl = document.querySelector('.pan-flip');
      return { display: fl.style.display, flip: fl.dataset.fold || '', w: parseFloat(fl.style.width), fd: (document.querySelector('.pan-fingerbtn') || {}).ariaPressed };
    });
    if (SHOT) await page.screenshot({ path: path.join(SHOT, `book-swipe-${dev.viewport.width}.png`) });
    assert.notEqual(mid.fd, 'true', 'the Journal keeps the finger for turning (finger ink off by default)');
    assert.equal(mid.display, 'block', `the turn overlay is up mid-swipe ${JSON.stringify(mid)}`);
    assert.ok(mid.flip, `the outgoing page folds mid-swipe ${JSON.stringify(mid)}`);
    assert.ok(JSON.parse(mid.flip).x < mid.w * 0.85, `a 40% screen swipe folds the page visibly, not a sliver ${JSON.stringify(mid)}`);
    await frame.evaluate(() => { const d = window.__sw; d.c.dispatchEvent(d.ev('pointerup', d.x)); });
    await settle(page);
    assert.equal(await count(frame), `5 / 5 · ${YEAR}`, 'the swipe turned to the next page');
  } finally { await ctx.close(); }
});

// Owner iPad 2026-12-09: on the year slider the bookmark ribbons overlapped, and the ⋯ Bookmarks heading was empty.
// Five bookmarks a page apart in a 65-page year (~13 px apart) are ONE marker with a count; its chips reach each one; ⋯ lists all five on iPad portrait.
test('WebKit iPad portrait: close bookmarks group into one marker, every one reachable; ⋯ lists them all', { skip, timeout: 90000 }, async () => {
  const d = dataDir(), created = new Date(YEAR, 2, 1).getTime();
  const pages = [...Array(60)].map((_, i) => ({ ...pg('c', i), ...(i < 5 ? { bm: { at: created + i, th: '' } } : {}) }));
  fs.writeFileSync(path.join(d, 'entry-c.json'), JSON.stringify({ v: 2, id: 'c', created, updated: 3, template: 'plain', pages }));
  const idx = readNoteJson(path.join(d, 'journal.json'));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [...idx.entries.filter((e) => e.id !== 'c'),
    { id: 'c', title: 'c', created, updated: Date.now() + 1e6, preview: '', pc: 60, bms: [0, 1, 2, 3, 4].map((p) => ({ p, at: created + p, th: '' })) }] }));
  const { ctx, page, frame } = await open({ viewport: { width: 834, height: 1210 }, hasTouch: true, deviceScaleFactor: 2 });
  try {
    await frame.waitForFunction(() => curId === 'c');
    await frame.locator('.pnb-count').click();
    const marks = await frame.evaluate(() => [...document.querySelectorAll('.pnb-tick')].map((t) => ({ n: t.textContent, w: t.getBoundingClientRect().width })));
    const grouped = marks.filter((m) => m.n === '6');   // c's five + b's page 1 (the first test's bookmark, two pages before c)
    assert.equal(grouped.length, 1, `the six near bookmarks are one marker with a count ${JSON.stringify(marks)}`);
    assert.ok(marks.every((m) => m.w >= 44), 'each marker is a 44 px target');
    await frame.locator('.pnb-tick', { hasText: '6' }).click();
    assert.equal(await frame.locator('.pnb-chip').count(), 6, 'its chips list each bookmark');
    if (SHOT) await page.screenshot({ path: path.join(SHOT, 'book-marks-grouped.png') });
    await frame.locator('.pnb-chip').nth(4).click();   // b p1, then c p1..p5: c's page 4
    await frame.waitForFunction(() => document.querySelector('.pan-lbl').textContent.startsWith('4 /'));
    await settle(page);
    await openBookmarks(frame);
    assert.equal(await frame.locator('.pnb-bmpop.on .pnb-bm').count(), 6, 'the ⋯ Bookmarks sheet shows all six');
    if (SHOT) await page.screenshot({ path: path.join(SHOT, 'book-marks-menu.png') });
  } finally { await ctx.close(); fs.rmSync(path.join(d, 'entry-c.json')); seed(); }
});

// Nightly review 2026-12-10: an index row got pc (its page count) only at a save, so a multi-page note last saved
// before the book existed counted as ONE page and the scrubber could not reach its later pages until it was saved again.
// Two such notes in their own year (rows with no pc, no bms): d has 4 pages, e has 2 and opens. Nothing is saved here.
// A row is filled and SAVED when its note is OPENED (no extra read); the idle fill counts the rest in memory (next test).
test('WebKit: notes saved before the book (index rows with no pc) count every page, and the scrubber reaches their later pages', { skip, timeout: 120000 }, async () => {
  const d = dataDir(), Y = YEAR - 1;
  const mk = (id, month, n, upd) => { const created = new Date(Y, month, 1).getTime();
    fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created, updated: 3, template: 'plain', pages: [...Array(n)].map((_, i) => pg(id, i)) }));
    return { id, title: id, created, updated: upd, preview: '' }; };
  const idx = readNoteJson(path.join(d, 'journal.json'));
  const rows = [mk('d', 0, 4, 5), mk('e', 1, 2, Date.now() + 2e6)];
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [...idx.entries.filter((e) => !['d', 'e'].includes(e.id)), ...rows] }));
  const row = (id) => { try { return readNoteJson(path.join(d, 'journal.json')).entries.find((e) => e.id === id) || {}; } catch { return {}; /* mid-write: the caller polls again */ } };
  const { ctx, page, frame } = await open(PHONE);
  try {
    await frame.waitForFunction(() => curId === 'e');
    await frame.evaluate(() => openEntry('d')); await frame.waitForFunction(() => curId === 'd'); await settle(page);   // opening d fills its row
    await frame.evaluate(() => openEntry('e')); await frame.waitForFunction(() => curId === 'e'); await settle(page);
    const want = `5 / 6 · ${Y}`;   // d's 4 pages, then e's first of 2
    await frame.waitForFunction((t) => document.querySelector('.pnb-count').textContent === t, want, { timeout: 30000 }).catch(() => { /* the assert below reports what the count says */ });
    assert.equal(await count(frame), want, 'the year count has every page of a note whose row has no pc');
    await waitFor(() => row('d').pc === 4 && row('e').pc === 2, 'the index rows got their page counts with no save of either note', { timeoutMs: 30000 });
    await frame.locator('.pnb-count').click();
    assert.equal(await frame.evaluate(() => document.querySelector('.pnb-range').max), '6', 'the scrubber spans all six pages');
    await frame.evaluate(() => { const r = document.querySelector('.pnb-range'); r.value = '3'; r.dispatchEvent(new Event('change')); });
    assert.equal(await frame.locator('.pnb-sheet.on .pj-near input').inputValue(),'3');
    await frame.locator('.pj-jump').click();
    await frame.waitForFunction(() => curId === 'd'); await settle(page);
    assert.equal(await count(frame), `3 / 6 · ${Y}`, 'the scrubber opened note d at its page 3');
    assert.match(await frame.evaluate(() => document.querySelector('.pan-lbl').textContent), /^3 \/ 4/, 'the pad is on page 3 of d\'s 4');
    assert.match(await frame.evaluate(() => document.querySelector('.pan-pageInner').textContent), /d page 3/, 'page 3\'s own text is on screen');
  } finally { await ctx.close(); for (const id of ['d', 'e']) fs.rmSync(path.join(d, `entry-${id}.json`), { force: true }); seed(); }
});

// The last open nightly finding (2026-12-10): an old note NOBODY opens still counted one page. The Journal's idle fill
// (it reads every note into memory) now lends its copy's page count to the scrubber, in memory only. f has 3 pages and a
// row with no pc, g (1 page) opens, the Continuous book on. Before the fill the year reads "2 / 2"; after it "4 / 4", f never opened,
// and f's row on disk still has no pc (a copy from this device's mirror may be stale, so it is never written).
test('WebKit: an old 3-page note with no pc counts 3 pages after the idle fill, without being opened', { skip, timeout: 120000 }, async () => {
  const d = dataDir(), Y = YEAR - 2;
  const mk = (id, month, n, upd) => { const created = new Date(Y, month, 1).getTime();
    fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created, updated: 3, template: 'plain', pages: [...Array(n)].map((_, i) => pg(id, i)) }));
    return { id, title: id, created, updated: upd, preview: '' }; };
  const idx = readNoteJson(path.join(d, 'journal.json'));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [...idx.entries.filter((e) => !['f', 'g'].includes(e.id)), mk('f', 0, 3, 5), mk('g', 1, 1, Date.now() + 3e6)] }));
  const row = (id) => { try { return readNoteJson(path.join(d, 'journal.json')).entries.find((e) => e.id === id) || {}; } catch { return {}; /* mid-write: the caller polls again */ } };
  const { ctx, frame } = await open(PHONE);
  let cleanup = async () => {};
  try {
    await frame.waitForFunction(() => curId === 'g');
    // The idle fill runs while the Continuous book (or the scroll view) is on: the owner's mode. Turned on as a user does.
    const setBook = (on) => frame.evaluate((v) => { const cb = document.querySelector('.payb-cb'); cb.checked = v; cb.dispatchEvent(new Event('change')); }, on);
    await setBook(true); cleanup = () => setBook(false);
    await frame.evaluate(() => { window.__opened = []; const o = window.openEntry; window.openEntry = (id, ...a) => { window.__opened.push(id); return o(id, ...a); }; });
    const want = `4 / 4 · ${Y}`;   // f's 3 pages, then g's only page
    await frame.waitForFunction((t) => document.querySelector('.pnb-count').textContent === t, want, { timeout: 30000 }).catch(() => { /* the assert below reports what the count says */ });
    assert.equal(await count(frame), want, 'the year count has all 3 pages of f, a note whose row has no pc and that was never opened');
    assert.equal(await frame.evaluate(() => curId), 'g', 'g is still the open note');
    assert.deepEqual(await frame.evaluate(() => window.__opened), [], 'f was not opened to count it');
    await frame.locator('.pnb-count').click();
    assert.equal(await frame.evaluate(() => document.querySelector('.pnb-range').max), '4', 'the scrubber spans all four pages');
    assert.equal(row('f').pc, undefined, 'f\'s row on disk is not written from the in-memory copy');
  } finally { await cleanup(); await ctx.close(); for (const id of ['f', 'g']) fs.rmSync(path.join(d, `entry-${id}.json`), { force: true }); seed(); }
});
