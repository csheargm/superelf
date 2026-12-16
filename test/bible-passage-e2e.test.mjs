// 📖 Bible text into the note, end to end in a REAL browser (R6, ADR 0055): the real web.mjs on a throwaway
// root (never the live node), the real shell and the shipped Bible. The flow: select John 3:16, open the note,
// 📖 → the sheet offers "John 3:16" → Insert puts the verse in the note with a #bible= link; a typed range from
// ANOTHER chapter (John 1:1-2) is fetched and inserted; both links are on disk after the save (the sanitizer kept
// them); opening a link takes the reader to that place. Run at a desktop width (the note in a window) and at a
// 390 px phone (the note full screen). PA_E2E_ENGINE=webkit runs it in WebKit (iPad / iPhone Safari's engine).
// Without Playwright and its browser the file FAILS, unless PA_E2E_SKIP=1. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { readNoteJson } from '../lib/page-store.mjs';   // a note saved by pages reads as written (ADR 0056)
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';

let port, web, browser, root;
const SLUG = 'bible';
const NOTES = () => path.join(root, 'workspace', 'data', SLUG, 'notes');
before(async () => {
  if (skip) return;
  port = await freePort(); root = mkWebRoot({ port });
  fs.symlinkSync(path.join(ROOT, 'bible-data'), path.join(root, 'bible-data'));
  const d = path.join(root, 'workspace', 'apps', SLUG); fs.mkdirSync(d, { recursive: true });
  for (const f of ['index.html', 'meta.json']) fs.copyFileSync(path.join(ROOT, 'workspace.example', 'apps', 'bible', f), path.join(d, f));
  fs.mkdirSync(NOTES(), { recursive: true });
  web = startWeb(root); await waitReady(port);
  browser = await chromium.launch();
});
after(async () => { if (browser) await browser.close(); if (web) await stopWeb(web); });

async function open(viewport) {
  for (const f of fs.readdirSync(NOTES())) fs.rmSync(path.join(NOTES(), f), { force: true, recursive: true });   // each run starts with no notes
  const ctx = await browser.newContext({ viewport, hasTouch: viewport.width < 600 });
  await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed app frame has no storage */ } }, OWNER_TOKEN);
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'));
  await page.evaluate((s) => openApp(UID, s, s), SLUG);
  let frame = null;
  for (let i = 0; i < 200 && !frame; i++) { frame = page.frames().find((f) => f.url().includes(`/app/owner/${SLUG}/`)) || null; if (!frame) await page.waitForTimeout(50); }
  assert.ok(frame, 'bible frame loaded');
  await frame.waitForFunction(() => document.querySelectorAll('.verse').length > 5 && !ANN_LOADING && typeof drawPad !== 'undefined' && drawPad);
  await frame.evaluate(() => { bookIdx = 42; chapter = 3; document.getElementById('book-sel').value = 42; return load(); });
  await frame.waitForFunction(() => document.querySelectorAll('.verse').length > 5 && !ANN_LOADING);
  return { ctx, page, frame };
}
const fileText = (f) => { try { return JSON.stringify(readNoteJson(path.join(NOTES(), f))); } catch { return ''; /* not synced yet */ } };

for (const [name, viewport] of Object.entries({ desktop: { width: 1280, height: 850 }, phone: { width: 390, height: 844 } })) {
  test(`${name}: 📖 inserts the passage with a link back, a typed range from another chapter too, and the link jumps`, { skip, timeout: 120000 }, async () => {
    const { ctx, page, frame } = await open(viewport);
    try {
      await frame.locator('#verses .verse[data-n="16"]').click();
      await frame.locator('#top-note').click();
      // A phone keeps its toolbar ONE row, so 📖 is a ⋯ row there (press audit 2026-12-14: as a ninth button it wrapped ⋯).
      const phone = name === 'phone', bar = frame.locator('.pan-happ[data-tool="bible-passage"]'), row = frame.locator('.panf-menu [data-panf="app-bible-passage"]');
      const book = { click: async () => { if (phone) { await frame.locator('.panf-more').click(); await row.click(); } else await bar.click(); } };
      if (phone) { await frame.locator('.panf-more').waitFor({ state: 'visible' }); await frame.locator('.panf-more').click(); await row.waitFor({ state: 'visible' }); }
      else await bar.waitFor({ state: 'visible' });
      const bb = await (phone ? row : bar).boundingBox();
      assert.ok(bb.width >= 44 && bb.height >= 44, `📖 is a finger target: ${bb.width}x${bb.height}`);
      assert.ok(bb.x >= 0 && bb.x + bb.width <= viewport.width, `📖 is inside the ${viewport.width}px screen`);
      if (phone) await row.click(); else await bar.click();
      const inp = frame.locator('.pbp-in');
      assert.equal(await inp.inputValue(), 'John 3:16', 'the sheet offers the verse being read');
      await frame.locator('.pbp-go').click();
      await frame.waitForSelector('.pbp-sheet', { state: 'detached' });
      const a1 = frame.locator('.pan-textlayer a[href="#bible=42.3.16"]');
      await a1.waitFor();
      assert.match(await frame.locator('.pan-textlayer blockquote').first().innerText(), /神爱世人[\s\S]*For God so loved the world/);
      if (process.env.PA_SHOT_DIR) await page.screenshot({ path: path.join(process.env.PA_SHOT_DIR, `passage-${name}.png`) });   // for a person to look at (R17)
      // A picked range in another chapter: fetched through the broker, not the chapter on screen.
      await book.click(); await inp.fill('John 1:1-2'); await frame.locator('.pbp-go').click();
      await frame.locator('.pan-textlayer a[href="#bible=42.1.1-2"]').waitFor();
      assert.match(await frame.locator('.pan-textlayer').innerText(), /In the beginning was the Word[\s\S]*约翰福音 1:1-2 · John 1:1-2/);
      // Not found: said in the sheet (R5), nothing inserted.
      await book.click(); await inp.fill('Nowhere 99:1'); await frame.locator('.pbp-go').click();
      assert.match(await frame.locator('.pbp-err').innerText(), /没有插入 · Not inserted — 找不到这段经文 · Passage not found/);
      // A reversed range is refused, never read as the whole chapter (GPT review 2026-12-09).
      await inp.fill('John 3:18-16'); await frame.locator('.pbp-go').click();
      assert.match(await frame.locator('.pbp-err').innerText(), /找不到这段经文 · Passage not found/);
      // So is a list that holds a reversed range: never just its valid part (nightly review 2026-12-10).
      await inp.fill('John 3:18-16,20'); await frame.locator('.pbp-go').click();
      assert.match(await frame.locator('.pbp-err').innerText(), /找不到这段经文 · Passage not found/);
      assert.equal(await frame.locator('.pan-textlayer a[href^="#bible=42.3."]').count(), 1, 'nothing more inserted');
      await frame.locator('.pbp-row button:not(.pbp-go)').click();
      // Two picked verses with a gap: only those two, labelled 16,18; verse 17 is not inserted.
      await frame.evaluate(() => { selV = new Set([16, 18]); });
      await book.click();
      assert.equal(await inp.inputValue(), 'John 3:16,18', 'the sheet offers exactly the picked verses');
      await frame.locator('.pbp-go').click();
      await frame.waitForSelector('.pbp-sheet', { state: 'detached' });
      const gap = await frame.locator('.pan-textlayer blockquote').last().innerText();
      assert.match(gap, /John 3:16,18/); assert.doesNotMatch(gap, /\b17\b/, 'verse 17 was not picked');
      assert.equal(await frame.locator('.pan-textlayer a[href="#bible=42.3.16,18"]').count(), 1, 'its link names 16 and 18, not 16-18');
      await frame.evaluate(() => { selV = new Set(); });
      // Saved: both links survive the sanitizer and reach John 3's chapter file.
      await frame.evaluate(() => drawPad.flush());
      // Local-first save (ADR 0056): the flush lands on this device and a later sync tick takes it to disk, so an
      // earlier sync may hold only the first links. Wait for ALL three links, not the first one seen (CI 48929960937).
      const LINKS = ['#bible=42.3.16', '#bible=42.1.1-2', '#bible=42.3.16,18'], allOnDisk = () => { const t = fileText('43-3.json'); return LINKS.every((l) => t.includes(l)); };
      for (let i = 0; i < 150 && !allOnDisk(); i++) await page.waitForTimeout(100);
      const disk = fileText('43-3.json');
      assert.ok(disk.includes('#bible=42.3.16') && disk.includes('#bible=42.1.1-2'), 'both links are on disk');
      assert.ok(disk.includes('#bible=42.3.16,18'), 'the link with a gap survives the sanitizer too');
      // Open the second link the way the editor does (⌘-click in the text tool): the reader goes to John 1.
      await frame.locator('.pan-textlayer a[href="#bible=42.1.1-2"]').click({ modifiers: [process.platform === 'darwin' ? 'Meta' : 'Control'] });
      await frame.waitForFunction(() => bookIdx === 42 && chapter === 1 && document.querySelector('#verses .verse[data-n="1"].pbp-flash'));
      const v = await frame.locator('#verses .verse[data-n="1"]').boundingBox();
      assert.ok(v && v.y >= 0 && v.y < viewport.height, 'the linked verse is on screen');
      if (name === 'phone') assert.equal(await frame.evaluate(() => drawPad.isOpen()), false, 'a phone note steps aside to show the text');
      assert.ok(fileText('43-3.json').includes('#bible=42.3.16'), 'the note in John 3 still holds its links after the jump');
      // The link with a gap, opened: back in John 3, verses 16 and 18 glow and verse 17 does not.
      const lit = await frame.evaluate(async () => { await openPassageLink('#bible=42.3.16,18');
        return [16, 17, 18].map((n) => document.querySelector(`#verses .verse[data-n="${n}"]`).classList.contains('pbp-flash')); });
      assert.deepEqual(lit, [true, false, true], 'only the inserted verses flash');
    } finally { await ctx.close(); }
  });
}

// Nightly review 2026-12-10: during a chapter load bookIdx/chapter already name the NEW chapter while VERSES is
// still the last one's text, so an insert then saved John 3:1 under the label and link of John 1:1.
// The reader's own text request is held open here (the insert's own request is answered at once).
test('an insert while the chapter is loading takes its verses from the referenced chapter, not the one on screen before', { skip, timeout: 120000 }, async () => {
  const { ctx, frame } = await open({ width: 1280, height: 850 });
  try {
    await frame.locator('#top-note').click();
    const book = frame.locator('.pan-happ[data-tool="bible-passage"]');
    await book.waitFor({ state: 'visible' });
    await frame.evaluate(() => { const real = paBible; let n = 0;
      paBible = (b, c) => (n++ ? real(b, c) : new Promise((res) => { window.__held = true; window.__release = () => real(b, c).then(res); }));
      goChapter(42, 1); });
    await frame.waitForFunction(() => window.__held && bookIdx === 42 && chapter === 1 && !ANN_LOADING);
    assert.equal(await frame.evaluate(() => VERSES[0].en.includes('Nicodemus')), true, 'CONTROL: the text in memory is still John 3');
    await book.click(); await frame.locator('.pbp-in').fill('John 1:1'); await frame.locator('.pbp-go').click();
    await frame.locator('.pan-textlayer a[href="#bible=42.1.1"]').waitFor();
    const q = await frame.locator('.pan-textlayer blockquote').last().innerText();
    assert.match(q, /In the beginning was the Word/, 'the words of John 1:1');
    assert.doesNotMatch(q, /Nicodemus/, 'never John 3:1 under the John 1:1 link');
    await frame.evaluate(() => window.__release());
    await frame.waitForFunction(() => VERSES_AT === '42.1' && document.querySelectorAll('.verse').length > 5 && !ANN_LOADING);
  } finally { await ctx.close(); }
});

// Nightly review 2026-12-11: the same window, for a passage LINK. bookIdx/chapter already name the link's chapter, so
// the open skipped the load, found no verse on the page (it still said Loading) and lit nothing. The reader's text
// request is held open and never answered: only the link's own load can bring the verses.
test('a passage link opened while its chapter is loading still lights its verses', { skip, timeout: 120000 }, async () => {
  const { ctx, frame } = await open({ width: 1280, height: 850 });
  try {
    await frame.evaluate(() => { const real = paBible; let n = 0;
      paBible = (b, c) => (n++ ? real(b, c) : new Promise(() => { window.__held = true; }));
      goChapter(42, 1); });
    await frame.waitForFunction(() => window.__held && bookIdx === 42 && chapter === 1 && !ANN_LOADING);
    assert.equal(await frame.evaluate(() => VERSES_AT), '42.3', 'CONTROL: the chapter is named but its text is not here yet');
    assert.equal(await frame.evaluate(() => document.querySelectorAll('#verses .verse').length), 0, 'CONTROL: no verse on the page yet');
    await frame.evaluate(() => { openPassageLink('#bible=42.1.1-2'); });
    await frame.waitForFunction(() => VERSES_AT === '42.1' && [1, 2].every((n) => { const v = document.querySelector(`#verses .verse[data-n="${n}"]`); return v && v.classList.contains('pbp-flash'); }), null, { timeout: 15000 });
    assert.equal(await frame.evaluate(() => document.querySelector('#verses .verse[data-n="3"]').classList.contains('pbp-flash')), false, 'only the linked verses');
  } finally { await ctx.close(); }
});

// (a) of phase 3: the Bible's note is the Journal's, scroll view included (PANoteScroll, ADR 0054). The pad is
// rebuilt when the screen crosses the layout gate, so the scroller must be detached with the old pad: one switch
// row in the page, never two, and the view the device chose carries over.
test('scroll view: the Bible pad has the Journal\'s 上下滚动, and a layout swap keeps exactly one scroller', { skip, timeout: 120000 }, async () => {
  const { ctx, page, frame } = await open({ width: 1280, height: 850 });
  try {
    await frame.locator('#top-note').click();
    await frame.waitForFunction(() => scroller && document.querySelectorAll('.pans-row').length === 1);
    await frame.locator('.pans-cb').evaluate((cb) => { cb.checked = true; cb.dispatchEvent(new Event('change')); });   // the user's own switch, not set()
    assert.ok(await frame.evaluate(() => !!document.querySelector('.pans-on')), 'scroll view on');
    await page.setViewportSize({ width: 390, height: 844 });   // below the gate: rail → full screen, a new pad
    await frame.waitForFunction(() => !rail && drawPad && document.querySelectorAll('.pans-row').length === 1, null, { timeout: 15000 });
    assert.equal(await frame.evaluate(() => document.querySelectorAll('.pans-col').length <= 1), true, 'no orphan column from the old pad');
    // The rebuilt pad reads the device's choice asynchronously, so wait for it (bounded) instead of sampling once (flaked 1 in 4 on main).
    const kept = await frame.waitForFunction(() => scroller && scroller.on(), null, { timeout: 5000 }).then(() => true, () => false);
    assert.equal(kept, true, 'the view the user picked carries over to the rebuilt pad');
  } finally { await ctx.close(); }
});

// The one-time bilingual tip beside 📖 (first-use rule): it shows in the browser, anchored on the button.
// One tip per open: every OTHER tip is marked seen first (the bible-verse-order precedent), then a fresh open.
test('tip: the 📖 first-use tip shows beside the button', { skip, timeout: 120000 }, async () => {
  let o = await open({ width: 1280, height: 850 });
  await o.frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: [...new Set(['app-own-bar', 'settings-openAi', ...PATips.registered().map((t) => t.id)])].filter((id) => id !== 'bible-passage') }));
  await o.frame.evaluate(() => PAAppPrefs.whenIdle());
  await o.ctx.close();
  o = await open({ width: 1280, height: 850 });
  const { ctx, frame } = o;
  try {
    await frame.locator('#top-note').click();
    await frame.locator('.pan-happ[data-tool="bible-passage"]').waitFor({ state: 'visible' });
    await frame.waitForFunction(() => PATips.current() === 'bible-passage', null, { timeout: 10000 });
    assert.match(await frame.locator('.pat-tip').innerText(), /经文[\s\S]*verses/);
  } finally { await ctx.close(); }
});
