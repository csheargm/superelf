// 每一本被请求的笔记本都要同步后才给文字 · requireSynced checks EVERY requested notebook (nightly 2026-12-23).
// web/index.html kind 'note-text' peeked only paths[0], so an unsaved edit in the second notebook was answered from the
// node's older index. The broker as shipped (helpers-shell-broker), with PALocalSave's answers stood in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHELL, loadShellBroker } from './helpers-shell-broker.mjs';
import { PATHS_MAX } from '../lib/note-text.mjs';

const ask = (b, m) => new Promise((done) => b.route(m, done));
function broker(dirty) {
  const b = loadShellBroker('http://127.0.0.1:1', { app: 'smart-notebook' });
  const peeked = [];
  b.localSave.flushSlug = async () => 'ok';
  b.localSave.peek = async (_slug, p) => { peeked.push(p); return { dirty: dirty.includes(p) }; };
  return { b, peeked };
}

test('an unsaved edit in ANY requested notebook refuses the transcript, not only in the first', async () => {
  for (const dirty of ['nb/a.json', 'nb/b.json', 'nb/c.json']) {
    const { b, peeked } = broker([dirty]);
    const r = await ask(b, { id: 1, kind: 'note-text', paths: ['nb/a.json', 'nb/b.json', 'nb/c.json'], requireSynced: true });
    assert.equal(r.ok, false, dirty); assert.equal(r.code, 'not_synced', dirty); assert.equal(r.pages, undefined);
    assert.deepEqual(peeked, ['nb/a.json', 'nb/b.json', 'nb/c.json'], 'every path is looked up');
  }
});

test('CONTROL (R14): with every notebook saved the request goes on to the node; without requireSynced nothing is peeked', async () => {
  const clean = broker([]);
  const r = await ask(clean.b, { id: 1, kind: 'note-text', paths: ['nb/a.json', 'nb/b.json'], requireSynced: true });
  assert.notEqual(r.code, 'not_synced', 'passed the gate (the node at port 1 then fails as a network error)');
  assert.equal(clean.peeked.length, 2);
  const loose = broker(['nb/b.json']);
  const r2 = await ask(loose.b, { id: 2, kind: 'note-text', paths: ['nb/a.json', 'nb/b.json'] });
  assert.notEqual(r2.code, 'not_synced'); assert.equal(loose.peeked.length, 0);
});

test('a list longer than the node reads is not proven synced; the shell cap is the node\'s PATHS_MAX', async () => {
  const m = /const NOTE_SYNC_PEEK_MAX=(\d+);/.exec(SHELL);
  assert.ok(m, 'the cap is named in the shell');
  assert.equal(Number(m[1]), PATHS_MAX);
  const { b, peeked } = broker([]);
  const r = await ask(b, { id: 1, kind: 'note-text', paths: Array.from({ length: PATHS_MAX + 1 }, (_, i) => 'nb/' + i + '.json'), requireSynced: true });
  assert.equal(r.code, 'not_synced'); assert.equal(peeked.length, 0, 'no lookups for an oversized list');
});
