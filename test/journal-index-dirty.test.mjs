// GPT review (v5574): a FAILED index write cleared the "unsaved" marks, so the next refresh re-read the
// stale journal.json and the new entry vanished again ("no entry"). And save() updated the index row it
// looked up BEFORE `await writeNote`, though a refresh can swap S.entries during that await.
// These tests run the real Journal code (extracted from each copy) against a stub store, and pin that the
// three Journal copies keep the touched functions byte-identical (R3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const COPIES = ['workspace/apps/notes/index.html', 'shared-apps/notes/index.html', 'workspace.example/apps/notes/index.html'];
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const between = (s, a, b) => { const i = s.indexOf(a); assert.ok(i >= 0, 'start marker ' + a); const j = s.indexOf(b, i); assert.ok(j > i, 'end marker ' + b); return s.slice(i, j + b.length); };
const indexBlock = (s) => between(s, 'async function writeIndexNow(removeAssistant)', 'writeIndexNow() : {ok:true}; }');
const refreshBody = (s) => between(s, '  onRefresh:async()=>{', '\n  },');
const saveBody = (s) => between(s, '  save:async(nb)=>{', '\n  },');
// The part of save() this fix touches: the re-lookup (the row stamp after it differs by design: the owner Journal stamps
// through stampEntry, shared with its next-day move, until the owner's next shelf promote).
const saveRelookup = (s) => between(saveBody(s), 'const r=await writeNote(e.id,nb);', 'else S.entries.unshift(e); }');
// The owner Journal's row stamp (shared by its save hook and its next-day move, R3); the shelf copies stamp inline.
const stampFn = (s) => (s.includes('function stampEntry(e,nb){') ? between(s, 'function stampEntry(e,nb){', 'scheduleIndex(); }') : '');

function harness(rel, { writeOk }) {
  const s = src(rel);
  const env = { S: { entries: [{ id: 'new' }] }, disk: { v: 1, entries: [] }, writes: 0, writeOk };
  const DATA = {
    write: async () => { env.writes++; return env.writeOk ? { ok: true } : { ok: false, error: 'disk full' }; },
    read: async () => ({ status: 'loaded', data: env.disk }), unblock() {},
  };
  const make = new Function('S', 'DATA', 'IDX_PATH', 'IDX_NOT_SAVED', 'PA_ST', 'paNotice', 'paNoticeOk', 'PANet',
    indexBlock(s) + '\nconst H={' + refreshBody(s) + '};\nreturn {writeIndexNow,scheduleIndex,indexUnsaved,flushIndex,onRefresh:H.onRefresh};');
  env.api = make(env.S, DATA, 'journal.json', 'not saved', { loaded: 'loaded' }, () => {}, () => {}, { report: (r, show) => { show(); return true; } });   // a disk refusal: shown (web/net-quiet.js)
  env.data=DATA;
  return env;
}

for (const rel of COPIES) {
  test(`${rel}: switching books waits for the pending index and serializes later changes`, async () => {
    const env = harness(rel, {writeOk:true}), writes = [];
    let release;
    env.data.write = async (path, text) => {
      writes.push(JSON.parse(text));
      if (writes.length === 1) await new Promise(resolve => { release = resolve; });
      return {ok:true};
    };
    env.api.scheduleIndex();
    const first = env.api.writeIndexNow(), flush = env.api.flushIndex();
    env.S.journals = ['Ideas'];
    const second = env.api.writeIndexNow();
    assert.equal(writes.length, 1);
    release();
    await Promise.all([first, flush, second]);
    assert.equal(writes.length, 2);
    assert.deepEqual(writes[1].journals, ['Ideas']);
    assert.equal(env.api.indexUnsaved(), false);
  });

  test(`${rel}: a failed index write keeps memory; refresh does not reload the stale disk copy`, async () => {
    const env = harness(rel, { writeOk: false });
    env.api.scheduleIndex();
    const r = await env.api.writeIndexNow();
    assert.equal(r.ok, false);
    assert.equal(env.api.indexUnsaved(), true, 'still unsaved after a failed write');
    await env.api.onRefresh();
    assert.deepEqual(env.S.entries.map((e) => e.id), ['new'], 'the entry survives the refresh');
    env.writeOk = true;
    const w = await env.api.flushIndex();
    assert.equal(w.ok, true); assert.equal(env.api.indexUnsaved(), false, 'clean once a write succeeds');
  });

  test(`${rel}: save updates the index row present after the note write, not a stale one`, async () => {
    const s = src(rel);
    const stale = { id: 'n1', title: 'x' }; const S = { entries: [stale] }; let fresh;
    const make = new Function('S', 'curId', 'DATA', 'book', 'entryById', 'writeNote', 'previewOf', 'derivedTitleOf',
      'scheduleIndex', 'pad', 'displayTitle', 'syncDrawer', 'window', 'paNotice', 'promoteNote', 'entryPath', 'VISITS',
      stampFn(s) + '\nreturn {' + saveBody(s) + '}.save;');
    const save = make(S, 'n1', { blockedReason: () => '' }, null, (id) => S.entries.find((x) => x.id === id),
      async () => { fresh = { id: 'n1', title: 'x' }; S.entries = [fresh]; return { ok: true }; },   // a refresh swaps the list mid-save
      () => 'pv', () => 'dt', () => {}, null, () => '', () => {}, {}, () => {}, () => null, (id) => id, null);   // VISITS: no visit cache in this unit
    const r = await save({ pages: [1, 2] });
    assert.equal(r.ok, true);
    assert.equal(fresh.preview, 'pv', 'the row in the current list got the new preview');
    assert.equal(fresh.pc, 2);
  });
}

test('the three Journal copies keep the touched functions identical', () => {
  for (const pick of [indexBlock, refreshBody, saveRelookup]) {
    const [a, ...rest] = COPIES.map((c) => pick(src(c)));
    for (const b of rest) assert.equal(b, a);
  }
});

// A queued snapshot taken during an optimistic delete must never publish a refused deletion.
for (const rel of COPIES) test(`${rel}: refused delete and queued pin preserve both rows on retry`, async () => {
  const env = harness(rel, {writeOk:true});
  const {S,api,data} = env;
  S.entries = [{id:'a'}, {id:'b'}];
  const del = new Function('S','writeIndexNow','entryById','listWait','syncDrawer','PANet','paNotice',
    between(src(rel), 'async function deleteById(id,then){', '\n}') + ';return deleteById;')(
    S, api.writeIndexNow, id => S.entries.find(e => e.id===id), () => '', () => {}, {report:()=>{}}, () => {});
  let refuse;
  const landed = [];
  data.write = async (_, text) => {
    if (!refuse) return new Promise(resolve => { refuse=resolve; });
    landed.push(JSON.parse(text));
    return {ok:true};
  };
  const deleting = del('a');
  S.entries[0].pin=true;
  const pin = api.writeIndexNow();
  refuse({ok:false,error:'disk full'});
  assert.equal((await deleting).ok,false);
  await pin;
  assert.deepEqual(landed,[]);
  assert.equal(api.indexUnsaved(),true);
  assert.ok((await api.flushIndex()).ok);
  assert.deepEqual(landed[0].entries,[{id:'a'},{id:'b',pin:true}]);
});
