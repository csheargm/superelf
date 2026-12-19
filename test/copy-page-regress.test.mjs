// 冲突副本页的回归测试 · Review round 1 of the copy page (docs/adr/0065), each on the real merge code (psMerge,
// cpMergeRef, imMergePage) in memory (test/helpers-copy-page.mjs) or through the node's real commitPages on a throwaway
// folder. Each case is a reviewer's sequence and fails on the code before the fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { psSplit, psSkeletonText, psSha256, psRefMap, commitPages, readNoteJson, cpIsCopyId, cpCopyId, cpMergeRef, imHash, imMergePageCopy } from '../lib/page-store.mjs';
import { makeNode, page, typeOn, textOf, clone, openedBy, TITLE_HEAD } from './helpers-copy-page.mjs';

const start = () => ({ title: 'n', pages: [page('p0', '<div>BASE</div>', 'v0'), page('p1', '<div>NEXT</div>', 'w0')] });
// Two texts whose pick is known: `stays` has the larger hash, so it keeps the page and `goes` goes to the copy.
function pickPair(a, b) { let x = a; for (let k = 0; imHash(x) < imHash(b); k++) x = `${a.slice(0, -6)} ${k}</div>`; return { stays: x, goes: b }; }
const copiesOf = (pages) => pages.filter((p) => cpIsCopyId(p.id));
const titleCount = (p) => (p.pageHtml || '').split(TITLE_HEAD).length - 1;

// One device save through the real commit, as web/local-save.js sends it. → the base it holds next.
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pa-cpr-')), 'entry-n.json');
function save(file, doc, base) {
  const s = psSplit(doc), h = s.pages.map((p) => psSha256(p.text));
  commitPages(file, { skel: psSkeletonText(s, h), base, pages: Object.fromEntries(s.pages.map((p, i) => [h[i], p.text])) }, { copyText: true });
  return psRefMap(JSON.parse(psSkeletonText(s, h)));
}
// A device's open of the note on disk, as PANote shows it, with the node's skeleton as its base.
const readDisk = (file) => ({ doc: openedBy(clone(readNoteJson(file))), base: psRefMap(JSON.parse(fs.readFileSync(file, 'utf8'))) });

// BLOCKING 1 / B2: the device whose text went to the copy is not refreshed; another device deletes the copy; the stale
// device only draws ink on its page. The copy must not come back (it came back with the same id and text).
for (const disk of [false, true]) test(`a deleted copy stays deleted when the stale device only draws ink (${disk ? 'commitPages on disk' : 'in memory'})`, () => {
  const { stays, goes } = pickPair('<div>from A xxxxx</div>', '<div>from B</div>');
  const f = disk ? tmp() : null, node = disk ? null : makeNode(start());
  if (disk) save(f, start(), null);
  const push = (d) => { d.base = disk ? save(f, d.doc, d.base) : node.push(d.doc, d.base); };
  const read = () => (disk ? readDisk(f) : node.read()), pages = () => read().doc.pages;
  const A = read(), B = read();
  typeOn(A.doc.pages[0], stays, 'va'); typeOn(B.doc.pages[0], goes, 'vb');
  push(A); push(B);
  const cid = copiesOf(pages())[0].id;
  assert.equal(textOf(copiesOf(pages())[0]), goes, 'CONTROL: B\'s text went to the copy');
  Object.assign(A, read()); A.doc.pages = A.doc.pages.filter((p) => p.id !== cid); push(A);   // A deletes the copy
  assert.deepEqual(pages().map((p) => p.id), ['p0', 'p1']);
  for (let k = 0; k < 3; k++) { B.doc.pages[0].strokes.push({ id: 'ink' + k, p: [[0.1, 0.1, 0.5]] }); push(B); }   // B never re-reads
  const after = pages();
  assert.deepEqual(after.map((p) => p.id), ['p0', 'p1'], 'the deleted copy came back: ' + after.map((p) => p.id).join(' '));
  assert.equal(after[0].pageHtml, stays, 'the page keeps its text');
  assert.deepEqual(after[0].strokes.map((s) => s.id).sort(), ['ink0', 'ink1', 'ink2'], 'B\'s ink still joins the page');
  // CONTROL (R14): B typing NEW text after the delete is a new text and is kept, on a new copy.
  typeOn(B.doc.pages[0], '<div>B again</div>', 'vb2'); push(B);
  assert.ok(pages().map(textOf).includes('<div>B again</div>'), 'new typing after the delete is kept');
});

// B3: a save whose answer was lost is sent again with its old base after the copy was deleted and the page edited.
test('a retried save after the copy was deleted brings back neither the copy nor the deleted text', () => {
  const f = tmp(), b0 = save(f, start(), null);
  const { stays, goes } = pickPair('<div>B wins xxxxx</div>', '<div>A loses</div>');
  const A = clone(start()), B = clone(start());
  typeOn(B.pages[0], stays, 'hb'); typeOn(A.pages[0], goes, 'ha');
  save(f, B, b0); save(f, A, b0);   // A's answer is lost: A keeps b0 as its base
  assert.equal(copiesOf(readNoteJson(f).pages).length, 1, 'CONTROL: A\'s text went to a copy');
  const C = readDisk(f);
  C.doc.pages = C.doc.pages.filter((p) => !cpIsCopyId(p.id)); typeOn(C.doc.pages[0], '<div>D</div>', 'hd');
  save(f, C.doc, C.base);
  save(f, A, b0);   // the retry, byte for byte
  assert.deepEqual(readNoteJson(f).pages.map((p) => [p.id, p.pageHtml]), [['p0', '<div>D</div>'], ['p1', '<div>NEXT</div>']]);
});

// B1 (GPT): a copy id already held by that copy edited since must not swallow a new copy of the same text.
test('a copy id already held by an edited copy gives the new copy another id; nothing is dropped', () => {
  const node = makeNode(start());
  const { stays, goes } = pickPair('<div>X keeps xxxxx</div>', '<div>A</div>');
  const A = node.read(), B = node.read();
  typeOn(A.doc.pages[0], goes, 'a1'); typeOn(B.doc.pages[0], stays, 'b1');
  A.base = node.push(A.doc, A.base); B.base = node.push(B.doc, B.base);
  const E = node.read(), cid = cpCopyId('p0', goes);
  assert.equal(E.doc.pages[1].id, cid, 'CONTROL: the copy sits at the id of A\'s text');
  typeOn(E.doc.pages[1], TITLE_HEAD + '<div>C</div>', 'c1'); E.base = node.push(E.doc, E.base);   // the copy edited, same id
  const { stays: g } = pickPair('<div>G wins xxxxx</div>', goes);
  const G = node.read(), H = node.read();
  typeOn(G.doc.pages[0], g, 'g1'); typeOn(H.doc.pages[0], goes, 'a2');   // A's words typed again, a new version
  G.base = node.push(G.doc, G.base); H.base = node.push(H.doc, H.base);
  const texts = node.read().doc.pages.map(textOf);
  assert.ok(texts.includes(goes), 'the A saved with version a2 is on a page: ' + texts.join(' | '));
  assert.ok(texts.includes('<div>C</div>') && texts.includes(g), texts.join(' | '));
});

// The sender's own page on that id counts as taken too (it may hold other text the node has not seen).
test('a copy id the sender holds is taken: the new copy gets another id', () => {
  const cur = page('p0', '<div>Z wins zzzzz</div>', 'z1', ['v0']), mine = page('p0', '<div>Y</div>', 'y1', ['v0']);
  const lost = imMergePageCopy(cur, mine, { copyText: true }).lost, plain = cpCopyId('p0', lost.pageHtml);
  const disk = new Map(), io = { read: (h) => clone(disk.get(h)), store: (pg) => { const h = 'h' + disk.size; disk.set(h, clone(pg)); return h; }, opts: { copyText: true } };
  const ch = io.store(cur), mh = io.store(mine), ctx = (ids) => ({ id: 'p0', node: { p0: ch }, base: {}, mine: new Set(ids) });
  const free = cpMergeRef(ch, mh, ctx(['p0']), io), held = cpMergeRef(ch, mh, ctx(['p0', plain]), io);
  assert.deepEqual(Object.keys(free.set), [plain], 'CONTROL: a free id is the plain one');
  assert.equal(Object.keys(held.set).length, 1); assert.notEqual(Object.keys(held.set)[0], plain);
  assert.ok(cpIsCopyId(Object.keys(held.set)[0]));
});

// The same as B3 for a save the node routed to the copy: the stale device's typing went onto its copy, the answer was
// lost, the copy was deleted; the retry must not bring that typing back.
test('a retried save that went onto the copy does not come back after the copy is deleted', () => {
  const node = makeNode(start());
  const { stays, goes } = pickPair('<div>B wins xxxxx</div>', '<div>A loses</div>');
  const A = node.read(), B = node.read();
  typeOn(A.doc.pages[0], goes, 'a1'); typeOn(B.doc.pages[0], stays, 'b1');
  B.base = node.push(B.doc, B.base); A.base = node.push(A.doc, A.base);
  typeOn(A.doc.pages[0], '<div>G</div>', 'g1');
  const sent = clone(A.doc), oldBase = A.base; node.push(sent, oldBase);   // routed to A's copy; the answer is lost
  assert.equal(textOf(copiesOf(node.read().doc.pages)[0]), '<div>G</div>', 'CONTROL: the typing went onto the copy');
  const C = node.read(); C.doc.pages = C.doc.pages.filter((p) => !cpIsCopyId(p.id)); C.base = node.push(C.doc, C.base);
  node.push(clone(sent), oldBase);   // the retry
  assert.deepEqual(node.read().doc.pages.map((p) => p.id), ['p0', 'p1'], node.read().doc.pages.map(textOf).join(' | '));
});

// B4: a stored page whose text is not a string must not crash the merge, and a client may not send one.
test('a page text that is not a string: the merge treats it as no text; a client sending one is refused', () => {
  const cur = page('p0', ['B'], 'x1', ['v0']), mine = page('p0', '<div>Y</div>', 'y1', ['v0']);
  const r = imMergePageCopy(cur, mine, { copyText: true });
  assert.ok([r.page.pageHtml, r.lost && r.lost.pageHtml].includes('<div>Y</div>'), 'the real text is kept');
  const f = tmp(); save(f, start(), null);
  const bad = start(); bad.pages[0].pageHtml = ['B'];
  assert.throws(() => save(f, bad, null), (e) => e.code === 'bad_data');
});

// B5: a copy of a copy shows the title once.
test('a copy of a copy carries the title once', () => {
  const node = makeNode(start());
  const { stays, goes } = pickPair('<div>X keeps xxxxx</div>', '<div>A</div>');
  const A = node.read(), B = node.read();
  typeOn(A.doc.pages[0], goes, 'a1'); typeOn(B.doc.pages[0], stays, 'b1');
  A.base = node.push(A.doc, A.base); B.base = node.push(B.doc, B.base);
  const E = node.read(); typeOn(E.doc.pages[1], TITLE_HEAD + '<div>C</div>', 'c1'); E.base = node.push(E.doc, E.base);   // the copy edited as PANote shows it: title kept
  typeOn(A.doc.pages[0], '<div>G</div>', 'g1'); A.base = node.push(A.doc, A.base);   // A never re-read: its typing goes to its copy
  const pages = node.read().doc.pages, copies = copiesOf(pages);
  assert.ok(copies.length >= 2, 'CONTROL: a copy of the copy was made: ' + pages.map((p) => p.pageHtml).join(' | '));
  for (const p of copies) assert.equal(titleCount(p), 1, 'title once: ' + p.pageHtml);
  assert.ok(pages.map(textOf).includes('<div>C</div>') && pages.map(textOf).includes('<div>G</div>'));
});

// The home copy is found by the sender's base page. When the node has collected that page (lib/page-store.mjs
// collectPages), the typing is not routed: it becomes its own copy, nothing lost.
// Review r2 (GPT #5): routing no longer reads the sender's base page, so a collected base changes nothing: the stale
// device's typing on its own lost text is an edit of ITS copy (it had seen that text), never one more copy.
test('a base page the node no longer has: the stale typing still goes onto its own copy', () => {
  const node = makeNode(start());
  const { stays, goes } = pickPair('<div>B wins xxxxx</div>', '<div>A loses</div>');
  const A = node.read(), B = node.read();
  typeOn(A.doc.pages[0], goes, 'a1'); typeOn(B.doc.pages[0], stays, 'b1');
  B.base = node.push(B.doc, B.base); A.base = node.push(A.doc, A.base);
  typeOn(A.doc.pages[0], '<div>G</div>', 'g1');
  const real = node.forget(Object.values(A.base)[0].p0);   // the node collected A's base page
  A.base = node.push(A.doc, A.base);
  const pages = node.read().doc.pages, texts = pages.map(textOf);
  assert.ok(texts.includes('<div>G</div>') && texts.includes(stays), texts.join(' | '));
  assert.equal(copiesOf(pages).length, 1, texts.join(' | '));
  assert.ok(real, 'CONTROL: the base page was on the node');
});

// Of several copies on the device's line, its typing goes onto the one it is furthest along (its own lost text), not
// onto a later copy whose history only holds that version because the page took it in.
test('a stale device\'s typing goes onto its own copy, not a later copy that shares its history', () => {
  const node = makeNode(start());
  const { stays: x, goes: y } = pickPair('<div>X keeps xxxxx</div>', '<div>Y</div>');
  const A = node.read(), B = node.read();
  typeOn(A.doc.pages[0], x, 'va'); typeOn(B.doc.pages[0], y, 'vb');
  A.base = node.push(A.doc, A.base); B.base = node.push(B.doc, B.base);   // P1 holds Y
  const p1 = cpCopyId('p0', y);
  let w = '<div>W</div>'; for (let k = 0; !(cpCopyId('p0', w) < p1); k++) w = `<div>W ${k}</div>`;   // P2 sorts first
  const { stays: z } = pickPair('<div>Z keeps zzzzz</div>', w);
  const F = node.read(), H = node.read();
  typeOn(F.doc.pages[0], w, 'vw'); typeOn(H.doc.pages[0], z, 'vz');
  H.base = node.push(H.doc, H.base); F.base = node.push(F.doc, F.base);   // P2 holds W, its history holds vb
  const before = node.read().doc.pages.map((p) => p.id);
  assert.ok(before.includes(p1) && before.includes(cpCopyId('p0', w)), 'CONTROL: two copies: ' + before.join(' '));
  typeOn(B.doc.pages[0], '<div>Y2</div>', 'vb2'); B.base = node.push(B.doc, B.base);   // B never re-read
  const pages = node.read().doc.pages;
  assert.deepEqual(pages.map((p) => p.id), before, 'no new copy');
  assert.equal(textOf(pages.find((p) => p.id === p1)), '<div>Y2</div>', 'Y2 on top of Y, on B\'s own copy');
});
