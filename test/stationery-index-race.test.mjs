// Two devices saving background templates: a later index write by the other device must not drop ours.
// 两台设备同时保存模板：对方覆盖索引后，我们的模板仍要留在索引里。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadStationery, svg } from './helpers-stationery.mjs';

const TPL = { id: 'mine-2', name: 'dots', svg: svg('<rect width="816" height="1056" fill="#fde"/>') };

test('a background save is merged again when the other device overwrote the index', async () => {
  const files = {}; let raced = false;
  const io = {
    read: async (p) => (p in files ? { status: 'loaded', data: JSON.parse(files[p]) } : { status: 'absent', data: null }),
    write: async (p, t) => {
      files[p] = t;
      if (p === 'templates/index.json' && !raced) { raced = true; files[p] = JSON.stringify({ v: 1, ids: ['other-1'] }); }
      return { ok: true };
    },
  };
  const r = await loadStationery().store(io).saveMine(TPL, true);
  assert.equal(r.ok, true);
  const ids = JSON.parse(files['templates/index.json']).ids;
  assert.deepEqual(ids.sort(), ['mine-2', 'other-1']);
});
