// Smart Notebook: New notebook → From PDF · 从 PDF 新建 (docs/adr/0067). [webkit-ci]
// The REAL shell and web.mjs on a throwaway root (never a live node): test/helpers-sn-pdf-e2e.mjs. The PDFs are
// generated here (no real content). Runs in Chromium; PA_E2E_ENGINE=webkit runs it in WebKit.
// The node's limits come from config (pdf.max_pages 3, pdf.max_mb 1) so the refusals need only small files.
// Crash, real-speed Stop and hostile-PDF cases: test/smart-notebook-pdf-robust-e2e.test.mjs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { APP_CSP } from '../lib/offline.mjs';
import { threePages, fourPages, corrupt, makePdf, scannedPages, stampedPages, SCAN_STAMPS, PAGE_TEXT, ZH_LINE } from './helpers-pdf-fixture.mjs';
import { snHarness, skip, waitFor, OWNER_TOKEN, SLUG } from './helpers-sn-pdf-e2e.mjs';

const H = snHarness({ extraConfig: { pdf: { max_pages: 3, max_mb: 1, page_ctx_chars: 200 } } });
before(async () => { if (!skip) await H.start(); });
after(() => H.stop());
const { index, notebook, sidecar, openApp, pickPdf, sheetText, waitSheet, press } = H;

test('From PDF: pages become notebook pages; ink on page 2, text and pages survive a reload', { skip, timeout: 180000 }, async () => {
  const served = await fetch(`http://127.0.0.1:${H.port}/app/owner/${SLUG}/`, { headers: { authorization: `Bearer ${OWNER_TOKEN}` } });
  assert.equal(served.headers.get('content-security-policy'), APP_CSP + "; frame-ancestors 'self'", 'the app sandbox CSP is unchanged (web.mjs adds only frame-ancestors, as for every app)');
  let { ctx, page, frame } = await openApp();
  await pickPdf(page, frame, threePages());
  await waitFor(() => frame.evaluate(() => !document.querySelector('.papdf-ov') && document.querySelector('.pan-fs.on')), 'the import finished and the notebook opened', { timeoutMs: 60000 });
  const e = index().find((n) => n.src && n.src.kind === 'pdf');
  assert.ok(e, 'the index lists the PDF notebook');
  assert.equal(e.title, 'lecture', 'the title is the file name');
  assert.deepEqual([e.src.state, e.src.done, e.src.total, e.pages], ['done', 3, 3, 3]);
  const nb = notebook(e.id);
  assert.equal(nb.pages.length, 3, 'three pages');
  for (const pg of nb.pages) {
    const im = pg.images[0]; assert.ok(im && /^uploads\//.test(im.path), 'each page holds its picture');
    assert.ok(im.x >= 0 && im.y >= 0 && im.x + im.w <= 1.0001 && im.h <= 1056 / 816 + 1e-6, 'the picture fits the sheet');
    const jpg = fs.readFileSync(path.join(H.root, 'workspace', im.path)); assert.equal(jpg.readUInt16BE(0), 0xffd8, 'a JPEG');
  }
  assert.ok(Math.abs(nb.pages[2].images[0].h - 0.5625) < 0.01, 'the 16:9 slide keeps its shape');
  const texts = sidecar(e.id).pages, t0 = texts[nb.pages[0].id];
  assert.match(t0.t, new RegExp(PAGE_TEXT[0])); assert.ok(t0.t.includes(ZH_LINE), 'Chinese text through the shipped cMaps');
  assert.equal(t0.img, nb.pages[0].images[0].path, 'each page text names the picture it came with');
  assert.match(texts[nb.pages[1].id].t, /membrane/);
  // Ink on page 2.
  await frame.locator('.pan-fs.on .pan-next').first().click(); await page.waitForTimeout(400);
  const fr = await page.locator('#fr').boundingBox();
  const at = await frame.evaluate(() => { const r = [...document.querySelectorAll('.pan-fs.on .pan-ink')].find((c) => c.getBoundingClientRect().width > 0).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 300) }; });
  await page.mouse.move(fr.x + at.x, fr.y + at.y); await page.mouse.down(); await page.mouse.move(fr.x + at.x + 120, fr.y + at.y + 40, { steps: 8 }); await page.mouse.up();
  await waitFor(() => { try { return notebook(e.id).pages[1].strokes.length > 0; } catch { return false; } }, 'the stroke on page 2 is saved', { timeoutMs: 15000 });
  await ctx.close();
  ({ ctx, page, frame } = await openApp());
  const cover = await frame.locator(`.cover[data-open="${e.id}"]`).first().innerText();
  assert.match(cover, /3 p/); assert.match(cover, /PDF/);
  const after = notebook(e.id);
  assert.equal(after.pages.length, 3); assert.ok(after.pages[1].strokes.length > 0, 'the ink is still on page 2');
  assert.equal(after.pages[0].images[0].path, nb.pages[0].images[0].path, 'the pictures are unchanged');
  const ctxText = await frame.evaluate(async (id) => { await loadCtx(id); return ctxCache[id]; }, e.id);
  assert.match(ctxText, /\[Page 1\][\s\S]*\(PDF text\) Cell biology lecture one/); assert.ok(ctxText.includes(ZH_LINE));
  assert.match(ctxText, /\[Page 2\][\s\S]*membrane/); assert.match(ctxText, /\[Page 3\][\s\S]*Slide three/);
  await frame.locator(`.cover[data-open="${e.id}"]`).first().click();
  // PANote draws page pictures on its canvas: its print census says when the open page's picture is decoded.
  await waitFor(() => frame.evaluate(() => pad.printInfo().pages.some((p) => p.images === 1 && p.unresolved === 0)), 'the page picture shows after the reload', { timeoutMs: 15000 });
  await ctx.close();
});

test('refusals create nothing: a damaged PDF, too many pages, too large', { skip, timeout: 120000 }, async () => {
  const { ctx, page, frame } = await openApp();
  const before = index().length;
  await pickPdf(page, frame, corrupt(), 'broken.pdf');
  await waitSheet(frame, /Not a readable PDF/, 'the damaged-PDF message'); await press(frame, 'close');
  await frame.evaluate(() => closeSheet());
  await pickPdf(page, frame, fourPages(), 'four.pdf');
  await waitSheet(frame, /has 4 pages; the limit is 3/, 'the page-limit message');
  assert.match(await sheetText(frame), /Import pages 1-3/, 'the user is offered the first 3 pages');
  await press(frame, 'cancel'); await frame.evaluate(() => closeSheet());
  await pickPdf(page, frame, makePdf([{ lines: ['big'] }], { pad: 1.2 * 1024 * 1024 }), 'big.pdf');
  await waitSheet(frame, /the limit is 1 MB/, 'the size message'); await press(frame, 'close');
  assert.equal(index().length, before, 'no notebook was made');
  await ctx.close();
});

test('the first N pages, then a failed page skipped', { skip, timeout: 180000 }, async () => {
  const { ctx, page, frame } = await openApp();
  await frame.evaluate(() => closeSheet());
  await pickPdf(page, frame, fourPages(), 'four.pdf');
  await waitSheet(frame, /the limit is 3/, 'the page-limit message'); await press(frame, 'first');
  await waitFor(() => { const n = index().find((x) => x.src && x.src.name === 'four.pdf'); return n && n.src.state === 'done'; }, 'the first 3 pages imported', { timeoutMs: 30000 });
  const four = index().find((n) => n.src && n.src.name === 'four.pdf');
  assert.deepEqual([four.src.done, four.src.total, notebook(four.id).pages.length], [3, 3, 3]);
  await ctx.close();
  const { ctx: c2, page: p2, frame: f2 } = await openApp();   // the finished import opened its notebook: start from the shelf again
  // Second import: page 2's upload fails twice (one automatic retry) → Retry / Skip / Stop → Skip. Wrapped at the PAPhoto seam
  // inside the frame (a network route does not reach WebKit's service-worker path); real uploads, real speed.
  await f2.evaluate(() => { const real = PAPhoto.upload; let n = 0;
    PAPhoto.upload = async (...a) => (++n === 2 || n === 3 ? { ok: false, code: 'server-error', text: 'disk error' } : real(...a)); });
  await pickPdf(p2, f2, threePages(), 'three.pdf');
  await waitSheet(f2, /Page 2 could not be imported/, 'the failed-page choice');
  assert.match(await sheetText(f2), /Retry[\s\S]*Skip this page[\s\S]*Stop/);
  await press(f2, 'skip');
  await waitSheet(f2, /Imported 2 of 3 pages/, 'the summary with one page skipped'); await press(f2, 'ok');
  const e = index().find((n) => n.src && n.src.name === 'three.pdf');
  await waitFor(() => index().find((n) => n.id === e.id).src.state === 'done', 'the second import is done', { timeoutMs: 5000 });
  const nb = notebook(e.id);
  assert.equal(nb.pages.length, 3, 'page numbers still match the PDF');
  assert.match(nb.pages[1].pageHtml, /PDF page 2 was not imported/); assert.equal(nb.pages[1].images.length, 0);
  assert.equal(nb.pages[2].images.length, 1);
  await c2.close();
});

// GPT review of v5.84.0: the PDF text sidecar was keyed by page id alone, so a page the user CLEARED (same id, picture
// tombstoned) still sent its old PDF text to the AI. The text now rides only while its picture is on the page.
test('a cleared PDF page no longer sends its PDF text to the AI', { skip, timeout: 120000 }, async () => {
  const { ctx, page, frame } = await openApp();
  await pickPdf(page, frame, makePdf([{ lines: ['Quokka lecture notes'] }]), 'one.pdf');
  await waitFor(() => frame.evaluate(() => !document.querySelector('.papdf-ov') && document.querySelector('.pan-fs.on')), 'the import finished and the notebook opened', { timeoutMs: 60000 });
  const e = index().find((n) => n.src && n.src.name === 'one.pdf');
  const ctxOf = () => frame.evaluate(async (id) => { await loadCtx(id); return ctxCache[id]; }, e.id);
  assert.match(await ctxOf(), /\(PDF text\) Quokka lecture notes/, 'before: the page text reaches the AI');
  const legacy = await frame.evaluate(async id=>{
    const req=PA.req,nb=JSON.parse((await req('data',{path:path(id)})).text);
    PA.req=(k,o)=>o.path===tpath(id)?Promise.resolve({ok:true,text:JSON.stringify({pages:{[nb.pages[0].id]:'removed text'}})}):req(k,o);
    try{return await pdfTexts(id,find(id));}finally{PA.req=req;}
  },e.id);
  assert.deepEqual(legacy,[''],'text without an image identity cannot be attached to a replacement photo');
  const del = frame.locator('.pan-fs.on .pan-delpage').first();
  await del.click();
  await waitFor(() => frame.evaluate(() => !!document.querySelector('.pan-fs.on .pan-delpage.pan-delconfirm')), 'the trash is armed', { timeoutMs: 5000 });
  await del.click();
  await waitFor(() => { try { return notebook(e.id).pages[0].images.length === 0; } catch { return false; } }, 'the cleared page is saved', { timeoutMs: 15000 });
  const got = await ctxOf();
  assert.doesNotMatch(got, /Quokka/, `after: the erased text is gone from the AI context: ${JSON.stringify(got)}`);
  await ctx.close();
});

// Regression: the broker's page field is 0-based (lib/note-index.mjs), so the AI context must number pages from it +1.
// A PLAIN notebook (no PDF text to mask it): three typed pages must reach the AI as pages 1, 2 and 3, none dropped.
test('AI context of a plain notebook: every typed page, numbered from 1, none dropped or shifted', { skip, timeout: 60000 }, async () => {
  const { ctx, frame } = await openApp();
  const id = await frame.evaluate(async () => { const nb = await create('Plain', '', 'blank',
    [newPage({ pageHtml: 'Alpha first' }), newPage({ pageHtml: 'Bravo second' }), newPage({ pageHtml: 'Charlie third' })]);
    await flushIdx(); return nb.id; });
  let got = '';
  await waitFor(async () => { got = await frame.evaluate(async (i) => { await loadCtx(i); return ctxCache[i]; }, id); return /Charlie third/.test(got); },
    'the typed pages reach the AI context', { timeoutMs: 20000 }).catch((e) => { throw new Error(e.message + '; context: ' + JSON.stringify(got)); });
  assert.match(got, /^\[Page 1\] Alpha first\n\[Page 2\] Bravo second\n\[Page 3\] Charlie third/);
  await ctx.close();
});

// The AI context of a PDF notebook, ONE rule with no guess (ADR 0067): a page gives BOTH its picture transcript
// "(photo)" and its text layer "(PDF text)" when it has them, once when they are the same, each cut at the node's
// page_ctx_chars; a page with neither says so. The picture's transcript comes from the harness's fake OCR tool
// (test/fixtures/fake-panote-ocr.mjs reads every image as PHOTO_LINE).
const PHOTO_LINE = 'Receipt total 12.50';
const pageOf = (txt, n) => (txt.split(/\n(?=\[Page \d+\])/).find((s) => s.startsWith(`[Page ${n}]`)) || '');
async function ctxWhen(frame, id, ok, what) { let got = '';
  await waitFor(async () => ok(got = await frame.evaluate(async (i) => { await loadCtx(i); return ctxCache[i]; }, id)), what, { timeoutMs: 30000 })
    .catch((e) => { throw new Error(e.message + '; context: ' + JSON.stringify(got)); });
  return got; }
async function importDone(page, frame, buf, name) {
  await pickPdf(page, frame, buf, name);
  await waitFor(() => { const n = index().find((x) => x.src && x.src.name === name); return n && n.src.state === 'done'; }, name + ' imported', { timeoutMs: 60000 });
  return index().find((x) => x.src && x.src.name === name); }

test('AI context: a scanned PDF whose pages carry only a page number is read from the pictures, every page', { skip, timeout: 180000 }, async () => {
  const { ctx, page, frame } = await openApp();
  const e = await importDone(page, frame, scannedPages(3), 'scan.pdf');
  const got = await ctxWhen(frame, e.id, (t) => [1, 2, 3].every((n) => pageOf(t, n).includes('(photo) ' + PHOTO_LINE)), 'every page carries its photo transcript');
  for (const n of [1, 2, 3]) { const s = pageOf(got, n), t = s.indexOf('(PDF text)');
    assert.ok(t === -1 || s.indexOf('(photo)') < t, `page ${n}: the picture comes before the page number: ${JSON.stringify(s)}`); }
  assert.doesNotMatch(got, /still being transcribed/);
  await ctx.close();
});

// The scar: a scan whose text layer was a longer stamp (23 and 60 letters) sent the AI only the stamp, never the picture.
test('AI context: a scanned PDF whose pages carry a scanner or library stamp still gives the picture, every page', { skip, timeout: 180000 }, async () => {
  assert.deepEqual(SCAN_STAMPS.map((s) => s.replace(/\s+/g, '').length), [23, 60], 'the stamps are 23 and 60 letters');
  const { ctx, page, frame } = await openApp();
  const e = await importDone(page, frame, stampedPages(), 'stamped.pdf');
  const got = await ctxWhen(frame, e.id, (t) => [1, 2].every((n) => pageOf(t, n).includes('(photo) ' + PHOTO_LINE)), 'every page carries its photo transcript');
  for (const n of [1, 2]) assert.ok(pageOf(got, n).includes('(PDF text) ' + SCAN_STAMPS[n - 1]), `page ${n}: the stamp is labelled, not hidden: ${JSON.stringify(got)}`);
  await ctx.close();
});

test('AI context: a real text page gives its text AND its picture transcript; a page-number page beside it too', { skip, timeout: 180000 }, async () => {
  const { ctx, page, frame } = await openApp();
  const e = await importDone(page, frame, scannedPages(2, { realFirst: true }), 'mixed.pdf');
  const got = await ctxWhen(frame, e.id, (t) => [1, 2].every((n) => pageOf(t, n).includes('(photo) ' + PHOTO_LINE)), 'both pages carry their photo transcript');
  assert.match(pageOf(got, 1), new RegExp('\\(PDF text\\) ' + PAGE_TEXT[0] + ': Mitochondria make energy\\.'), 'the text layer, whole');
  assert.match(pageOf(got, 2), /\(PDF text\) 2\s*$/);
  await ctx.close();
});

test('AI context: a picture transcript equal to the text layer is sent once; each source is cut at page_ctx_chars', { skip, timeout: 180000 }, async () => {
  const long = Array.from({ length: 40 }, (_, i) => 'Word' + i).join(' ');   // ~270 letters, over this suite's page_ctx_chars (200)
  const { ctx, page, frame } = await openApp();
  const e = await importDone(page, frame, makePdf([{ lines: ['Receipt   total 12.50 '] }, { lines: [long] }]), 'same.pdf');
  // Wait for the node's transcripts of BOTH pictures first: an equal transcript leaves no mark of its own in the context.
  await waitFor(() => frame.evaluate(async (i) => { const r = await PA.req('note-text', { paths: [path(i)], fields: ['src'] });
    return (r.pages || []).filter((p) => p.src && p.src.photo).length === 2; }, e.id), 'both pictures transcribed', { timeoutMs: 30000 });
  const got = await ctxWhen(frame, e.id, (t) => pageOf(t, 2).includes('(photo)'), 'the context is built');
  assert.equal(pageOf(got, 1).split(PHOTO_LINE).length - 1, 1, `the same words once: ${JSON.stringify(pageOf(got, 1))}`);
  const pdf2 = pageOf(got, 2).split('(PDF text) ')[1] || '';
  assert.ok(pdf2.startsWith('Word0 Word1') && !pdf2.includes('Word39') && pdf2.length <= 201, `page 2's text is cut at 200: ${JSON.stringify(pdf2)}`);
  await ctx.close();
});

test('AI context: a page with neither text nor a readable picture says so', { skip, timeout: 60000 }, async () => {
  const { ctx, frame } = await openApp();
  const id = await frame.evaluate(async () => { const nb = await create('Neither', '', 'blank', [newPage({ pageHtml: 'Alpha first' }), newPage(), newPage({ pageHtml: 'Charlie third' })],
    { kind: 'pdf', name: 'neither.pdf', total: 3, done: 3, state: 'done' }); await flushIdx(); return nb.id; });
  const got = await ctxWhen(frame, id, (t) => /Charlie third/.test(t), 'the typed pages reach the AI context');
  assert.match(got, /^\[Page 1\] Alpha first\n\[Page 2\] \(nothing readable on this page\)\n\[Page 3\] Charlie third/);
  await ctx.close();
});

test('phone: the sheet and the From PDF control fit 390 px, 16 px text, 44 px targets; the tip shows', { skip, timeout: 60000 }, async () => {
  const { ctx, frame } = await openApp({ width: 390, height: 844 });
  await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id).filter((id) => id !== 'sn-pdf') }));
  await frame.locator('[data-new]').first().click();
  const m = await frame.evaluate(() => { const b = document.querySelector('#f-pdf').getBoundingClientRect(), cs = getComputedStyle(document.querySelector('#f-pdf'));
    return { w: document.documentElement.scrollWidth, vw: innerWidth, h: b.height, left: b.left, right: b.right, fs: parseFloat(cs.fontSize) }; });
  assert.ok(m.w <= m.vw, `no sideways scroll (${m.w} > ${m.vw})`);
  assert.ok(m.h >= 44 && m.fs >= 16 && m.left >= 0 && m.right <= m.vw, JSON.stringify(m));
  await waitFor(() => frame.evaluate(() => [...document.querySelectorAll('.pat-tip')].some((t) => /From PDF: each page/.test(t.textContent))), 'the From PDF tip shows', { timeoutMs: 10000 });
  await ctx.close();
});
