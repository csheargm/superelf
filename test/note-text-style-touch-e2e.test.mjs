// Paragraph style by touch · 触摸选择段落样式
//
// Owner iPhone 2026-12-12 (v5.66.4): select "Test format", Body → Title, nothing changed. Real web.mjs on a
// throwaway root, the shipped Journal, a touch context at the iPhone (390) and iPad (820) widths. [webkit-ci]
// runs this file in WebKit too; locally: PA_E2E_ENGINE=webkit. Needs Playwright (PA_PLAYWRIGHT).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, putListAway, textMode, wordAt, notesDir } from './helpers-note-link.mjs';

const SIZES = [['iphone', 390, 844], ['ipad', 820, 1180]];
// A page with handwriting fits the phone's width with no floor, so its 18 px text shows tiny and a tap opens the
// phone typing view (note-phonetype): the owner's case. The same page on the iPad types in place.
const INK = { p: [[0.1, 0.004, 0.5], [0.4, 0.008, 0.5]], c: '#1c1e1d', w: 0.004, t: 'pen' };
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true }); const t = Date.now();
  SIZES.forEach(([id]) => fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created: t, updated: t, template: 'ruled',
    pages: [{ id: 'p' + id, created: t, updated: t, strokes: [INK], pageHtml: '<div>Test format</div><div>Other line</div>', images: [] }] })));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: SIZES.map(([id], i) => ({ id, title: id, created: t - i, updated: t - i, preview: '' })) }));
}
before(async () => { await setup({ slugs: ['notes'] }); if (!skip) seed(); });
after(teardown);

// A finger tap on an element inside the app frame, at its centre (page coordinates).
async function tapEl(page, frame, sel) {
  const fr = await page.locator('#fr').boundingBox();
  const b = await frame.locator(sel).first().boundingBox();
  assert.ok(b, `${sel} is on screen`);
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  assert.ok(x >= fr.x && x <= fr.x + fr.width && y >= 0, `${sel} sits inside the viewport`);
  await page.touchscreen.tap(x, y);
}
// The whole line selected, as a finger's selection handles leave it: a non-collapsed range in the text.
const selectLine = (frame, text) => frame.evaluate((t) => { const it = document.createTreeWalker(document.querySelector('.pan-textlayer'), NodeFilter.SHOW_TEXT);
  let n; while ((n = it.nextNode()) && n.nodeValue !== t);
  const r = document.createRange(); r.setStart(n, 0); r.setEnd(n, n.length); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }, text);
// The tag of the block holding a word.
const blockOf = (frame, word) => frame.evaluate((w) => { const it = document.createTreeWalker(document.querySelector('.pan-textlayer'), NodeFilter.SHOW_TEXT);
  for (let n; (n = it.nextNode());) if (n.nodeValue.includes(w)) { let e = n.parentNode; while (e && !/^(H\d|P|DIV|PRE|BLOCKQUOTE)$/.test(e.tagName)) e = e.parentNode; return e && e.tagName.toLowerCase(); }
  return null; }, word);

for (const [id, w, h] of SIZES) {
  test(`${id} ${w}px, touch: select a line, Body → Title, the line becomes a title; the next line stays body`, { skip }, async () => {
    const ctx = await newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const frame = await openJournal(page, { touch: w < 600 });   // the iPad's docked list: put away by a click, as note-phonetype-e2e does at 1024
    await frame.evaluate((i) => openEntry(i), id); await page.waitForTimeout(400);
    // Opening a note can dock the list beside the page again (CI webkit run 49064334187: it covered the Text button).
    await putListAway(page, frame, w < 600);
    await textMode(frame);
    const p = await wordAt(page, frame, 'Test'); await page.touchscreen.tap(p.x, p.y); await page.waitForTimeout(200);
    await selectLine(frame, 'Test format');
    await page.waitForTimeout(150);
    await frame.waitForSelector('.pan-fmt.on .pan-fstyle');
    await tapEl(page, frame, '.pan-fmt.on .pan-fstyle');
    await frame.waitForSelector('.pan-stylepop.on');
    await tapEl(page, frame, '.pan-stylepop.on [data-style="h1"]');
    await page.waitForTimeout(200);
    assert.equal(await blockOf(frame, 'Test format'), 'h1', 'the selected line is a Title');
    assert.notEqual(await blockOf(frame, 'Other line'), 'h1', 'CONTROL: the other line is not');
    if (w < 600) assert.ok(await frame.evaluate(() => !!document.querySelector('.pnt-edit:not([hidden]) .pan-textlayer')), 'the phone typing view stayed open through the menu');
    // B, I and U by finger on the other line: each press keeps the selection (and on the phone, the typing view).
    for (const [cmd, tag] of [['bold', 'B'], ['italic', 'I'], ['underline', 'U']]) {
      await selectLine(frame, 'Other line');
      await tapEl(page, frame, `.pan-fmt.on [data-cmd="${cmd}"]`); await page.waitForTimeout(150);
      assert.ok(await frame.evaluate((t) => { const it = document.createTreeWalker(document.querySelector('.pan-textlayer'), NodeFilter.SHOW_TEXT);
        for (let n; (n = it.nextNode());) if (n.nodeValue.includes('Other')) return !!n.parentNode.closest(t); return false; }, tag), `${cmd}: the line is wrapped in <${tag}>`);
    }
    await ctx.close();
  });
}
