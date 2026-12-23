// 2026-12-23 review: an online save must not post over an existing unsent offline draft (the drain reconciles it).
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

test('a queued draft equal to the seen text is queued again, not posted online', async () => {
  const f = fakeIndexedDB(), clock = fakeClock(); let now = 1000;
  const d = { db: offDb(f.idb), uid: () => 'u1', now: () => ++now, onLine: () => true, line: () => lineStub(),
    fetchJson: async () => ({ warm_files: 10 }), remember: () => {}, recall: () => null, onNet: () => {}, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout };
  const o = makeOffline(d);
  await o.read('notes', 'entry-w.json', async () => ({ ok: true, text: '{"pages":[{"id":"a"}]}' }));
  const T1 = '{"pages":[{"id":"a"},{"id":"b"}]}', T2 = '{"pages":[{"id":"a"},{"id":"c"}]}';
  assert.equal((await o.write('notes', 'entry-w.json', T1, async () => ({ ok: false, code: 'network' }))).offline, true, 'CONTROL: first save queued');
  let posted = 0;
  const r = await o.write('notes', 'entry-w.json', T2, async () => { posted++; return { ok: true }; });
  assert.equal(posted, 0, 'no online POST over the unsent draft');
  assert.equal(r.offline, true);
  assert.equal(f.rows(OFF_DB, 'files').find((x) => x.path === 'entry-w.json').queued, true);
});
