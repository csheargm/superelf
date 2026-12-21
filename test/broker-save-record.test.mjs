// THE SAVE BACKSTOP · 未保存写入的兜底 (docs/adr/0068 item 10). Every app's data write leaves its sandboxed page through
// the shell's broker, so the broker is where "a save in flight, or the newest save of a path failed" is recorded, per
// app page and path, with no code in any app. The shell's busy check (web/update.js heldPages) reads it: a page with
// such a save is not reloaded by itself at a launch or a return. SCAR (review of fix/busy-gaps, tried on the test
// machine): Diabetes saved through its own helper, the node answered 500, PABusy said idle, a return with a newer build
// reloaded the page and the reading was gone. The Bible's verse marks had the same shape (read in the code).
// Run here: the shell's broker and app-frame block as served (helpers-shell-broker.mjs) against a stand-in node whose
// every save waits until the test answers it, so "in flight" and the order of answers are the test's to choose.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { until, settle } from './helpers-app.mjs';
import { loadShellBroker, appFrameConstant } from './helpers-shell-broker.mjs';
import { fakeClock } from './helpers-sandbox-app.mjs';

// The stand-in node: each POST /api/save-data (and save-pages, the notebook path) is held in `held` until answer(i, status) sends it.
const held = [];
let srv, base;
before(async () => {
  srv = http.createServer((req, res) => {
    req.resume();
    if (req.method === 'POST' && req.url.startsWith('/api/save-')) { held.push(res); return; }
    res.writeHead(404, { 'content-type': 'application/json' }); res.end('{"error":"not found"}');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => new Promise((r) => srv.close(r)));

const OK = 200, FAIL = 500;
function answer(res, status) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(status === OK ? '{"ok":true,"bytes":2}' : '{"error":"disk on fire"}');
}
let ids = 0;
// One app page's broker. save(path) posts a save-data as the page would and resolves with its reply.
function page(app = 'diabetes', clock = fakeClock()) {
  held.length = 0;
  const B = loadShellBroker(base, { app, timers: clock });
  const save = (p, kind = 'save-data') => { const id = ++ids;
    const m = kind === 'ink-add' ? { page: 'n1p0', items: [{ id: 's1', c: '#000', w: 0.02, p: [[0.1, 0.1, 0.5]] }] } : { data: '{}' };
    const done = B.post({ id, kind, path: p, ...m }); return { id, done }; };
  const sentCount = async (n) => { await until(() => held.length >= n, `${n} save(s) reached the node`); };
  return { B, save, sentCount, clock, unsaved: () => B.unsaved() };
}

test('a save in flight is unsaved; its success clears it (R14 control: idle before and after)', async () => {
  const P = page();
  assert.equal(P.unsaved(), false, 'nothing sent: idle');
  const s = P.save('readings.json'); await P.sentCount(1);
  assert.equal(P.unsaved(), true, 'in flight: the reading is only on the page until the node answers');
  answer(held[0], OK); await s.done; await settle();
  assert.equal(P.B.reply(s.id).ok, true);
  assert.equal(P.unsaved(), false, 'landed: idle');
});

test('the newest save failed: unsaved until a LATER save of that path succeeds', async () => {
  const P = page();
  const a = P.save('readings.json'); await P.sentCount(1);
  answer(held[0], FAIL); await a.done; await settle();
  assert.equal(P.B.reply(a.id).ok, false, 'the node failed it (R14: a real failure)');
  assert.equal(P.unsaved(), true, 'failed: a reload would drop the reading');
  const b = P.save('readings.json'); await P.sentCount(2);
  answer(held[1], OK); await b.done; await settle();
  assert.equal(P.unsaved(), false, 'a later save of the path landed: it carries the whole file');
});

test('only the newest save of a path decides, whatever order the answers come in', async () => {
  const P = page();
  const a = P.save('readings.json'), b = P.save('readings.json'); await P.sentCount(2);
  answer(held[0], OK); await a.done; await settle();
  assert.equal(P.unsaved(), true, 'the newer save is still out');
  answer(held[1], FAIL); await b.done; await settle();
  assert.equal(P.unsaved(), true, 'the newer (whole) save failed: an older success does not clear it');
  const c = P.save('readings.json'), d = P.save('readings.json'); await P.sentCount(4);
  answer(held[3], OK); await d.done; await settle();
  assert.equal(P.unsaved(), true, 'the older one is still in flight');
  answer(held[2], FAIL); await c.done; await settle();
  assert.equal(P.unsaved(), false, 'the newest landed; an older failure after it changes nothing');
});

test('two paths are independent: one path\'s success does not clear another\'s failure', async () => {
  const P = page();
  const a = P.save('readings.json'), b = P.save('scans.json'); await P.sentCount(2);
  answer(held[0], FAIL); answer(held[1], OK); await a.done; await b.done; await settle();
  assert.equal(P.unsaved(), true, 'readings.json failed; scans.json landing does not carry the reading');
  const c = P.save('scans.json'); await P.sentCount(3); answer(held[2], OK); await c.done; await settle();
  assert.equal(P.unsaved(), true, 'still: only readings.json clears readings.json');
  const d = P.save('readings.json'); await P.sentCount(4); answer(held[3], OK); await d.done; await settle();
  assert.equal(P.unsaved(), false);
});

test('the app closed by the user clears it; the leaving page is busy only while it is held for its last save', async () => {
  const P = page();
  await P.B.deliver(P.B.live().win, { pa: 'here' });   // PALeave's hello: the page runs (it is held on leave, not removed)
  const a = P.save('readings.json'); await P.sentCount(1);
  answer(held[0], FAIL); await a.done; await settle();
  assert.equal(P.unsaved(), true);
  P.B.leave();   // ← Home
  assert.equal(P.unsaved(), false, 'the open frame is a fresh one: nothing of the closed page is counted for it');
  assert.equal(P.B.held.size, 1, 'the closed page is held for its last save (web/update.js counts held pages as busy)');
  P.clock.advance(appFrameConstant('APP_LEAVE_MAX_MS'));
  assert.equal(P.B.held.size, 0, 'and then gone: no busy left behind');
});

test('a new page in the same frame (its own reload) starts clean: the failed page is gone with its edit', async () => {
  const P = page();
  const a = P.save('readings.json'); await P.sentCount(1);
  answer(held[0], FAIL); await a.done; await settle();
  assert.equal(P.unsaved(), true);
  await P.B.deliver(P.B.live().win, { pa: 'here' });   // a page that starts says so before its own scripts (web/leave.inline.html)
  assert.equal(P.unsaved(), false);
});

test('a refused write that sent nothing is not busy (a bad path, a page with no app)', async () => {
  const P = page();
  for (const p of ['../x.json', 'notes.txt']) {
    const s = P.save(p); await s.done;
    assert.equal(P.B.reply(s.id).ok, false, `${p}: refused`);
  }
  assert.equal(held.length, 0, 'nothing reached the node');
  assert.equal(P.unsaved(), false, 'the broker refused before sending: the app was told "not saved", nothing is in flight');
  const Q = page('');
  const s = Q.save('readings.json'); await s.done;
  assert.equal(Q.B.reply(s.id).ok, false); assert.equal(Q.unsaved(), false);
});

test('save-node and ink-add are app data writes too: recorded like save-data; an ink add that lands does not clear a failed whole save', async () => {
  const P = page('notes');
  const a = P.save('entry-n1.json', 'save-node'); await P.sentCount(1);
  assert.equal(P.unsaved(), true, 'save-node in flight');
  answer(held[0], FAIL); await a.done; await settle();
  assert.equal(P.unsaved(), true, 'save-node failed');
  const b = P.save('entry-n1.json'); await P.sentCount(2); answer(held[1], OK); await b.done; await settle();
  assert.equal(P.unsaved(), false, 'the whole note saved');
  const c = P.save('entry-n1.json'); await P.sentCount(3); answer(held[2], FAIL); await c.done; await settle();
  const d = P.save('entry-n1.json', 'ink-add'); await P.sentCount(4);
  assert.equal(P.unsaved(), true, 'an ink add in flight');
  answer(held[3], OK); await d.done; await settle();
  assert.equal(P.B.reply(d.id).ok, true, 'the add landed (R14)');
  assert.equal(P.unsaved(), true, 'an add carries some strokes, not the whole note: the failed whole save still counts');
  const e = P.save('entry-n1.json', 'ink-add'); await P.sentCount(5); answer(held[4], FAIL); await e.done; await settle();
  const f = P.save('entry-n1.json'); await P.sentCount(6); answer(held[5], OK); await f.done; await settle();
  assert.equal(P.unsaved(), false, 'a whole save after a failed add carries its strokes too (the pad joins the adds)');
});

test('derived values that no later write retries (the home tile, Allergy\'s pollen check, Daily Digest\'s cache) never hold the page busy', async () => {
  for (const [app, p] of [['tasks', 'face.json'], ['church', 'face.json'], ['allergy', 'pollen.json'], ['daily-digest', 'data/daily-digest/cache.json']]) {
    const P = page(app);
    const s = P.save(p); await P.sentCount(1);
    assert.equal(P.unsaved(), false, `${app}/${p}: not counted even in flight`);
    answer(held[0], FAIL); await s.done; await settle();
    assert.equal(P.B.reply(s.id).ok, false, 'the failure still reaches the app (it says so on its page)');
    assert.equal(P.unsaved(), false, `${app}/${p}: a failed derived write does not hold the page busy`);
  }
  const P = page('allergy');   // R14: the exemption is exact; another file of the same app is counted
  const s = P.save('pollen-notes.json'); await P.sentCount(1); answer(held[0], FAIL); await s.done; await settle();
  assert.equal(P.unsaved(), true);
});

// Nightly 2026-12-21: one "failed" flag per path, set only by the NEWEST answer. Two ink adds overlapped; the first failed
// (not the newest: ignored), the second landed (an add clears nothing) → the path read as saved, and the reload by itself
// could drop the first add's strokes. A failure now stands until a LATER whole save lands, whatever overlapped it.
for (const order of ['the failure answers first', 'the success answers first']) {
  test(`two overlapping ink adds, the first fails and the second lands (${order}): still unsaved until a whole save lands`, async () => {
    const P = page('notes');
    const a = P.save('entry-n1.json', 'ink-add'), b = P.save('entry-n1.json', 'ink-add'); await P.sentCount(2);
    if (order === 'the failure answers first') { answer(held[0], FAIL); await a.done; answer(held[1], OK); await b.done; }
    else { answer(held[1], OK); await b.done; answer(held[0], FAIL); await a.done; }
    await settle();
    assert.equal(P.B.reply(b.id).ok, true, 'CONTROL (R14): the second add landed');
    assert.equal(P.unsaved(), true, 'the first add\'s strokes are on this page only');
    const c = P.save('entry-n1.json'); await P.sentCount(3); answer(held[2], OK); await c.done; await settle();
    assert.equal(P.unsaved(), false, 'a later whole save carries them');
  });
}

test('a failed whole save is not hidden by a newer ink add that lands, nor by an OLDER whole save answering late', async () => {
  const P = page('notes');
  const old = P.save('entry-n1.json'), bad = P.save('entry-n1.json'); await P.sentCount(2);
  answer(held[1], FAIL); await bad.done;
  const add = P.save('entry-n1.json', 'ink-add'); await P.sentCount(3);   // sent after: the two kinds reach the node by different steps
  answer(held[2], OK); await add.done; answer(held[0], OK); await old.done; await settle();
  assert.equal(P.B.reply(add.id).ok, true, 'CONTROL (R14): the add landed');
  assert.equal(P.unsaved(), true, 'the newest whole save failed: neither the add nor the older save carries its edit');
});
