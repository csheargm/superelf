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

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web', 'page-store.js');
const NAMES = ['psSplit', 'psSkeletonText', 'psIsSkeleton', 'psRefs', 'psRefMap', 'psAssemble', 'psMerge', 'psSha256', 'packStroke', 'unpackStroke', 'PS_HASH_RE', 'PS_MARK'];
// eslint-disable-next-line no-new-func
const api = new Function(`${fs.readFileSync(SRC, 'utf8')}\nreturn { ${NAMES.join(', ')} };`)();
for (const n of NAMES) if (api[n] === undefined) throw new Error(`web/page-store.js no longer defines ${n}`);
export const { psSplit, psSkeletonText, psIsSkeleton, psRefs, psRefMap, psAssemble, psMerge, psSha256, packStroke, unpackStroke, PS_HASH_RE, PS_MARK } = api;

export const SAVE_PAGES_PATH = '/api/save-pages';
export const PAGES_DIR = '.ps';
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

// Store received pages. Each must hash to its name and parse as a JSON object: a page that does not
// is refused whole, before anything is written (the sender keeps it and says so).
export function storePages(file, pages) {
  const list = Object.entries(pages && typeof pages === 'object' ? pages : {});
  for (const [hash, text] of list) {
    if (!PS_HASH_RE.test(hash) || typeof text !== 'string') throw fail('bad_data', 'bad page · 页面格式错误');
    if (sha(text) !== hash) throw fail('bad_data', `page ${hash.slice(0, 12)} does not match its hash · 页面校验失败`);
    let v; try { v = JSON.parse(text); } catch { v = null; }
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw fail('bad_data', 'page is not a JSON object · 页面不是 JSON 对象');
  }
  judgePageDir(file);
  for (const [hash, text] of list) { const f = pageFile(file, hash); if (!fs.existsSync(f)) writeFileAtomic(f, text); }
  return list.length;
}

// The node's current version as a skeleton: an old whole note is split here, its pages written,
// so a merge can keep a page of it by hash. Absent → null.
function currentSkeleton(file) {
  let raw; try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  let v; try { v = JSON.parse(raw); } catch { return null; /* unreadable: the sender's text replaces it, the .bak keeps it */ }
  if (psIsSkeleton(v)) return v;
  if (isTombstone(raw)) throw fail('note_deleted', 'this note was deleted · 此笔记已删除');   // a stale sync must not bring it back
  if (!v || typeof v !== 'object') return null;
  const s = psSplit(v);
  if (!s.split) return null;
  const hashes = s.pages.map((p) => sha(p.text));
  storePages(file, Object.fromEntries(s.pages.map((p, i) => [hashes[i], p.text])));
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
export function commitPages(file, { skel, base, pages }, { now = Date.now() } = {}) {
  if (typeof skel !== 'string') throw fail('bad_data', 'skeleton must be JSON text · 骨架必须是 JSON 文本');
  let mine; try { mine = JSON.parse(skel); } catch { throw fail('bad_data', 'skeleton is not valid JSON · 骨架不是合法的 JSON'); }
  storePages(file, pages);
  const cur = isTombstone(skel) ? null : currentSkeleton(file);   // throws note_deleted over a tombstone
  if (!psIsSkeleton(mine)) {   // a note with no pages (or a tombstone): stored whole, exactly as save-data would
    const r = saveAppData(file, skel, { now });
    if (isTombstone(skel)) dropPages(file);
    return r;
  }
  const merged = psMerge(cur, mine, base && typeof base === 'object' ? base : null);
  const missing = [...new Set(psRefs(merged).map((r) => r.hash))].filter((h) => !PS_HASH_RE.test(h) || !fs.existsSync(pageFile(file, h)));
  if (missing.length) throw fail('missing_pages', 'pages missing · 页面缺失', { missing });
  const text = JSON.stringify(merged);
  const r = saveAppData(file, text, { now });
  return { ...r, merged: text !== skel, gc: collectPages(file, { now }) };
}
