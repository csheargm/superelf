// 冲突副本页的随机模型 · The random model behind test/copy-page-fuzz.test.mjs (docs/adr/0065); see that file for what
// it asserts. Kept apart so a seed can be replayed outside the test runner.
import assert from 'node:assert/strict';
import { makeNode, page, typeOn, textOf, isCopy, clone } from './helpers-copy-page.mjs';

export const STEPS = Number(process.env.PA_FUZZ_STEPS || 100);
const QUIET_ROUNDS = 3;   // GUESSED: a save then a read per device; 3 rounds is past what one conflict chain needs
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

export function run(seed, ndev, { copyText = true, steps = STEPS } = {}) {
  const R = rng(seed);
  const start = { title: 'n', pages: [page('p0', '<div>BASE0</div>', 'v0'), page('p1', '<div>BASE1</div>', 'w0')] };
  const node = makeNode(clone(start), { copyText });   // a device's view is PANote's (helpers: openedBy)
  const dev = Array.from({ length: ndev }, () => node.read());
  const must = new Set(['<div>BASE0</div>', '<div>BASE1</div>']), gone = new Set(), ink = new Set(), inkGone = new Set(), log = [];
  let n = 0, typed = 0;
  const show = (doc) => doc.pages.map((p) => `${p.id}:${textOf(p)}`).join(' ');
  const ctx = () => `seed ${seed} devices ${ndev}\n` + log.slice(-30).join('\n') + `\nnode ${show(node.read().doc)}\n` + dev.map((d, k) => `d${k} ${show(d.doc)}`).join('\n');
  const docs = () => [node.read().doc, ...dev.map((d) => d.doc)];
  const texts = (doc) => doc.pages.map(textOf), strokes = (doc) => doc.pages.flatMap((p) => p.strokes.map((s) => s.id));
  function check(when, where) {
    const all = new Set(where.flatMap(texts)), allInk = new Set(where.flatMap(strokes));
    for (const doc of where) for (const t of texts(doc)) assert.ok(must.has(t), `two texts joined on one page: ${t} (${when})\n${ctx()}`);
    for (const t of must) if (!gone.has(t)) assert.ok(all.has(t), `LOST text ${t} (${when})\n${ctx()}`);
    for (const s of ink) if (!inkGone.has(s)) assert.ok(allInk.has(s), `LOST stroke ${s} (${when})\n${ctx()}`);
  }
  // A deleted copy stays deleted (review r1 BLOCKING 1): once a device's delete of a copy page reaches the node, its
  // text may come back on the node only from a device that holds that text on a page the node deleted (psMerge: an edit
  // of a page beats a delete it never saw; a retry of such an edit). A merge never makes it again.
  const deadText = new Map(), deletedIds = new Set();
  const push = (d, doc, base, what) => {
    const pre = node.read().doc.pages, preIds = new Set(pre.map((p) => p.id)), preText = new Set(pre.map(textOf));
    const b = node.push(doc, base), post = node.read().doc.pages, postIds = new Set(post.map((p) => p.id));
    for (const id of preIds) if (!postIds.has(id)) deletedIds.add(id);
    for (const x of d.pendingDel || []) if (preIds.has(x.id) && !postIds.has(x.id)) deadText.set(x.text, x.id);
    for (const p of post) {
      const t = textOf(p); if (!deadText.has(t) || preText.has(t)) continue;
      const revived = doc.pages.some((q) => textOf(q) === t && deletedIds.has(q.id));
      assert.ok(revived, `a deleted copy page came back: ${deadText.get(t)} ${t} as ${p.id} (${what})\n${ctx()}`);
    }
    return b;
  };
  const save = (d) => { d.last = { doc: clone(d.doc), base: d.base }; d.base = push(d, d.doc, d.base, 'save'); d.pendingDel = []; d.dirty = false; };
  // A save whose answer was lost, sent again byte for byte with its old base (web/local-save.js retries a row).
  const retry = (d) => { if (d.last) push(d, clone(d.last.doc), d.last.base, 'retry'); };
  // A read with unsaved changes answers this device's own copy and syncs it (web/local-save.js readRows).
  const readOn = (d) => { if (d.dirty) { save(d); return; } Object.assign(d, node.read()); };
  for (let s = 0; s < steps; s++) {
    const i = Math.floor(R() * ndev), d = dev[i], op = R(), pages = d.doc.pages;
    if (op < 0.3 && pages.length) {
      const p = pages[Math.floor(R() * pages.length)], html = `<div>D${i}-T${++n}</div>`;
      gone.add(textOf(p)); typeOn(p, html, `h${seed}.${n}`); must.add(html); typed++; d.dirty = true; log.push(`d${i} type ${p.id}`);
    } else if (op < 0.38 && pages.length) {
      const p = pages[Math.floor(R() * pages.length)], id = `s${++n}`;
      p.strokes.push({ id, p: [[0.1, 0.2, 0.5]] }); ink.add(id); d.dirty = true; log.push(`d${i} ink ${p.id}`);
    } else if (op < 0.44 && pages.length > 1) {
      const copies = pages.filter(isCopy), pool = copies.length && R() < 0.7 ? copies : pages, p = pool[Math.floor(R() * pool.length)];
      gone.add(textOf(p)); for (const st of p.strokes) inkGone.add(st.id);
      if (isCopy(p)) (d.pendingDel || (d.pendingDel = [])).push({ id: p.id, text: textOf(p) });
      d.doc.pages = pages.filter((x) => x !== p); d.dirty = true; log.push(`d${i} delete ${p.id}`);
    } else if (op < 0.64) { save(d); log.push(`d${i} save`); check('after a save', docs()); }
    else if (op < 0.7) { retry(d); log.push(`d${i} retry`); check('after a retry', docs()); }
    else if (op < 0.85) { readOn(d); log.push(`d${i} read`); check('after a read', docs()); }
    else { save(d); readOn(d); log.push(`d${i} save+read`); check('after a save', docs()); }
  }
  for (let k = 0; k < QUIET_ROUNDS; k++) { for (const d of dev) save(d); for (const d of dev) readOn(d); }
  const fin = node.read().doc;
  check('after a full sync', [fin]);
  for (const d of dev) assert.deepEqual(d.doc, fin, `not converged\n${ctx()}`);
  const before = node.skel();
  for (const d of dev) save(d);
  assert.equal(node.skel(), before, `one more round changed the node\n${ctx()}`);
  const copies = fin.pages.filter(isCopy), seen = new Set();
  for (const p of copies) { const k = p.id.split('.')[0] + '|' + p.pageHtml; assert.ok(!seen.has(k), `two copies of one page hold the same text\n${ctx()}`); seen.add(k); }
  assert.ok(copies.length <= typed, `copies ${copies.length} > typed edits ${typed}\n${ctx()}`);
  return { copies: copies.length, pages: fin.pages.length };
}

