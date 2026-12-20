// PDF 导入：出错不丢进度；停止后不再绘制 · PAPdf.importPdf keeps its progress when a step throws, and PAPdf.page draws
// nothing once Stop arrived before its render started (nightly review 2026-12-20). The shipped scripts run in a vm, as
// test/pdf-import.test.mjs does. TODO(R3): share one sheet harness with test/pdf-import.test.mjs (helpers-pdf-import.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDF_LIMIT_DEFAULTS, PDF_LIMITS_TOKEN } from '../lib/pdf-vendor.mjs';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const scriptOf = (f) => { const t = fs.readFileSync(path.join(WEB, f), 'utf8'); return t.slice(t.indexOf('<script id="'), t.lastIndexOf('</script>')).replace(/^<script[^>]*>/, ''); };
const UI = scriptOf('pdf-ui.inline.html'), IMPORT = scriptOf('pdf-import.inline.html');

function el(tag) {
  const e = { tag, children: [], dataset: {}, style: {}, textContent: '', className: '', parts: {}, getContext: () => ({ fillRect() {} }),
    setAttribute() {}, appendChild(c) { this.children.push(c); return c; }, replaceChildren(...c) { this.children = c; }, remove() { this.removed = true; },
    querySelector(s) { return this.parts[s] || null; } };
  Object.defineProperty(e, 'innerHTML', { set() { e.children = []; e.parts = { h3: el('h3'), '.papdf-file': el('div'), '.papdf-line': el('div'), '.papdf-bar>i': el('i'), '.papdf-btns': el('div') }; } });
  return e;
}
function loadUi() {
  const body = el('body');
  const win = { setTimeout, clearTimeout, AbortController, Promise, Date, JSON, Object, Math, String, Number, Array, Set, Error };
  win.window = win; win.document = { body, head: el('head'), createElement: el, getElementById: () => null };
  win.File = class { constructor(parts, name) { this.name = name; this.size = 1; } };
  vm.createContext(win);
  vm.runInContext(UI.split(PDF_LIMITS_TOKEN).join(JSON.stringify(PDF_LIMIT_DEFAULTS)), win);
  return { win, body };
}
const until = async (fn, what) => { for (let i = 0; i < 400; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 5)); } throw new Error('timed out: ' + what); };

// The import sheet over a fake PAPdf.open/page: `closed` counts the PDF document's close() calls.
function importer({ addPage, onStart }) {
  const { win, body } = loadUi(), seen = { closed: 0, add: [] };
  win.PAPhoto = { pick: () => Promise.resolve({ ok: true, files: [{ name: 'notes.pdf', size: 1000 }] }), upload: async (f) => ({ ok: true, path: 'uploads/' + f.name }) };
  win.PAPdf.open = async () => ({ ok: true, doc: {}, n: 3, close() { seen.closed++; }, missing: () => [] });
  win.PAPdf.page = async (doc, num) => ({ ok: true, blob: {}, w: 1600, h: 2070, text: 'text ' + num });
  vm.runInContext(IMPORT, win);
  const buttons = () => (body.children[0] ? body.children[0].parts['.papdf-btns'].children : []);
  const lines = () => (body.children[0] ? body.children[0].parts['.papdf-line'].children.map((d) => d.textContent).join('\n') : '');
  const press = async (id) => { await until(() => buttons().some((b) => b.dataset.papdf === id), 'button ' + id + ' (sheet: ' + lines() + ')'); buttons().find((b) => b.dataset.papdf === id).onclick(); };
  const run = () => win.PAPdf.importPdf({ ratio: 1056 / 816, onStart, addPage: async (p) => { seen.add.push(p.num); return addPage(p); } });
  return { run, press, lines, seen };
}

test('a throw while saving page 2: page 1 stays counted, the user sees the reason, the PDF document is closed', async () => {
  const h = importer({ addPage: (p) => { if (p.num === 2) throw new Error('disk went away'); return { ok: true }; } });
  const p = h.run();
  await until(() => /disk went away/.test(h.lines()), 'the Stopped sheet with the reason');
  assert.match(h.lines(), /Stopped: 1 of 3 pages imported/, 'the page already saved is reported');
  await h.press('open');                                        // done > 0: the sheet offers the notebook that holds page 1
  const r = await p;
  assert.deepEqual([r.state, r.done, r.total, r.text, r.open], ['stopped', 1, 3, 'disk went away', true]);
  assert.deepEqual(h.seen.add, [1, 2], 'nothing after the throw');
  assert.equal(h.seen.closed, 1, 'the PDF document was closed once');
});

test('a throw before the first page (onStart): still shown, nothing counted, the PDF document is closed', async () => {
  const h = importer({ addPage: () => ({ ok: true }), onStart: () => { throw new Error('no room'); } });
  const p = h.run();
  await until(() => /no room/.test(h.lines()), 'the Stopped sheet with the reason');
  await h.press('close');
  const r = await p;
  assert.deepEqual([r.state, r.done, r.total, r.text], ['stopped', 0, 3, 'no room']);
  assert.equal(h.seen.closed, 1);
});

// A fake pdf.js document: getPage answers when the test says; render() is the work that must not start after Stop.
function fakeDoc() {
  const seen = { getPage: 0, render: 0, cancelled: 0, cleaned: 0 }; let open;
  const pg = { getViewport: () => ({ width: 100, height: 100 }), cleanup() { seen.cleaned++; }, getTextContent: async () => ({ items: [] }),
    render() { seen.render++; return { promise: new Promise(() => {}), cancel() { seen.cancelled++; } }; } };
  return { seen, doc: { getPage() { seen.getPage++; return new Promise((r) => { open = () => r(pg); }); } }, openPage: () => open() };
}

test('Stop while the page is still opening: the page is never rendered', async () => {
  const { win } = loadUi(), f = fakeDoc(), ac = new AbortController();
  const p = win.PAPdf.page(f.doc, 1, { signal: ac.signal });
  await until(() => f.seen.getPage === 1, 'getPage called');
  ac.abort(); f.openPage();
  const r = await Promise.race([p, new Promise((res) => setTimeout(() => res({ hung: true }), 1500))]);   // 1.5 s: the fake render never ends, so an unfixed page() would hang here
  assert.equal(f.seen.render, 0, 'no render after Stop');
  assert.deepEqual([r.ok, r.code], [false, 'stopped']);
  assert.equal(f.seen.cleaned, 1, 'the opened page is still cleaned up');
});

test('Stop before page() is called: the page is not even opened', async () => {
  const { win } = loadUi(), f = fakeDoc(), ac = new AbortController();
  ac.abort();
  const r = await win.PAPdf.page(f.doc, 1, { signal: ac.signal });
  assert.deepEqual([r.ok, r.code, f.seen.getPage, f.seen.render], [false, 'stopped', 0, 0]);
});
