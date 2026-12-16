// 数据标签 · The shell's side of the data tags (docs/adr/0060 P5): PAOffline.read sends the tag of its warm copy and
// answers that copy on a 304 (web/offline-client.js); relayCall turns a 304 into {unchanged} (web/index.html).
// Same in-memory IndexedDB as test/offline-fresh-read.test.mjs. The switch off: no tag sent, no extra store read,
// the same call and the same reply as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHELL, OFFLINE_CORE } from './helpers-shell-broker.mjs';
import { between } from './helpers-app.mjs';
import { fakeClock } from './helpers-sandbox-app.mjs';
import { fakeIndexedDB, lineStub } from './helpers-offline.mjs';

const SW_BLOCK = between(SHELL, '/* ══ PA_SW_CLIENT_BEGIN', 'PA_SW_CLIENT_END ══ */');
const SW_CORE = SW_BLOCK.slice(0, SW_BLOCK.indexOf('const PASW=makeSwClient('));
// eslint-disable-next-line no-new-func
const { makeOffline, offDb, OFF_DB } = new Function(`${SW_CORE}\n${OFFLINE_CORE}\nreturn { makeOffline, offDb, OFF_DB };`)();
function harness(on) {
  const f = fakeIndexedDB(), clock = fakeClock(), line = lineStub(), mem = new Map(); let now = 1000, gets = 0;
  const db = offDb(f.idb), counted = { ...db, get: (...a) => { gets++; return db.get(...a); } };
  const d = { db: counted, uid: () => 'u1', now: () => ++now, onLine: () => true, line: () => line, tagOn: () => on.value,
    fetchJson: async () => ({ warm_files: 10 }), remember: (k, v) => mem.set(k, JSON.stringify(v)), recall: (k) => JSON.parse(mem.get(k) || 'null'), onNet: () => {}, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout };
  return { o: makeOffline(d), row: (p) => f.rows(OFF_DB, 'files').find((r) => r.path === p), gets: () => gets, mem };
}
const NB1 = '{"pages":[{"id":"a"}]}', NB2 = '{"pages":[{"id":"a"},{"id":"b"}]}';
const settle = () => new Promise((r) => setTimeout(r, 20));
// A fake node that answers like relayCall: 304 → {ok,unchanged} when the tag sent is the text's tag.
function fakeNode(state) {
  const sent = [];
  const call = async (...args) => { sent.push(args); const tag = '"t-' + state.text.length + '"';
    if (args.length && args[0] === tag) return { ok: true, unchanged: true };
    return { ok: true, text: state.text, ...(state.tags ? { etag: tag } : {}) }; };
  return { call, sent };
}

test('switch on: the first read keeps the tag; the next read sends it and a 304 answers the copy as the node\'s own text', async () => {
  const h = harness({ value: true }), state = { text: NB1, tags: true }, n = fakeNode(state);
  const r1 = await h.o.read('notes', 'entry-a.json', n.call);
  assert.deepEqual(r1, { ok: true, text: NB1 }, 'the app never sees the tag');
  assert.deepEqual(n.sent, [[]], 'nothing held yet: no tag sent');
  assert.equal(h.row('entry-a.json').etag, '"t-' + NB1.length + '"', 'the row keeps the node\'s tag for its text');
  const r2 = await h.o.read('notes', 'entry-a.json', n.call);
  assert.deepEqual(n.sent[1], ['"t-' + NB1.length + '"'], 'the tag is sent');
  assert.deepEqual(r2, { ok: true, text: NB1 }, 'a 304: the copy, with no local or offline mark (it is the node\'s text, the same bytes)');
  state.text = NB2;
  const r3 = await h.o.read('notes', 'entry-a.json', n.call);
  assert.equal(r3.text, NB2, 'changed on the node: the new text');
  assert.equal(h.row('entry-a.json').etag, '"t-' + NB2.length + '"', 'and its own tag');
});

test('the tag goes out with no store read before the call (a hint in localStorage); a stale hint is never trusted', async () => {
  const h = harness({ value: true }), state = { text: NB1, tags: true }, n = fakeNode(state);
  await h.o.read('notes', 'entry-h.json', n.call);
  const g0 = h.gets(); await h.o.read('notes', 'entry-h.json', n.call);
  assert.deepEqual(n.sent[1], ['"t-' + NB1.length + '"']);
  assert.equal(h.gets() - g0, 1, 'one store read, after the 304 (the row\'s text), none before the call');
  // A hint that names a tag the row does not hold (another tab wrote the row meanwhile): a 304 to it is not trusted.
  h.mem.set('pa_data_tags', JSON.stringify({ 'u1/notes/entry-h.json': '"t-' + NB2.length + '"' }));
  state.text = NB2;   // the node holds NB2, whose tag the stale hint names; the row still holds NB1
  const r = await h.o.read('notes', 'entry-h.json', n.call);
  assert.deepEqual(n.sent.slice(2), [['"t-' + NB2.length + '"'], []], 'the 304 was answered by reading again with no tag');
  assert.equal(r.text, NB2, 'the node\'s text, never the row\'s NB1');
  await h.o.write('notes', 'entry-h.json', NB1, async () => ({ ok: true }));
  assert.equal(JSON.parse(h.mem.get('pa_data_tags'))['u1/notes/entry-h.json'], undefined, 'a save drops the hint with the tag');
});

test('switch off: no tag sent even when a row holds one, no extra store read, the same reply', async () => {
  const on = { value: true }, h = harness(on), state = { text: NB1, tags: true }, n = fakeNode(state);
  await h.o.read('notes', 'entry-b.json', n.call);   // a row with a tag, kept while the switch was on
  on.value = false;
  const g0 = h.gets(); const r = await h.o.read('notes', 'entry-b.json', n.call);
  assert.deepEqual(n.sent[1], [], 'call() with no argument, as before');
  assert.equal(h.gets() - g0, 1, 'one store read (after the answer, as before), none before the call');
  assert.deepEqual(r, { ok: true, text: NB1 });
});

test('a queued row never sends its tag; a save leaves its row with no tag', async () => {
  const h = harness({ value: true }), state = { text: NB1, tags: true }, n = fakeNode(state);
  await h.o.read('notes', 'entry-q.json', n.call);
  assert.ok(h.row('entry-q.json').etag);
  await h.o.write('notes', 'entry-q.json', NB2, async () => ({ ok: true }));   // saved online: the text is this device's
  assert.equal(h.row('entry-q.json').etag, undefined, 'a saved text has no node tag (the node may assemble other bytes)');
  await h.o.read('notes', 'entry-q.json', n.call);
  assert.deepEqual(n.sent[1], [], 'so the next read sends none');
  await h.o.write('notes', 'entry-q.json', NB2, async () => ({ ok: false, code: 'network' }));   // queued offline
  await h.o.read('notes', 'entry-q.json', n.call);
  assert.deepEqual(n.sent[2], [], 'a queued row sends no tag');
});

test('o.fresh: the check behind the copy sends the tag; a 304 tells nothing; a new text replaces the old tag, never keeps it', async () => {
  const h = harness({ value: true }), state = { text: NB1, tags: true }, n = fakeNode(state), fresh = [];
  const o = { fresh: (t) => fresh.push(t) };
  await h.o.read('notes', 'entry-f.json', n.call, o);
  await h.o.read('notes', 'entry-f.json', n.call, o); await settle();
  assert.deepEqual(n.sent[1], ['"t-' + NB1.length + '"']); assert.deepEqual(fresh, [], 'a 304: no notice');
  state.text = NB2; state.tags = false;   // the node changed, and (switched off there) sends no tag
  await h.o.read('notes', 'entry-f.json', n.call, o); await settle();
  assert.deepEqual(fresh, [NB2]);
  const row = h.row('entry-f.json');
  assert.equal(row.text, NB2); assert.equal(row.etag, undefined, 'the old tag is gone with the old text (a 304 on it must never answer NB2)');
});

test('o.fresh, same text with a tag the row lacked: the tag is kept so the next check is a 304', async () => {
  const on = { value: false }, h = harness(on), state = { text: NB1, tags: true }, n = fakeNode(state);
  await h.o.read('notes', 'entry-g.json', n.call);   // read while off: the node sent a tag anyway (server on, shell off)
  on.value = true;
  await h.o.read('notes', 'entry-g.json', n.call, { fresh: () => {} }); await settle();
  assert.equal(h.row('entry-g.json').etag, '"t-' + NB1.length + '"');
});

test('relayCall: a 304 is {ok,unchanged} only for a request that sent a tag; a 200 carries the node\'s tag', () => {
  assert.match(SHELL, /if\(r\.status===304&&opt&&opt\.headers&&opt\.headers\[RELAY_TAG_ASK\]\) return \{ok:true,unchanged:true\};/);
  assert.match(SHELL, /const RELAY_TAG_ASK='if-none-match';/);
  assert.match(SHELL, /PAOffline\.read\(appSlug,m\.path,\(tag\)=>relayCall\(dataReadUrl\(appData\(m\.path\)\),tag\?\{headers:\{\[RELAY_TAG_ASK\]:tag\}\}:undefined,'text','text'\),fresh\)/, 'no tag: the same call as before (opt undefined)');
  assert.match(SHELL, /tagOn:\(\)=>PACacheFirst\.dataTag\(\)/, 'the switch is read at each read, from the one reader');
});
