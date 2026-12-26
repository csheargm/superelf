// Stroke merge（笔画合并）, docs/adr/0057: web/ink-merge.js (pure) and the node's merge on save (lib/page-store.mjs).
// Two writers on one page keep the union of their items; an erase (tombstone) always wins; pending adds join once.
// The "GPT rN" tests pin the data-loss cases found on the parked fix/held-ink-records branch (its commit messages):
// each is replayed against this design and must keep (or drop) exactly the ink the user meant.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { psSplit, psSkeletonText, psSha256, psRefMap, commitPages, assembledText, applyAdds, importLegacyHeldInk,
  imMergePage, imApplyAdds, imAssignIds, imTombstone, imNewId, imHash, LEGACY_HELD_DONE } from '../lib/page-store.mjs';

const r4 = (n) => Math.round(n * 1e4) / 1e4;
const st = (x, id) => ({ c: '#222', w: 0.002, p: [[r4(x), 0.1, 0.5], [r4(x + 0.01), 0.12, 0.5]], ...(id ? { id } : {}) });
const pg = (strokes, extra = {}) => ({ id: 'p0', created: 1, updated: 1, strokes, pageHtml: '', images: [], ...extra });
const ids = (p) => p.strokes.map((s) => s.id).sort();
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pa-im-'));
const hashes = (s) => s.pages.map((p) => psSha256(p.text));
const pagesOf = (s) => Object.fromEntries(s.pages.map((p) => [psSha256(p.text), p.text]));
const skelOf = (nb) => { const s = psSplit(nb); return { skel: psSkeletonText(s, hashes(s)), pages: pagesOf(s), map: psRefMap(JSON.parse(psSkeletonText(s, hashes(s)))) }; };
// A device: what it read (base) and its copy; save() commits its copy against that base, then reads back.
function device(file) {
  const d = { nb: null, base: null };
  d.read = () => { d.nb = JSON.parse(assembledText(file) || fs.readFileSync(file, 'utf8')); for (const p of d.nb.pages) imAssignIds(p); d.base = skelOf(JSON.parse(assembledText(file) || fs.readFileSync(file, 'utf8'))).map; return d; };
  d.save = () => { const k = skelOf(d.nb); commitPages(file, { skel: k.skel, base: d.base, pages: k.pages }); d.base = k.map; return d; };
  d.page = (i = 0) => d.nb.pages[i];
  return d;
}
const node = (file) => JSON.parse(assembledText(file) || fs.readFileSync(file, 'utf8'));
function start(strokes = [st(0.1, 'a')]) { const f = path.join(tmp(), 'entry-n.json'); fs.writeFileSync(f, JSON.stringify({ v: 2, pages: [pg(strokes)] })); return f; }

test('a stale ink save preserves newer page paper and never revives a reset', () => {
  const f = start(), A = device(f).read(), B = device(f).read();
  const paper = { template: 'grid', bgColor: '#eaf2fb' };
  Object.assign(A.page(), { paper, paperAt: 20, updated: 20 });
  A.save();
  B.page().updated = 30;
  B.page().strokes.push(st(0.2, 'b'));
  B.save();
  const C = device(f).read(), D = device(f).read();
  assert.deepEqual(C.page().paper, paper);
  assert.deepEqual(ids(C.page()), ['a', 'b']);
  delete C.page().paper;
  C.page().paperAt = 40;
  C.save();
  D.page().strokes.push(st(0.3, 'c'));
  D.save();
  const page = node(f).pages[0];
  assert.equal('paper' in page, false);
  assert.equal(page.paperAt, 40);
  assert.deepEqual(ids(page), ['a', 'b', 'c']);
});

test('concurrent paper changes converge by paper time, then value, independently of save order', () => {
  const a = pg([], { paperAt: 20, paper: { template: 'dot', bgColor: '#eaf2fb' } });
  const b = pg([], { paperAt: 21, paper: { template: 'plain', bgColor: '#fdfdfb' } });
  for (const [x, y] of [[a, b], [b, a]]) assert.deepEqual(imMergePage(x, y).paper, b.paper);
  a.paperAt = 21;
  assert.deepEqual(imMergePage(a, b).paper, imMergePage(b, a).paper);
  assert.equal('paperAt' in imMergePage(pg([]), pg([])), false);
});

test('union: two devices each add a stroke to one page; both are kept', () => {
  const f = start(), A = device(f).read(), B = device(f).read();
  A.page().strokes.push(st(0.2, 'b')); B.page().strokes.push(st(0.3, 'c'));
  A.save(); B.save();
  assert.deepEqual(ids(node(f).pages[0]), ['a', 'b', 'c']);
});

test('erase wins: one device erases while another adds; the erased stroke stays gone, the add stays', () => {
  const f = start(), A = device(f).read(), B = device(f).read();
  A.page().strokes = []; imTombstone(A.page(), 'a'); B.page().strokes.push(st(0.3, 'c'));
  B.save(); A.save();
  assert.deepEqual(ids(node(f).pages[0]), ['c']);
  const B2 = device(f).read(); B2.page().strokes.push(st(0.4, 'd')); B2.save();   // a later save from a copy that never saw a
  assert.deepEqual(ids(node(f).pages[0]), ['c', 'd']);
});

test('control: without a tombstone the stroke a device dropped comes back (the merge, not luck, does the erase)', () => {
  const f = start(), A = device(f).read(), B = device(f).read();
  A.page().strokes = []; B.page().strokes.push(st(0.3, 'c'));
  B.save(); A.save();
  assert.deepEqual(ids(node(f).pages[0]), ['a', 'c']);
});

test('lasso move = tombstone + new id: the moved stroke is once, at its new place, on both devices', () => {
  const f = start(), A = device(f).read(), B = device(f).read();
  const s = A.page().strokes[0]; imTombstone(A.page(), s.id); s.id = 'a2'; s.p[0][0] = 0.9;
  B.page().strokes.push(st(0.3, 'c'));
  A.save(); B.save();
  const p = node(f).pages[0];
  assert.deepEqual(ids(p), ['a2', 'c']); assert.equal(p.strokes.find((x) => x.id === 'a2').p[0][0], 0.9);
});

test('images merge by id like strokes; text: an edit on top of the other wins, two concurrent edits keep both', () => {
  const a = pg([], { images: [{ path: 'u/1', x: 0, y: 0, w: 1, h: 1, id: 'i1' }], pageHtml: '<div>one</div>', hv: 'v1', hh: ['0'] });
  const b = pg([], { images: [{ path: 'u/2', x: 0, y: 0, w: 1, h: 1, id: 'i2' }], pageHtml: '<div>one</div><div>two</div>', hv: 'v2', hh: ['0', 'v1'] });
  const m = imMergePage(a, b);
  assert.deepEqual(m.images.map((i) => i.id).sort(), ['i1', 'i2']);
  assert.equal(m.pageHtml, '<div>one</div><div>two</div>', 'b was written on top of a');
  const c = pg([], { pageHtml: '<div>one</div><div>three</div>', hv: 'v3', hh: ['0', 'v1'] });
  const both = imMergePage(b, c).pageHtml;
  assert.ok(both.includes('two') && both.includes('three') && both.split('one').length === 2, both);
});

test('legacy: an old note gets the same content ids on two devices; two identical strokes are two', () => {
  const dot = st(0.5), A = pg([{ ...dot }, { ...dot }, st(0.6)]), B = pg([{ ...dot }, { ...dot }, st(0.6)]);
  imAssignIds(A); imAssignIds(B);
  assert.deepEqual(ids(A), ids(B)); assert.equal(new Set(ids(A)).size, 3);
  const f = start([{ ...dot }, { ...dot }]), D = device(f).read(), E = device(f).read();
  D.page().strokes.push(st(0.7, 'x')); E.page().strokes.push(st(0.8, 'y'));
  D.save(); E.save();
  assert.equal(node(f).pages[0].strokes.length, 4, 'no stroke doubled or lost');
});

test('tombstones older than keepDays are dropped only when no copy holds the id', () => {
  const now = Date.now(), old = Math.floor(now / 864e5) - 500;
  const m = imMergePage(pg([], { del: { gone: old, kept: old } }), pg([st(0.1, 'kept')]), { keepDays: 400, now });
  assert.deepEqual(Object.keys(m.del || {}), ['kept'], 'gone is past keep and held by no copy; kept is still answered by a copy');
  const fresh = imMergePage(pg([], { del: { gone: Math.floor(now / 864e5) } }), pg([]), { keepDays: 400, now });
  assert.ok('gone' in fresh.del);
});

test('pending adds join once, in any order, after any erase; a page gone on the node is made again', () => {
  const f = start(), add = { p0: [st(0.2, 'h1')] };
  applyAdds(f, add); applyAdds(f, add);
  assert.deepEqual(ids(node(f).pages[0]), ['a', 'h1'], 'a retry or a second tab doubles nothing');
  const A = device(f).read(); A.page().strokes = A.page().strokes.filter((s) => s.id !== 'h1'); imTombstone(A.page(), 'h1'); A.save();
  assert.equal(applyAdds(f, add).added, 0, 'an erased held stroke never returns');
  applyAdds(f, { gone: [st(0.3, 'h2')] });
  const p = node(f).pages.find((x) => x.id === 'gone'); assert.deepEqual(ids(p), ['h2']);
  assert.throws(() => applyAdds(f, { p0: [{ p: [] }] }), /bad stroke/, 'a stroke with no id is refused');
  assert.throws(() => applyAdds(path.join(tmp(), 'none.json'), add), (e) => e.code === 'no_note');
});

// ── The parked branch's GPT findings (fix/held-ink-records, rounds 1-10), replayed ──────────────────────────────
test('GPT r1: a held stroke is never dropped because a local save answered (the node has it only by its add)', () => {
  const f = start(); applyAdds(f, { p0: [st(0.2, 'h')] });
  const A = device(f); A.nb = { v: 2, pages: [pg([st(0.1, 'a')])] }; A.base = null; A.save();   // a stale copy without h saves
  assert.ok(ids(node(f).pages[0]).includes('h'));
});
test('GPT r2: v5.63.7 held-ink.json is imported once, recorded, and a stroke already merged is not doubled', () => {
  const f = start([st(0.1), st(0.2)]), dir = path.dirname(f);
  fs.writeFileSync(path.join(dir, 'held-ink.json'), JSON.stringify({ v: 1, id: 'held-ink', pages: [{ id: 'n::p0::t1', strokes: [st(0.2), st(0.9)] }] }));
  const r = importLegacyHeldInk(dir);
  assert.equal(r.added, 1); assert.equal(node(f).pages[0].strokes.length, 3);
  assert.equal(fs.existsSync(path.join(dir, 'held-ink.json')), false); assert.ok(fs.existsSync(path.join(dir, LEGACY_HELD_DONE)));
  assert.equal(importLegacyHeldInk(dir), null, 'once');
});
test('GPT r3/r4: replay after erase does not resurrect; a stroke on a page the node lacks is kept on its own page', () => {
  const f = start(), A = device(f).read(); A.page().strokes.push(st(0.2, 'h')); A.save();
  A.page().strokes.pop(); imTombstone(A.page(), 'h'); A.save();
  applyAdds(f, { p0: [st(0.2, 'h')] });
  assert.deepEqual(ids(node(f).pages[0]), ['a']);
});
test('GPT r5/r6: two identical held taps are two strokes; a dot on an identical saved dot is kept', () => {
  const dot = st(0.5), f = start([{ ...dot }]);
  applyAdds(f, { p0: [{ ...dot, id: imNewId() }, { ...dot, id: imNewId() }] });
  assert.equal(node(f).pages[0].strokes.length, 3);
});
test('GPT r7/r9: a held stroke the user moved is kept once (at its new place), never put back beside it', () => {
  const f = start(); applyAdds(f, { p0: [st(0.2, 'h')] });
  const A = device(f).read(), s = A.page().strokes.find((x) => x.id === 'h'); imTombstone(A.page(), 'h'); s.id = 'h2'; s.p[0][0] = 0.8; A.save();
  applyAdds(f, { p0: [st(0.2, 'h')] });   // the held record sent again (a retry, another tab)
  assert.deepEqual(ids(node(f).pages[0]), ['a', 'h2']);
});
test('GPT r8/r10: a second device re-importing or re-sending old held ink cannot bring back an erase', () => {
  const f = start([st(0.1), st(0.2)]), dir = path.dirname(f);
  const A = device(f).read(), gone = A.page().strokes[1]; A.page().strokes.pop(); imTombstone(A.page(), gone.id); A.save();
  fs.writeFileSync(path.join(dir, 'held-ink.json'), JSON.stringify({ v: 1, pages: [{ id: 'n::p0::t2', strokes: [st(0.2)] }] }));
  importLegacyHeldInk(dir);
  assert.equal(node(f).pages[0].strokes.length, 1);
});
test('GPT r3 (two tabs, one page, older copy): the older tab\'s save keeps the newer tab\'s strokes', () => {
  const f = start(), old = device(f).read(), A = device(f).read();
  A.page().strokes.push(st(0.2, 'new')); A.save();
  old.page().strokes.push(st(0.3, 'mine')); old.save();
  assert.deepEqual(ids(node(f).pages[0]), ['a', 'mine', 'new']);
});
test('undo-by-id (pad rule): undoing my own stroke does not remove ink merged from elsewhere', () => {
  const p = pg([st(0.1, 'a'), st(0.2, 'mine'), st(0.3, 'theirs')]), snap = [st(0.1, 'a')], own = new Set(['mine']);
  // the pad's applySnap rule, restated: not in the snapshot + own → tombstoned; not own → kept
  const keep = p.strokes.filter((s) => snap.some((x) => x.id === s.id) || !own.has(s.id));
  for (const s of p.strokes) if (!keep.includes(s)) imTombstone(p, s.id);
  p.strokes = keep;
  assert.deepEqual(ids(p), ['a', 'theirs']); assert.ok('mine' in p.del);
  assert.equal(imApplyAdds(p, 'strokes', [st(0.2, 'mine')]), 0, 'and a late copy of it does not return');
});

// ── GPT review round 1 of this release ───────────────────────────────────────────────────────────────────────
test('r1: a page one device deleted while another edited it keeps the edits (the later delete does not drop them)', () => {
  const f = path.join(tmp(), 'entry-d.json');
  fs.writeFileSync(f, JSON.stringify({ v: 2, pages: [pg([st(0.1, 'a')]), { ...pg([st(0.2, 'b')]), id: 'p1' }] }));
  const A = device(f).read(), B = device(f).read();
  B.nb.pages[1].strokes.push(st(0.3, 'c')); B.save();
  A.nb.pages.splice(1, 1); A.save();
  assert.deepEqual(ids(node(f).pages.find((p) => p.id === 'p1')), ['b', 'c']);
  const C = device(f).read(); C.nb.pages.splice(1, 1); C.save();   // control: a delete with nothing new since its read goes
  assert.equal(node(f).pages.length, 1);
});
test('r1: an identical legacy dot added beside one that already has its content id stays a second dot', () => {
  const dot = st(0.5), p = pg([{ ...dot }]); imAssignIds(p);
  p.strokes.push({ ...dot }); imAssignIds(p);   // an old tab added the same dot, with no id
  assert.equal(new Set(ids(p)).size, 2);
  assert.equal(imMergePage(p, JSON.parse(JSON.stringify(p))).strokes.length, 2);
});
test('r1: an old tombstone is kept while a copy still holds the erased stroke', () => {
  const now = Date.now(), old = Math.floor(now / 864e5) - 500;
  const m = imMergePage(pg([], { del: { a: old } }), pg([st(0.1, 'a')]), { keepDays: 400, now });
  assert.ok('a' in m.del); assert.equal(m.strokes.length, 0);
});
test('r1: pending adds with a bad point are refused; a held stroke undone before its read is tombstoned by its add', () => {
  const f = start();
  assert.throws(() => applyAdds(f, { p0: [{ id: 'x', p: [[0.1, null]] }] }), /bad stroke/);
  applyAdds(f, { p0: [st(0.2, 'h')] }); applyAdds(f, { p0: [{ id: 'h', del: true }] }); applyAdds(f, { p0: [st(0.2, 'h')] });
  assert.deepEqual(ids(node(f).pages[0]), ['a']);
});
test('r1: the legacy import runs only in an app data folder and never through a link', async () => {
  const { importHeldBeside } = await import('../lib/page-store.mjs');
  const ws = tmp(), dir = path.join(ws, 'data', 'notes'); fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, 'entry-n.json'); fs.writeFileSync(f, JSON.stringify({ v: 2, pages: [pg([])] }));
  fs.writeFileSync(path.join(dir, 'held-ink.json'), JSON.stringify({ pages: [{ id: 'n::p0::t', strokes: [st(0.4)] }] }));
  assert.equal(importHeldBeside(f, {}), null, 'no data root: nothing');
  assert.equal(importHeldBeside(path.join(ws, 'x.json'), { dataRoot: path.join(ws, 'data') }), null, 'outside data/<slug>: nothing');
  assert.equal(importHeldBeside(f, { dataRoot: path.join(ws, 'data') }).added, 1);
});

// ── GPT review round 2 ──────────────────────────────────────────────────────────────────────────────────────
test('r2: a distinct paragraph that is a substring of the other text is kept', () => {
  const a = pg([], { pageHtml: '<div>application</div>', hv: 'z1', hh: ['0'] }), b = pg([], { pageHtml: '<div>cat</div>', hv: 'a1', hh: ['0'] });
  assert.ok(imMergePage(a, b).pageHtml.includes('<div>cat</div>'));
});
test('r2: the legacy import of more strokes than one request takes is done in parts', () => {
  const f = start([]), dir = path.dirname(f), many = Array.from({ length: 5003 }, (_, i) => st(i / 1e4));
  fs.writeFileSync(path.join(dir, 'held-ink.json'), JSON.stringify({ pages: [{ id: 'n::p0::t', strokes: many }] }));
  assert.equal(importLegacyHeldInk(dir).added, 5003);
});

// ── GPT review round 3 ──────────────────────────────────────────────────────────────────────────────────────
test('r3: text an older shell edited (no version) is kept beside a new edit, not taken as its ancestor', () => {
  const old = pg([], { pageHtml: '<div>BASE</div><div>OLD-SHELL</div>' });
  const neu = pg([], { pageHtml: '<div>BASE</div><div>NEW</div>', hv: 'n1', hh: ['0'] });
  const t = imMergePage(old, neu).pageHtml;
  assert.ok(t.includes('OLD-SHELL') && t.includes('NEW'), t);
});
test('r3: a tombstone then an add of the same id in one batch keeps it gone', () => {
  const p = pg([]); imApplyAdds(p, 'strokes', [{ id: 'q', del: true }, st(0.1, 'q')]);
  assert.equal(p.strokes.length, 0);
});
test('r4: clearing the text of an old page wins over a device that only drew on it; an old shell\'s text edit is kept', () => {
  const orig = '<div>BASE</div>', drew = pg([st(0.1, 'b')], { pageHtml: orig });
  const cleared = pg([], { pageHtml: '', hv: 'e1', hh: ['h' + imHash(orig)] });   // what imTextEdited(page, orig) leaves
  assert.equal(imMergePage(drew, cleared).pageHtml, '');
  assert.equal(imMergePage(cleared, drew).pageHtml, '', 'either order');
  const oldShell = pg([], { pageHtml: '<div>BASE</div><div>OLD</div>' });
  assert.ok(imMergePage(oldShell, cleared).pageHtml.includes('OLD'), 'an old shell\'s edit is not taken as the ancestor');
});
test('r5: the legacy import never writes its record through a link', async () => {
  const { importHeldBeside } = await import('../lib/page-store.mjs');
  const ws = tmp(), dir = path.join(ws, 'data', 'notes'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'entry-n.json'), JSON.stringify({ v: 2, pages: [pg([])] }));
  fs.writeFileSync(path.join(dir, 'held-ink.json'), JSON.stringify({ pages: [{ id: 'n::p0::t', strokes: [st(0.4)] }] }));
  const outside = path.join(ws, 'secret.txt'); fs.writeFileSync(outside, 'secret');
  fs.symlinkSync(outside, path.join(dir, 'held-ink.imported.json'));
  assert.equal(importHeldBeside(path.join(dir, 'entry-n.json'), { dataRoot: path.join(ws, 'data') }), null);
  assert.equal(fs.readFileSync(outside, 'utf8'), 'secret');
});

// ── Nightly review 2026-12-13 ────────────────────────────────────────────────────────────────────────────────────
test('nightly: two concurrent text edits merged in either order are ONE version, so a later delete stays deleted', () => {
  const a = pg([], { pageHtml: '<div>one</div><div>two</div>', hv: 'v2', hh: ['0', 'v1'] });
  const c = pg([], { pageHtml: '<div>one</div><div>three</div>', hv: 'v3', hh: ['0', 'v1'] });
  const m1 = imMergePage(a, c), m2 = imMergePage(c, a);
  assert.ok(m1.pageHtml.includes('two') && m1.pageHtml.includes('three'), 'CONTROL: the edits were concurrent, both kept');
  assert.deepEqual([m2.pageHtml, m2.hv, m2.hh], [m1.pageHtml, m1.hv, m1.hh], 'the same text, version and history in both orders');
  const edited = { ...m1, pageHtml: m1.pageHtml.replace('<div>two</div>', ''), hh: m1.hh.concat([m1.hv]), hv: imNewId() };   // device 1 deletes a paragraph
  for (const m of [imMergePage(m2, edited), imMergePage(edited, m2)]) assert.ok(!m.pageHtml.includes('two'), `the deleted paragraph stays deleted (${m.pageHtml})`);
});

test('nightly: concurrent text edits keep a list or a quote whole: no cut inside it, no part of it repeated', () => {
  const l1 = '<ul><li><p>one</p></li></ul>', l2 = '<ul><li><p>one</p></li><li><p>two</p></li></ul>', q = '<blockquote><p>q1</p><p>q2</p></blockquote>';
  const a = pg([], { pageHtml: `${l1}<div>A</div>${q}`, hv: 'v2', hh: ['v1'] }), b = pg([], { pageHtml: `${l2}<div>B</div>${q}`, hv: 'v3', hh: ['v1'] });
  for (const m of [imMergePage(a, b), imMergePage(b, a)]) {
    assert.equal(m.pageHtml, `${l2}<div>B</div>${q}${l1}<div>A</div>`, 'the leading copy, then the other copy\'s own whole blocks; the shared quote once');
    for (const tag of ['ul', 'li', 'p', 'div', 'blockquote']) assert.equal(m.pageHtml.split(`<${tag}>`).length, m.pageHtml.split(`</${tag}>`).length, `<${tag}> balanced`);
  }
  const flat = imMergePage(pg([], { pageHtml: 'lead<div>x</div><p>y<br></p>', hv: 'v2', hh: ['v1'] }), pg([], { pageHtml: 'lead<div>x</div><p>z<br></p>', hv: 'v3', hh: ['v1'] }));
  assert.equal(flat.pageHtml, 'lead<div>x</div><p>z<br></p><p>y<br></p>', 'CONTROL: flat paragraphs merge as before (a void tag opens no level)');
});

test('nightly: an erased item whose id is an inherited property name (constructor, __proto__) stays erased', () => {
  const names = ['constructor', '__proto__', 'toString', 'hasOwnProperty'];
  const kept = pg(names.map((id, i) => st(0.1 * (i + 1), id))), erased = pg([]);
  for (const id of names) imTombstone(erased, id);
  assert.deepEqual(Object.keys(erased.del).sort(), [...names].sort(), 'CONTROL: each erase wrote its own tombstone');
  for (const m of [imMergePage(kept, erased), imMergePage(erased, kept), imMergePage(JSON.parse(JSON.stringify(erased)), kept)]) {
    assert.deepEqual(ids(m), [], 'no erased stroke returns');
    assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(m)).del).sort(), [...names].sort(), 'every tombstone survives the merge and a save');
  }
  const f = start(names.map((id, i) => st(0.1 * (i + 1), id)));
  const A = device(f).read(); A.page().strokes = []; for (const id of names) imTombstone(A.page(), id); A.save();
  assert.equal(applyAdds(f, { p0: names.map((id, i) => st(0.1 * (i + 1), id)) }).added, 0, 'nor by a replayed add on the node');
});

test('nightly: pending adds with no ink to add never make a deleted page again', () => {
  const f = start();
  assert.equal(applyAdds(f, { p0: [st(0.2, 'h1')], gone: [], undone: [{ id: 'u1', del: true }] }).added, 1);
  assert.deepEqual(node(f).pages.map((p) => p.id), ['p0'], 'no blank page for an empty list or for undos alone');
  assert.equal(applyAdds(f, { gone: [{ id: 'u2', del: true }] }).added, 0);
  assert.equal(applyAdds(f, { gone: [st(0.3, 'h2'), st(0.4, 'h3'), { id: 'h3', del: true }] }).added, 1, 'CONTROL: real ink on a page the node lacks still makes it');
  assert.deepEqual(ids(node(f).pages.find((p) => p.id === 'gone')), ['h2']);
});

test('nightly (review): a merge met again with its own input stays itself; a long history never cuts the ancestor', () => {
  const a = pg([], { pageHtml: '<div>one</div><div>two</div>', hv: 't1', hh: ['v0'] }), b = pg([], { pageHtml: '<div>one</div>', hv: 'k0', hh: ['v0', 'u9'] });
  const M = imMergePage(b, a);
  assert.ok(M.hv > 'm' && M.hv < 't1', 'CONTROL: the input\'s version sorts above the merged one');
  for (const again of [imMergePage(M, a), imMergePage(a, M), imMergePage(M, M)]) assert.deepEqual([again.hv, again.pageHtml], [M.hv, M.pageHtml]);
  const x = Array.from({ length: 50 }, (_, i) => 'x' + String(i).padStart(2, '0')), e = Array.from({ length: 25 }, (_, i) => 'e' + String(i).padStart(2, '0'));
  const base = pg([], { pageHtml: '<div>base</div><div>gone</div>', hv: 'zz', hh: x });
  const dev = pg([], { pageHtml: '<div>base</div>', hv: 'a1', hh: x.slice(26).concat(['zz'], e) });   // 26 edits on top of base; its version sorts lower
  for (const m of [imMergePage(base, dev), imMergePage(dev, base)]) {
    assert.ok(m.hh.includes('zz'), 'the ancestor\'s version stays in the history');
    const late = imMergePage(m, { ...base, strokes: [st(0.1, 's')] });   // a second device still on base commits a stroke
    assert.equal(late.pageHtml, '<div>base</div>', 'the deleted paragraph stays deleted'); assert.deepEqual(ids(late), ['s']);
  }
});

// GPT review 2026-12-13 (round 2): the merge id is the two versions only. Were the text part of it, a copy merged by
// another release would carry another id for the same text, and a delete made on that copy would come back.
test('GPT review: one id for one pair of versions, so a delete made on another copy of the merge stays deleted', () => {
  const a = pg([], { pageHtml: '<div>one</div><div>two</div>', hv: 'k1', hh: ['v0'] });
  const b = pg([], { pageHtml: '<div>one</div><div>three</div>', hv: 't1', hh: ['v0'] });
  const M = imMergePage(a, b);
  assert.equal(M.hv, 'm' + imHash('k1|t1'), 'the id every copy of this merge gets');
  assert.equal(imMergePage(b, a).hv, M.hv);
  const edited = pg([], { pageHtml: '<div>one</div><div>three</div>', hv: 'e9', hh: ['v0', 'k1', 't1', 'm' + imHash('k1|t1')] });   // another copy: "two" deleted
  for (const met of [imMergePage(M, edited), imMergePage(edited, M)]) assert.equal(met.pageHtml, edited.pageHtml, 'the deleted paragraph does not come back');
  assert.ok(M.pageHtml.includes('<div>two</div>'), 'CONTROL: the merge itself held the paragraph');
});

// Nightly review 2026-12-14: the merge id has had three formulas. A merge of versions x and y made BEFORE an update
// (id mOLD) and the same merge made after it (id 'm'+hash(x|y)) are one text under two ids. An edit made on top of the
// first (the user deleted a paragraph) read as concurrent with the second, and the paragraph came back.
test('an edit on a merge made before the update is on top of the same merge made after it: a deleted paragraph stays deleted', () => {
  const A = '<div>A</div>', B = '<div>B</div>', C = '<div>C</div>';
  const x = pg([], { pageHtml: A + B, hv: 'x1' }), y = pg([], { pageHtml: A + C, hv: 'y1' });
  const after = imMergePage(x, y);                                   // the node, updated, merges x and y itself
  assert.match(after.hv, /^m/); assert.ok(after.pageHtml.includes(B) && after.pageHtml.includes(C), 'CONTROL: the new merge holds both paragraphs');
  const edit = pg([], { pageHtml: A + C, hv: 'e1', hh: ['x1', 'y1', 'mOLD'] });   // the device: merged before the update, then deleted B
  for (const [cur, mine] of [[after, edit], [edit, after]]) {
    const m = imMergePage(cur, mine);
    assert.equal(m.pageHtml, A + C, 'B stays deleted, whichever copy is the stored one');
    assert.equal(m.hv, 'e1'); assert.ok(m.hh.includes(after.hv), 'and the new merge id is now history, so the next merge sees it at once');
  }
  // CONTROL (R14): an edit that descends from only ONE of the two versions is concurrent with their merge, as before.
  const side = pg([], { pageHtml: A, hv: 'e2', hh: ['x1'] });
  assert.ok(imMergePage(after, side).pageHtml.includes(C), 'a truly concurrent edit still merges');
});

// Nightly review 2026-12-15: the check above knew only today's formula, 'm'+hash(lo|hi). The id has also been
// 'm'+hash(ha|hb) in ARGUMENT order (to 2026-12-12) and 'm'+hash(lo|hi|<merged text>) (one release, 2026-12-13). A copy
// still carrying one of those (the node, never re-merged since), met by an edit made on the same merge under today's id,
// read as concurrent, and the paragraph the user deleted came back.
test('a stored merge under an OLDER id formula is still the merge an edit was made on: a deleted paragraph stays deleted', () => {
  const A = '<div>A</div>', B = '<div>B</div>', C = '<div>C</div>';
  const now = imMergePage(pg([], { pageHtml: A + B, hv: 'x1' }), pg([], { pageHtml: A + C, hv: 'y1' }));   // today's merge of x1 and y1
  const edit = pg([], { pageHtml: A + C, hv: 'e1', hh: ['x1', 'y1', now.hv] });                             // made on it: B deleted
  const OLD = { 'argument order, larger first': 'm' + imHash('y1|x1'), 'with the merged text': 'm' + imHash('x1|y1|' + now.pageHtml) };
  for (const [what, hv] of Object.entries(OLD)) {
    assert.notEqual(hv, now.hv, `CONTROL: ${what} is another id than today's`);
    const stored = pg([], { pageHtml: now.pageHtml, hv, hh: ['x1', 'y1'] });
    for (const [cur, mine] of [[stored, edit], [edit, stored]]) {
      const m = imMergePage(cur, mine);
      assert.equal(m.pageHtml, A + C, `${what}: B stays deleted, whichever copy is the stored one`);
      assert.equal(m.hv, 'e1'); assert.ok(m.hh.includes(hv), `${what}: the old id is now history`);
    }
  }
  // CONTROL (R14): an id that is no merge of two versions the edit descends from stays concurrent, and so does a
  // with-the-text id over ANOTHER text (it names that text, not the one the edit was made on).
  for (const hv of ['m' + imHash('x1|zz'), 'm' + imHash('x1|y1|' + A)]) {
    const other = pg([], { pageHtml: A + B, hv, hh: ['x1'] });
    assert.ok(imMergePage(other, edit).pageHtml.includes(B), 'a truly concurrent copy still merges');
  }
});

// Reviewer 2026-12-15: two copies of ONE version with different text merge under the id of v|v (x equals y); that
// pair must be tried too, under today's formula and the with-the-text one, whichever copy carries which.
test('a merge of two copies of one version is recognised under both id formulas: a deleted paragraph stays deleted', () => {
  const A = '<div>A</div>', B = '<div>B</div>', C = '<div>C</div>';
  const now = imMergePage(pg([], { pageHtml: A + B, hv: 'v1' }), pg([], { pageHtml: A + C, hv: 'v1' }));
  assert.equal(now.hv, 'm' + imHash('v1|v1'), 'CONTROL: the id of a same-version merge');
  const withText = 'm' + imHash('v1|v1|' + now.pageHtml);
  for (const [storedHv, editOn] of [[now.hv, withText], [withText, now.hv]]) {
    const stored = pg([], { pageHtml: now.pageHtml, hv: storedHv, hh: ['v1'] });
    const edit = pg([], { pageHtml: A + C, hv: 'e1', hh: ['v1', editOn] });
    for (const [cur, mine] of [[stored, edit], [edit, stored]]) assert.equal(imMergePage(cur, mine).pageHtml, A + C, 'B stays deleted');
  }
});
