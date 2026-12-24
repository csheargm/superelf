// Nightly review 2026-12-24: a device store that never answers the nodeMoved marker update must not hold a read
// the node has already answered. The queued draft read a moment before answers, as it does when the store is alive.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHELL, OFFLINE_CORE } from './helpers-shell-broker.mjs';
import { between } from './helpers-app.mjs';
import { fakeIndexedDB, lineStub } from './helpers-offline.mjs';

const SW_BLOCK = between(SHELL, '/* ══ PA_SW_CLIENT_BEGIN', 'PA_SW_CLIENT_END ══ */');
const SW_CORE = SW_BLOCK.slice(0, SW_BLOCK.indexOf('const PASW=makeSwClient('));
// eslint-disable-next-line no-new-func
const { makeOffline, offDb, OFF_FILES, OFF_MIRROR_WAIT_MS } = new Function(`${SW_CORE}\n${OFFLINE_CORE}\nreturn { makeOffline, offDb, OFF_FILES, OFF_MIRROR_WAIT_MS };`)();

async function readWithDraft(stall) {
  const real = offDb(fakeIndexedDB().idb); let updates = 0;
  await real.put(OFF_FILES, { key: 'u1/notes/a.txt', uid: 'u1', slug: 'notes', path: 'a.txt', queued: true, seq: 1, text: 'mine', base: 'old', ts: 1 });
  const db = { ...real, update: (...a) => { updates++; return stall ? new Promise(() => {}) : real.update(...a); } };
  const o = makeOffline({ db, uid: () => 'u1', now: () => 2000, onLine: () => true, line: () => lineStub(),
    fetchJson: async () => ({ warm_files: 10 }), remember: () => {}, recall: () => null, onNet: () => {} });
  let timer;
  const r = await Promise.race([
    o.read('notes', 'a.txt', async () => ({ ok: true, text: 'node moved on' })),
    new Promise((res) => { timer = setTimeout(() => res('HUNG'), OFF_MIRROR_WAIT_MS * 3); })]);
  clearTimeout(timer);
  return { r, updates, error: o.status().error };
}

test('CONTROL (R14): with a live store the read answers the queued draft and marks it', async () => {
  const { r, updates } = await readWithDraft(false);
  assert.equal(r.text, 'mine'); assert.equal(r.offline, true);
  assert.ok(updates >= 1, 'the marker update ran');
});

test('a store that never answers the marker update: the read still answers the draft and says why', async () => {
  const { r, updates, error } = await readWithDraft(true);
  assert.notEqual(r, 'HUNG', 'the read is not held by the stalled update');
  assert.equal(updates, 1, 'the marker update was tried once and no further store write waited on');
  assert.deepEqual({ ok: r.ok, text: r.text, offline: r.offline }, { ok: true, text: 'mine', offline: true });
  assert.match(error, /mirror update timed out/);
});
