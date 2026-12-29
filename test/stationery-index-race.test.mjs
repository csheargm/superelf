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
  return { files, writes: () => writes, settleMs: 0,   // the other device answers at once here: no wait needed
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

// Nightly review 2026-12-29. Two real stores on one host. Device B read the index before A's write and writes after it,
// so B's list has no A. A read-back taken at once saw only A's own write and said ok; A now waits, sees B's list, merges.
// 两台设备：B 在 A 写之前读、之后写；A 等一会儿再回读，才能发现自己的模板被覆盖。
const B_WRITE_MS = 30, SETTLE_MS = 120;   // B's slow request, and A's wait: longer than B's request (the rule under test)
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function sharedHost() {
  const files = {};
  const device = (writeMs, settleMs) => ({ settleMs,
    read: async (p) => (p in files ? { status: 'loaded', data: JSON.parse(files[p]) } : { status: 'absent', data: null }),
    write: async (p, t) => { if (writeMs && p === 'templates/index.json') await wait(writeMs); files[p] = t; return { ok: true }; } });
  return { files, device };
}
const twoDevices = async (settleMs, mutate) => {
  const host = sharedHost(), A = loadStationery({ mutate }).store(host.device(0, settleMs)), B = loadStationery().store(host.device(B_WRITE_MS, settleMs));
  const r = await Promise.all([A.saveMine({ ...TPL, id: 'dev-a' }, true), B.saveMine({ ...TPL, id: 'dev-b' }, true)]);
  return { r, ids: idsOf(host) };
};
test('two devices saving at once: the one whose template was replaced after its write merges it back', async () => {
  const { r, ids } = await twoDevices(SETTLE_MS);
  assert.deepEqual(r, [{ ok: true }, { ok: true }]);
  assert.deepEqual(ids, ['dev-a', 'dev-b'], 'both templates are listed');
});
test('MUTATION: a read-back with no wait says ok and device A’s template is gone (the reported bug)', async () => {
  const { r, ids } = await twoDevices(SETTLE_MS, replaceOnce('await new Promise(res=>setTimeout(res,io.settleMs??INDEX_SETTLE_MS));', ''));
  assert.deepEqual(r, [{ ok: true }, { ok: true }]);
  assert.deepEqual(ids, ['dev-b'], 'the control: the test above can fail');
});
// The read-back can list MORE than we wrote: the other device merged our template into its own list. The next
// foreground save on this device builds on the list in memory, so that list must be the one read back.
function mergedIo() {
  const io = racedIo(0), write = io.write;
  io.write = async (p, t) => { const w = await write(p, t);
    if (p === 'templates/index.json' && !io.merged) { io.merged = true; io.files[p] = JSON.stringify({ v: 1, ids: JSON.parse(t).ids.concat('other-9') }); }
    return w; };
  return io;
}
const saveTwice = async (mutate) => {
  const io = mergedIo(), store = loadStationery({ mutate }).store(io);
  assert.deepEqual(await store.saveMine(TPL, true), { ok: true });
  assert.deepEqual(await store.saveMine({ ...TPL, id: 'mine-3' }), { ok: true });
  return idsOf(io);
};
test('a later save on this device keeps the templates the read-back picked up from another device', async () => {
  assert.deepEqual(await saveTwice(), ['mine-2', 'mine-3', 'other-9']);
});
test('MUTATION: without adopting the read-back list the later save erases the other device’s template', async () => {
  assert.deepEqual(await saveTwice(replaceOnce('ids=got; wroteI++;', '')), ['mine-2', 'mine-3'], 'the control');
});
