// 换成最新内置版 · Use the latest built-in version (owner report 2026-12-20, "Curl paging is not alive in private node").
// The start-up update (lib/builtin-app-update.mjs) never overwrites a page the user edited: an unknown hash is left
// alone, so an app changed once through 改这个应用 · Change this app stopped following releases, and nothing offered a
// way back. This is that way back, ON REQUEST: the app's ⋯ shows the item only when this module says so, and taking it
//   · keeps the current app folder as an undo copy through the SAME mechanism as an edit turn (lib/app-edit.mjs
//     beginAppEdit / finishAppEdit: busy lock, snapshot, inline checks, rollback on a failed check), so
//     撤销上次修改 · Undo last change brings the user's page back;
//   · writes the built-in index.html only, through the ONE writer the start-up update uses (writeBuiltinPage);
//     data/<slug>/ is never touched, meta.json keeps every field.
// Afterwards the page's hash is a known repo version, so later releases update it automatically again.
// WHICH built-in copy: the one the start-up update follows for this user (owner: the image's builtin-apps/workspace-apps;
// member: the image's member template). A node with no builtin-apps/ (a git checkout) offers nothing: its apps follow
// git. The demo follows the edit feature (guests edit their own apps there) and the visit-time follow: the member template.
import fs from 'node:fs';
import path from 'node:path';
import { BUILTIN_DIR, BUILTIN_OWNER, MEMBER_TEMPLATE, VERSIONS_FILE, PAGE, sha256, writeBuiltinPage } from './builtin-app-update.mjs';
import { appEditOf, appEditable, beginAppEdit, finishAppEdit, pageProblems, pageReadable, EDIT_PAGE_MAX_BYTES } from './app-edit.mjs';

export const TAKE_REQUEST = '换成最新内置版 · Use the latest built-in version';   // the history line of the change (lib/app-history.mjs)
const ROUTE_RE = /^\/api\/apps\/([^/]+)\/builtin$/;
const STALE = '这个应用页面刚刚变了，请重新打开 ⋯ 再试 · This app\'s page changed just now; open ⋯ again and retry';

// The folder of built-in app pages this user's apps follow, or null when there is none.
export function builtinSource({ root, demo, role }) {
  if (demo) return path.join(root, MEMBER_TEMPLATE);
  if (!fs.existsSync(path.join(root, BUILTIN_DIR))) return null;
  return role === 'owner' ? path.join(root, BUILTIN_DIR, BUILTIN_OWNER) : path.join(root, MEMBER_TEMPLATE);
}

// The built-in page for slug (a Buffer), or null: absent, not a plain file, or not a usable page (empty, or over the
// edit size cap: a broken image must never replace a working app; nightly 2026-12-21). The size is read before the file.
function builtinPage(src, slug) {
  if (!src) return null;
  const f = path.join(src, slug, PAGE);
  try {
    const st = fs.lstatSync(f);
    if (!st.isFile() || st.size > EDIT_PAGE_MAX_BYTES) return null;
    const buf = fs.readFileSync(f);
    return pageReadable(buf.toString('utf8')) ? buf : null;
  } catch { return null; /* no built-in copy of this app */ }
}

// THE RULE: offered when the app has a built-in counterpart, the installed page is a plain file reached with no link
// (appEditable, the edit routes' own test), and its page is neither the current built-in page nor a known repo version
// (a known one is updated by the next start without asking). → {next: the built-in page to write, have: the installed
// page's hash}, or null.
export function builtinOffer({ src, appsDir, slug, known }) {
  const next = builtinPage(src, slug);
  if (!next || !appEditable(appsDir, slug)) return null;
  const have = sha256(fs.readFileSync(path.join(appsDir, slug, PAGE)));
  return have === sha256(next) || (known[slug] || []).includes(have) ? null : { next, have };
}
const readKnown = () => JSON.parse(fs.readFileSync(VERSIONS_FILE, 'utf8'));

// Take it. edit: appEditOf's record (the guards already passed). → {applied, text, version?, problems?}
export function takeBuiltin(edit, next, { wsDir }) {
  Object.assign(edit, { confirmed: true, undo: false, superelf: false, plan: TAKE_REQUEST, request: TAKE_REQUEST });
  const ctx = beginAppEdit(edit, { wsDir });   // throws {status:409} while an edit of this app runs
  // The built-in page is the trusted release: a problem it has by itself never refuses the take (review B1: 14 of 21
  // owner pages trip 'text under 12px', so an edit that fixed that made every take fail). Only what the take would
  // break beyond the page (meta.json, the app's data) still rolls it back. AI edits keep every check (finishAppEdit).
  // Never an empty or oversized page (the route never offers one: builtinPage): for any other caller that one problem is
  // not forgiven, so the checks roll the take back.
  const html = next.toString('utf8');
  if (pageReadable(html)) ctx.had = [...ctx.had, ...pageProblems(html)];
  try { writeBuiltinPage(edit.dir, next); }
  catch (e) { edit.stopped = true; finishAppEdit(edit, ctx, { wsDir }); throw e; }   // rolled back, then reported (R5)
  const r = finishAppEdit(edit, ctx, { wsDir });
  return { applied: !!r.line.applied, text: r.note, version: r.line.version, problems: r.line.problems };
}

// GET → {ok, offer, have}; POST ?have=<the hash the offer named> → takes it. A confirm made for another page (an edit
// or a take since the menu opened) is refused 409 'stale', never replacing that newer page (review N3).
// The SAME guards as 撤销 · Undo (appEditOf: owner or member on their own apps, a good slug, no link on the way, never
// from an app page). deps: {user, root, demo, appsDir, wsDir, have, send, audit}.
export function handleBuiltinTakeRoute(req, res, p, deps) {
  const m = ROUTE_RE.exec(p);
  if (!m || (req.method !== 'GET' && req.method !== 'POST')) return false;
  const { user, send } = deps, json = (code, body) => { send(res, code, 'application/json', JSON.stringify(body)); return true; };
  try {
    let slug; try { slug = decodeURIComponent(m[1]); } catch { slug = ''; /* a malformed escape: refused as a bad slug below */ }
    const edit = appEditOf({ user, body: { edit: slug, message: '' }, headers: req.headers, appsDir: deps.appsDir, members: true });
    const o = builtinOffer({ src: builtinSource({ root: deps.root, demo: deps.demo, role: user.role }), appsDir: deps.appsDir, slug: edit.slug, known: readKnown() });
    if (req.method === 'GET') return json(200, o ? { ok: true, offer: true, have: o.have } : { ok: true, offer: false });
    if (!o) return json(409, { error: '这个应用已是内置版，或没有内置版 · This app is already the built-in version, or has none', code: 'not_offered' });
    if (deps.have !== o.have) return json(409, { error: STALE, code: 'stale' });
    const r = takeBuiltin(edit, o.next, { wsDir: deps.wsDir });
    deps.audit('app-builtin-take', { who: user.id, app: edit.slug, applied: r.applied });
    return json(r.applied ? 200 : 422, r.applied ? { ok: true, text: r.text, version: r.version } : { error: r.text, code: 'checks_failed', problems: r.problems });
  } catch (e) {
    if (!e.status) throw e;   // not a refusal: the server's own error handler reports it
    return json(e.status, { error: e.message, code: e.code });
  }
}
