// A save never reads the WHOLE local-save store (owner iPad 2026-12-18: Bible scrolling sluggish). Every Bible save (a
// verse stroke, a highlight, the reading record) read every row of every notebook, full text, three times on the frame's
// main thread: a stall that grew with the store. The invariant: a save, a notebook save and an ink add read only their
// own key prefix; only the timer's (or a page show's) full sync reads everything. web/local-save.js, run alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const SRC = fs.readFileSync(new URL('../web/local-save.js', import.meta.url), 'utf8');
const CORE = SRC.slice(SRC.indexOf('/* ══ PA_LOCAL_SAVE_BEGIN ══ */'), SRC.indexOf('const LS_SAVE_PAGES_URL='));
// The helpers the block borrows from the shell (web/offline-client.js, web/page-store.js), the parts this path touches.
const STUBS = `const offKey=(uid,slug,path)=>uid+'/'+slug+'/'+path; const offText=(d)=>typeof d==='string'?d:JSON.stringify(d);
  const offBytes=(t)=>String(t).length; const offMsg=(e)=>String(e&&e.message||e); const offDataPath=(s,p)=>'data/'+s+'/'+p;
  const imValidId=(id)=>typeof id==='string'&&!!id; const imApplyAdds=()=>0; const psSha256=(t)=>'h'+t.length;
  const psSplit=(doc)=>({split:false,pages:(doc.pages||[]).map((p,i)=>({at:'p',id:String(i),text:JSON.stringify(p)}))});`;
const make = new Function(`${STUBS}\n${CORE}\nreturn makeLocalSave;`)();

// The store as offDb answers it (web/offline-client.js): `prefix` is a key-range read, `all` the whole store. Every read
// is logged with what it returned, so a test can see a whole-store read even when it found nothing.
function store(seed) {
  const st = { rows: new Map(), adds: new Map() }, reads = [];
  for (const r of seed) st.rows.set(r.key, r);
  const db = {
    all: async (s) => { reads.push(['all', s]); return [...st[s].values()]; },
    prefix: async (s, p) => { reads.push(['prefix', s, p]); return [...st[s].values()].filter((r) => r.key >= p && r.key <= p + '\uffff'); },
    update: async (s, k, fn) => { const v = fn(st[s].get(k)); if (v === null) st[s].delete(k); else if (v !== undefined) st[s].set(k, v); },
    del: async (s, k) => { st[s].delete(k); },
  };
  return { db, st, reads };
}
// 40 notebooks of ANOTHER app on this device, each a large full-text copy (the Journal), all synced (clean).
const journal = Array.from({ length: 40 }, (_, i) => ({ key: `u1/journal/e${i}.json#t1`, uid: 'u1', slug: 'journal', path: `e${i}.json`,
  tab: 't1', text: '{"pages":[' + 'x'.repeat(200000) + ']}', ts: i, dirty: false, rev: 1 }));
// post: the sync's write to the node (a test passes its own to see WHEN it runs).
function local(seed = journal, post = async () => ({ ok: true })) {
  const s = store(seed), timers = [];
  const ls = make({ db: s.db, tab: 't1', uid: () => 'u1', now: () => 1e12, post, state: () => {}, noteNet: () => {},
    liveTabs: async () => new Set(['t1']), setTimeout: (fn, ms) => { timers.push(ms); return timers.length; }, clearTimeout: () => {} });
  return { ls, ...s, timers };
}
const whole = (reads) => reads.filter((r) => r[0] === 'all');
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

test('a Bible save (not a notebook) reads only its own app\'s rows, never the whole store', async () => {
  const { ls, reads } = local(); let sent = 0;
  const r = await ls.save('bible', 'notes/43-7.json', { ink: { v3: [1, 2] } }, async () => { sent++; return { ok: true }; });
  await settle();
  assert.equal(r.ok, true); assert.equal(sent, 1, 'written to the node');
  assert.deepEqual(whole(reads), [], `no whole-store read: ${JSON.stringify(reads)}`);
  assert.ok(reads.every((x) => x[2].startsWith('u1/bible/')), 'every read is under the Bible\'s own prefix');
});

test('a notebook save and an ink add arm the sync without reading the store', async () => {
  const { ls, reads, timers } = local();
  assert.equal((await ls.save('journal', 'e1.json', { pages: [{ s: 1 }] }, async () => ({ ok: true }))).local, true);
  assert.equal((await ls.addInk('journal', 'e2.json', 'pg1', [{ id: 's1' }])).local, true);
  await settle();
  assert.deepEqual(reads, [], 'no read at all on the pen\'s path');
  assert.equal(timers.length, 1, 'one sync armed');
});

test('a save still syncs its own app\'s dirty notebook first (behaviour kept)', async () => {
  const dirty = { key: 'u1/bible/note-pad.json#t1', uid: 'u1', slug: 'bible', path: 'note-pad.json', tab: 't1', text: '{"pages":[{"s":1}]}', ts: 1, dirty: true, rev: 1 };
  const order = [], state = [];   // state: whether the notebook was still dirty at each step
  const { ls, st } = local([...journal, dirty], async () => { order.push('sync'); state.push(st.rows.get(dirty.key).dirty); return { ok: true }; });
  await ls.save('bible', 'notes/43-7.json', { a: 1 }, async () => { order.push('direct'); state.push(st.rows.get(dirty.key).dirty); return { ok: true }; });
  assert.equal(st.rows.get(dirty.key).dirty, false, 'the Bible\'s own notebook was synced');
  // The order itself (nightly review 2026-12-19: only 'direct' was recorded, so a sync AFTER the direct save passed too).
  assert.deepEqual(order, ['sync', 'direct'], 'the notebook\'s sync goes to the node before the direct save');
  assert.deepEqual(state, [true, false], 'and the notebook is already clean when the direct save is sent');
});

test('mutation control (R14): the timer\'s full sync does read the whole store, so the reads above are really counted', async () => {
  const { ls, reads } = local();
  await ls.syncNow(); await settle();
  assert.ok(whole(reads).length >= 1);
});
