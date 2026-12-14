// PAOffline.read with o.fresh (web/offline-client.js): a notebook this device already holds answers from here at once,
// the node is asked behind it, and the app is told only when the node's copy differs (owner iPhone Pencil log
// 2026-12-11: all 50 note reads went to the node, even for days already read). Same in-memory IndexedDB as offline-queue.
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
function harness() {
  const f = fakeIndexedDB(), clock = fakeClock(), line = lineStub(); let now = 1000;
  const d = { db: offDb(f.idb), uid: () => 'u1', now: () => ++now, onLine: () => true, line: () => line,
    fetchJson: async () => ({ warm_files: 10 }), remember: () => {}, recall: () => null, onNet: () => {}, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout };
  return { o: makeOffline(d), files: () => f.rows(OFF_DB, 'files') };
}
const NB1 = '{"pages":[{"id":"a"}]}', NB2 = '{"pages":[{"id":"a"},{"id":"b"}]}';
const settle = () => new Promise((r) => setTimeout(r, 20));

test('a notebook read once answers from this device next time; the node is asked behind it; equal copy: no notice', async () => {
  const h = harness(); let calls = 0; const node = async () => { calls++; return { ok: true, text: NB1 }; };
  const fresh = []; const o = { fresh: (t) => fresh.push(t) };
  assert.deepEqual(await h.o.read('notes', 'entry-x.json', node, o), { ok: true, text: NB1 }, 'CONTROL: the first read goes to the node');
  assert.equal(calls, 1);
  let gate; const slow = async () => { calls++; await new Promise((r) => { gate = r; }); return { ok: true, text: NB1 }; };
  const r = await h.o.read('notes', 'entry-x.json', slow, o);
  assert.deepEqual({ ...r, ts: 0 }, { ok: true, text: NB1, local: true, ts: 0 }, 'answered from this device while the node has not answered');
  assert.ok(r.ts > 0, 'with its row revision, so local-save can tell which copy is newer');
  gate(); await settle();
  assert.equal(calls, 2, 'the node was still asked'); assert.deepEqual(fresh, [], 'same text: the app is not told');
});

test('the node differs: the mirror takes its text and the app is told once; absence drops the copy', async () => {
  const h = harness(); const fresh = []; const o = { fresh: (t) => fresh.push(t) };
  await h.o.read('notes', 'entry-y.json', async () => ({ ok: true, text: NB1 }), o);
  assert.equal((await h.o.read('notes', 'entry-y.json', async () => ({ ok: true, text: NB2 }), o)).text, NB1);
  await settle();
  assert.deepEqual(fresh, [NB2]); assert.equal(h.files().find((r) => r.path === 'entry-y.json').text, NB2, 'the next read shows the new copy');
  await h.o.read('notes', 'entry-y.json', async () => ({ ok: false, code: 'not-found', status: 404 }), o); await settle();
  assert.deepEqual(fresh, [NB2, null]); assert.equal(h.files().some((r) => r.path === 'entry-y.json'), false);
});

test('not a notebook, or no opt-in: node first as before', async () => {
  const h = harness(); let calls = 0; const node = async () => { calls++; return { ok: true, text: '{"v":1}' }; };
  await h.o.read('notes', 'journal.json', node, { fresh: () => {} }); const r = await h.o.read('notes', 'journal.json', node, { fresh: () => {} });
  assert.equal(r.local, undefined); assert.equal(calls, 2);
  await h.o.read('notes', 'entry-z.json', async () => ({ ok: true, text: NB1 }));
  assert.equal((await h.o.read('notes', 'entry-z.json', async () => ({ ok: true, text: NB2 }))).text, NB2, 'no o.fresh: the node answers');
});

test('a late answer never rolls back a newer one', async () => {
  const h = harness(); const fresh = []; const o = { fresh: (t) => fresh.push(t) };
  await h.o.read('notes', 'entry-r.json', async () => ({ ok: true, text: NB1 }), o);
  let late; await h.o.read('notes', 'entry-r.json', () => new Promise((r) => { late = r; }), o);   // asked from NB1, answers later
  await h.o.read('notes', 'entry-r.json', async () => ({ ok: true, text: NB2 }), o); await settle();   // a newer answer lands first
  late({ ok: true, text: '{"pages":[{"id":"old"}]}' }); await settle();
  assert.equal(h.files().find((r) => r.path === 'entry-r.json').text, NB2, 'the late answer did not replace the newer one');
  assert.deepEqual(fresh, [NB2]);
});

// The Journal's idle fill (owner iPad 2026-12-13): each fill read was a fresh read, so the shell downloaded every note
// it already held again behind the copy. o.local: the copy answers and the node is NOT asked; a note this device lacks
// is read from the node once, and is not written into the warm set (the notes kept for offline stay).
test('o.local (the idle fill): a held notebook answers with NO node read behind it; a missing one reads the node and is not warmed', async () => {
  const h = harness(); let calls = 0; const node = async () => { calls++; return { ok: true, text: NB2 }; };
  const fresh = [];
  await h.o.read('notes', 'entry-l.json', async () => ({ ok: true, text: NB1 }), { fresh: (t) => fresh.push(t) });   // the note was opened once: held here
  const r = await h.o.read('notes', 'entry-l.json', node, { local: true, fresh: (t) => fresh.push(t) });
  assert.equal(r.text, NB1); assert.equal(r.local, true);
  await settle();
  assert.equal(calls, 0, 'no revalidate download for a fill read'); assert.deepEqual(fresh, []);
  const m = await h.o.read('notes', 'entry-new.json', node, { local: true, fresh: () => {} });
  assert.equal(m.text, NB2); assert.equal(calls, 1, 'a note this device lacks is read from the node');
  assert.equal(h.files().some((x) => x.path === 'entry-new.json'), false, 'and not pushed into the warm set');
  assert.match(SHELL, /fresh=m\.fresh===true\?\{local:m\.local===true,fresh:/, 'the broker passes the Journal\'s local flag');
});
test('gpt-review: o.local answers from the device while offline too, and a queued copy counts (display only)', async () => {
  const h = harness(); let calls = 0;
  await h.o.read('notes', 'entry-o.json', async () => ({ ok: true, text: NB1 }), { fresh: () => {} });
  h.o.noteNet(false);
  const r = await h.o.read('notes', 'entry-o.json', async () => { calls++; return { ok: false, code: 'network' }; }, { local: true, fresh: () => {} });
  assert.equal(r.text, NB1); assert.equal(calls, 0, 'no network try per fill read while offline');
});

// Nightly review 2026-12-14: the test above claimed to cover a write queued meanwhile and never queued one.
test('a late answer never rolls back a write queued meanwhile: the queued text stays, still queued, and the app is not told', async () => {
  const h = harness(); const fresh = []; const o = { fresh: (t) => fresh.push(t) };
  await h.o.read('notes', 'entry-q.json', async () => ({ ok: true, text: NB1 }), o);
  let late; const r = await h.o.read('notes', 'entry-q.json', () => new Promise((res) => { late = res; }), o);   // asked from NB1, answers later
  assert.equal(r.local, true, 'CONTROL: the read answered from this device, so a node answer is still on its way');
  const w = await h.o.write('notes', 'entry-q.json', NB2, async () => ({ ok: false, code: 'network' }));   // no network: the save is queued
  assert.equal(w.ok, true); assert.equal(w.offline, true, 'CONTROL (R14): the write really went to the queue');
  const row = () => h.files().find((x) => x.path === 'entry-q.json');
  assert.equal(row().queued, true);
  late({ ok: true, text: '{"pages":[{"id":"old"}]}' }); await settle();
  assert.equal(row().text, NB2, 'the queued edit is still the text here'); assert.equal(row().queued, true, 'and still waits to be sent');
  assert.deepEqual(fresh, [], 'the app is not handed the node\'s older copy over the edit');
});
