// v5.58.2 iPad check fixes in a REAL WebKit (R6), iPad-like (hasTouch, not mobile, dpr 2), real web.mjs on a throwaway root. [webkit-ci]
// A: a finger tap on the spread's facing picture in the T tool puts the caret on the tapped line, not the top line.
// B: tapping 这篇笔记 · This note prints the open note at once (every page, viewing page 3), no second tap on Print.
// D: the Bible Note's ⋯ has Settings (the page's one ⚙), and it opens the dialog with Allow finger drawing, in both orientations.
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
const IPAD = { hasTouch: true, isMobile: false, deviceScaleFactor: 2 };
const LAND = { ...IPAD, viewport: { width: 1210, height: 834 } };
const PORT = { ...IPAD, viewport: { width: 834, height: 1194 } };
const SHOW_MS = 15000;   // the first spread after an open, as test/note-v5581-e2e.test.mjs (measured there under load)
let port, root, web, browser;
const ink = { c: '#0000d0', w: 0.02, p: [[0.1, 0.1, 0.5], [0.3, 0.1, 0.5]] };
const pg = (id, i, html, strokes) => ({ id: `${id}${i}`, created: 1, updated: 1, strokes, pageHtml: html, images: [] });
const NOTES = { lined2: [pg('lined2', 0, '<div>Line 1</div>', []), pg('lined2', 1, '<div>Right top</div>', [])],
  ink4: [pg('ink4', 0, '<div>Typed</div>', [ink]), pg('ink4', 1, '', [ink]), pg('ink4', 2, '', []), pg('ink4', 3, '', [])] };

before(async () => {
  if (skip) return;
  port = await freePort(); root = mkWebRoot({ port });
  fs.symlinkSync(path.join(ROOT, 'bible-data'), path.join(root, 'bible-data'));
  for (const slug of ['notes', 'bible']) {
    const app = path.join(root, 'workspace', 'apps', slug); fs.mkdirSync(app, { recursive: true });
    for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'workspace', 'apps', slug, f), path.join(app, f)); }
  const d = path.join(root, 'workspace', 'data', 'notes'); fs.mkdirSync(d, { recursive: true });
  const t = Date.now(), ids = Object.keys(NOTES);
  ids.forEach((id, j) => fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created: t - j, updated: t - j, template: 'ruled', pages: NOTES[id] })));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: ids.map((id, j) => ({ id, title: id, created: t - j, updated: t - j, preview: '', pc: NOTES[id].length })) }));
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
  const n = NOTES[id].length;
  for (let i = 0; i < 6; i++) {   // under load the boot's own first open can land after ours: open again until ours is on screen
    await frame.evaluate(async (x) => { await openEntry(x); const h = document.querySelector('.pac-drawerhost.on'); if (h) h.classList.remove('on'); }, id);
    const ok = await frame.waitForFunction((x) => typeof pad !== 'undefined' && pad && pad.printInfo().pages.length === x.n && curId === x.id, { n, id }, { timeout: 10000 }).then(() => true, () => false);
    if (ok) { await frame.waitForTimeout(300); if (await frame.evaluate((x) => curId === x, id)) break; }
  }
  assert.equal(await frame.evaluate(() => curId), id, 'the note is open');
  await frame.evaluate(() => { if (window.PATips && PATips.current()) PATips.dismiss(); });
  return { ctx, page, frame };
}
const spreadOn = (frame) => frame.waitForFunction(() => { const p = document.querySelector('.pnsp-pic'); return p && p.style.display !== 'none'; }, null, { timeout: SHOW_MS });

test('A: a finger tap on the facing picture in the T tool puts the caret on the tapped line', { skip, timeout: 120000 }, async () => {
  const { ctx, page, frame } = await journal('lined2');   // page: typing goes through the real keyboard
  try {
    await spreadOn(frame);
    await frame.evaluate(() => document.querySelector('[data-mode="text"]').click());
    await frame.waitForTimeout(400);
    const at = await frame.evaluate(() => { const p = document.querySelector('.pnsp-pic').getBoundingClientRect(); return { x: p.left + p.width / 3, y: p.top + p.height * 0.4, left: p.left }; });
    // iPad Safari sends the tap's click to the element under the touch START (the picture, which then moves away), so no
    // click reaches the text layer: the picture's own pointer tap is all there is. Dispatched as iOS delivers it.
    await frame.evaluate((p) => { const pic = document.querySelector('.pnsp-pic'), o = { pointerType: 'touch', pointerId: 7, bubbles: true, cancelable: true, clientX: p.x, clientY: p.y, isPrimary: true };
      pic.dispatchEvent(new PointerEvent('pointerdown', o)); pic.dispatchEvent(new PointerEvent('pointerup', o)); }, at);
    await frame.waitForFunction(() => pad.printInfo && document.activeElement === document.querySelector('.pan-textlayer'), null, { timeout: 5000 });
    await page.keyboard.type('Tapped here'); await frame.waitForTimeout(500);
    const r = await frame.evaluate(() => { const tl = document.querySelector('.pan-textlayer'), divs = [...tl.children];
      const hit = divs.find((d) => /Tapped here/.test(d.textContent)), top = divs.find((d) => /Right top/.test(d.textContent));
      return { live: tl.getBoundingClientRect().left, hitY: hit ? hit.getBoundingClientRect().top : -1, topY: top ? top.getBoundingClientRect().top : -1,
        sameLine: !!(hit && top && hit === top) }; });
    assert.ok(Math.abs(r.live - at.left) < 4, `the right page went live (${JSON.stringify(r)})`);
    assert.equal(r.sameLine, false, 'not typed onto the top line');
    assert.ok(r.hitY > r.topY + 100, `typed on the tapped line, well below the top line (${JSON.stringify(r)})`);
  } finally { await ctx.close(); }
});

test('B: tapping 这篇笔记 prints the open note at once, all 4 pages, while page 3 is on screen', { skip, timeout: 120000 }, async () => {
  const { ctx, page, frame } = await journal('ink4');
  try {
    await frame.evaluate(() => pad.goPage(2)); await frame.waitForTimeout(500);
    await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
    await frame.evaluate(() => document.querySelector('.panf-more').click());
    await frame.evaluate(() => document.querySelector('.panf-menu [data-panf=print]').click());
    await frame.waitForFunction(() => document.querySelector('dialog.paprr') && document.querySelector('dialog.paprr').open);
    await frame.evaluate(() => document.querySelector('.paprr [data-q=note]').click());   // the ONE tap: no Print press after it
    await page.waitForFunction(() => window.__printed > 0 || (document.getElementById('actConfirm') && document.getElementById('actConfirm').open), null, { timeout: 30000 });
    assert.doesNotMatch(await frame.evaluate(() => document.querySelector('.paprr-msg').textContent), /empty|空白|date range/);
    if (await page.evaluate(() => window.__printed === 0)) await page.locator('#acOk').click();   // the shell's own extra tap when the first went stale
    await page.waitForFunction(() => window.__printed > 0, null, { timeout: 10000 });
    assert.equal(await page.evaluate(() => document.querySelectorAll('#printRoot img').length), 4, 'all four pages');
  } finally { await ctx.close(); }
});

for (const [name, opts] of [['landscape 1210x834', LAND], ['portrait 834x1194', PORT]]) {
  test(`D: the Bible Note's ⋯ has Settings with Allow finger drawing (${name})`, { skip, timeout: 120000 }, async () => {
    const { ctx, page } = await shell(opts);
    try {
      await page.evaluate(() => openApp('owner', 'bible', 'bible'));
      const frame = await frameOf(page, 'bible');
      await frame.waitForFunction(() => document.querySelectorAll('.verse').length > 5 && !ANN_LOADING && typeof rail !== 'undefined' && rail);
      await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));
      await frame.evaluate(() => document.querySelector('#top-note').click());
      await frame.waitForFunction(() => !rail.isCollapsed('note') && rail.win('note').el.querySelector('.panf-more'), null, { timeout: 15000 });
      await frame.evaluate(() => rail.win('note').el.querySelector('.panf-more').click());
      await frame.waitForFunction(() => rail.win('note').el.querySelector('.panf-menu [data-panf=settings]'), null, { timeout: 5000 });
      await frame.evaluate(() => rail.win('note').el.querySelector('.panf-menu [data-panf=settings]').click());
      await frame.waitForFunction(() => [...document.querySelectorAll('[role=dialog]')].some((d) => d.getClientRects().length && /finger|手指/i.test(d.textContent)), null, { timeout: 5000 });
    } finally { await ctx.close(); }
  });
}
