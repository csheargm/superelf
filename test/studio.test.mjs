import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { rmTemp } from './helpers-tmp.mjs';
import { studio } from '../lib/studio.mjs';
import { CONFIRM_TTL_MS } from '../lib/app-edit-confirm.mjs';
import { appContract } from '../lib/config.mjs';
import { APPEND_SYSTEM_PROMPT_MAX } from '../lib/runner.mjs';
import { fileURLToPath } from 'node:url';
import { hasAskAi } from '../lib/demo-askai.mjs';

const account = (t, id = 'sam', role = 'member') => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-studio-'));
  t.after(() => rmTemp(workspace));
  return { id, role, workspace };
};
const file = (u, slug, name = 'index.html') => path.join(u.workspace, 'apps', slug, name);
const read = (u, slug) => fs.readFileSync(file(u, slug), 'utf8');
const page = '<!doctype html><html><body><main id="app">Test counter</main><script>let n=0;</script></body></html>';
const build = (html = page, meta = {}) => '```json\n' + JSON.stringify({ title: 'Counter', slug: 'counter', ...meta }) + '\n```\n```html\n' + html + '\n```';
const patch = (find, replace) => JSON.stringify({ changes: [{ find, replace }] });
const count = { name: 'Count', steps: [{ click: '#add' }, { expect: '1', target: '#total' }] };
const plan = JSON.stringify({ checks: [count] });
const model = (...replies) => ({ generate: async () => replies.shift() });
const deps = { contract: 'APP RULES', preview: html => html.replace('<!--PA_CHAT_UI-->', 'EXPANDED') };
const draft = (u, reply = build(), opts = {}, d = {}) => studio(u, { action: 'draft', message: 'Make a counter', ...opts },
  { ...deps, ...model(plan, reply), ...d });
const install = (u, pending) => studio(u, { action: 'install', draft: pending.draft, passed: pending.checks?.length });
const undo = (u, slug) => studio(u, { action: 'undo', slug });

test('create → refine → install once → edit → undo preserves own data and never sends data to model', async t => {
  const u = account(t);
  const a = await draft(u);
  assert.equal(a.editing, false);
  assert.match(a.html, /EXPANDED/);
  assert.equal(fs.existsSync(file(u, a.slug)), false);
  const b = await draft(u, patch('Test counter', 'My counter'), { draft: a.draft });
  assert.equal((await install(u, a)).ok, false);
  assert.deepEqual(await install(u, b), { ok: true, title: 'Counter', slug: 'counter', canUndo: false });
  assert.equal((await install(u, b)).ok, false);
  const original = read(u, 'counter');
  assert.match(original, /My counter/);
  assert.match(original, /Content-Security-Policy/);
  assert.ok(hasAskAi(original));
  const data = path.join(u.workspace, 'data/counter');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, 'data.json'), '{"token":"private text"}');
  const calls = [];
  const c = await draft(u, null, { slug: 'counter', message: 'undo', model: 'sample' }, {
    generate: async (user, input) => calls.push(input) === 1 ? plan : patch('My counter', 'Our counter'),
  });
  assert.equal(c.editing, true);
  assert.equal(calls.length, 2);
  for (const args of calls) {
    assert.equal(args.model, 'sample');
    assert.equal(JSON.parse(args.prompt).page, original);
    assert.doesNotMatch(args.prompt, /private text/);
  }
  assert.equal(read(u, 'counter'), original);
  assert.equal((await install(u, c)).canUndo, true);
  assert.match(read(u, 'counter'), /Our counter/);
  assert.equal((await studio(u, { action: 'list' })).apps[0].canUndo, true);
  assert.equal((await undo(u, 'counter')).canUndo, false);
  assert.equal(read(u, 'counter'), original);
  assert.equal((await undo(u, 'counter')).ok, false);
  assert.equal(fs.readFileSync(path.join(data, 'data.json'), 'utf8'), '{"token":"private text"}');
});

test('built-in Journal copy patches current working source and keeps the original private, untouched and unshared', async t => {
  const u = account(t, 'owner', 'owner');
  fs.mkdirSync(path.dirname(file(u, 'notes')), { recursive: true });
  const html = fs.readFileSync(new URL('../workspace.example/apps/notes/index.html', import.meta.url), 'utf8') + '<!-- local-change -->';
  fs.writeFileSync(file(u, 'notes'), html);
  fs.writeFileSync(file(u, 'notes', 'meta.json'), '{"title":"Journal","shared":true,"ownBar":true}');
  const preview = await draft(u, patch('<!-- local-change -->', '<!-- local-change --><!-- added -->'), { slug: 'notes', fork: false });
  assert.equal(preview.editing, false);
  assert.equal((await install(u, preview)).ok, true);
  assert.equal(read(u, 'notes'), html);
  assert.match(read(u, preview.slug), /local-change --><!-- added/);
  assert.equal(JSON.parse(fs.readFileSync(file(u, preview.slug, 'meta.json'))).shared, undefined);
  assert.equal((await undo(u, 'notes')).ok, false);
});

test('roles, workspace, identity, client-supplied code, stale preview and replay all checked', async t => {
  const a = account(t), b = account(t, 'pat');
  const p = await draft(a);
  for (const other of [b, { ...a, role: 'guest' }, { ...a, role: 'owner' }, { ...a, demo: true }, { ...b, id: a.id }, { ...a, id: b.id }]) {
    assert.equal((await install(other, p)).ok, false);
  }
  assert.equal((await studio(a, { action: 'install', draft: p.draft, html: 'override' })).ok, false);
  assert.equal((await studio(a, { action: 'install', draft: p.draft, workspace: b.workspace })).ok, false);
  assert.equal((await draft(b, null, { slug: '../sam' })).ok, false);
  assert.equal((await install(a, p)).ok, true);
  assert.deepEqual((await studio(b, { action: 'list' })).apps, []);
  assert.equal((await undo(b, 'counter')).ok, false);
  const q = await draft(a, patch('Test counter', 'Revised'), { slug: 'counter' });
  fs.appendFileSync(file(a, 'counter'), 'other edits');
  assert.equal((await install(a, q)).code, 'stale');
  assert.match(read(a, 'counter'), /other edits/);
  const r = await draft(a);
  assert.equal((await studio(a, { action: 'discard', draft: r.draft })).ok, true);
  assert.equal((await install(a, r)).ok, false);
  const s = await draft(a);
  const later = Date.now() + CONFIRM_TTL_MS;
  t.mock.method(Date, 'now', () => later);
  assert.equal((await install(a, s)).code, 'stale');
});

test('reject broken scripts, ambiguous patches, external links on disk and occupied targets', async t => {
  const u = account(t), other = account(t, 'other');
  assert.equal((await draft(u, build(page.replace('let n=0', 'let =')))).code, 'invalid_page');
  const p = await draft(u);
  assert.equal((await draft(u, patch('main', 'section'), { draft: p.draft })).ok, false);
  fs.mkdirSync(path.dirname(file(u, 'counter')), { recursive: true });
  fs.writeFileSync(file(u, 'counter'), 'a concurrent creation');
  assert.equal((await install(u, p)).ok, false);
  assert.equal(read(u, 'counter'), 'a concurrent creation');
  assert.equal((await install(other, await draft(other))).ok, true);
  fs.linkSync(file(other, 'counter'), file(u, 'counter', 'meta.json'));
  assert.equal((await draft(u, patch('Test counter', 'Other'), { slug: 'counter' })).ok, false);
  const linked = account(t, 'linked');
  fs.symlinkSync(path.join(other.workspace, 'apps'), path.join(linked.workspace, 'apps'), 'junction');
  assert.equal((await studio(linked, { action: 'list' })).ok, false);
  assert.equal((await draft(linked)).ok, false);
});

test('clarification, invalid JSON and unsupported checks stop before writing code', async t => {
  const u = account(t), question = 'Which units?';
  let calls = 0;
  const respond = reply => draft(u, null, {}, { generate: async () => { calls++; return reply; } });
  assert.deepEqual(await respond(JSON.stringify({ question })), { ok: true, question });
  assert.equal(calls, 1);
  const invalid = [
    'wrong JSON', '{}', '{"checks":[]}', JSON.stringify({ checks: Array(9).fill(count) }),
    ...[
      [{ evaluate: 'script' }, { expect: 'result' }],
      [{ click: '#add' }, { expect: '1', target: 'body *' }],
      [{ reload: true }, { expect: '1' }],
      [{ fill: '#number', value: 1 }, { expect: '1' }],
      [{ click: '#x' }, { expect: '1', click: '#x' }],
      [{ click: '#x' }, { reload: true }],
    ].map(steps => JSON.stringify({ checks: [count, { name: 'Invalid', steps }] })),
  ];
  for (const raw of invalid) assert.equal((await respond(raw)).code, 'invalid_checks');
  assert.equal(calls, 1 + invalid.length);
  assert.equal(fs.existsSync(file(u, 'counter')), false);
  const err = await draft(u, null, {}, { generate: () => { throw new Error('private'); } });
  assert.equal(err.ok, false);
  assert.doesNotMatch(err.error, /private/);
});

test('planner defines outcomes first, writer cannot lower them, revision retains user goal and sample checks', async t => {
  const u = account(t), calls = [];
  const contract = appContract(fileURLToPath(new URL('..', import.meta.url)));
  const checks = [{ name: 'Save', steps: [{ fill: '#task', value: 'Read' }, { click: '#save' }, { reload: true }, { expect: 'Read', target: '#item' }] }];
  const json = '```json\n' + JSON.stringify({ checks }) + '\n```';
  const replies = [json, build(page, { checks: [count] }), json, patch('Test counter', 'Weekly list')];
  const d = { contract, generate: async (user, input) => { calls.push(input); return replies.shift(); } };
  const message = 'Save my tasks';
  const a = await draft(u, null, { message }, d);
  assert.deepEqual(a.checks, checks);
  const b = await draft(u, null, { draft: a.draft, message: 'Rename my list' }, d);
  assert.deepEqual(b.checks, checks);
  assert.equal(calls.length, 4);
  for (const call of calls) assert.ok(call.system.length < APPEND_SYSTEM_PROMPT_MAX);
  const [first, write, revise, edit] = calls.map(c => JSON.parse(c.prompt));
  assert.equal(first.request, message);
  assert.equal(first.page, null);
  assert.deepEqual(write.checks, checks);
  assert.deepEqual(revise.previousChecks, checks);
  assert.equal(revise.originalRequest, message);
  assert.equal(edit.originalRequest, message);
  assert.equal(edit.request, 'Rename my list');
  assert.deepEqual(edit.checks, checks);
});

test('a draft needs all checks and one scoped repair uses the same examples without planning again', async t => {
  const u = account(t), other = account(t, 'other');
  const a = await draft(u);
  for (const passed of [undefined, 0, 2, '1', true]) {
    assert.equal((await studio(u, { action: 'install', draft: a.draft, passed })).code, 'unchecked');
  }
  assert.equal(fs.existsSync(file(u, a.slug)), false);
  const calls = [];
  const repair = (who, id, failures) => studio(who, { action: 'repair', draft: id, failures }, {
    ...deps, generate: async (user, input) => {
      calls.push(JSON.parse(input.prompt));
      return JSON.stringify({ changes: [{ find: 'let n=0', replace: 'let n=1' }], checks: [] });
    },
  });
  const failures = [{ check: 0, step: 1, actual: '0' }];
  assert.equal((await repair(other, a.draft, failures)).code, 'stale');
  for (const invalid of [[], [{ check: 1, step: 0 }], [{ check: -1, step: 0 }], [{ check: 0, step: 2 }], [...failures, ...failures]]) {
    assert.equal((await repair(u, a.draft, invalid)).code, 'invalid');
  }
  assert.equal(calls.length, 0);
  const b = await repair(u, a.draft, failures);
  assert.equal(b.repaired, true);
  assert.deepEqual(b.checks, a.checks);
  assert.deepEqual(calls[0].checks, a.checks);
  assert.deepEqual(calls[0].failures, failures);
  assert.equal((await install(u, a)).code, 'stale');
  assert.equal((await repair(u, b.draft, failures)).code, 'repair_used');
  assert.equal(calls.length, 1);
  assert.equal((await install(u, b)).ok, true);
  assert.match(read(u, b.slug), /let n=1/);
});

// Nightly review 2026-12-30: a name after a comma in one declaration was not read as a constant.
test('an edit cannot rename a PAStore file named by a later constant of one declaration', async t => {
  for (const decl of ["const A='a', IDX_FILE='sessions.json';", "const n=1,\n  IDX_FILE = 'sessions.json';"]) {
    const u = account(t);
    const source = page.replace('let n=0;', decl + ' const f=PAStore.file(IDX_FILE);');
    assert.equal((await install(u, await draft(u, build(source)))).ok, true);
    const original = read(u, 'counter');
    const change = await draft(u, patch('sessions.json', 'other.json'), { slug: 'counter' });
    assert.equal(change.code, 'storage_changed');
    assert.equal(read(u, 'counter'), original);
    assert.equal((await draft(u, patch('Test counter', 'Sessions'), { slug: 'counter' })).ok, true, 'an edit that keeps the file passes');
  }
});

test('an edit cannot silently rename the installed PAStore file or discard the prior valid draft', async t => {
  const u = account(t);
  const source = page.replace('let n=0;', "const IDX_FILE='sessions.json'; const f=PAStore.file(IDX_FILE), g=PAStore.file('notes.md',{});");
  assert.equal((await install(u, await draft(u, build(source)))).ok, true);
  const original = read(u, 'counter');
  const edit = await draft(u, patch('Test counter', 'Sessions'), { slug: 'counter' });
  assert.equal(edit.editing, true);
  for (const path of ['sessions.json', 'notes.md']) {
    const change = await draft(u, patch(path, 'other.json'), { draft: edit.draft });
    assert.equal(change.code, 'storage_changed');
    assert.equal(read(u, 'counter'), original);
  }
  assert.equal((await install(u, edit)).ok, true);
  assert.match(read(u, 'counter'), /Sessions/);
  assert.equal((await undo(u, 'counter')).ok, true);
  assert.equal(read(u, 'counter'), original);
});

// Nightly review 2026-12-31: a preview refused while it is being built gets the same answer as one measured after.
test('a preview that would grow past its limit is answered as too large, and other build faults stay faults', async t => {
  const u = account(t);
  const { PAGE_TOO_LARGE } = await import('../lib/app-page.mjs');
  const large = await draft(u, build(), {}, { preview: () => { throw new Error(PAGE_TOO_LARGE); } });
  assert.equal(large.ok, false);
  assert.equal(large.code, 'oversize');
  const broken = await draft(u, build(), {}, { preview: () => { throw new Error('component unavailable'); } });
  assert.equal(broken.code, 'studio_failed');
  assert.equal((await draft(u)).ok, true, 'a later draft of the same account still works');
});
