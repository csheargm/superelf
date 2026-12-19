// 冲突副本页的回归测试（第二轮）· Review round 2 of the copy page (docs/adr/0065), each on the real merge code (psMerge,
// cpMergeRef, imMergePage) in memory (test/helpers-copy-page.mjs) or through the node's real commitPages on a throwaway
// folder. Each case is a reviewer's sequence (or a fuzz seed found while fixing them) and fails on the code before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { psSplit, psSkeletonText, psSha256, psRefMap, commitPages, readNoteJson, pageDirFor, cpIsCopyId, cpCopyId, imHash, imMergePageCopy } from '../lib/page-store.mjs';
import { makeNode, page, typeOn, textOf, clone, openedBy, TITLE_HEAD } from './helpers-copy-page.mjs';

const copiesOf = (pages) => pages.filter((p) => cpIsCopyId(p.id));
const ink = (p, id) => p.strokes.push({ id, p: [[0.1, 0.2, 0.5]] });
// Two texts whose pick is known: the larger hash stays on the page, the other goes to the copy.
const pair = (a, b) => { for (let k = 0; ; k++) { const x = `<div>${a}${k}</div>`, y = `<div>${b}${k}</div>`; if (imHash(x) > imHash(y)) return [x, y]; } };
const start3 = () => ({ v: 1, id: 'nb', pages: [0, 1, 2].map((i) => page('p' + i, `<div>B${i}</div>`, 'b' + i)) });

// ── On disk, as web/local-save.js sends a save: its pages, its base hashes and its base text versions (bhv).
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pa-cpr2-')), 'entry-n.json');
const hvMap = (doc) => { const m = { '/pages': {} }; for (const p of doc.pages) if (typeof p.hv === 'string') m['/pages'][p.id] = p.hv; return m; };
function diskSave(file, dev, { bhv = true } = {}) {
  const s = psSplit(dev.doc), h = s.pages.map((p) => psSha256(p.text));
  commitPages(file, { skel: psSkeletonText(s, h), base: dev.base, pages: Object.fromEntries(s.pages.map((p, i) => [h[i], p.text])), ...(bhv && dev.bhv ? { bhv: dev.bhv } : {}) }, { copyText: true });
  dev.base = psRefMap(JSON.parse(psSkeletonText(s, h))); dev.bhv = hvMap(dev.doc);
}
const diskRead = (file) => { const doc = openedBy(clone(readNoteJson(file))); return { doc, base: psRefMap(JSON.parse(fs.readFileSync(file, 'utf8'))), bhv: hvMap(doc) }; };
// The node's page collection for the pages no skeleton names any more (collectPages, after its grace).
const collect = (file, keep) => { const dir = pageDirFor(file); for (const n of fs.readdirSync(dir)) if (!keep.has(n.replace(/\.json$/, ''))) fs.renameSync(path.join(dir, n), path.join(path.dirname(file), 'gone-' + n)); };

// ── Review r2 B1: a copy the user deleted comes back after the page was deleted and brought back by a device that
// never saw the delete, when a stale device that still shows the lost text only draws ink.
function b1(store) {
  const [X, E] = pair('KEEP', 'LOSE'), C = cpCopyId('p1', E);
  const d0 = store.read(), d1 = store.read(), d2 = store.read();
  typeOn(d0.doc.pages[1], X, 'x1'); typeOn(d2.doc.pages[1], E, 'e1');
  store.save(d0); Object.assign(d1, store.read()); store.save(d2);
  assert.ok(store.read().doc.pages.some((p) => p.id === C && textOf(p) === E), 'CONTROL: E went to copy C');
  Object.assign(d0, store.read()); d0.doc.pages = d0.doc.pages.filter((p) => p.id !== C && p.id !== 'p1'); store.save(d0);
  typeOn(d1.doc.pages[1], '<div>F</div>', 'f1'); store.save(d1);   // d1 never saw the delete: p1 comes back
  store.gc?.(d2);
  ink(d2.doc.pages[1], 'sINK'); store.save(d2);   // d2 still shows E and only draws ink
  const pages = store.read().doc.pages, texts = pages.map(textOf);
  assert.ok(!texts.includes(E), 'the deleted copy\'s text is back: ' + texts.join(' | '));
  assert.equal(textOf(pages.find((p) => p.id === 'p1')), '<div>F</div>', 'the newest typing stays on the page');
  assert.ok(pages.find((p) => p.id === 'p1').strokes.some((s) => s.id === 'sINK'), 'the ink still joins the page');
}
const memStore = ({ gc = false } = {}) => { const node = makeNode(start3());
  return { read: () => node.read(), save: (d) => { d.base = node.push(d.doc, d.base); },
    gc: gc ? (d) => assert.ok(node.forget(d.base['/pages'].p1), 'CONTROL: the base page was on the node') : null }; };
const diskStore = ({ gc = false } = {}) => { const f = tmp(); diskSave(f, { doc: start3(), base: null });
  return { read: () => diskRead(f), save: (d) => diskSave(f, d),
    gc: gc ? () => collect(f, new Set(Object.values(psRefMap(JSON.parse(fs.readFileSync(f, 'utf8')))['/pages']))) : null }; };
test('r2 B1: a deleted copy stays deleted after its page is deleted and brought back (in memory)', () => b1(memStore()));
test('r2 B1: the same through commitPages on disk', () => b1(diskStore()));
test('r2 B1: the same after the node collected the stale device\'s base page (in memory, base versions sent)', () => b1(memStore({ gc: true })));
test('r2 B1: the same on disk after collection: the commit\'s bhv carries the base version', () => b1(diskStore({ gc: true })));
// CONTROL (R14): on disk after collection WITHOUT the base versions, the old two-way merge brings the text back, so the
// disk test above passes only through the commit's bhv.
test('r2 B1 CONTROL: without bhv after collection the deleted text comes back', () => {
  const f = tmp(); diskSave(f, { doc: start3(), base: null });
  const store = { read: () => diskRead(f), save: (d) => diskSave(f, d, { bhv: false }), gc: () => collect(f, new Set(Object.values(psRefMap(JSON.parse(fs.readFileSync(f, 'utf8')))['/pages']))) };
  assert.throws(() => b1(store), /deleted copy's text is back/);
});

// ── Review r2 B2: 4 devices; the page that stayed loses a later conflict, the node collects d0's base page, d0 (still
// showing its lost text, whose copy a user deleted) only draws ink. The deleted copy must not come back.
test('r2 B2: a deleted copy stays deleted after the page lost a later conflict and the base page was collected', () => {
  const node = makeNode(start3());
  const [Y, X] = pair('Y', 'X'); let Z; for (let k = 0; ; k++) { Z = `<div>Z${k}</div>`; if (imHash(Z) > imHash(Y)) break; }
  const d = [0, 1, 2, 3].map(() => node.read()), save = (k) => { d[k].base = node.push(d[k].doc, d[k].base); };
  typeOn(d[0].doc.pages[1], X, 'x1'); save(0);
  typeOn(d[1].doc.pages[1], Y, 'y1'); save(1);   // Y stays, X to copy C1
  const C1 = cpCopyId('p1', X);
  Object.assign(d[3], node.read()); d[3].doc.pages = d[3].doc.pages.filter((p) => p.id !== C1); save(3);
  typeOn(d[2].doc.pages[1], Z, 'z1'); save(2);   // Z stays, Y to copy C2
  assert.ok(node.forget(d[0].base['/pages'].p1), 'CONTROL: d0\'s base page was on the node');
  ink(d[0].doc.pages[1], 'sINK'); save(0);
  const texts = node.read().doc.pages.map(textOf);
  assert.ok(!texts.includes(X), 'the deleted copy came back: ' + texts.join(' | '));
  assert.ok(texts.includes(Y) && texts.includes(Z), texts.join(' | '));
});

// ── A replay of the review model's ops (scratch m3.mjs): 3 pages B0..B2, PANote's shape, a read with unsaved changes
// saves instead, the final sync is 4 rounds of save-all then read-all. Bodies and versions as that model makes them.
function replay(nd, ops) {
  const node = makeNode(start3()), dev = Array.from({ length: nd }, () => ({ ...node.read(), dirty: false, saves: [] }));
  const sha = (t) => createHash('sha256').update(t, 'utf8').digest('hex'); let n = 0;
  const typed = new Set(), killed = new Set();   // a text its device edited away or deleted (it had seen it): may go
  const save = (d) => { d.saves.push({ doc: clone(d.doc), base: d.base }); d.base = node.push(d.doc, d.base); d.dirty = false; };
  const read = (d) => { if (d.dirty) save(d); else Object.assign(d, node.read()); };
  for (const o of ops) {
    const d = dev[o.i], p = d && d.doc.pages.find((q) => q.id === o.pid);
    if (o.k === 'type' && p) { ++n; const body = o.body || `<div>D${o.i}.${n}</div>`; killed.add(textOf(p)); typed.add(body);
      p.hh = (p.hh || []).concat([p.hv]).slice(-50); p.hv = o.hv || (sha('v' + n).slice(0, 7) + 'z' + n);
      p.pageHtml = (p.pageHtml.startsWith(TITLE_HEAD) && o.keepTitle ? TITLE_HEAD : '') + body; d.dirty = true; }
    else if (o.k === 'ink' && p) { ++n; ink(p, o.sid || 's' + n); d.dirty = true; }
    else if (o.k === 'del' && p && d.doc.pages.length > 1) { killed.add(textOf(p)); d.doc.pages = d.doc.pages.filter((x) => x !== p); d.dirty = true; }
    else if (o.k === 'save') save(d);
    else if (o.k === 'read') read(d);
    else if (o.k === 'saveread') { save(d); read(d); }
    else if (o.k === 'open' && !d.dirty) { Object.assign(d, node.read()); save(d); }
    else if (o.k === 'retry') { const sv = d.saves[o.idx != null ? o.idx : d.saves.length - 1]; if (sv) node.push(clone(sv.doc), sv.base); }   // no idx: the last save, as web/local-save.js re-sends a row
  }
  for (let k = 0; k < 4; k++) { for (const d of dev) save(d); for (const d of dev) read(d); }
  const texts = node.read().doc.pages.map(textOf);
  for (const t of typed) if (!killed.has(t)) assert.ok(texts.includes(t), `LOST ${t}: ${texts.join(' | ')}`);
  return { texts, typed, killed };
}
// Review r2 B3 (model seed 239, shrunk to 23 ops): cpHome matched a copy whose history only TOOK IN the device's base
// version, so a concurrent edit replaced that copy's text D2.43, which no device had edited away.
const OPS_239 = [{ k: 'type', i: 1, pid: 'p2', keepTitle: false, hv: '4ypretz6', body: '<div>D1.5</div>' }, { k: 'read', i: 1 }, { k: 'type', i: 2, pid: 'p2', keepTitle: false, hv: '7aumslz19', body: '<div>D2.18</div>' }, { k: 'save', i: 2 }, { k: 'save', i: 1 }, { k: 'open', i: 1 }, { k: 'saveread', i: 0 }, { k: 'saveread', i: 1 }, { k: 'type', i: 0, pid: 'ccdjv1s75379.1rczlgwpn34', keepTitle: true, hv: 'g7uqn7z32', body: '<div>D0.31</div>' }, { k: 'read', i: 2 }, { k: 'type', i: 1, pid: 'ccdjv1s75379.1rczlgwpn34', keepTitle: false, hv: '9uxa2dz38', body: '<div>D1.37</div>' }, { k: 'saveread', i: 1 }, { k: 'type', i: 2, pid: 'ccdjv1s75379.1rczlgwpn34', keepTitle: true, hv: 'ccip8hz44', body: '<div>D2.43</div>' }, { k: 'save', i: 0 }, { k: 'read', i: 0 }, { k: 'del', i: 0, pid: 'ccdjv1s75379.1rczlgwpn34' }, { k: 'saveread', i: 0 }, { k: 'retry', i: 1, idx: 4 }, { k: 'read', i: 2 }, { k: 'type', i: 1, pid: 'ccdjv1s75379.1rczlgwpn34', keepTitle: false, hv: '8t1ta6z82', body: '<div>D1.81</div>' }, { k: 'saveread', i: 0 }, { k: 'saveread', i: 1 }, { k: 'type', i: 0, pid: 'ccdjv1s75379.1rczlgwpn34', keepTitle: false, hv: 'fgc6gqz99', body: '<div>D0.98</div>' }];
test('r2 B3: a concurrent edit routed to a copy that only took in its base version does not replace that copy\'s text (seed 239)', () => {
  assert.equal(cpCopyId('p2', '<div>D2.18</div>'), 'ccdjv1s75379.1rczlgwpn34', 'CONTROL: the replay makes the same copy ids');
  const r = replay(3, OPS_239);   // before the fix: LOST <div>D2.43</div>
  assert.ok(r.typed.has('<div>D2.43</div>'), 'CONTROL: the replay typed D2.43');   // replay() asserts every text no device edited away is kept
});
// Found while fixing (the same model, seed 647, 16 ops): the loser's ANCESTORS joined the kept page's history as
// ancestors, so a device that typed on the page that stayed was routed onto a copy and replaced its text D1.7.
const OPS_647 = [{ k: 'type', i: 0, pid: 'p2', keepTitle: true }, { k: 'ink', i: 1, pid: 'p1' }, { k: 'type', i: 1, pid: 'p1', keepTitle: true }, { k: 'type', i: 2, pid: 'p1', keepTitle: true }, { k: 'type', i: 1, pid: 'p0', keepTitle: true }, { k: 'save', i: 1 }, { k: 'save', i: 2 }, { k: 'saveread', i: 0 }, { k: 'type', i: 0, pid: 'cc2a3c1ctwor.16g4e1rsr2z', keepTitle: false }, { k: 'del', i: 0, pid: 'cc2a3c1ctwor.16g4e1rsr2z' }, { k: 'read', i: 0 }, { k: 'type', i: 1, pid: 'p1', keepTitle: true }, { k: 'saveread', i: 1 }, { k: 'type', i: 2, pid: 'p1', keepTitle: false }, { k: 'save', i: 2 }, { k: 'type', i: 1, pid: 'p1', keepTitle: true }];
test('found while fixing: the loser\'s ancestors never become the kept page\'s ancestors (seed 647)', () => {
  const r = replay(3, OPS_647);
  assert.ok(r.typed.has('<div>D1.7</div>'), 'CONTROL: the replay typed D1.7');
});

// ── Review r2 BLOCKING 1 / B4: every copy sits right after its source, never at the end of the note.
const six = () => ({ title: 'n', pages: [0, 1, 2, 3, 4, 5].map((i) => page('p' + i, `<div>P${i}</div>`, 'v' + i)) });
// Every copy of `src` (its id prefix) has `src` as the nearest original page before it.
const assertPlaced = (pages, src) => {
  const ids = pages.map((p) => p.id), pre = cpCopyId(src, '').split('.')[0] + '.';
  for (const c of ids.filter((id) => id.startsWith(pre))) {
    assert.equal(ids.slice(0, ids.indexOf(c)).reverse().find((id) => !cpIsCopyId(id)), src, `copy ${c} is not right after ${src}: ${ids.join(' ')}`); }
};
for (const order of [[0, 1, 2], [2, 0, 1], [1, 2, 0]]) test(`r2 BLOCKING 1: three devices type on p0, saves in order ${order.join('')}: every copy right after p0`, () => {
  const node = makeNode(six()), d = [0, 1, 2].map(() => node.read());
  d.forEach((x, k) => typeOn(x.doc.pages[0], `<div>W3-${'ABC'[k]}</div>`, 'w' + k));
  for (const k of order) d[k].base = node.push(d[k].doc, d[k].base);
  const pages = node.read().doc.pages;
  assert.equal(copiesOf(pages).length, 2, pages.map((p) => p.id).join(' '));
  assert.deepEqual(pages.slice(3).map((p) => p.id), ['p1', 'p2', 'p3', 'p4', 'p5'], 'the copies sit before p1: ' + pages.map((p) => p.id).join(' '));
  assertPlaced(pages, 'p0');
});
test('r2 B4: a copy of a node-only copy sits right after that copy, not at the end', () => {
  const node = makeNode({ title: 'n', pages: [page('p0', '<div>BASE</div>', 'v0'), page('p1', '<div>NEXT</div>', 'w0'), page('p2', '<div>LAST</div>', 'z0')] });
  const A = node.read(), B = node.read();
  typeOn(A.doc.pages[0], '<div>FROM-A</div>', 'ha'); A.base = node.push(A.doc, A.base);
  typeOn(B.doc.pages[0], '<div>FROM-B</div>', 'hb'); B.base = node.push(B.doc, B.base);
  const stale = node.read().doc.pages[0].pageHtml.includes('FROM-A') ? B : A;   // its text went to the copy
  const C = node.read(); typeOn(C.doc.pages[1], TITLE_HEAD + '<div>C-EDIT</div>', 'ce'); C.base = node.push(C.doc, C.base);
  typeOn(stale.doc.pages[0], '<div>STALE-MORE</div>', 'sm'); stale.base = node.push(stale.doc, stale.base);
  const ids = node.read().doc.pages.map((p) => p.id);
  assert.equal(ids.length, 5, ids.join(' '));
  assert.deepEqual(ids.slice(-2), ['p1', 'p2'], 'the copy of the copy is not at the end: ' + ids.join(' '));
});

// ── GPT r2 #1: a copy holding the same text counts only if this save leaves it as it is.
for (const how of ['deleted', 'edited']) test(`GPT r2 #1: the text is kept when the matching copy is ${how} in the same save`, () => {
  const node = makeNode({ title: 'n', pages: [page('p0', 'v', 'v0'), page('q', 'Q', 'q0')] });
  const a = node.read(), b = node.read();
  typeOn(a.doc.pages[0], 'A', 'ha'); a.base = node.push(a.doc, a.base); typeOn(b.doc.pages[0], 'B', 'hb'); b.base = node.push(b.doc, b.base);
  assert.deepEqual(node.read().doc.pages.map(textOf), ['B', 'A', 'Q'], 'CONTROL: B stays, A on the copy');
  const d = node.read(), e = node.read();
  typeOn(d.doc.pages[0], 'C', 'hc'); d.base = node.push(d.doc, d.base);
  typeOn(e.doc.pages[0], 'A', 'ha2');   // E puts the copy's text on the page ...
  if (how === 'deleted') e.doc.pages.splice(1, 1); else typeOn(e.doc.pages[1], TITLE_HEAD + 'X', 'hx');   // ... and drops or rewrites the copy
  e.base = node.push(e.doc, e.base);
  const texts = node.read().doc.pages.map(textOf);
  assert.ok(texts.includes('A') && texts.includes('C'), 'A lost: ' + texts.join(' | '));
  if (how === 'edited') assert.ok(texts.includes('X'), texts.join(' | '));
});

// ── GPT r2 #3: the loser's history (its settled marks) travels into the winner, so a deleted copy stays deleted.
test('GPT r2 #3: a copy deleted before the page lost a later conflict stays deleted', () => {
  const node = makeNode({ title: 'n', pages: [page('p0', 'v', 'v0'), page('q', 'Q', 'q0')] });
  const a = node.read(), b = node.read(), c = node.read(), dropCopy = (t) => { const x = node.read(); x.doc.pages = x.doc.pages.filter((p) => !(cpIsCopyId(p.id) && textOf(p) === t)); node.push(x.doc, x.base); };
  typeOn(a.doc.pages[0], 'A', 'ha'); a.base = node.push(a.doc, a.base);
  typeOn(c.doc.pages[0], 'C', 'hc'); c.base = node.push(c.doc, c.base);
  dropCopy('A');
  typeOn(b.doc.pages[0], 'B', 'hb'); b.base = node.push(b.doc, b.base);
  assert.deepEqual(node.read().doc.pages.map(textOf), ['B', 'C', 'Q'], 'CONTROL: B stays, C on a copy');
  dropCopy('C');
  ink(a.doc.pages[0], 's1'); a.base = node.push(a.doc, a.base);   // A, never re-read, draws one stroke
  assert.deepEqual(node.read().doc.pages.map(textOf), ['B', 'Q']);
});

// ── GPT r2 #5: a stale device that keeps typing while the node collects its base page between saves: one copy, always.
test('GPT r2 #5: five collect-and-type cycles keep one copy', () => {
  const node = makeNode({ title: 'n', pages: [page('p0', 'v', 'v0'), page('q', 'Q', 'q0')] });
  const a = node.read(), b = node.read();
  typeOn(b.doc.pages[0], 'B', 'hb'); b.base = node.push(b.doc, b.base);
  typeOn(a.doc.pages[0], 'A', 'ha'); a.base = node.push(a.doc, a.base);   // A loses (B has the larger hash)
  for (let k = 1; k <= 5; k++) { assert.ok(node.forget(a.base['/pages'].p0), 'CONTROL: the base page was on the node');
    typeOn(a.doc.pages[0], 'A' + 'x'.repeat(k), 'ha' + k); a.base = node.push(a.doc, a.base); }
  assert.deepEqual(node.read().doc.pages.map(textOf), ['B', 'Axxxxx', 'Q']);
});

// Found while fixing (the same model, seed 31, 11 ops): a device routed onto a copy carried the source page's settled
// marks there; one named the copy's own version, which then read as "placed elsewhere" and was replaced (D0.30 lost).
const OPS_31 = [{ k: 'type', i: 2, pid: 'p1', keepTitle: false }, { k: 'read', i: 2 }, { k: 'type', i: 1, pid: 'p1', keepTitle: true }, { k: 'saveread', i: 0 }, { k: 'read', i: 1 }, { k: 'type', i: 0, pid: 'p1', keepTitle: true }, { k: 'read', i: 0 }, { k: 'type', i: 1, pid: 'p1', keepTitle: true }, { k: 'retry', i: 0 }, { k: 'read', i: 2 }, { k: 'type', i: 2, pid: 'p1', keepTitle: true }];
test('found while fixing: a device routed onto a copy brings only its ancestors there, never the page\'s settled marks (seed 31)', () => {
  assert.ok(replay(3, OPS_31).typed.size >= 5, 'CONTROL: the replay typed');
});

// The kept page takes the loser's line as SETTLED marks, never as ancestors (web/ink-merge.js imMergeText, copy branch).
test('a concurrent pick: the loser\'s version and its own ancestors become settled marks, never ancestors', () => {
  const a = page('p0', '<div>a</div>', 'va', ['b0', 'x1']), b = page('p0', '<div>b</div>', 'vb', ['b0', 'y1', '~z9']);
  for (const [cur, mine] of [[a, b], [b, a]]) {
    const r = imMergePageCopy(cur, mine, { copyText: true }), w = r.page.hv === 'va' ? a : b, l = w === a ? b : a;
    const marks = r.page.hh.filter((v) => v[0] === '~'), anc = r.page.hh.filter((v) => v[0] !== '~');
    assert.deepEqual(anc.sort(), w.hh.filter((v) => v[0] !== '~').sort(), 'the winner\'s ancestors only');
    for (const v of [l.hv, ...l.hh.filter((x) => x !== 'b0').map((x) => x.replace(/^~/, ''))]) assert.ok(marks.includes('~' + v), `~${v} missing: ${r.page.hh}`);
    assert.equal(r.lost.hv, l.hv);
  }
});
