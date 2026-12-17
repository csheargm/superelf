// 笔记读取出错后不再卡在“加载中” · A chapter notes read that REJECTS, or whose answer cannot be taken, must not leave the
// Bible refusing every save with "notes are loading" until some later read. Review 2026-12-17 of the nightly fix that
// made saveAnn refuse for the whole read (ANN_LOADING): loadAnnNow had no catch, so a throw left ANN_LOADING true and
// said nothing. Now the read ends as a FAILED read: writes are blocked for the true reason (ANN_BLOCKED, the existing
// "chapter notes unreadable" notice) and ANN_LOADING clears. A read that a newer one superseded never unlocks or blocks
// its successor. The real loadAnnNow of each of the three copies, sliced from the page, against fakes (bible-first.test's way).
// R11 searched: "loadAnnNow", "read_threw", "ANN_LOADING=false" in test/ (bible-first pins the unlock line; no test makes the read throw).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';

const BIBLES = ['shared-apps/bible/index.html', 'workspace/apps/bible/index.html', 'workspace.example/apps/bible/index.html'];
const ST = { loaded: 'loaded', absent: 'absent', failed: 'failed' };
const WAIT_KEY = 'wait-key';
function page(f, { read, migrateKeys = (o) => o }) {
  const s = fs.readFileSync(path.join(ROOT, f), 'utf8'), a = s.indexOf('async function loadAnnNow(){'), b = s.indexOf('\n}\n', a) + 3;
  assert.ok(a > 0 && b > a, `${f}: loadAnnNow found`);
  const said = [], cleared = [];
  const ctx = { _annSeq: 0, ANN_LOADING: false, ANN: {}, ANN_BLOCKED: '', ANN_BLOCKED_CODE: '', ANN_PATH: '', ANN_LATER: 'later:', CH_UNREADABLE: 'UNREADABLE',
    annPath: () => `notes/${ctx.ch}.json`, ch: '43-3', migrateKeys, vectorDraws: (o) => o,
    DATA: { read, ST, LOAD: { failed: (e, code) => ({ status: ST.failed, ok: false, data: null, error: String((e && e.message) || e), code }) } },
    PANet: { report: (r, fn) => { fn(); return true; } }, PABibleFirst: { WAIT_KEY },
    annNotice: (m, kind, k) => said.push([m, k]), paNoticeOk: (k) => cleared.push(k) };
  vm.createContext(ctx);
  vm.runInContext(s.slice(a, b) + ';globalThis.loadAnnNow=loadAnnNow;', ctx);
  return { ctx, said, cleared };
}
const settled = async (p) => { try { return { v: await p }; } catch (e) { return { threw: String((e && e.message) || e) }; } };

for (const f of BIBLES) {
  test(`${f}: a notes read that rejects ends as a failed read: no longer "loading", writes blocked for the true reason, and said`, async () => {
    const P = page(f, { read: async () => { throw new Error('relay broke'); } });
    const r = await settled(P.ctx.loadAnnNow());
    assert.equal(P.ctx.ANN_LOADING, false, `not left loading (${JSON.stringify(r)})`);
    assert.match(P.ctx.ANN_BLOCKED, /relay broke/, 'writes are blocked, with the reason'); assert.ok(P.ctx.ANN_BLOCKED_CODE, 'and a code');
    assert.equal(P.said.length, 1, 'said once'); assert.match(P.said[0][0], /^UNREADABLE.*relay broke/, 'on the existing "chapter notes unreadable" notice'); assert.equal(P.said[0][1], 'notes/43-3.json', 'keyed to the chapter');
    assert.ok(P.cleared.includes(WAIT_KEY), 'the "notes are loading" line goes');
    assert.deepEqual(r, { v: true }, 'the read answers as a failed read does (true: it owns ANN), it does not reject');
  });

  test(`${f}: an answer that cannot be taken (processing throws) ends the same way`, async () => {
    const P = page(f, { read: async () => ({ status: ST.loaded, data: { notes: { v1: 'x' } } }), migrateKeys: () => { throw new Error('bad shape'); } });
    const r = await settled(P.ctx.loadAnnNow());
    assert.equal(P.ctx.ANN_LOADING, false, `not left loading (${JSON.stringify(r)})`);
    assert.match(P.ctx.ANN_BLOCKED, /bad shape/); assert.equal(P.said.length, 1); assert.deepEqual(r, { v: true });
  });

  test(`${f}: a superseded read that rejects neither unlocks nor blocks the read that replaced it`, async () => {
    const ends = []; const P = page(f, { read: () => new Promise((res, rej) => ends.push({ res, rej })) });
    const first = settled(P.ctx.loadAnnNow());
    P.ctx.ch = '43-4'; const second = settled(P.ctx.loadAnnNow());   // the reader moved on: a newer read owns ANN
    ends[0].rej(new Error('late failure of the old chapter'));
    assert.deepEqual(await first, { v: false }, 'the old read is dropped');
    assert.equal(P.ctx.ANN_LOADING, true, 'the newer read is still loading: not unlocked by the old one');
    assert.equal(P.ctx.ANN_BLOCKED, '', 'and not blocked by it'); assert.deepEqual(P.said, [], 'nothing said for the old chapter');
    assert.ok(!P.cleared.includes(WAIT_KEY), 'its "notes are loading" line stays');
    ends[1].res({ status: ST.loaded, data: { notes: { v2: 'john 4' } } });
    assert.deepEqual(await second, { v: true }); assert.equal(P.ctx.ANN_LOADING, false, 'CONTROL: the newer read unlocks when it lands');
    assert.deepEqual(P.ctx.ANN.notes, { v2: 'john 4' }); assert.equal(P.ctx.ANN_BLOCKED, '');
  });

  test(`${f}: CONTROL, a read that answers: loaded, absent and failed end as before`, async () => {
    for (const [ans, blocked] of [[{ status: ST.loaded, data: { notes: { v1: 'x' } } }, ''], [{ status: ST.absent }, ''], [{ status: ST.failed, error: 'no network', code: 'offline' }, 'no network']]) {
      const P = page(f, { read: async () => ans });
      assert.deepEqual(await settled(P.ctx.loadAnnNow()), { v: true }); assert.equal(P.ctx.ANN_LOADING, false); assert.equal(P.ctx.ANN_BLOCKED, blocked, ans.status);
      assert.ok(P.cleared.includes(WAIT_KEY));
    }
  });
}
