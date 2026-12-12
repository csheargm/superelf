// Page store（分页存储）, docs/adr/0056: web/page-store.js (pure, evaluated by lib/page-store.mjs) and
// the node's disk half. Packing is lossless, old pages read unchanged, a merge keeps both writers'
// pages, and the disk commit is atomic with an old whole note still opening.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { psSplit, psSkeletonText, psAssemble, psMerge, psRefMap, psSha256, packStroke, unpackStroke,
  commitPages, assembledText, pageDirFor, collectPages, afterWholeSave, PAGE_GC_GRACE_MS } from '../lib/page-store.mjs';

const r4 = (n) => Math.round(n * 1e4) / 1e4, r2 = (n) => Math.round(n * 100) / 100;
const stroke = (seed, n = 200) => ({ c: '#222', w: 0.0021, p: Array.from({ length: n }, (_, i) => [r4(0.1 + Math.sin(seed + i / 7) * 0.3), r4(0.2 + i / 1000), r2(0.4 + (i % 9) / 20)]) });
const page = (id, strokes = 3) => ({ id, created: 1, updated: 2, strokes: Array.from({ length: strokes }, (_, i) => stroke(i + id.length)), pageHtml: '<p>hi</p>', images: [] });
export const notebook = (pages = 4, strokes = 3) => ({ v: 2, title: '日记', pages: Array.from({ length: pages }, (_, i) => page('p' + i, strokes)) });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pa-ps-'));
const hashes = (s) => s.pages.map((p) => psSha256(p.text));
const pagesOf = (s) => Object.fromEntries(s.pages.map((p) => [psSha256(p.text), p.text]));

test('stroke packing is lossless, over 2x smaller, and an old (plain) stroke reads unchanged', () => {
  const s = stroke(1);
  const k = packStroke(s);
  assert.equal(typeof k.k, 'string'); assert.equal(k.p, undefined);
  assert.equal(JSON.stringify(unpackStroke(k)), JSON.stringify(s), 'byte-equal round trip');
  assert.ok(JSON.stringify(k).length * 2 < JSON.stringify(s).length, `packed ${JSON.stringify(k).length} vs ${JSON.stringify(s).length}`);
  const odd = { c: '#000', p: [[0.123456789, 0.5, 0.5]] };
  assert.equal(packStroke(odd), odd, 'a value packing would change is left as it was');
  assert.equal(unpackStroke(s), s, 'the old format passes through');
});

test('the pure SHA-256 equals Node crypto (ASCII, 中文, block edges)', () => {
  for (const t of ['', 'abc', '笔记 · note', 'x'.repeat(55), 'x'.repeat(56), 'y'.repeat(64), 'z'.repeat(1000)]) {
    assert.equal(psSha256(t), createHash('sha256').update(t, 'utf8').digest('hex'), JSON.stringify(t.slice(0, 8)));
  }
});

test('split then assemble gives the app its exact text back, nested notebooks included', () => {
  const doc = { notes: { v1: 'text' }, draws: { v1: notebook(2), v3: notebook(1) } };
  const s = psSplit(doc);
  assert.equal(s.pages.length, 3);
  const skel = JSON.parse(psSkeletonText(s, hashes(s)));
  const byHash = pagesOf(s);
  assert.equal(JSON.stringify(psAssemble(skel, (h) => byHash[h])), JSON.stringify(doc));
  assert.equal(psSplit({ v: 1, entries: [] }).split, false, 'a document with no pages stays whole');
});

test('merge: two writers on different pages both keep their page; a delete by the sender holds', () => {
  const base = notebook(3), sb = psSplit(base), baseSkel = JSON.parse(psSkeletonText(sb, hashes(sb))), baseMap = psRefMap(baseSkel);
  const a = structuredClone(base); a.pages[0].pageHtml = 'A';
  const b = structuredClone(base); b.pages[2].pageHtml = 'B'; b.pages.splice(1, 1);
  const sa = psSplit(a), sbb = psSplit(b);
  const afterA = psMerge(baseSkel, JSON.parse(psSkeletonText(sa, hashes(sa))), baseMap);
  const afterB = psMerge(afterA, JSON.parse(psSkeletonText(sbb, hashes(sbb))), baseMap);
  const all = { ...pagesOf(sb), ...pagesOf(sa), ...pagesOf(sbb) };
  const out = psAssemble(afterB, (h) => all[h]);
  assert.deepEqual(out.pages.map((p) => [p.id, p.pageHtml]), [['p0', 'A'], ['p2', 'B']]);
});

test('disk: an old whole note opens, migrates on its first commit, reads back exact; a tombstone takes its pages', () => {
  const dir = tmp(), f = path.join(dir, 'entry-1.json');
  const old = notebook(3); fs.writeFileSync(f, JSON.stringify(old));
  assert.equal(assembledText(f), null, 'an old whole note is served as stored');
  const edited = structuredClone(old); edited.pages[1].pageHtml = 'new';
  const s = psSplit(edited);
  const miss = (() => { try { commitPages(f, { skel: psSkeletonText(s, hashes(s)), base: null, pages: {} }); } catch (e) { return e; } })();
  assert.equal(miss.code, 'missing_pages', 'a ref with no page on disk is refused, by name');
  const read = psSplit(old), base = psRefMap(JSON.parse(psSkeletonText(read, hashes(read))));   // the sender read the old note (its base)
  commitPages(f, { skel: psSkeletonText(s, hashes(s)), base, pages: pagesOf(s) });
  assert.equal(assembledText(f), JSON.stringify(edited));
  assert.ok(fs.statSync(f).size < 1000, 'the skeleton is small');
  assert.equal(JSON.parse(fs.readFileSync(f + '.bak', 'utf8')).pages.length, 3, 'the old whole note is the .bak');
  assert.throws(() => commitPages(f, { skel: psSkeletonText(s, hashes(s)), base: null, pages: { [hashes(s)[0]]: '{"forged":1}' } }), /does not match/);
  afterWholeSave(f, '{"deleted":true}');
  assert.equal(fs.existsSync(pageDirFor(f)), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('disk: the collector keeps named and fresh pages, removes old unnamed ones', () => {
  const dir = tmp(), f = path.join(dir, 'n.json'), nb = notebook(2), s = psSplit(nb);
  commitPages(f, { skel: psSkeletonText(s, hashes(s)), base: null, pages: pagesOf(s) });
  const stray = path.join(pageDirFor(f), 'a'.repeat(64) + '.json'); fs.writeFileSync(stray, '{}');
  assert.equal(collectPages(f).removed, 0, 'a fresh stray (an upload before its commit) is kept');
  assert.equal(collectPages(f, { now: Date.now() + PAGE_GC_GRACE_MS + 1000 }).removed, 1);
  assert.equal(assembledText(f), JSON.stringify(nb));
  fs.rmSync(dir, { recursive: true, force: true });
});
