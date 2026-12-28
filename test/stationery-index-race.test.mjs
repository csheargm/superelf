// Two devices saving background templates: the host has no conditional write, so the other device's index
// write can replace ours. The save reads the index back and merges again.
// 两台设备同时保存模板：对方覆盖索引后，我们的模板仍要留在索引里。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadStationery, svg, replaceOnce } from './helpers-stationery.mjs';

const TPL = { id: 'mine-2', name: 'dots', group: 'stationery', audience: 'any', dark: false,
  safe: { x: 100, y: 100, w: 600, h: 300 }, lines: { gap: 100, top: 150, color: '#cccccc' }, svg: svg('<rect width="816" height="1056" fill="#ffddee"/>') };
// The other device overwrites the index right after each of our first `times` index writes.
function racedIo(times) {
  const files = {}; let left = times, writes = 0;
  return { files, writes: () => writes,
    read: async (p) => (p in files ? { status: 'loaded', data: JSON.parse(files[p]) } : { status: 'absent', data: null }),
    write: async (p, t) => {
      files[p] = t;
      if (p === 'templates/index.json') { writes++; if (left-- > 0) files[p] = JSON.stringify({ v: 1, ids: ['other-1'] }); }
      return { ok: true };
    } };
}
const idsOf = (io) => JSON.parse(io.files['templates/index.json']).ids.sort();

test('a background save is merged again when the other device overwrote the index', async () => {
  const io = racedIo(1);
  assert.deepEqual(await loadStationery().store(io).saveMine(TPL, true), { ok: true });
  assert.deepEqual(idsOf(io), ['mine-2', 'other-1'], 'both devices’ templates are listed');
  assert.equal(io.writes(), 2, 'one merge, then the read-back agrees');
});
test('MUTATION: without the read-back the other device’s write drops our template', async () => {
  const io = racedIo(1);
  const S = loadStationery({ mutate: replaceOnce('const w=await setIndexNow(next); if(!w.ok) return w;', 'return setIndexNow(next);') });
  assert.equal((await S.store(io).saveMine(TPL, true)).ok, true);
  assert.deepEqual(idsOf(io), ['other-1'], 'the control: this test can fail');
});
test('the merge is bounded, and a save that never got into the index says so (never a vacuous ok)', async () => {
  const io = racedIo(Infinity), S = loadStationery();
  const r = await S.store(io).saveMine(TPL, true);
  assert.equal(r.ok, false); assert.match(r.error, /Another device is changing the templates/);
  assert.equal(io.writes(), 3, 'INDEX_TRIES writes, then it stops');
  assert.equal(S.list().some((t) => t.id === 'mine-2'), false, 'not shown as saved');
});
test('an undisturbed background save writes the index once; a foreground save does not read back', async () => {
  const io = racedIo(0);
  assert.equal((await loadStationery().store(io).saveMine(TPL, true)).ok, true);
  assert.equal(io.writes(), 1);
  const io2 = racedIo(1);
  assert.equal((await loadStationery().store(io2).saveMine(TPL)).ok, true);
  assert.equal(io2.writes(), 1, 'foreground saves keep their one write (unchanged behaviour)');
});
