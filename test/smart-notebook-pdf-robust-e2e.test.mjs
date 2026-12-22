// Smart Notebook From PDF when things go wrong · 从 PDF 新建：崩溃、停止与恶意文件 (docs/adr/0067). [webkit-ci]
// The REAL shell and web.mjs on a throwaway root (test/helpers-sn-pdf-e2e.mjs), pages at REAL speed: no upload is
// slowed down, so Stop and a reload land the way they land for a person (a slowed upload hid both, R14).
//   - a reload mid-import keeps the notebook in the list, its cover saying where the import stopped;
//   - Stop works with a human tap (pointer down, 120 ms, up) while pages arrive every ~50 ms;
//   - a hostile PDF (one content stream that inflates to 40 MB of path operators) does not freeze the tab: the page
//     time limit fires, no automatic retry doubles it, and Stop works while that page is being read;
//   - a picture over max_image_px is not imported as a blank page: the user is told (GPT review of v5.84.0).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { manyPages, bombPdf, imagePage } from './helpers-pdf-fixture.mjs';
import { snHarness, skip, waitFor } from './helpers-sn-pdf-e2e.mjs';

const PAGE_MS = 4000;   // the node's page time limit for this suite (config pdf.page_ms): a normal page takes 50-120 ms
const MAX_IMAGE_PX = 40000;   // this suite's picture cap (config pdf.max_image_px): a 200 x 200 picture, so the files stay small
const H = snHarness({ extraConfig: { pdf: { page_ms: PAGE_MS, max_image_px: MAX_IMAGE_PX } } });
before(async () => { if (!skip) await H.start(); });
after(() => H.stop());
const { index, notebook, openApp, pickPdf, sheetText, waitSheet, press } = H;
const entry = (name) => index().find((n) => n.src && n.src.name === name);
// A person's tap: pointer down on the button, 120 ms, pointer up (a click lands only if both hit the SAME element).
async function humanTap(page, frame, id) {
  const b = await frame.locator(`.papdf-box [data-papdf="${id}"]`).boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down();
  await page.waitForTimeout(120); await page.mouse.up();
}

test('a reload mid-import keeps the notebook; its cover reads "import stopped at k/80"', { skip, timeout: 120000 }, async () => {
  const { ctx, page, frame } = await openApp();
  await pickPdf(page, frame, manyPages(80), 'long.pdf');
  await waitSheet(frame, /Importing page (1[2-9]|[2-7]\d) of 80/, 'page 12 or later importing');
  const f2 = await H.enter(page);   // the tab goes away mid-import (a reload; a crash is the same for the files)
  const e = entry('long.pdf');
  assert.ok(e, 'the notebook is in the list after the reload');
  const nb = notebook(e.id);
  assert.ok(e.src.done >= 11 && e.src.done < 80, `the index kept the progress (${e.src.done})`);
  assert.ok(nb.pages.length >= e.src.done && nb.pages.length <= e.src.done + 1, `pages ${nb.pages.length} vs done ${e.src.done}`);
  assert.equal(e.pages, e.src.done, 'the cover counts the pages the index knows');
  const cover = await f2.locator(`.cover[data-open="${e.id}"]`).first().innerText();
  assert.match(cover, new RegExp(`import stopped at ${e.src.done}/80`));
  await ctx.close();
});

test('a refused second page cannot advance the PDF cover beyond the saved notebook', { skip, timeout: 90000 }, async () => {
  const { ctx, page, frame } = await openApp();
  try {
    // Refuse at the shell broker. A service worker can bypass Playwright network routes.
    await page.evaluate(() => {
      const save = PALocalSave.saveNode;
      window.pdfWrites = 0;
      PALocalSave.saveNode = async (...args) => ++window.pdfWrites === 1 ? save(...args) :
        { ok: false, code: 'too_large', error: 'page refused' };
    });
    await pickPdf(page, frame, manyPages(3), 'refused.pdf');
    await waitSheet(frame, /Stopped: 1 of 3 pages imported/, 'import stopped at the last confirmed page');
    assert.equal(await page.evaluate(() => window.pdfWrites), 2);
    const e = entry('refused.pdf');
    assert.equal(e.src.done, 1);
    assert.equal(e.pages, 1);
    assert.equal(notebook(e.id).pages.length, 1);
  } finally { await ctx.close(); }
});

test('Stop works with a human tap while pages arrive at real speed', { skip, timeout: 120000 }, async () => {
  const { ctx, page, frame } = await openApp();
  await pickPdf(page, frame, manyPages(80), 'tap.pdf');
  await waitSheet(frame, /Importing page ([5-9]|[1-6]\d) of 80/, 'page 5 or later importing');
  await humanTap(page, frame, 'stop');
  await waitSheet(frame, /Stopped: \d+ of 80 pages imported/, 'the stopped message', 10000);
  const k = Number((await sheetText(frame)).match(/Stopped: (\d+) of 80/)[1]);
  assert.ok(k >= 4 && k < 70, `stopped near the tap, at ${k}`);
  await press(frame, 'close');
  await waitFor(() => entry('tap.pdf').src.state === 'stopped', 'the index says stopped', { timeoutMs: 5000 });
  const e = entry('tap.pdf');
  assert.deepEqual([e.src.done, notebook(e.id).pages.length], [k, k], 'the index and the notebook agree with the sheet');
  assert.match(await frame.locator(`.cover[data-open="${e.id}"]`).first().innerText(), new RegExp(`import stopped at ${k}/80`));
  await ctx.close();
});

test('a hostile PDF does not freeze the tab: the time limit fires once, then Stop works mid-page', { skip, timeout: 180000 }, async (t) => {
  const { ctx, page, frame } = await openApp();
  // A heartbeat inside the app frame: the longest gap between 50 ms ticks is how long the page could not react.
  await frame.evaluate(() => { window.__hb = { last: performance.now(), max: 0, on: false };
    setInterval(() => { const t = performance.now(); if (window.__hb.on) window.__hb.max = Math.max(window.__hb.max, t - window.__hb.last); window.__hb.last = t; }, 50);
    const real = PAPdf.page; window.__pages = 0; PAPdf.page = (...a) => { window.__pages++; return real(...a); }; });
  // The heartbeat is on BEFORE the file is picked: a freeze while the file is opened, before "Importing page 1"
  // shows, is a freeze the person feels too (measuring from the sheet's first line missed it).
  await frame.evaluate(() => { window.__hb.on = true; window.__hb.last = performance.now(); });
  await pickPdf(page, frame, bombPdf(40), 'drawing.pdf');
  await waitSheet(frame, /Importing page 1 of 1/, 'page 1 importing');
  await waitSheet(frame, /Page 1 could not be imported/, 'the time-limit question', PAGE_MS * 4);
  const first = await frame.evaluate(() => ({ stall: window.__hb.max, pages: window.__pages }));
  assert.match(await sheetText(frame), /Page 1 took too long/);
  assert.equal(first.pages, 1, 'no automatic retry after a time-out (it would double the wait)');
  t.diagnostic(`longest stall while the hostile page was read: ${Math.round(first.stall)} ms`);
  assert.ok(first.stall < 1500, `the tab kept reacting while the page was read (longest stall ${Math.round(first.stall)} ms)`);
  // Retry, then Stop with a human tap while the page is being read: the import ends within seconds, nothing is made.
  await press(frame, 'retry');
  await waitSheet(frame, /Importing page 1 of 1/, 'page 1 importing again');
  await page.waitForTimeout(800);
  const t0 = Date.now(); await humanTap(page, frame, 'stop');
  await waitSheet(frame, /Stopped: 0 of 1 pages imported/, 'the stopped message', PAGE_MS);
  t.diagnostic(`Stop to "Stopped": ${Date.now() - t0} ms`);
  assert.ok(Date.now() - t0 < PAGE_MS, `Stop ended the page before its time limit (${Date.now() - t0} ms)`);
  await press(frame, 'close');
  assert.equal(entry('drawing.pdf'), undefined, 'no notebook was made');
  await ctx.close();
});

test('a picture over max_image_px is never imported as a blank page: the user is told and can skip it', { skip, timeout: 120000 }, async () => {
  const { ctx, page, frame } = await openApp();
  // Control: a picture under the cap imports as a page with its picture (the cap does not refuse every picture).
  await pickPdf(page, frame, imagePage(150, 150), 'small-scan.pdf');
  await waitFor(() => { const e = entry('small-scan.pdf'); return e && e.src.state === 'done'; }, 'the small scan imported', { timeoutMs: 30000 });
  assert.equal(notebook(entry('small-scan.pdf').id).pages[0].images.length, 1, 'the small scan keeps its picture');
  await ctx.close();
  const { ctx: c2, page: p2, frame: f2 } = await openApp();
  await f2.evaluate(() => { const real = PAPdf.page; window.__pages = 0; PAPdf.page = (...a) => { window.__pages++; return real(...a); }; });
  await pickPdf(p2, f2, imagePage(400, 300), 'big-scan.pdf');
  await waitSheet(f2, /Page 1 could not be imported/, 'the failed-page choice');
  assert.match(await sheetText(f2), /Page 1 has a picture over the 0\.04-megapixel limit/, 'the reason is named');
  assert.equal(await f2.evaluate(() => window.__pages), 1, 'no automatic retry: the same file fails the same way');
  await press(f2, 'skip');
  await waitSheet(f2, /Imported 0 of 1 pages/, 'the summary counts no page as imported'); await press(f2, 'ok');
  const e = entry('big-scan.pdf');
  await waitFor(() => entry('big-scan.pdf').src.state === 'done', 'the import is done', { timeoutMs: 5000 });
  const nb = notebook(e.id);
  assert.equal(nb.pages[0].images.length, 0, 'no blank picture was saved as the page');
  assert.match(nb.pages[0].pageHtml, /PDF page 1 was not imported/);
  await c2.close();
});
