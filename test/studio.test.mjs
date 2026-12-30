import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { rmTemp } from './helpers-tmp.mjs';
import { studio } from '../lib/studio.mjs';
import { CONFIRM_TTL_MS } from '../lib/app-edit-confirm.mjs';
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
const draft = (u, reply = build(), opts = {}, d = {}) => studio(u, { action: 'draft', message: 'Make a counter', ...opts },
  { contract: 'APP RULES', generate: async () => reply, preview: html => html.replace('<!--PA_CHAT_UI-->', 'EXPANDED'), ...d });
const install = (u, pending) => studio(u, { action: 'install', draft: pending.draft });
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
  let args;
  const c = await draft(u, null, { slug: 'counter', message: 'undo', model: 'sample' }, {
    generate: async (user, input) => { args = input; return patch('My counter', 'Our counter'); },
  });
  assert.equal(c.editing, true);
  assert.equal(args.model, 'sample');
  assert.equal(JSON.parse(args.prompt).page, original);
  assert.doesNotMatch(args.prompt, /private text/);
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

test('ask before generating, restrict browser steps and keep host errors private', async t => {
  const u = account(t);
  const question = 'Which units?';
  assert.deepEqual(await draft(u, JSON.stringify({ question })), { ok: true, question });
  const valid = { name: 'Add task', steps: [{ fill: '#task', value: 'Read' }, { click: '#add' }, { expect: 'Read' }] };
  const unsafe = { name: 'Not an action', steps: [{ evaluate: 'unsafe' }, { expect: 'result' }] };
  const p = await draft(u, build(page, { checks: [valid, unsafe] }));
  assert.deepEqual(p.checks, [valid]);
  const err = await draft(u, null, {}, { generate: () => { throw new Error('private'); } });
  assert.equal(err.ok, false);
  assert.doesNotMatch(err.error, /private/);
});
