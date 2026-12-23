// SCAN: every way an app page can write data passes through the shell's save backstop (docs/adr/0068 item 10).
// The backstop is the broker's record (web/app-frame.js appFrameSave): a page with a save in flight, or whose newest save of
// a path failed, is busy, so the shell does not reload itself under it. It holds only if NO write goes around it, so:
//  1. an app page has no way out but the shell: served sandboxed with no network (APP_CSP: connect-src 'none', no forms);
//  2. every broker branch that writes app data (the node's save endpoints, the device store's writes) is wrapped in
//     appFrameSave; a new write branch without it fails here;
//  3. every kind an app page or a shared component posts that names a write is one of those branches (an unknown kind is
//     refused by the broker and writes nothing), and every write helper an app uses ends in one (R14 controls below:
//     DATA.write, PAStore, storeWrite, paSaveData, PA.req('save-data'), PAChat's persist);
//  4. the derived paths exempt from the record are exactly the reviewed ones.
// Replaces the scan that looked only at pages calling PABusy.watch, which skipped every page that writes with no
// watcher (Diabetes, the Bible). Known limits: regexes over the source; test/broker-save-record.test.mjs and the flows
// in test/busy-gaps*.test.mjs are the proof of behaviour.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, SHELL } from './helpers-app.mjs';
import { APP_CSP } from '../lib/offline.mjs';

const ROOTS = ['workspace/apps', 'workspace.example/apps', 'shared-apps'];
const pages = () => {
  const out = [];
  for (const root of ROOTS) {
    const dir = path.join(ROOT, root); if (!fs.existsSync(dir)) continue;
    for (const slug of fs.readdirSync(dir)) { const f = path.join(dir, slug, 'index.html'); if (fs.existsSync(f)) out.push({ name: `${root}/${slug}`, text: fs.readFileSync(f, 'utf8') }); }
  }
  // The shared components web.mjs puts on app pages (PAStore, PANote, PAChat, …): they post from the same page.
  for (const f of fs.readdirSync(path.join(ROOT, 'web')).filter((x) => x.endsWith('.inline.html'))) out.push({ name: `web/${f}`, text: fs.readFileSync(path.join(ROOT, 'web', f), 'utf8') });
  return out;
};
const BROKER = (() => { const i = SHELL.indexOf('/* ── Broker (for sandboxed apps) ── */'), j = SHELL.indexOf('/* ── Chat log helpers ── */', i);
  assert.ok(i > 0 && j > i, 'the broker block is findable'); return SHELL.slice(i, j); })();
// The broker's branches: kind → its code, up to the next branch.
const branches = () => {
  const out = new Map(), re = /m\.kind===('([a-z-]+)'|PACacheFirst\.FLAGS_KIND)/g, at = [];
  for (const m of BROKER.matchAll(re)) at.push({ kind: m[2] || 'flags', i: m.index });
  at.forEach((b, k) => out.set(b.kind, (out.get(b.kind) || '') + BROKER.slice(b.i, k + 1 < at.length ? at[k + 1].i : BROKER.length)));
  return out;
};
// What writes app data from a branch: the node's save endpoints, the device store's writes (PALocalSave, except its
// reads and the flush of saves already recorded), or a POST to the app's own data folder.
const WRITES = [/\/api\/save-/, /PALocalSave\.(?!read\b|peek\b|flushSlug\b)\w+\(/, /appData\([^;]*method:'POST'/];
const writeBranches = () => [...branches()].filter(([, code]) => WRITES.some((w) => w.test(code))).map(([k]) => k).sort();

test('1. an app page has no way out but the shell: no network, no forms', () => {
  assert.match(APP_CSP, /\bsandbox allow-scripts\b/);
  assert.match(APP_CSP, /connect-src 'none'/, 'no fetch, XHR, beacon or socket from an app page');
  assert.match(APP_CSP, /default-src 'none'/);
  assert.doesNotMatch(APP_CSP, /allow-forms|allow-same-origin|allow-top-navigation/, 'no form post, no shell storage, no navigation of the shell');
});

test('2. every broker branch that writes app data is recorded by the backstop', () => {
  const kinds = writeBranches(), all = branches();
  assert.deepEqual(kinds, ['ink-add', 'save-data', 'save-node'], 'R14: the scan finds the write branches it knows (a new one is added here once it is recorded)');
  for (const k of kinds) assert.match(all.get(k), /appFrameSave\(fr,m\.path,PALocalSave\.\w+\(/, `${k}: the write is passed to appFrameSave as it starts`);
  assert.ok(all.size >= 30, `R14: the broker's branches were found (${all.size})`);
  for (const k of ['data', 'note-search', 'upload']) assert.ok(all.has(k) && !kinds.includes(k), `R14: ${k} is a branch and not an app data write`);
  // The record ends whatever the outcome: a write that throws is answered by the broker's catch, and counted failed.
  assert.match(SHELL, /try\{ const o=await job; ok=!!\(o&&o\.ok===true\); return o; \}[^\n]*\n\s*finally\{ e\.out--;/);
});

// The kinds a page posts: in a message ({kind:'x'}) or as the first argument of a broker helper.
const SENT = [/\bkind\s*:\s*'([a-z-]+)'/g, /(?:PA\.req|\bpa|\bbroker|\breq|\bask|paOrThrow)\(\s*'([a-z-]+)'/g];
const sentKinds = (t) => new Set(SENT.flatMap((re) => [...t.matchAll(re)].map((m) => m[1])));
const looksLikeWrite = (k) => /^(save|write|put|store|ink-add)/.test(k);

test('3. every write an app page or a shared component posts goes to a recorded branch', () => {
  const recorded = new Set(writeBranches()), shell = branches(), senders = new Map();
  for (const p of pages()) for (const k of sentKinds(p.text)) {
    if (looksLikeWrite(k)) assert.ok(recorded.has(k), `${p.name} posts '${k}', a write the backstop does not record`);
    if (recorded.has(k)) senders.set(k, [...(senders.get(k) || []), p.name]);
    if (looksLikeWrite(k) || recorded.has(k)) assert.ok(shell.has(k), `${p.name}: '${k}' is a broker kind`);
  }
  const saveData = senders.get('save-data') || [];
  // R14: the scan sees the writers the review named, each by its own helper, with no watcher needed.
  for (const name of ['workspace/apps/diabetes', 'workspace.example/apps/diabetes', 'workspace/apps/bible', 'workspace.example/apps/bible',
    'shared-apps/bible', 'workspace/apps/tasks', 'workspace/apps/allergy', 'workspace/apps/daily-digest', 'web/store.inline.html', 'web/chat-ui.inline.html'])
    assert.ok(saveData.includes(name), `R14: the scan saw ${name} post save-data`);
  assert.ok((senders.get('ink-add') || []).length && (senders.get('save-node') || []).length, 'R14: and the notebook writes');
});

test('3. the write helpers the apps use each end in a save-data post (no helper of its own way out)', () => {
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  for (const dir of ['workspace/apps', 'workspace.example/apps', 'shared-apps']) {
    const b = read(`${dir}/bible/index.html`);
    assert.match(b, /const DATA=makeReader\(\{load:paLoad,save:paSave\}\);/, `${dir}/bible: DATA.write is paSave`);
    assert.match(b, /function paSave\(path,data\)\{[^]*?parent\.postMessage\(\{pa:'req',id,kind:'save-data',path,data\},'\*'\); \}\); \}/, `${dir}/bible: paSave posts save-data`);
  }
  for (const dir of ['workspace/apps', 'workspace.example/apps']) {
    assert.match(read(`${dir}/diabetes/index.html`), /async function storeWrite\(path,text\)\{\n[^\n]*\n[^\n]*\n\s*return pa\('save-data',\{path,data:text\}\);/, `${dir}/diabetes: storeWrite posts save-data`);
    assert.match(read(`${dir}/tasks/index.html`), /function paSaveData\(path,data\)\{[^\n]*kind:'save-data'/, `${dir}/tasks: paSaveData posts save-data`);
  }
  assert.match(read('web/store.inline.html'), /await ask\(\{ kind: 'save-data', what: 'data', path, data, \.\.\.\(ifRevision===undefined\?\{\}:\{ifRevision\}\) \}\)/, 'PAStore.save posts save-data');
  assert.match(read('web/chat-ui.inline.html'), /req\(\{kind:'save-data',path:opts\.persist\+'\.json'/, 'PAChat\'s persist posts save-data');
});

test('4. the derived paths exempt from the record are exactly the reviewed ones', () => {
  assert.match(SHELL, /const APP_SAVE_DERIVED=new Set\(\['allergy\/pollen\.json','daily-digest\/data\/daily-digest\/cache\.json'\]\);/);
  assert.match(SHELL, /const appSaveDerived=\(slug,p\)=>p==='face\.json'\|\|APP_SAVE_DERIVED\.has\(slug\+'\/'\+p\);/);
  // Each exempt path is written where the review found it, and by nothing that retries it (a retried write needs no exemption).
  const app = (s) => fs.readFileSync(path.join(ROOT, 'workspace/apps', s, 'index.html'), 'utf8');
  assert.match(app('allergy'), /const POLLEN_PATH = 'pollen\.json';/);
  assert.equal(app('allergy').split("broker('save-data'").length - 1, 1, 'Allergy: one write, after the check the user started');
  assert.match(app('daily-digest'), /const CACHE_PATH='data\/daily-digest\/cache\.json';/);
  assert.equal(app('daily-digest').split("pa('save-data',{path:CACHE_PATH").length - 1, 1, 'Daily Digest: one write per load or 刷新');
});
