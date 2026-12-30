// One narrow cross-app operation. AI can suggest the two fields, never run the rule.
// Only the shell enables it. Only an actual note save can run it, never a search or OCR.
import fs from 'node:fs';
import path from 'node:path';
import { APP_DATA_MAX_BYTES, appDataFile, noLinkOnTheWay, saveAppData } from './appdata.mjs';
import { readJsonForUpdate } from './readjson.mjs';
import { writeJsonFile } from './atomicwrite.mjs';
import { sha256, usablePage, VERSIONS_FILE } from './builtin-app-update.mjs';
import { ensureIndexed, splitDataRel } from './note-search.mjs';

const sources = {
  notes: /^entry-[\w-]+\.json$/,
  'smart-notebook': /^nb\/[\w-]+\.json$/,
  bible: /^(?:general|notes\/\d+-\d+)\.json$/,
};
const validSource = s => typeof s === 'string' && Object.hasOwn(sources, s);
const validTag = t => typeof t === 'string' && /^[\p{L}\p{N}_-]{1,24}$/u.test(t);
const allowed = u => !!u?.id && !!u.workspace && ['owner', 'member'].includes(u.role) && !u.demo;
const fail = error => ({ ok: false, error });
const unavailable = '需要原版应用和任务 · Requires the original source app and Tasks';
const store = ws => path.join(ws, 'elf-connections.json');

let versions;
function original(ws, slug) {
  const file = path.join(ws, 'apps', slug, 'index.html');
  const page = noLinkOnTheWay(ws, file) && usablePage(file);
  versions ??= JSON.parse(fs.readFileSync(VERSIONS_FILE, 'utf8'));
  return !!page && versions[slug]?.includes(sha256(page));
}
function load(ws) {
  const f = store(ws);
  if (!noLinkOnTheWay(ws, f)) throw new Error('Unsafe connection file');
  return readJsonForUpdate(f, { rules: {} }, {
    expect: o => !!o?.rules && typeof o.rules === 'object' && !Array.isArray(o.rules) &&
      Object.entries(o.rules).every(([s,r]) => validSource(s) && validTag(r?.tag) && typeof r.enabled === 'boolean' && Array.isArray(r.seen)),
  });
}
function view({rules}) {
  return { ok:true, rules:Object.entries(rules).map(([source,r]) =>
    ({source, tag:r.tag, enabled:r.enabled, count:r.undo?.count || 0, error:r.error})) };
}
function tasks(ws) {
  const file = appDataFile(ws, 'data/tasks/tasks.md');
  if (!file) throw new Error('Unsafe Tasks file');
  try {
    if (fs.statSync(file).size > APP_DATA_MAX_BYTES) throw new Error('Tasks too large');
    const raw = fs.readFileSync(file);
    return { file, text:new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(raw) };
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    return { file, text:'' };
  }
}

// Delimit both ends. Autosave mustn't create a task for each unfinished word.
// Only typed content, never inferred text from photos, handwriting or AI replies.
function* tagged(rows, tag) {
  for (const row of rows) {
    for (const m of row.src.typed.matchAll(/#([\p{L}\p{N}_-]{1,24})\[([^\[\]\p{Cc}]{1,200})\]/gu)) {
      if (m[1] === tag && m[2].trim()) yield m[2].trim();
    }
  }
}
const id = text => sha256(text.normalize('NFC').toLowerCase());

async function plan(user, request, d) {
  if (typeof request !== 'string' || !request.trim() || request.length > 800) return fail('请描述需求 · Describe your rule');
  const answer = await d.generate(user, {
    system:'Return JSON only. Only supported rule: copy explicitly marked typed tasks into Tasks on save. For Journal use {"source":"notes","tag":"task"}, for Smart Notebook source "smart-notebook", for Bible notes "bible". Use a different tag only if asked. For any other request return {}.',
    prompt:request, signal:d.signal,
  });
  let p;
  try { p = JSON.parse(answer); } catch { return fail('请手动设置 · Set the rule manually'); }
  if (!validSource(p?.source) || !validTag(p.tag) || Object.keys(p).length !== 2)
    return fail('仅支持标记的任务 · Only marked tasks are supported. Choose the source and marker below.');
  return {ok:true, source:p.source, tag:p.tag};
}

export async function connections(user, body, d) {
  if (!allowed(user)) return fail('不可用 · Access denied');
  const ws = user.workspace;
  const {action, source, tag} = body || {};
  if (Object.keys(body || {}).some(k => !['action','source','tag','request'].includes(k))) return fail('不支持 · Unsupported field');
  if (action === 'plan') return plan(user, body.request, d);
  const state = load(ws);
  if (action === 'list') return view(state);
  if (!validSource(source)) return fail('请选择来源 · Choose a source');
  const r = state.rules[source];
  if (action === 'enable' && validTag(tag) && !r?.enabled) {
    if (!original(ws, source) || !original(ws, 'tasks')) return fail(unavailable);
    const {index, errors} = ensureIndexed(ws, source);
    if (errors.length || Object.values(index.files).some(f => f.error)) return fail('请检查笔记 · Some notes could not be checked');
    // Establish the baseline once on opt-in. Never import pre-existing markers or
    // replay deleted/completed tasks after disabling and re-enabling.
    // `seen` holds hashes of task text only, so the hashes belong to ONE marker. Under a new marker the old hashes
    // would hide a new task that repeats an earlier wording (nightly review 2026-12-30); the baseline below already
    // covers every task the notes hold under the new marker.
    const seen = new Set(r?.tag === tag ? r.seen : []);
    for (const t of tagged(index.records.filter(row => sources[source].test(row.path)), tag)) seen.add(id(t));
    state.rules[source] = { tag, enabled:true, seen:[...seen], undo:r?.undo };
  } else if (action === 'disable' && r) {
    r.enabled = false;
  } else if (action === 'undo' && r?.undo) {
    const {file,text} = tasks(ws);
    const before = text.slice(0, r.undo.length);
    if (!original(ws,'tasks') || sha256(text) !== r.undo.after || sha256(before) !== r.undo.before)
      return fail('任务已更改 · Tasks changed. Remove the items in Tasks instead.');
    saveAppData(file, before);
    delete r.undo;
  } else return fail('请检查规则或先停用 · Check the rule or disable it first');
  writeJsonFile(store(ws), state);
  return view(state);
}

// Share the same target, duplicate and size checks for approved one-off tasks and rules.
// Callers must save synchronously, without yielding between the read and write.
export function prepareTaskAppend(ws,pending) {
  if (!original(ws, 'tasks')) throw new Error(unavailable);
  const {file,text} = tasks(ws);
  const existing = new Set([...text.matchAll(/^- \[[ xX]\][ \t]+(.+)$/gm)].map(m => id(m[1].trim())));
  const add = pending.filter(t => !existing.has(id(t)));
  const next = text + (text && !text.endsWith('\n') ? '\n' : '') + add.map(t => '- [ ] '+t+'\n').join('');
  if (Buffer.byteLength(next) > APP_DATA_MAX_BYTES) throw new Error('Tasks too large');
  const undo = {count:add.length, length:text.length, before:sha256(text), after:sha256(next)};
  return {file,next,undo};
}

export function onIndexedNote(user, source, rel, index) {
  if (!allowed(user) || !index || !validSource(source)) return;
  const at = splitDataRel(rel);
  if (at?.slug !== source || !sources[source].test(at.relPath)) return;
  const ws = user.workspace;
  const state = load(ws), r = state.rules[source];
  if (!r?.enabled) return;
  const seen = new Set(r.seen), pending = [];
  for (const t of tagged(index.records.filter(row => row.path === at.relPath), r.tag)) {
    const key = id(t);
    if (!seen.has(key)) { seen.add(key); pending.push(t); }
  }
  if (!pending.length) return;
  // No await between reading current Tasks, appending and writing. Reserve the
  // hashes first so a restart between writes cannot cause a second append.
  try {
    if (!original(ws, source)) throw new Error(unavailable);
    const {file,next,undo}=prepareTaskAppend(ws,pending);
    state.rules[source] = {...r, seen:[...seen], undo:undo.count ? undo : r.undo, error:null};
    writeJsonFile(store(ws), state);
    if (undo.count) saveAppData(file, next);
  } catch (e) {
    state.rules[source] = {...r, error:'同步失败，请再次保存笔记 · Sync failed. Check apps and save the note again.'};
    writeJsonFile(store(ws), state);
    throw e;
  }
}
