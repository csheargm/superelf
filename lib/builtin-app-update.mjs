// Built-in app updates for installed copies · 内置应用更新
// A Docker node has no git: its workspace/apps/<slug> and shared-apps/<slug> were seeded once and a
// deploy never touched them, so the owner kept an old Bible (F2-03 missing on the private node).
// The image now carries the repo's current copies under builtin-apps/ (ops/demo/Dockerfile). At start,
// an installed index.html is replaced ONLY when its sha256 is a known, unedited repo version
// (lib/builtin-app-versions.json, from tools/gen-builtin-app-versions.mjs). An unknown hash means the
// user edited the app: it is left alone and reported. Only index.html is written — never data/, never
// another file; a shelf copy's meta.json keeps every field but its `files` manifest.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { writeFileAtomic, writeJsonFile } from './atomicwrite.mjs';
import { fileManifest } from './sharedapps.mjs';
import { EDIT_PAGE_MAX_BYTES, pageReadable } from './app-edit.mjs';

export const BUILTIN_DIR = 'builtin-apps';
export const BUILTIN_OWNER = 'workspace-apps';   // the repo's workspace/apps/*/index.html
export const BUILTIN_SHARED = 'shared-apps';     // the repo's shared-apps/*/index.html
export const MEMBER_TEMPLATE = path.join('workspace.example', 'apps');   // the image's member template (kept in place by the Dockerfile)
export const VERSIONS_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'builtin-app-versions.json');
export const PAGE = 'index.html';

export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const slugsIn = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true })
  .filter((e) => e.isDirectory() && fs.existsSync(path.join(dir, e.name, PAGE))).map((e) => e.name) : []);

// The built-in page at file f (a Buffer), or null: absent, not a plain file, or not a usable page (empty, or over the edit
// size cap). A broken image must never replace a working app: the ONE test for the start-up update and for 换成最新内置版 ·
// Use the latest built-in version (lib/builtin-take.mjs; nightly 2026-12-21 and 2026-12-23). The size is read before the file.
export function usablePage(f) {
  try {
    const st = fs.lstatSync(f);
    if (!st.isFile() || st.size > EDIT_PAGE_MAX_BYTES) return null;
    const buf = fs.readFileSync(f);
    return pageReadable(buf.toString('utf8')) ? buf : null;
  } catch { return null; /* no built-in copy at this path */ }
}

// srcApps: the image's copies; destApps: the installed apps folder; known: { slug: [sha256…] }.
// Returns { updated, edited, current, broken } slug lists (broken: the image's page is empty or oversized, the installed app is kept). Throws on a filesystem error (the caller reports it).
// only: one slug (the app page being served), or every app when absent.
export function updateInstalledApps(srcApps, destApps, known, only) {
  const out = { updated: [], edited: [], current: [], broken: [] };
  for (const slug of slugsIn(srcApps)) {
    if (only && slug !== only) continue;
    const dest = path.join(destApps, slug, PAGE);
    if (!fs.existsSync(dest) || fs.lstatSync(dest).isSymbolicLink()) continue;   // not installed (or not a plain file): never added here
    const next = usablePage(path.join(srcApps, slug, PAGE));
    if (!next) { out.broken.push(slug); continue; }   // reported by the caller (R5), never written
    const have = sha256(fs.readFileSync(dest));
    if (have === sha256(next)) { refreshManifest(path.join(destApps, slug)); out.current.push(slug); continue; }   // repairs a manifest whose write failed last time
    if (!(known[slug] || []).includes(have)) { out.edited.push(slug); continue; }   // the user's edit wins
    writeBuiltinPage(path.join(destApps, slug), next);
    out.updated.push(slug);
  }
  return out;
}

// The ONE write of a built-in page into an installed app (R3): the start-up update and 换成最新内置版 · Use the latest
// built-in version (lib/builtin-take.mjs). index.html only; a shelf copy's meta.json keeps every field but its `files`.
export function writeBuiltinPage(appDir, next) {
  writeFileAtomic(path.join(appDir, PAGE), next.toString('utf8'));
  refreshManifest(appDir);
}

// A shelf copy's meta.json `files` manifest brought in line with the folder; written only when it differs, so the next
// start repairs a manifest whose write failed after the page was written (nightly 2026-12-21).
function refreshManifest(appDir) {
  const metaF = path.join(appDir, 'meta.json');
  let meta;
  try { meta = JSON.parse(fs.readFileSync(metaF, 'utf8')); }
  catch { return; /* no meta.json, or one we cannot parse: the page is updated, its user-owned meta is left as it was */ }
  // A failed write of the manifest is NOT swallowed (review N4, R5): it throws to the caller, which reports it.
  if (!meta || !meta.files) return;
  const files = fileManifest(appDir);
  if (JSON.stringify(meta.files) !== JSON.stringify(files)) writeJsonFile(metaF, { ...meta, files });
}

// Start-up step: owner workspaces, member workspaces and the shared shelf. No builtin-apps/ (a git node)
// → nothing to do. A member's workspace-<id> was seeded from workspace.example, so its built-in apps
// update from the image's workspace.example/apps (the member template) under the SAME rule: only a page
// whose hash is a known repo version is replaced; an edited page and data/ are never touched.
export function updateBuiltinApps({ root, ownerWorkspaces = [], memberWorkspaces = [], sharedDir, audit }) {
  const src = path.join(root, BUILTIN_DIR);
  if (!fs.existsSync(src)) return null;
  const known = JSON.parse(fs.readFileSync(VERSIONS_FILE, 'utf8'));
  const jobs = [...ownerWorkspaces.map((w) => [path.join(src, BUILTIN_OWNER), path.join(w, 'apps')]),
    ...memberWorkspaces.map((w) => [path.join(root, MEMBER_TEMPLATE), path.join(w, 'apps')]),
    ...(sharedDir ? [[path.join(src, BUILTIN_SHARED), sharedDir]] : [])];
  const all = [];
  for (const [from, to] of jobs) {
    const r = updateInstalledApps(from, to, known);
    if (r.updated.length || r.edited.length || r.broken.length) audit('builtin-apps-update', { dir: to, updated: r.updated, edited: r.edited, broken: r.broken });
    all.push(r);
  }
  return all;
}

// A demo visitor's workspace (seeded from workspace.example): its unedited built-in apps follow the image's member template,
// under the same rule as start-up (only a known repo version is replaced; an edited page and data/ are never touched).
// Run per visit by lib/demo-routes.mjs, because a demo node skips the start-up step (one workspace per visitor).
export function updateVisitorApps(root, workspace, known = JSON.parse(fs.readFileSync(VERSIONS_FILE, 'utf8')), only) {
  return updateInstalledApps(path.join(root, MEMBER_TEMPLATE), path.join(workspace, 'apps'), known, only);
}
