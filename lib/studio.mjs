// Personal app studio. A preview is a short-lived, account-bound capability to install
// exactly one checked page. Installation accepts no client code, paths or account ids.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { slugOk, writeFileAtomic } from './webutil.mjs';
import { noLinkOnTheWay } from './appdata.mjs';
import { ownApps } from './demo-app.mjs';
import { sha256, VERSIONS_FILE } from './builtin-app-update.mjs';
import { editsLeft } from './app-versions.mjs';
import { appEditOf, appEditable, beginAppEdit, finishAppEdit, undoAppEdit, editBusyBody, VERSIONS_DIR, EDIT_PAGE_MAX_BYTES } from './app-edit.mjs';
import { writeScopedFile } from './app-edit-lane.mjs';
import { CONFIRM_TTL_MS, PLAN_MAX } from './app-edit-confirm.mjs';
import { DIFF_FILE_MAX_BYTES } from './app-history.mjs';
import { observations, planPage, WALKING_EXAMPLE } from './studio-plan.mjs';
import { generatePage, keepsStorage } from './studio-page.mjs';
import { ElfModelError } from './elf-models.mjs';
import { PAGE_TOO_LARGE } from './app-page.mjs';

const drafts = new Map(), generating = new Set();
let builtins;
const builtin = slug => Object.hasOwn(builtins ??= JSON.parse(fs.readFileSync(VERSIONS_FILE, 'utf8')), slug);
const valid = slug => typeof slug === 'string' && slugOk(slug);
const fail = (code, error) => ({ ok: false, code, error });
const stale = fail('stale', 'App changed or preview expired. Preview again. · 应用已更改或预览已过期，请重新预览');
const denied = fail('denied', 'Unavailable for this account · 此账户不可用');
const bad = fail('invalid', 'Check the request · 请检查请求');
const busy = fail('busy', 'Already working on this. Try again shortly. · 处理中，请稍后再试');
const exists = file => !!fs.lstatSync(file, { throwIfNoEntry: false });

function safeFile(file) {
  const stat = fs.lstatSync(file);
  return stat.isFile() && stat.nlink === 1 && stat.size <= DIFF_FILE_MAX_BYTES;
}

function sourceOf(ctx, slug) {
  const { appsDir, wsDir } = ctx;
  if (!valid(slug) || !appEditable(appsDir, slug)) return null;
  const page = path.join(appsDir, slug, 'index.html'), file = path.join(appsDir, slug, 'meta.json');
  if (!safeFile(page) || !noLinkOnTheWay(wsDir, file)) return null;
  let meta = {};
  if (exists(file)) {
    if (!safeFile(file)) return null;
    try { meta = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
  }
  const title = typeof meta.title === 'string' ? meta.title.slice(0, 100) : slug;
  // A shared page can be a starting point, never a publication target.
  return { slug, title, page, builtin: builtin(slug) || !!meta.shared, meta };
}

function available({ wsDir, appsDir }, slug) {
  return valid(slug) && !builtin(slug) && !exists(path.join(appsDir, slug))
    && noLinkOnTheWay(wsDir, path.join(wsDir, 'data', slug)) && !exists(path.join(wsDir, 'data', slug))
    && !exists(path.join(wsDir, VERSIONS_DIR, slug));
}
function freeSlug(ctx, name) {
  if (available(ctx, name)) return name;
  for (let n = 2; n <= 100; n++) {
    const slug = name.slice(0, 36) + '-' + n;
    if (available(ctx, slug)) return slug;
  }
  return null;
}

function current(ctx, draft) {
  if (!draft.editing && !available(ctx, draft.slug)) return false;
  if (!draft.origin) return true;
  const src = sourceOf(ctx, draft.origin);
  return src && (!draft.editing || !src.builtin) && !editBusyBody(ctx.wsDir, src.slug)
    && draft.version === sha256(fs.readFileSync(src.page)) && draft.metaVersion === sha256(JSON.stringify(src.meta));
}

async function propose(ctx, body, prior, d) {
  const { user, key, wsDir } = ctx;
  const repaired = body.action === 'repair';
  const message = repaired ? prior.message : typeof body.message === 'string' && body.message.trim();
  if (!message || message.length > PLAN_MAX) return bad;
  if (prior && !current(ctx, prior)) return stale;
  const src = !prior && body.slug ? sourceOf(ctx, body.slug) : null;
  if (!prior && body.slug && !src) return denied;
  if (src && editBusyBody(wsDir, src.slug)) return busy;
  const page = prior?.html || (src && fs.readFileSync(src.page, 'utf8'));
  if (src && !page.trim()) return bad;
  const editing = prior ? prior.editing : !!src && !src.builtin && !body.fork;
  const meta = prior?.meta || (src && { title: editing ? src.title : 'My ' + src.title, ownBar: src.meta.ownBar === true });
  const originalRequest = prior?.originalRequest || message;
  const spec = { page, request: message, originalRequest: prior?.originalRequest, model: body.model };
  let checks, failures;
  if (repaired) {
    if (prior.repaired) return fail('repair_used', '请修改要求 · Revise your request before trying another repair.');
    checks = prior.checks;
    failures = observations(checks, body.failures);
    if (!failures) return bad;
    prior.repaired = true;
  } else {
    const plan = await planPage(user, { ...spec, previousChecks: prior?.checks }, d);
    if (!plan) return fail('invalid_checks', '未生成有效测试，请提供示例 · No valid checks. Give an example of the expected result.');
    if (plan.question) return { ok: true, question: plan.question };
    checks = plan.checks;
  }
  const result = await generatePage(user, { ...spec, meta, checks, failures }, d);
  if (!result) return fail('invalid_page', 'No usable change. Try a smaller request. · 修改未通过检查，请尝试更小的改动');
  if (editing && !keepsStorage(page, result.html)) {
    return fail('storage_changed', '保留原数据文件后再试 · Keep the existing data files. The saved app has not changed.');
  }
  const slug = prior?.slug || (editing ? src.slug : freeSlug(ctx, src ? src.slug.slice(0, 32) + '-copy' : result.meta.slug));
  if (!slug) return fail('name_taken', 'Choose another app name · 请换个应用名');
  const draft = {
    ...result, id: randomUUID(), slug, editing, message, originalRequest, repaired, expires: Date.now() + CONFIRM_TTL_MS,
    origin: prior?.origin || src?.slug, version: prior?.version || (src && sha256(page)),
    metaVersion: prior?.metaVersion || (src && sha256(JSON.stringify(src.meta))),
  };
  if (!noLinkOnTheWay(wsDir, ctx.appsDir) || !current(ctx, draft)) return stale;
  let html = null;
  try { html = d.preview(result.html); }
  catch (e) { if (e?.message !== PAGE_TOO_LARGE) throw e; }   // refused while building: the same answer as the check below
  if (html === null || Buffer.byteLength(html) > EDIT_PAGE_MAX_BYTES) return fail('oversize', 'Preview too large · 预览过大');
  drafts.set(key, draft);
  return { ok: true, draft: draft.id, slug, editing, title: result.meta.title, html, checks, repaired };
}

function create(ctx, draft) {
  const dir = path.join(ctx.appsDir, draft.slug);
  fs.mkdirSync(ctx.appsDir, { recursive: true });
  fs.mkdirSync(dir); // exclusive: never replace a page created after the preview
  try {
    const { title, desc, icon, ownBar } = draft.meta;
    writeFileAtomic(path.join(dir, 'meta.json'), JSON.stringify({ title, desc, icon, ownBar, madeBy: 'studio' }, null, 2));
    writeFileAtomic(path.join(dir, 'index.html'), draft.html);
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw e;
  }
  return { ok: true, slug: draft.slug, title: draft.meta.title, canUndo: false };
}

function update(ctx, slug, draft) {
  const { wsDir, appsDir, user } = ctx;
  const src = sourceOf(ctx, slug);
  if (!src || src.builtin || !noLinkOnTheWay(wsDir, path.join(wsDir, 'data', slug))) return denied;
  if (editBusyBody(wsDir, slug)) return busy;
  // Keep natural language out of command parsing. Only an explicit undo action may undo.
  const edit = appEditOf({ user, body: { edit: slug }, headers: {}, appsDir, members: true });
  if (!draft) {
    if (!undoAppEdit(edit, { wsDir }).line.undone) return stale;
  } else {
    Object.assign(edit, { confirmed: true, request: draft.message });
    const snapshot = beginAppEdit(edit, { wsDir });
    let result;
    try { writeScopedFile(wsDir, slug, 'index.html', draft.html); }
    finally { result = finishAppEdit(edit, snapshot, { wsDir }); }
    if (!result.line.applied) return stale;
  }
  return { ok: true, slug, title: src.title, canUndo: editsLeft(path.join(wsDir, VERSIONS_DIR), slug) > 0 };
}

export async function studio(user, body, d) {
  if (!user?.id || !user.workspace || user.demo || !['owner', 'member'].includes(user.role)) return denied;
  if (!body || Object.keys(body).some(k => !['action', 'slug', 'message', 'model', 'fork', 'draft', 'failures', 'passed'].includes(k))) return bad;
  if ((body.failures !== undefined && body.action !== 'repair') || (body.passed !== undefined && body.action !== 'install')) return bad;
  const wsDir = user.workspace, appsDir = path.join(wsDir, 'apps');
  const key = JSON.stringify([user.id, user.role, wsDir]), ctx = { user, wsDir, appsDir, key };
  try {
    if (!noLinkOnTheWay(wsDir, appsDir)) return denied;
    const root = path.join(wsDir, VERSIONS_DIR);
    if (exists(root) && !fs.lstatSync(root).isDirectory()) return denied;
    for (const [id, pending] of drafts) if (pending.expires <= Date.now()) drafts.delete(id);
    if (body.action === 'list') {
      const apps = ownApps(appsDir).map(s => sourceOf(ctx, s)).filter(Boolean).map(({ slug, title, builtin }) =>
        ({ slug, title, builtin, canUndo: !builtin && editsLeft(root, slug) > 0 }));
      return { ok: true, apps, walkingExample: WALKING_EXAMPLE };
    }
    if (generating.has(key)) return busy;
    const prior = drafts.get(key);
    if (body.action === 'draft' || body.action === 'repair') {
      if (body.action === 'repair' && (!body.draft || body.message !== undefined)) return bad;
      if (body.draft && (body.slug || body.fork)) return bad;
      if (body.draft && body.draft !== prior?.id) return stale;
      if ((body.slug && !valid(body.slug)) || (body.model !== undefined && typeof body.model !== 'string')) return bad;
      generating.add(key);
      try { return await propose(ctx, body, body.draft ? prior : null, d); }
      finally { generating.delete(key); }
    }
    if (body.action === 'undo') return update(ctx, body.slug, null);
    if (!prior || body.draft !== prior.id || (body.slug && body.slug !== prior.slug)) return stale;
    if (body.action === 'discard') { drafts.delete(key); return { ok: true }; }
    if (body.action !== 'install') return bad;
    // This is a workflow guard, not an authorization decision. The client reports
    // results; only a server-bound draft and current source authorize a write.
    if (!prior.checks.length || body.passed !== prior.checks.length) {
      return fail('unchecked', '请先通过所有测试 · Pass every check on this draft before installing.');
    }
    drafts.delete(key);
    if (!current(ctx, prior)) return stale;
    return prior.editing ? update(ctx, prior.slug, prior) : create(ctx, prior);
  } catch (e) {
    if (e instanceof ElfModelError) return fail(e.code, e.message);
    return fail('studio_failed', 'Could not complete this request. Try again. · 操作未完成，请重试');
  }
}
