// Page store（分页存储）on the node, docs/adr/0056. The pure half (split, pack, merge, SHA-256) is
// web/page-store.js, evaluated here so the shell and the node run ONE implementation (R3, the
// lib/offline-merge.mjs precedent). This file is the disk half:
//   <dir>/<name>.json          the skeleton (or, for a note never saved this way, the old whole file)
//   <dir>/.ps/<name>.json/<sha-256>.json   one immutable file per page version, named by its hash
// ORDER IS THE COMMIT: pages are written first (each atomic, each immutable), the skeleton last
// through saveAppData (tmp+rename, rolling .bak). A crash before the skeleton leaves the old note
// whole; a crash after leaves the new one whole. Nothing is ever half of each — the property the
// 2026-09-02 per-page attempt lacked (lib/appdata.mjs growth note). The dot folder keeps pages out
// of note search's scan and out of save-data's reach (appDataFile refuses dot segments).
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { writeFileAtomic } from './atomicwrite.mjs';
import { saveAppData, backupPathFor, isTombstone } from './appdata.mjs';

// web/ink-merge.js (the stroke-by-stroke page merge, docs/adr/0057) is evaluated with it, first, as the shell inlines it;
// then web/offline-merge.js (the ONE conflict-copy title) and web/copy-page.js (the copy page, docs/adr/0065, node only).
const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const SRC = ['ink-merge.js', 'offline-merge.js', 'copy-page.js', 'page-store.js'].map((f) => fs.readFileSync(path.join(WEB, f), 'utf8')).join('\n');
const NAMES = ['packPage', 'unpackPage', 'psSplit', 'psSkeletonText', 'psIsSkeleton', 'psRefs', 'psRefMap', 'psAssemble', 'psMerge', 'psSha256', 'packStroke', 'unpackStroke', 'PS_HASH_RE', 'PS_MARK',
  'imMergePage', 'imMergePageCopy', 'imApplyAdds', 'imAssignIds', 'imValidId', 'imNewId', 'imIsDead', 'imTombstone', 'imHash', 'cpMerge', 'cpMergeRef', 'cpIsCopyId', 'cpCopyId', 'cpHead'];
// eslint-disable-next-line no-new-func
const api = new Function(`${SRC}\nreturn { ${NAMES.join(', ')} };`)();
for (const n of NAMES) if (api[n] === undefined) throw new Error(`web/ink-merge.js or web/page-store.js no longer defines ${n}`);
export const { packPage, unpackPage, psSplit, psSkeletonText, psIsSkeleton, psRefs, psRefMap, psAssemble, psMerge, psSha256, packStroke, unpackStroke, PS_HASH_RE, PS_MARK,
  imMergePage, imMergePageCopy, imApplyAdds, imAssignIds, imValidId, imNewId, imIsDead, imTombstone, imHash, cpMerge, cpMergeRef, cpIsCopyId, cpCopyId, cpHead } = api;

export const SAVE_PAGES_PATH = '/api/save-pages';
export const PAGES_DIR = '.ps';
// Tombstones (an erased stroke's id, docs/adr/0057) are kept this many days, then dropped when no copy on the node
// still holds the id. A device offline longer than this could bring back a stroke erased elsewhere meanwhile.
// GUESSED: past any real offline spell (a long trip), and an id costs ~20 bytes per erased stroke. Config
// offline.tombstone_days overrides it, read at each save (lib/offline.mjs).
export const TOMBSTONE_KEEP_DAYS = 400;
// A page file younger than this is never collected: a sender uploads big notes in several batches
// before its commit, and a commit of another tab in between must not delete them. GUESSED: far above
// any batch run (seconds), short enough that a deleted page's bytes leave the disk the same day.
export const PAGE_GC_GRACE_MS = 10 * 60_000;

// A .bak skeleton names the primary note's pages: one page folder per note.
export const pageDirFor = (file) => path.join(path.dirname(file), PAGES_DIR, path.basename(file).replace(/\.bak$/, ''));
// The page folder and its parent must be real folders: a link there would carry page writes, the
// collector and a tombstone's removal outside data/<slug> (GPT review 2026-12-11).
function judgePageDir(file) {
  for (const p of [path.join(path.dirname(file), PAGES_DIR), pageDirFor(file)]) {
    let st; try { st = fs.lstatSync(p); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
    if (!st.isDirectory() || st.isSymbolicLink()) throw fail('bad_path', `${path.basename(p)} is not a plain folder · 页面目录不是普通文件夹`);
  }
}
const pageFile = (file, hash) => path.join(pageDirFor(file), `${hash}.json`);
const sha = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
const fail = (code, msg, extra) => Object.assign(new Error(msg), { code, ...extra });

// Read one page's text; a missing page is the node's fault, said with its hash (R5).
function readPage(file, hash) {
  if (!PS_HASH_RE.test(hash)) throw fail('bad_data', `bad page ref ${String(hash).slice(0, 16)}`);
  judgePageDir(file);
  try { return fs.readFileSync(pageFile(file, hash), 'utf8'); }
  catch (e) { throw fail('missing_page', `page ${hash.slice(0, 12)} of ${path.basename(file)} is missing · 页面缺失: ${e.code || e.message}`); }
}

// A parsed value as the app wrote it: a skeleton is assembled, anything else is returned as is.
export function assembleValue(file, value) {
  return psIsSkeleton(value) ? psAssemble(value, (h) => readPage(file, h)) : value;
}
// The stored text of `file` as the app wrote it, or null when the stored text is not a skeleton
// (then the caller serves the file's own bytes, unchanged). Throws when a page is missing.
export function assembledText(file) {
  const raw = fs.readFileSync(file, 'utf8');
  if (!raw.includes(`"${PS_MARK}"`)) return null;   // cheap: an old whole file is never parsed here
  let v; try { v = JSON.parse(raw); } catch { return null; /* not JSON: served as stored, the reader reports it */ }
  return psIsSkeleton(v) ? JSON.stringify(assembleValue(file, v)) : null;
}

// A note file parsed as the app wrote it (a skeleton assembled): for readers that open note files
// directly, such as tests and tools. Throws as JSON.parse does on a bad file.
export const readNoteJson = (file) => assembleValue(file, JSON.parse(fs.readFileSync(file, 'utf8')));

// A deleted note (a tombstone on disk) takes no page: a stale save arriving late must not put its page texts back
// beside the tombstone, where no collector runs (nightly review 2026-12-12). Files over TOMB_MAX_BYTES are not read.
const TOMB_MAX_BYTES = 64 * 1024;   // GUESSED: a tombstone is about 22 bytes, but its text is stored as sent (padding counts); reading this much per batch is cheap
const deleted = () => fail('note_deleted', 'this note was deleted · 此笔记已删除');
function refuseDeleted(file) {
  let raw; try { if (fs.statSync(file).size > TOMB_MAX_BYTES) return; raw = fs.readFileSync(file, 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') return; throw e; }
  if (isTombstone(raw)) throw deleted();
}

// Store received pages. Each must hash to its name and parse as a JSON object: a page that does not
// is refused whole, before anything is written (the sender keeps it and says so).
// sent: pages a client sent (the default); false for pages the node itself writes (an old whole note split, a merge
// result), which keep what is on disk as it is.
export function storePages(file, pages, sent = true) {
  const list = Object.entries(pages && typeof pages === 'object' ? pages : {});
  for (const [hash, text] of list) {
    if (!PS_HASH_RE.test(hash) || typeof text !== 'string') throw fail('bad_data', 'bad page · 页面格式错误');
    if (sha(text) !== hash) throw fail('bad_data', `page ${hash.slice(0, 12)} does not match its hash · 页面校验失败`);
    let v; try { v = JSON.parse(text); } catch { v = null; }
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw fail('bad_data', 'page is not a JSON object · 页面不是 JSON 对象');
    // A typed text that is not a string reaches the text merge (web/ink-merge.js) as no text; a client sending one is
    // told at once (review r1 B4: an array crashed the copy-page merge and the save retried forever).
    if (sent && v.pageHtml != null && typeof v.pageHtml !== 'string') throw fail('bad_data', 'page text is not a string · 页面文字格式错误');
  }
  judgePageDir(file);
  if (list.length) refuseDeleted(file);
  for (const [hash, text] of list) { const f = pageFile(file, hash); if (!fs.existsSync(f)) writeFileAtomic(f, text); }
  return list.length;
}

// One stored page as the app wrote it (unpacked), and one page object stored → its hash.
const pageObj = (file, hash) => unpackPage(JSON.parse(readPage(file, hash)));
function storeOnePage(file, pg) {
  const text = JSON.stringify(packPage(pg)), hash = sha(text);
  storePages(file, { [hash]: text }, false);
  return hash;
}

// The node's current version as a skeleton: an old whole note is split here, its pages written,
// so a merge can keep a page of it by hash. Absent → null.
function currentSkeleton(file) {
  let raw; try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  let v; try { v = JSON.parse(raw); } catch { return null; /* unreadable: the sender's text replaces it, the .bak keeps it */ }
  if (psIsSkeleton(v)) return v;
  if (isTombstone(raw)) throw deleted();   // a stale sync must not bring it back
  if (!v || typeof v !== 'object') return null;
  const s = psSplit(v);
  if (!s.split) return null;
  const hashes = s.pages.map((p) => sha(p.text));
  storePages(file, Object.fromEntries(s.pages.map((p, i) => [hashes[i], p.text])), false);
  return JSON.parse(psSkeletonText(s, hashes));
}

// Delete page files no skeleton (current or .bak) names, older than the grace. Best effort, and said
// so: a failure here leaves extra bytes, never a lost page, so it is returned, not thrown.
export function collectPages(file, { now = Date.now() } = {}) {
  const dir = pageDirFor(file), keep = new Set();
  if (!fs.existsSync(dir)) return { removed: 0 };   // never saved by pages: nothing to read or collect
  try { judgePageDir(file); } catch (e) { return { removed: 0, error: e.message }; }
  for (const f of [file, backupPathFor(file)]) {
    try { const v = JSON.parse(fs.readFileSync(f, 'utf8')); if (psIsSkeleton(v)) for (const r of psRefs(v)) keep.add(r.hash); }
    catch { /* absent or not a skeleton: names no page */ }
  }
  let removed = 0;
  try {
    for (const name of fs.readdirSync(dir)) {
      const h = name.replace(/\.json$/, ''), p = path.join(dir, name);
      if (keep.has(h)) continue;
      if (now - fs.statSync(p).mtimeMs < PAGE_GC_GRACE_MS) continue;
      fs.rmSync(p, { force: true }); removed++;
    }
  } catch (e) { if (e.code !== 'ENOENT') return { removed, error: String(e.message || e) }; }
  return { removed };
}
export const dropPages = (file) => { judgePageDir(file); fs.rmSync(pageDirFor(file), { recursive: true, force: true }); };
// After a WHOLE-file save (POST /api/save-data, an older shell): a tombstone takes every page with
// it (a deleted note must not stay readable on disk, F3-12); any other whole file leaves the pages
// to the collector, which keeps those the .bak still names.
export function afterWholeSave(file, text, opts) {
  if (typeof text === 'string' && isTombstone(text)) { dropPages(file); return { removed: 'all' }; }
  return collectPages(file, opts);
}

// One commit: store the pages sent with it, merge the sender's skeleton over the node's current
// version per page (psMerge), refuse with the missing hashes when a ref has no page on disk (the
// sender uploads them and commits again), then write the skeleton through saveAppData.
// copyText (offline.text_copy, docs/adr/0065): a typed text changed on both sides goes to a copy page; off, the two
// texts are joined paragraph by paragraph (ADR 0057).
export function commitPages(file, { skel, base, pages, bhv }, { now = Date.now(), keepDays = TOMBSTONE_KEEP_DAYS, copyText = false } = {}) {
  if (typeof skel !== 'string') throw fail('bad_data', 'skeleton must be JSON text · 骨架必须是 JSON 文本');
  let mine; try { mine = JSON.parse(skel); } catch { throw fail('bad_data', 'skeleton is not valid JSON · 骨架不是合法的 JSON'); }
  const tomb = isTombstone(skel);
  const cur = tomb ? null : currentSkeleton(file);   // FIRST: throws note_deleted over a tombstone, before any page is written
  if (!tomb) storePages(file, pages);   // a tombstone's own pages would be dropped with it
  if (!psIsSkeleton(mine)) {   // a note with no pages (or a tombstone): stored whole, exactly as save-data would
    const r = saveAppData(file, skel, { now });
    if (isTombstone(skel)) dropPages(file);
    return r;
  }
  // A page changed here AND on the node: both kept, stroke by stroke (web/ink-merge.js). Its pages are read
  // unpacked, merged, and the result stored as a new immutable page.
  const opts = { keepDays, now, copyText };
  const mergeRef = (ch, mh, ctx) => {
    if (!fs.existsSync(pageFile(file, ch)) || !fs.existsSync(pageFile(file, mh))) return mh;   // a page not on disk: the missing_pages answer below asks for it
    if (!copyText) return storeOnePage(file, imMergePage(pageObj(file, ch), pageObj(file, mh), opts));
    const at = bhv && typeof bhv === 'object' && Object.prototype.hasOwnProperty.call(bhv, ctx.at) ? bhv[ctx.at] : null;   // the sender's base text versions (web/local-save.js hvMapOf), untrusted: cpMergeRef checks the value
    return cpMergeRef(ch, mh, { ...ctx, bhv: at && typeof at === 'object' && Object.prototype.hasOwnProperty.call(at, ctx.id) ? at[ctx.id] : null }, { read: (h) => pageObj(file, h), store: (pg) => storeOnePage(file, pg), has: (h) => PS_HASH_RE.test(h) && fs.existsSync(pageFile(file, h)), opts });
  };
  const merged = psMerge(cur, mine, base && typeof base === 'object' ? base : null, mergeRef, copyText ? cpIsCopyId : null);
  const missing = [...new Set(psRefs(merged).map((r) => r.hash))].filter((h) => !PS_HASH_RE.test(h) || !fs.existsSync(pageFile(file, h)));
  if (missing.length) throw fail('missing_pages', 'pages missing · 页面缺失', { missing });
  const text = JSON.stringify(merged);
  const r = saveAppData(file, text, { now });
  return { ...r, merged: text !== skel, gc: collectPages(file, { now }) };
}

// Pending adds（待加笔画）, docs/adr/0057: strokes a device drew on a copy shown before its read landed (held ink),
// sent as {pageId: [stroke…]}. Each joins its page unless the page holds its id or a tombstone for it — so a retry,
// a second tab or a second device sending the same strokes changes nothing, and an erased stroke never returns.
// A page the node no longer has is made again with those strokes at the end (ink is never dropped, never put on
// another page). No note on the node: 'no_note' (the device keeps them); a deleted note: 'note_deleted'.
const ADD_MAX_STROKES = 5000;   // one request; GUESSED far above a held burst (seconds of writing), a cap on a hostile body
function checkAdds(adds) {
  if (!adds || typeof adds !== 'object' || Array.isArray(adds)) throw fail('bad_data', 'adds must be an object · 格式错误');
  let n = 0;
  for (const [pid, list] of Object.entries(adds)) {
    if (!imValidId(pid) || !Array.isArray(list)) throw fail('bad_data', 'bad page id · 页面编号错误');
    for (const s of list) {
      if (s && s.del === true && imValidId(s.id) && Object.keys(s).length === 2) { if (++n > ADD_MAX_STROKES) throw fail('bad_data', 'too many strokes · 笔画过多'); continue; }
      const okPt = (q) => Array.isArray(q) && (q.length === 2 || q.length === 3) && q.every(Number.isFinite);
      if (!s || typeof s !== 'object' || Array.isArray(s) || !imValidId(s.id) || !Array.isArray(s.p) || !s.p.length || !s.p.every(okPt)) throw fail('bad_data', 'bad stroke · 笔画格式错误');
      if (++n > ADD_MAX_STROKES) throw fail('bad_data', 'too many strokes · 笔画过多');
    }
  }
  return n;
}
export function applyAdds(file, adds, { now = Date.now(), keepDays = TOMBSTONE_KEEP_DAYS } = {}) {
  checkAdds(adds);
  const cur = currentSkeleton(file);   // throws note_deleted over a tombstone
  if (!cur) throw fail('no_note', 'note not on the node yet · 笔记尚未同步');
  const left = new Map(Object.entries(adds)); let added = 0;
  const walk = (v) => { if (Array.isArray(v)) return v.map(walk); if (!v || typeof v !== 'object') return v;
    if (typeof v.$pg === 'string' && left.has(v.id)) {
      const pg = pageObj(file, v.$pg), n = imApplyAdds(pg, 'strokes', left.get(v.id)); left.delete(v.id);
      if (!n) return v;
      added += n; pg.updated = Math.max(Number(pg.updated) || 0, now);
      return { $pg: storeOnePage(file, pg), id: v.id };
    }
    const o = {}; for (const k of Object.keys(v)) o[k] = walk(v[k]); return o; };
  const next = walk(cur);
  if (left.size && Array.isArray(next.pages)) for (const [id, list] of left) {   // the page is gone on the node: made again
    const pg = { id, created: now, updated: now, strokes: [], pageHtml: '', images: [] };
    imApplyAdds(pg, 'strokes', list);
    if (!pg.strokes.length) continue;   // nothing to keep (an empty list, or only undos): a page the user deleted is not made again blank
    added += pg.strokes.length;
    next.pages.push({ $pg: storeOnePage(file, pg), id });
  }
  if (!added) return { ok: true, added: 0 };
  const r = saveAppData(file, JSON.stringify(next), { now });
  return { ...r, added, gc: collectPages(file, { now }) };
}

// One-time import of v5.63.7/8 held ink (workspace/apps/notes HELD_PATH, removed in v5.64): each row
// {id:'<note>::<page>::<tab>', strokes} joins entry-<note>.json as pending adds with content ids (imAssignIds), so
// a stroke that release already merged into its note gets the SAME id there and is not doubled, and one the user
// erased since (tombstoned) does not return. Its whole content is then written to held-ink.imported.json, the
// record that the import ran and the backup, before held-ink.json goes. A row whose note is not on the node stays in a
// held-ink.json written back with only those rows, for the next try.
export const LEGACY_HELD_FILE = 'held-ink.json';
export const LEGACY_HELD_DONE = 'held-ink.imported.json';
export function importLegacyHeldInk(dir, { now = Date.now(), keepDays = TOMBSTONE_KEEP_DAYS } = {}) {
  const f = path.join(dir, LEGACY_HELD_FILE);
  if (!fs.existsSync(f)) return null;
  const doc = readNoteJson(f), byNote = new Map(), keep = [];
  for (const g of Array.isArray(doc && doc.pages) ? doc.pages : []) {
    const [note, pid] = String(g && g.id || '').split('::');
    if (!note || !pid || !/^[A-Za-z0-9_-]{1,64}$/.test(note) || !Array.isArray(g.strokes) || !g.strokes.length) continue;
    const pg = { strokes: g.strokes.filter((s) => s && typeof s === 'object' && Array.isArray(s.p)).map((s) => ({ ...s })) };
    imAssignIds(pg);
    const adds = byNote.get(note) || {}; (adds[pid] || (adds[pid] = [])).push(...pg.strokes); byNote.set(note, adds);
    byNote.get(note).$rows = (byNote.get(note).$rows || []).concat([g]);
  }
  let added = 0, notes = 0;
  for (const [note, adds] of byNote) {
    const rows = adds.$rows; delete adds.$rows;
    const target = path.join(dir, `entry-${note}.json`);
    if (fs.existsSync(target) && !plainFile(target)) continue;   // a link: never written through (its rows stay in the record)
    try {   // in requests the size the adds route takes (GPT r2)
      const list = Object.entries(adds).flatMap(([pid, ss]) => ss.map((s) => [pid, s]));
      for (let i = 0; i < list.length; i += ADD_MAX_STROKES) { const part = {}; for (const [pid, s] of list.slice(i, i + ADD_MAX_STROKES)) (part[pid] || (part[pid] = [])).push(s);
        added += applyAdds(target, part, { now, keepDays }).added; }
      notes++; }
    catch (e) { if (e.code === 'no_note') keep.push(...rows); else if (e.code !== 'note_deleted') throw e; }
  }
  saveAppData(path.join(dir, LEGACY_HELD_DONE), JSON.stringify({ ...doc, importedAt: now, added, notes }), { now });   // the record, whole
  if (keep.length) saveAppData(f, JSON.stringify({ v: 1, id: 'held-ink', pages: keep }), { now });
  else { dropPages(f); fs.rmSync(f, { force: true }); fs.rmSync(backupPathFor(f), { force: true }); }
  return { added, notes, kept: keep.length };
}
// Before a read or save of a note: the import above, once, for the note's folder. Answers null when there is
// nothing to import; never throws (a failed import keeps held-ink.json for the next request and is audited by
// the caller from the error it answers).
// Only in an app's own data folder (<workspace>/data/<slug>, opts.dataRoot = <workspace>/data), and only over plain
// files: a link there is never followed (the save routes' rule, GPT r1).
const isLink = (f) => { try { return fs.lstatSync(f).isSymbolicLink(); } catch { return false; } };
const plainFile = (f) => { try { const st = fs.lstatSync(f); return st.isFile() && !st.isSymbolicLink(); } catch { return false; } };
export function importHeldBeside(file, opts) {
  const dir = path.dirname(file);
  if (!opts || !opts.dataRoot || path.dirname(dir) !== path.resolve(opts.dataRoot) || path.basename(dir).startsWith('.')) return null;
  if (!plainFile(path.join(dir, LEGACY_HELD_FILE))) return null;
  for (const f of [LEGACY_HELD_DONE, LEGACY_HELD_DONE + '.bak']) { const p = path.join(dir, f); if (fs.existsSync(p) || isLink(p)) { if (!plainFile(p)) return null; } }   // the record is never written through a link (GPT r5)
  try { if (fs.lstatSync(dir).isSymbolicLink() || fs.realpathSync(dir) !== path.join(fs.realpathSync(opts.dataRoot), path.basename(dir))) return null; }
  catch { return null; /* gone meanwhile: nothing to import */ }   // a linked app folder is never written through (GPT r2)
  try { return importLegacyHeldInk(dir, opts); } catch (e) { return { error: String(e.message || e) }; }
}
