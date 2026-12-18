// 冲突副本页 · The copy page (docs/adr/0065) through the node's real commit (lib/page-store.mjs commitPages, on a
// throwaway folder): typed text changed on two devices keeps one on the page and the other on a page right after it;
// the same conflict sent again makes nothing new; a deleted copy stays deleted; a device that keeps typing on the
// text that went to the copy fills THAT copy, never a new one; ink still merges; the switch off is ADR 0057's join.
// Each case names its CONTROL (R14).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { psSplit, psSkeletonText, psSha256, psRefMap, commitPages, readNoteJson, cpCopyId, cpIsCopyId } from '../lib/page-store.mjs';
import { OFF_CONFLICT_TITLE } from '../lib/offline-merge.mjs';
import { offlineSettings, OFFLINE_DEFAULTS } from '../lib/offline.mjs';
import { makeNode, page, typeOn, textOf, clone, asPanote, PANOTE_PAGE_KEYS } from './helpers-copy-page.mjs';

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pa-cp-')), 'entry-n.json');
// One device save, as web/local-save.js sends it: its pages, its skeleton and its base. → the base it holds next.
function save(file, doc, base, copyText = true) {
  const s = psSplit(doc), h = s.pages.map((p) => psSha256(p.text));
  commitPages(file, { skel: psSkeletonText(s, h), base, pages: Object.fromEntries(s.pages.map((p, i) => [h[i], p.text])) }, { copyText });
  return psRefMap(JSON.parse(psSkeletonText(s, h)));
}
const start = () => ({ title: 'n', pages: [page('p0', '<div>BASE</div>', 'v0'), page('p1', '<div>NEXT</div>', 'w0')] });
// Two devices read the note, each types on page p0, both save: A first.
function conflict(file, copyText = true) {
  const b0 = save(file, start(), null, copyText);
  const A = clone(start()), B = clone(start());
  typeOn(A.pages[0], '<div>FROM-A</div>', 'ha'); typeOn(B.pages[0], '<div>FROM-B</div>', 'hb');
  B.pages[0].strokes.push({ id: 'sB', p: [[0.1, 0.1, 0.5]] }); A.pages[0].strokes.push({ id: 'sA', p: [[0.2, 0.2, 0.5]] });
  const bA = save(file, A, b0, copyText), bB = save(file, B, b0, copyText);
  return { A, B, bA, bB };
}

test('two devices type on one page: one text stays, the other is a copy page right after it, titled; ink joins the page', () => {
  const f = tmp(); conflict(f);
  const pages = readNoteJson(f).pages;
  assert.deepEqual(pages.map((p) => p.id.slice(0, 2)), ['p0', 'cc', 'p1'], 'the copy is right after its page');
  const kept = pages[0].pageHtml, copy = pages[1];
  assert.ok([kept, textOf(copy)].sort().join() === '<div>FROM-A</div>,<div>FROM-B</div>', 'both texts, one each: ' + kept + ' / ' + copy.pageHtml);
  assert.ok(copy.pageHtml.startsWith(`<div><b>${OFF_CONFLICT_TITLE}</b></div>`), 'titled with the ONE conflict title');
  assert.equal(OFF_CONFLICT_TITLE, '冲突副本 · Conflict copy');
  assert.equal(copy.id, cpCopyId('p0', textOf(copy)), 'the id comes from the page id and the text');
  assert.ok(cpIsCopyId(copy.id) && !cpIsCopyId('p0'));
  assert.deepEqual(pages[0].strokes.map((s) => s.id).sort(), ['sA', 'sB'], 'ink from both stays on the page');
  assert.deepEqual(copy.strokes, [], 'the copy carries text only');
  // CONTROL (R14): the switch off joins both texts on the page (ADR 0057), no copy page.
  const g = tmp(); conflict(g, false);
  const off = readNoteJson(g).pages;
  assert.deepEqual(off.map((p) => p.id), ['p0', 'p1']);
  assert.ok(off[0].pageHtml.includes('FROM-A') && off[0].pageHtml.includes('FROM-B'), 'joined on one page when off');
});

test('either order of arrival keeps the same text on the page and makes the same copy id', () => {
  const run = (aFirst) => { const f = tmp(), b0 = save(f, start(), null); const A = clone(start()), B = clone(start());
    typeOn(A.pages[0], '<div>FROM-A</div>', 'ha'); typeOn(B.pages[0], '<div>FROM-B</div>', 'hb');
    for (const d of aFirst ? [A, B] : [B, A]) save(f, d, b0);
    return readNoteJson(f).pages.map((p) => [p.id, p.pageHtml]); };
  assert.deepEqual(run(true), run(false));
});

test('the same save sent again, or by a third device with the same text, makes no second copy', () => {
  const f = tmp(); const { B, bB } = conflict(f);
  const once = JSON.stringify(readNoteJson(f));
  save(f, B, bB); assert.equal(JSON.stringify(readNoteJson(f)), once, 'a repeat changes nothing');
  const C = clone(start()); typeOn(C.pages[0], '<div>FROM-A</div>', 'hc');   // a third device typed A's words, its own version
  save(f, C, null);
  assert.equal(readNoteJson(f).pages.filter((p) => cpIsCopyId(p.id)).length, 1, 'identical text never makes a second copy');
});

test('a deleted copy page stays deleted after the other device syncs again (the ordinary page delete)', () => {
  const node = makeNode(start());
  const A = node.read(), B = node.read();
  typeOn(A.doc.pages[0], '<div>FROM-A</div>', 'ha'); A.base = node.push(A.doc, A.base);
  typeOn(B.doc.pages[0], '<div>FROM-B</div>', 'hb'); B.base = node.push(B.doc, B.base);
  Object.assign(A, node.read()); Object.assign(B, node.read());
  assert.equal(A.doc.pages.length, 3);
  A.doc.pages = A.doc.pages.filter((p) => !cpIsCopyId(p.id)); A.base = node.push(A.doc, A.base);   // A deletes the copy
  B.doc.pages[2].strokes.push({ id: 'late', p: [[0.3, 0.3, 0.5]] }); B.base = node.push(B.doc, B.base);   // B saves again (another page)
  const after = node.read().doc.pages;
  assert.deepEqual(after.map((p) => p.id), ['p0', 'p1'], 'the copy does not come back');
  // CONTROL (R14): before the delete, B's save keeps the copy (it is a page like any other).
  const n2 = makeNode(start()), X = n2.read(), Y = n2.read();
  typeOn(X.doc.pages[0], '<div>FROM-A</div>', 'ha'); X.base = n2.push(X.doc, X.base);
  typeOn(Y.doc.pages[0], '<div>FROM-B</div>', 'hb'); Y.base = n2.push(Y.doc, Y.base);
  assert.equal(n2.read().doc.pages.length, 3);
});

test('a device that keeps typing on the text that went to the copy fills THAT copy, never a new one', () => {
  const node = makeNode(start());
  const A = node.read(), B = node.read();
  typeOn(B.doc.pages[0], '<div>FROM-B</div>', 'hb'); B.base = node.push(B.doc, B.base);
  typeOn(A.doc.pages[0], '<div>FROM-A</div>', 'ha'); A.base = node.push(A.doc, A.base);
  const first = node.read().doc.pages, stays = first[0].pageHtml, lostSide = stays.includes('FROM-A') ? B : A;
  for (let k = 1; k <= 20; k++) { typeOn(lostSide.doc.pages[0], `<div>MORE-${k}</div>`, 'm' + k); lostSide.base = node.push(lostSide.doc, lostSide.base); }   // never reads
  const pages = node.read().doc.pages;
  assert.equal(pages.filter((p) => cpIsCopyId(p.id)).length, 1, 'one copy, however long the device types: ' + pages.map((p) => p.pageHtml).join(' | '));
  assert.equal(pages[0].pageHtml, stays, 'the page keeps its text');
  assert.equal(textOf(pages[1]), '<div>MORE-20</div>', 'the copy shows the latest of that device');
  // CONTROL (R14): with no routing (each stale save a fresh conflict) every save would add one: the copy id is the
  // text's, and the 20 texts differ.
  assert.equal(new Set(Array.from({ length: 20 }, (_, k) => cpCopyId('p0', `<div>MORE-${k + 1}</div>`))).size, 20);
});

test('the copy page edited on two devices makes a copy of the copy, once', () => {
  const node = makeNode(start());
  const A = node.read(), B = node.read();
  typeOn(A.doc.pages[0], '<div>FROM-A</div>', 'ha'); A.base = node.push(A.doc, A.base);
  typeOn(B.doc.pages[0], '<div>FROM-B</div>', 'hb'); B.base = node.push(B.doc, B.base);
  Object.assign(A, node.read()); Object.assign(B, node.read());
  typeOn(A.doc.pages[1], '<div>COPY-A</div>', 'ca'); typeOn(B.doc.pages[1], '<div>COPY-B</div>', 'cb');
  A.base = node.push(A.doc, A.base); B.base = node.push(B.doc, B.base); B.base = node.push(B.doc, B.base);
  const pages = node.read().doc.pages, texts = pages.map(textOf);
  assert.ok(texts.includes('<div>COPY-A</div>') && texts.includes('<div>COPY-B</div>'), texts.join(' | '));
  assert.equal(pages.length, 4, 'page, copy, copy of the copy, next page');
  assert.ok(cpIsCopyId(pages[2].id) && pages[2].id !== pages[1].id, 'the copy of the copy follows the copy');
});

test('three and four devices typing on one page from one version: every text kept, one per page', () => {
  for (const n of [3, 4]) {
    const node = makeNode(start()), devs = Array.from({ length: n }, () => node.read());
    devs.forEach((d, i) => typeOn(d.doc.pages[0], `<div>D${i}</div>`, 'x' + i));
    for (const d of devs) d.base = node.push(d.doc, d.base);
    const texts = node.read().doc.pages.map(textOf);
    for (let i = 0; i < n; i++) assert.equal(texts.filter((t) => t === `<div>D${i}</div>`).length, 1, `D${i} once of ${n}: ${texts.join(' | ')}`);
  }
});

// The GPT 3-device sequence of the old design (feat/cache-step6 rv8): A@a, B@z, then a third device's A@t (the same words,
// its own version). Here: every text kept, A once, and all three devices read the same notebook.
test('regression: the old design\'s GPT 3-device sequence keeps A and B, A once', () => {
  const node = makeNode(start()), d = [node.read(), node.read(), node.read()];
  typeOn(d[0].doc.pages[0], '<div>A</div>', 'a'); typeOn(d[1].doc.pages[0], '<div>B</div>', 'z'); typeOn(d[2].doc.pages[0], '<div>A</div>', 't');
  for (const x of [d[0], d[1], d[2], d[0], d[1]]) x.base = node.push(x.doc, x.base);
  const texts = node.read().doc.pages.map(textOf);
  assert.equal(texts.filter((t) => t === '<div>A</div>').length, 1); assert.equal(texts.filter((t) => t === '<div>B</div>').length, 1);
});

test('the switch offline.text_copy is a boolean, ON by default, read per save', () => {
  assert.equal(OFFLINE_DEFAULTS.text_copy, true);
  assert.equal(offlineSettings({}).text_copy, true);
  assert.equal(offlineSettings({ text_copy: false }).text_copy, false);
  assert.throws(() => offlineSettings({ text_copy: 'yes' }), /text_copy must be true or false/);
});

// The copy page must come back byte for byte from a device that only opened the note, or the ordinary page delete does
// not hold (psMerge reads "changed here" and keeps it). PANote keeps a fixed set of fields in a fixed order.
test('a copy page is in exactly the shape PANote keeps, so a device that opens it sends it back unchanged', () => {
  const ui = fs.readFileSync(new URL('../web/note-ui.inline.html', import.meta.url), 'utf8');
  const map = ui.slice(ui.indexOf('const pages=o.pages.filter('), ui.indexOf('for(const pg of pages) imAssignIds(pg);'));
  const meta = ui.slice(ui.indexOf('const inkMeta=p=>({'), ui.indexOf('function sanitize(o){'));
  const keys = [...map.matchAll(/\b(id|created|updated|strokes|pageHtml|images|bm):/g)].map((m) => m[1]).concat([...meta.matchAll(/\{(del|hv|hh):/g)].map((m) => m[1]));
  assert.deepEqual([...new Set(keys)], PANOTE_PAGE_KEYS, 'the model of PANote\'s page fields matches note-ui');
  const f = tmp(); conflict(f);
  const copy = readNoteJson(f).pages[1];
  assert.equal(JSON.stringify(asPanote(copy)), JSON.stringify(copy), 'no field PANote drops, in PANote\'s order');
  // CONTROL (R14): a field PANote drops changes the bytes (what made a deleted copy come back in the e2e).
  assert.notEqual(JSON.stringify(asPanote({ ...copy, cv: ['x'] })), JSON.stringify({ ...copy, cv: ['x'] }));
});
