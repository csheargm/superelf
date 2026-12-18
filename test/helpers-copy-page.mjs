// 冲突副本页的测试模型 · An in-memory node and devices for the copy page (docs/adr/0065), on the REAL merge code:
// psMerge (web/page-store.js), cpMergeRef (web/copy-page.js) and imMergePage (web/ink-merge.js) through
// lib/page-store.mjs. Only the disk is replaced (a Map of page texts by SHA-256), as commitPages uses it.
// A device keeps its own notebook and its base, as web/local-save.js does: a push sends its pages with the base and
// keeps showing its OWN copy (base := what it sent); only a read (an open, a reload) shows the node's result.
import { createHash } from 'node:crypto';
import { psSplit, psSkeletonText, psMerge, psAssemble, psRefMap, cpMergeRef, cpIsCopyId, cpHead, imMergePage, packPage, unpackPage } from '../lib/page-store.mjs';

const sha = (t) => createHash('sha256').update(t, 'utf8').digest('hex');
export const clone = (x) => JSON.parse(JSON.stringify(x));
export const TITLE_HEAD = cpHead();   // the ONE title (web/offline-merge.js OFF_CONFLICT_TITLE)

export function makeNode(doc, { copyText = true } = {}) {
  // hvOf: every page text's version by hash, never forgotten: what a device knows of its own base pages (it sends their
  // versions, web/local-save.js hvMapOf), even after the node collected them (forget).
  const store = new Map(), hvOf = new Map();
  const put = (text) => { const h = sha(text); store.set(h, text); const v = JSON.parse(text).hv; if (typeof v === 'string') hvOf.set(h, v); return h; };
  const bhvOf = (base) => { const m = {}; for (const at of Object.keys(base || {})) for (const [id, h] of Object.entries(base[at])) if (hvOf.has(h)) (m[at] || (m[at] = {}))[id] = hvOf.get(h); return m; };
  let bhv = {};
  const read = (h) => unpackPage(JSON.parse(store.get(h)));
  const storePg = (pg) => put(JSON.stringify(packPage(pg)));
  const skelOf = (d) => { const s = psSplit(d); return JSON.parse(psSkeletonText(s, s.pages.map((p) => put(p.text)))); };
  let skel = skelOf(doc);
  const opts = { copyText };
  const mergeRef = (ch, mh, ctx) => (copyText ? cpMergeRef(ch, mh, { ...ctx, bhv: (bhv[ctx.at] || {})[ctx.id] || null }, { read, store: storePg, has: (h) => store.has(h), opts }) : storePg(imMergePage(read(ch), read(mh), opts)));
  return {
    // One save of a device: its notebook against its base. → the base it holds next (what it sent).
    push(d, base) { const mine = skelOf(d); bhv = bhvOf(base); skel = psMerge(skel, mine, base, mergeRef, copyText ? cpIsCopyId : null); return psRefMap(mine); },
    read() { return { doc: openedBy(psAssemble(skel, (h) => store.get(h))), base: psRefMap(skel) }; },   // as PANote shows it
    skel: () => JSON.stringify(skel),
    forget: (h) => store.delete(h),   // a page the node collected (lib/page-store.mjs collectPages)
  };
}

// What PANote keeps of a page when it opens a note (web/note-ui.inline.html sanitize + inkMeta), in its order: a
// device that opens a note sends back THIS shape. Pinned to the source by test/copy-page.test.mjs.
export const PANOTE_PAGE_KEYS = ['id', 'created', 'updated', 'strokes', 'pageHtml', 'images', 'bm', 'del', 'hv', 'hh'];
export const asPanote = (p) => Object.fromEntries(PANOTE_PAGE_KEYS.filter((k) => p[k] !== undefined).map((k) => [k, p[k]]));
export const openedBy = (doc) => ({ ...doc, pages: doc.pages.map(asPanote) });

export const page = (id, html, hv, hh) => ({ id, created: 1, updated: 1, strokes: [], images: [], pageHtml: html, hv, hh: hh || [] });
// A typed edit, as PANote's commitPageHtml + imTextEdited make it.
export function typeOn(p, html, hv) { p.hh = [...(p.hh || []), p.hv].slice(-50); p.hv = hv; p.pageHtml = html; }
// One title off, never more: a copy page that shows the title twice must fail a test (review r1 B5).
export const textOf = (p) => { const t = typeof p.pageHtml === 'string' ? p.pageHtml : ''; return t.startsWith(TITLE_HEAD) ? t.slice(TITLE_HEAD.length) : t; };
export const isCopy = (p) => cpIsCopyId(p.id);
