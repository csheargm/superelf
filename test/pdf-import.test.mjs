// PAPdf.importPdf and PAPdf.open, run in a vm over a small DOM stub (no browser) · PDF 导入流程的单元测试
// Limits (size before reading, the page cap and its "first N" choice) and partial failure (one automatic retry,
// then Retry / Skip / Stop; a failed save stops; the fail-closed deadline). The real browsers: smart-notebook-pdf-e2e.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDF_LIMIT_DEFAULTS, PDF_LIMITS_TOKEN, PDF_VENDOR_MARKER } from '../lib/pdf-vendor.mjs';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const scriptOf = (f) => { const t = fs.readFileSync(path.join(WEB, f), 'utf8'); return t.slice(t.indexOf('<script id="'), t.lastIndexOf('</script>')).replace(/^<script[^>]*>/, ''); };
const UI = scriptOf('pdf-ui.inline.html'), IMPORT = scriptOf('pdf-import.inline.html');

// Just enough DOM for the sheet: an element keeps its children; innerHTML resets them to the sheet's four parts.
function el(tag) {
  const e = { tag, children: [], dataset: {}, style: {}, textContent: '', className: '', parts: {},
    setAttribute() {}, appendChild(c) { this.children.push(c); return c; }, replaceChildren(...c) { this.children = c; }, remove() { this.removed = true; },
    querySelector(s) { return this.parts[s] || null; } };
  Object.defineProperty(e, 'innerHTML', { set() { e.children = []; e.parts = { h3: el('h3'), '.papdf-file': el('div'), '.papdf-line': el('div'), '.papdf-bar>i': el('i'), '.papdf-btns': el('div') }; } });
  return e;
}
function harness({ limits = {}, pages = 3, page, addPage, upload } = {}) {
  const body = el('body'), calls = { add: [], page: [] };
  const win = { setTimeout, clearTimeout, AbortController, Promise, Date, JSON, Object, Math, String, Number, Array, Set, Error };
  win.window = win;
  win.document = { body, head: el('head'), createElement: el, getElementById: () => null };
  win.File = class { constructor(parts, name) { this.name = name; this.size = 1; } };
  win.PAPhoto = { pick: () => Promise.resolve({ ok: true, files: [{ name: 'notes.pdf', size: 1000 }] }),
    upload: upload || (async (f) => ({ ok: true, path: 'uploads/' + f.name })) };
  vm.createContext(win);
  vm.runInContext(UI.split(PDF_LIMITS_TOKEN).join(JSON.stringify({ ...PDF_LIMIT_DEFAULTS, ...limits })), win);
  win.PAPdf.open = async () => ({ ok: true, doc: {}, n: pages, close() {}, missing: () => [] });
  win.PAPdf.page = async (doc, num) => { calls.page.push(num); return page ? page(num) : { ok: true, blob: {}, w: 1600, h: 2070, text: 'text ' + num }; };
  vm.runInContext(IMPORT, win);
  const sheet = () => body.children[0];
  const buttons = () => { const s = sheet(); return s ? s.parts['.papdf-btns'].children : []; };
  const lines = () => { const s = sheet(); return s ? s.parts['.papdf-line'].children.map((d) => d.textContent).join('\n') : ''; };
  const until = async (fn, what) => { for (let i = 0; i < 400; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 5)); } throw new Error('timed out: ' + what); };
  const press = async (id) => { await until(() => buttons().some((b) => b.dataset.papdf === id), 'button ' + id + ' (sheet: ' + lines() + ')'); buttons().find((b) => b.dataset.papdf === id).onclick(); };
  const run = () => win.PAPdf.importPdf({ ratio: 1056 / 816, addPage: async (p) => { calls.add.push(p); return addPage ? addPage(p) : { ok: true }; } });
  return { win, calls, run, press, lines, until, buttons };
}

test('a PDF over the size limit is refused BEFORE it is read (no library load, nothing opened)', async () => {
  const win = { setTimeout, clearTimeout, Promise, window: null };
  win.window = win; win.document = { getElementById: () => { throw new Error('the library must not be touched'); } };
  vm.createContext(win); vm.runInContext(UI.split(PDF_LIMITS_TOKEN).join(JSON.stringify({ ...PDF_LIMIT_DEFAULTS, max_mb: 30 })), win);
  const r = await win.PAPdf.open({ size: 42 * 1024 * 1024, arrayBuffer: () => { throw new Error('read'); } });
  assert.deepEqual([r.ok, r.code], [false, 'too-big']);
  assert.match(r.text, /42 MB.*30 MB/);
});

test('every page in order; each gets its picture, text and place on the sheet', async () => {
  const h = harness(); const r = await h.run();
  assert.equal(r.state, 'done'); assert.equal(r.done, 3);
  assert.deepEqual(h.calls.add.map((p) => [p.num, p.of, p.path, p.text]), [1, 2, 3].map((n) => [n, 3, `uploads/notes-p00${n}.jpg`, 'text ' + n]));
  const pl = h.calls.add[0].place; assert.ok(pl.w <= 1 && pl.h <= 1056 / 816 + 1e-9 && pl.x >= 0);
});

test('more pages than the limit: the user is asked; Cancel creates nothing, "first N" imports N', async () => {
  let h = harness({ pages: 5, limits: { max_pages: 3 } }); let p = h.run();
  await h.press('cancel'); let r = await p;
  assert.equal(r.state, 'cancelled'); assert.equal(h.calls.add.length, 0, 'nothing made');
  h = harness({ pages: 5, limits: { max_pages: 3 } }); p = h.run();
  await h.until(() => /5 pages; the limit is 3/.test(h.lines()), 'the limit message');
  await h.press('first'); r = await p;
  assert.deepEqual([r.state, r.done, r.total], ['done', 3, 3]);
});

test('a failing page is retried once, then Skip keeps the page numbers; Retry can succeed', async () => {
  let fails = 0;
  const h = harness({ page: (n) => (n === 2 && fails++ < 3 ? { ok: false, code: 'draw', text: 'cannot draw' } : { ok: true, blob: {}, w: 10, h: 10, text: '' }) });
  const p = h.run();
  await h.until(() => /Page 2 could not be imported/.test(h.lines()), 'the failed-page choice');
  assert.equal(h.calls.page.filter((n) => n === 2).length, 2, 'one automatic retry before asking');
  await h.press('retry');   // the 3rd try fails too: asked again after its own retry (4th succeeds, so no second ask)
  const r = await p;
  assert.equal(r.state, 'done'); assert.deepEqual(h.calls.add.map((a) => a.num), [1, 2, 3]);
  const s = harness({ page: (n) => (n === 2 ? { ok: false, text: 'bad page' } : { ok: true, blob: {}, w: 10, h: 10, text: '' }) });
  const ps = s.run(); await s.press('skip'); await s.press('ok'); const rs = await ps;
  assert.deepEqual([...rs.skipped], [2]); assert.equal(s.calls.add[1].skipped, true); assert.equal(s.calls.add[1].reason, 'bad page');
  assert.deepEqual(s.calls.add.map((a) => a.num), [1, 2, 3], 'page 3 is still page 3');
});

test('a failed upload stops nothing by itself, but a failed SAVE stops the import and says why', async () => {
  const h = harness({ addPage: (p) => (p.num === 2 ? { ok: false, text: 'storage full' } : { ok: true }) });
  const p = h.run();
  await h.until(() => /storage full/.test(h.lines()) && /Stopped: 1 of 3/.test(h.lines()), 'the stopped message with the reason');
  await h.press('open'); const r = await p;
  assert.deepEqual([r.state, r.done, r.open, r.text], ['stopped', 1, true, 'storage full']);
  assert.equal(h.calls.page.includes(3), false, 'page 3 was never drawn');
});

test('Stop on the progress line ends the import; the fail-closed deadline ends a stuck one', async () => {
  let release; const gate = new Promise((r) => { release = r; });
  const h = harness({ upload: async (f) => { if (/p002/.test(f.name)) await gate; return { ok: true, path: 'uploads/' + f.name }; } });
  const p = h.run();
  await h.until(() => /page 2 of 3/.test(h.lines()), 'page 2 in progress');
  await h.press('stop'); release(); await h.press('close');
  const r = await p;
  assert.equal(r.state, 'stopped'); assert.deepEqual(h.calls.add.map((a) => a.num), [1], 'nothing after Stop');
  const slow = harness({ limits: { backstop_ms_per_page: 20 }, upload: async (f) => { await new Promise((x) => setTimeout(x, 40)); return { ok: true, path: 'u/' + f.name }; } });
  const ps = slow.run();
  await slow.until(() => /took too long/.test(slow.lines()), 'the deadline message'); await slow.press(slow.calls.add.length ? 'close' : 'close');
  assert.equal((await ps).state, 'stopped');
});

test('the vendor marker sits in pdf-ui, ahead of PAPdf (the blocks exist before load() looks for them)', () => {
  const t = fs.readFileSync(path.join(WEB, 'pdf-ui.inline.html'), 'utf8');
  assert.ok(t.indexOf(PDF_VENDOR_MARKER) > 0 && t.indexOf(PDF_VENDOR_MARKER) < t.indexOf('<script id="pa-pdf-script">'));
  assert.ok(t.includes(PDF_LIMITS_TOKEN), 'the limits token is in the loader');
});

test('the progress sheet is built once: Stop stays ONE element while pages arrive (a slow tap still lands)', async () => {
  const gates = {}, open = (n) => { let r; gates[n] = new Promise((x) => { r = x; }); gates[n].release = r; };
  open(1); open(3);
  const h = harness({ upload: async (f) => { const n = Number(f.name.match(/p00(\d)/)[1]); if (gates[n]) await gates[n]; return { ok: true, path: 'uploads/' + f.name }; } });
  const p = h.run();
  await h.until(() => /page 1 of 3/.test(h.lines()), 'page 1 in progress');
  const stop1 = h.buttons().find((b) => b.dataset.papdf === 'stop');
  gates[1].release();
  await h.until(() => /page 3 of 3/.test(h.lines()), 'page 3 in progress');
  assert.equal(h.buttons().find((b) => b.dataset.papdf === 'stop'), stop1, 'the same Stop button on page 3 as on page 1');
  assert.equal(h.buttons().length, 1, 'one button, not one per page');
  stop1.onclick(); gates[3].release(); await h.press('close');
  const r = await p;
  assert.deepEqual([r.state, r.done], ['stopped', 2], 'the tap on the page-1 button stopped the import');
});

test('a page that ran out of time is not retried automatically (that would double the wait): the user is asked at once', async () => {
  const h = harness({ page: (n) => (n === 2 ? { ok: false, code: 'page-timeout', text: 'Page 2 took too long' } : { ok: true, blob: {}, w: 10, h: 10, text: '' }) });
  const p = h.run();
  await h.until(() => /Page 2 could not be imported/.test(h.lines()), 'the failed-page choice');
  assert.equal(h.calls.page.filter((n) => n === 2).length, 1, 'drawn once, then asked');
  await h.press('stop'); await h.press('close');
  assert.equal((await p).state, 'stopped');
});

// GPT review of v5.84.0: pdf.js REMOVES an image above maxImageSize (max_image_px) with only a console warning, so a
// full-page scan became a blank white JPEG counted as imported. The patched worker (lib/pdf-vendor.mjs PATCHES) calls
// PAPdf._dropped() at that site; page() must then fail the page with a reason, never return a blank picture as ok.
function pageHarness() {
  const win = { setTimeout, clearTimeout, Promise, Object, JSON, Math, String, Number, Error, Set };
  win.window = win; win.globalThis = win;
  win.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillRect() {} }), toBlob: (cb) => cb({ jpeg: true }) }) };
  vm.createContext(win);
  vm.runInContext(UI.split(PDF_LIMITS_TOKEN).join(JSON.stringify(PDF_LIMIT_DEFAULTS)), win);
  // A fake document whose page `big` holds an image the worker removes: the same call the patched worker makes.
  const doc = (big) => ({ getPage: async (num) => ({
    getViewport: ({ scale }) => ({ width: 612 * scale, height: 792 * scale }),
    render: () => { if (num === big) vm.runInContext('globalThis.PAPdf?._dropped?.()', win); return { promise: Promise.resolve(), cancel() {} }; },
    getTextContent: async () => ({ items: [{ str: 'scan of page ' + num }] }), cleanup() {} }) });
  return { win, doc };
}

test('a page whose image pdf.js removed (over max_image_px) fails with the reason; the next page is ok again', async () => {
  const { win, doc } = pageHarness(), d = doc(2);
  const ok1 = await win.PAPdf.page(d, 1);
  assert.equal(ok1.ok, true, 'a page with no removed image is drawn');
  const r = await win.PAPdf.page(d, 2);
  assert.deepEqual([r.ok, r.code], [false, 'image-too-big'], 'a blank picture is never counted as imported');
  assert.match(r.text, /Page 2 has a picture over the 50-megapixel limit/);
  assert.match(r.text, /^第 2 页/, '中文 first');
  assert.equal((await win.PAPdf.page(d, 3)).ok, true, 'the count starts again for each page');
});

test('a page with a picture over the limit is not retried automatically (the same file fails the same way)', async () => {
  const h = harness({ page: (n) => (n === 2 ? { ok: false, code: 'image-too-big', text: 'Page 2 has a picture over the limit' } : { ok: true, blob: {}, w: 10, h: 10, text: '' }) });
  const p = h.run();
  await h.until(() => /Page 2 could not be imported/.test(h.lines()) && /over the limit/.test(h.lines()), 'the failed-page choice with the reason');
  assert.equal(h.calls.page.filter((n) => n === 2).length, 1, 'drawn once, then asked');
  await h.press('skip'); await h.press('ok');
  const r = await p;
  assert.deepEqual([...r.skipped], [2]); assert.match(h.calls.add[1].reason, /over the limit/);
});
