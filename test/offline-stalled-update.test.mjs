// Nightly review 2026-12-24: a stalled IndexedDB update (the nodeMoved marker) must not hold back a successful node read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHELL, OFFLINE_CORE } from './helpers-shell-broker.mjs';
import { between } from './helpers-app.mjs';
import { fakeIndexedDB, lineStub } from './helpers-offline.mjs';

const SW_BLOCK = between(SHELL, '/* ══ PA_SW_CLIENT_BEGIN', 'PA_SW_CLIENT_END ══ */');
const SW_CORE = SW_BLOCK.slice(0, SW_BLOCK.indexOf('const PASW=makeSwClient('));
// eslint-disable-next-line no-new-func
const { makeOffline, offDb } = new Function(`${SW_CORE}\n${OFFLINE_CORE}\nreturn { makeOffline, offDb };`)();

test('a read with a queued draft answers the node text although the marker update never answers', async () => {
  const real = offDb(fakeIndexedDB().idb); let stalled = 0;
  const queued = { key: 'k', queued: true, seq: 1, text: 'mine', base: 'old', ts: 1 };
  const db = { ...real, get: async () => queued,
    update: (...a) => { if (!stalled++) return new Promise(() => {}); return real.update(...a); } };
  const d = { db, uid: () => 'u1', now: () => 2000, onLine: () => true, line: () => lineStub(),
    fetchJson: async () => ({ warm_files: 10 }), remember: () => {}, recall: () => null, onNet: () => {} };
  const o = makeOffline(d);
  const r = await Promise.race([
    o.read('notes', 'a.txt', async () => ({ ok: true, text: 'node moved on' })),
    new Promise((res) => setTimeout(() => res('HUNG'), 3000))]);
  assert.notEqual(r, 'HUNG', 'the read is not held by the stalled update');
  assert.equal(stalled >= 1, true, 'CONTROL: the marker update was attempted');
});
