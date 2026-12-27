// PASync (web/offline-sync.js) — the drain of the write queue, docs/plans/offline-first.md §3/§7:
// order (the last text per path, entry-*.json before journal.json, seq within), stop on a 4xx/5xx
// with the rows kept and the sentence on the line, a quiet stop on a network failure, rule A applied
// against the base with the merged text posted, busy while in flight, superseded paths dropped.
// Then the broker AS SHIPPED (helpers-shell-broker: PAOffline + the merge + PASync's own wiring)
// against a stand-in node that goes away and comes back — the user flow, on the real hooks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHELL, OFFLINE_CORE, MERGE_BLOCK, SYNC_CORE, loadShellBroker } from './helpers-shell-broker.mjs';
import { between } from './helpers-app.mjs';
import { fakeIndexedDB, lineStub, standInNode, settle } from './helpers-offline.mjs';

const SW_BLOCK = between(SHELL, '/* ══ PA_SW_CLIENT_BEGIN', 'PA_SW_CLIENT_END ══ */');
const SW_CORE = SW_BLOCK.slice(0, SW_BLOCK.indexOf('const PASW=makeSwClient('));
// eslint-disable-next-line no-new-func
const { makeOffline, makeSync, offDb, OFF_DB, mergeOffline, syncOrder } = new Function(`${SW_CORE}\n${OFFLINE_CORE}\n${MERGE_BLOCK}\n${SYNC_CORE}\nreturn { makeOffline, makeSync, offDb, OFF_DB, mergeOffline, syncOrder };`)();

const NET = { ok: false, code: 'network', error: 'network unreachable' };
const page = (id, updated, html = '') => ({ id, created: 1, updated, strokes: [], pageHtml: html, images: [] });
const nb = (updated, pages) => JSON.stringify({ v: 3, id: 'n1', created: 1, updated, template: 'plain', pages });

// PAOffline (the queue) and PASync over one in-memory store; the node is a map of files plus
// switches: `reachable`, `postFail` (a reply for the next POST), `readNet` (GET fails as the network).
function harness({ uid = 'u1', db = 'yes', retry } = {}) {
  const f = fakeIndexedDB(), line = lineStub();
  const node = { files: new Map(), reachable: true, postFail: null, readNet: false, posts: [], reads: [] };
  let now = 1000;
  const store = db === 'yes' ? offDb(f.idb) : null;
  const o = makeOffline({ db: store, uid: () => uid, now: () => ++now, onLine: () => true, line: () => line,
    fetchJson: async () => ({ warm_files: 50 }), remember: () => {}, recall: () => null, onNet: null });
  const key = (slug, path) => `${slug}/${path}`;
  const s = makeSync({ db: store, uid: () => uid, now: () => ++now, retry,
    reachable: async () => node.reachable,
    read: async (slug, path) => { node.reads.push(path); if (node.readNet) return NET; const t = node.files.get(key(slug, path)); return t == null ? { ok: false, code: 'not-found', status: 404 } : { ok: true, text: t }; },
    post: async (slug, path, text) => { if (node.postFail) { const r = node.postFail; node.postFail = null; return r; } node.posts.push([path, text]); node.files.set(key(slug, path), text); return { ok: true, bytes: text.length }; },
    merge: mergeOffline, state: o.syncState, onTrigger: null });
  return { o, s, f, line, node, store, writes: () => f.rows(OFF_DB, 'writes'), files: () => f.rows(OFF_DB, 'files') };
}
const queue = (h, path, text) => h.o.write('notes', path, text, async () => NET);

test('reconnect retries are bounded, cancelled by a fresh trigger and never repeat refusals', async () => {
  let alarm;
  const h = harness({ retry: (fn, ms) => {
    assert.equal(alarm, undefined, 'one outstanding retry');
    alarm = { fn, ms };
    return () => { alarm = undefined; };
  } });
  assert.equal(await h.s.drain(), 'empty');
  assert.equal(alarm, undefined);
  await queue(h, 'entry-a.json', nb(10, [page('a', 10)]));
  h.node.reachable = false;
  assert.equal(await h.s.drain(), 'unreachable');
  for (const ms of [1000, 3000, 10000, 30000]) {
    assert.equal(alarm.ms, ms);
    assert.equal(await alarm.fn(), 'unreachable');
  }
  assert.equal(alarm, undefined);
  assert.equal(h.writes().length, 1);
  assert.equal(await h.s.drain(), 'unreachable');
  assert.ok(alarm);
  h.node.reachable = true;
  h.node.postFail = { ok: false, status: 403, code: 'forbidden', error: 'Refused' };
  assert.equal(await h.s.drain(), 'failed');
  assert.equal(alarm, undefined);
  assert.equal(h.writes().length, 1);
  assert.equal(h.o.status().fail, 'Refused');
});

test('syncOrder: the last row per path, entry-*.json before the rest, seq order within', () => {
  const r = (seq, path) => ({ seq, uid: 'u', slug: 'notes', path });
  const out = syncOrder([r(1, 'journal.json'), r(2, 'entry-a.json'), r(3, 'entry-a.json'), r(4, 'entry-b.json'), r(5, 'journal.json'), r(6, 'other.json')]);
  assert.deepEqual(out.map((x) => [x.seq, x.path]), [[3, 'entry-a.json'], [4, 'entry-b.json'], [5, 'journal.json'], [6, 'other.json']]);
});

test('drain: entries first, the last text per path, journal.json last; rows gone on 200; the line says Syncing only while it runs', async () => {
  const h = harness();
  await h.o.boot();
  await queue(h, 'journal.json', '{"v":1,"entries":[{"id":"a","updated":1}]}');
  await queue(h, 'entry-a.json', nb(10, [page('p', 10)]));
  await queue(h, 'entry-a.json', nb(20, [page('p', 20)]));
  await queue(h, 'entry-b.json', nb(30, [page('q', 30)]));
  assert.equal(h.line.textContent, '离线 · Offline — 保存在本设备 · saving on this device · 请检查 Tailscale 或节点 · check Tailscale or the node · 待同步 4 · 4 to sync');
  h.o.noteNet(true);
  assert.equal(h.line.textContent, '待同步 4 · 4 to sync', 'online with a queue, nothing running: the count');
  const seen = [];
  const origPost = h.node.posts;
  h.node.posts = { push: (x) => { seen.push(h.line.textContent); origPost.push(x); } };
  const p = h.s.drain();
  assert.equal(h.s.inFlight(), true, 'busy from the first tick');
  assert.equal(await h.s.drain(), 'running', 'one drain at a time');
  assert.equal(await p, 'drained');
  assert.equal(h.s.inFlight(), false);
  assert.deepEqual(origPost.map((x) => x[0]), ['entry-a.json', 'entry-b.json', 'journal.json']);
  assert.equal(JSON.parse(origPost[0][1]).updated, 20, 'the LAST text per path went up');
  assert.deepEqual(seen, ['同步中 · Syncing · 待同步 4 · 4 to sync', '同步中 · Syncing · 待同步 2 · 2 to sync', '同步中 · Syncing · 待同步 1 · 1 to sync'], 'the count falls as paths land');
  assert.equal(h.writes().length, 0);
  assert.equal(h.line.textContent, '', 'drained: nothing to say');
  assert.ok(h.files().every((r) => r.queued === false && r.base === null), 'the mirror rows are plain warm rows again');
  assert.deepEqual(h.s.status().log.map((x) => x.did), ['sent', 'sent', 'sent']);
  assert.equal(await h.s.drain(), 'empty');
});

test('a 4xx/5xx stops the drain: the path\'s rows and every later row stay, the sentence is on the line with tap-to-retry; the retry finishes', async () => {
  const h = harness();
  await h.o.boot();
  await queue(h, 'entry-a.json', nb(10, [page('p', 10)]));
  await queue(h, 'entry-b.json', nb(20, [page('q', 20)]));
  await queue(h, 'journal.json', '{"v":1,"entries":[]}');
  h.node.postFail = { ok: false, code: 'server-error', status: 500, error: '保存失败 · save failed' };
  assert.equal(await h.s.drain(), 'failed');
  assert.deepEqual(h.writes().map((r) => r.path), ['entry-a.json', 'entry-b.json', 'journal.json'], 'nothing dropped: the first POST failed');
  assert.equal(h.line.textContent, '同步失败 · Sync failed — 保存失败 · save failed · 点按重试 · tap to retry');
  assert.equal(h.o.status().pending, 3);
  h.node.postFail = { ok: false, code: 'too-large', status: 413, error: '内容过大 · payload too large' };
  assert.equal(await h.s.drain(), 'failed', 'the retry starts over with entry-a: the 413 stops it there');
  assert.deepEqual(h.writes().map((r) => r.path), ['entry-a.json', 'entry-b.json', 'journal.json']);
  assert.match(h.line.textContent, /^同步失败 · Sync failed — 内容过大 · payload too large/);
  assert.equal(await h.s.drain(), 'drained', 'the tap: the rest goes');
  assert.equal(h.line.textContent, '');
  assert.deepEqual(h.node.posts.map((x) => x[0]), ['entry-a.json', 'entry-b.json', 'journal.json']);
});

test('no node: /api/build unanswered → nothing read or posted; a network failure mid-drain stops quietly and the line goes back to offline', async () => {
  const h = harness();
  await h.o.boot();
  await queue(h, 'entry-a.json', nb(10, [page('p', 10)]));
  h.node.reachable = false;
  assert.equal(await h.s.drain(), 'unreachable');
  assert.deepEqual(h.node.reads, []); assert.deepEqual(h.node.posts, []);
  assert.equal(h.o.status().pending, 1);
  h.node.reachable = true; h.node.readNet = true;
  assert.equal(await h.s.drain(), 'unreachable', 'the GET of the node\'s file failed as the network');
  assert.equal(h.o.offline(), true);
  assert.equal(h.line.textContent, '离线 · Offline — 保存在本设备 · saving on this device · 请检查 Tailscale 或节点 · check Tailscale or the node · 待同步 1 · 1 to sync', 'no "Sync failed": the node is simply away again');
  h.node.readNet = false; h.node.postFail = NET;
  assert.equal(await h.s.drain(), 'unreachable', 'the POST failed as the network');
  assert.equal(h.writes().length, 1);
});

test('rule A on the way up: the node moved since the base this device read → the merged notebook is posted, with the copy page', async () => {
  const h = harness();
  await h.o.boot();
  const base = nb(10, [page('p', 10, 'base')]);
  await h.o.read('notes', 'entry-a.json', async () => ({ ok: true, text: base }));   // read online: the base
  await queue(h, 'entry-a.json', nb(30, [page('p', 30, 'mine')]));
  await queue(h, 'entry-a.json', nb(31, [page('p', 31, 'mine again')]));
  assert.equal(h.files()[0].base, base, 'the base travels with the queued row');
  h.node.files.set('notes/entry-a.json', nb(20, [page('p', 20, 'theirs')]));   // the Mac wrote while the iPad was away
  assert.equal(await h.s.drain(), 'drained');
  const posted = JSON.parse(h.node.posts[0][1]);
  assert.equal(posted.updated, 31);
  assert.deepEqual(posted.pages.map((p) => p.pageHtml.replace(/<p><b>冲突副本 · Conflict copy \([^)]*\)<\/b><\/p>/, 'COPY:')), ['mine again', 'COPY:theirs']);
  assert.deepEqual(h.s.status().log, [{ path: 'entry-a.json', did: 'merged (1 copy)' }]);
  assert.equal(h.files()[0].text, h.node.posts[0][1], 'the mirror holds what the node holds now');
  // The node did not move: the local text goes up untouched.
  await h.o.read('notes', 'entry-b.json', async () => ({ ok: true, text: base }));
  h.node.files.set('notes/entry-b.json', base);
  const local = nb(40, [page('p', 40, 'only here')]);
  await queue(h, 'entry-b.json', local);
  assert.equal(await h.s.drain(), 'drained');
  assert.equal(h.node.posts[1][1], local);
  // A note the node never had: posted as it is (not-found is no conflict).
  await queue(h, 'entry-new.json', nb(50, [page('n', 50)]));
  assert.equal(await h.s.drain(), 'drained');
  assert.equal(h.node.posts[2][0], 'entry-new.json');
  // A file the node holds in a shape nobody can read stops the drain with the reason (R5), rows kept.
  await queue(h, 'entry-c.json', nb(60, [page('c', 60)]));
  h.node.files.set('notes/entry-c.json', 'not json');
  assert.equal(await h.s.drain(), 'failed');
  assert.match(h.line.textContent, /^同步失败 · Sync failed — 无法读取节点文件 · cannot read the node file/);
  assert.equal(h.writes().length, 1);
});

test('a path saved online since (mirror row no longer queued) is dropped without a POST; another user\'s rows are left alone; no store → no-db', async () => {
  const h = harness();
  await h.o.boot();
  await queue(h, 'entry-a.json', nb(10, [page('p', 10)]));
  // The drain found the node unchanged and was refused: only then may a foreground save POST over the draft (nightly 2026-12-23).
  h.node.postFail = { ok: false, code: 'unauthorized', status: 403 };
  assert.equal(await h.s.drain(), 'failed');
  h.node.reads.length = 0;
  await h.o.write('notes', 'entry-a.json', nb(11, [page('p', 11)]), async () => ({ ok: true, bytes: 1 }));   // online again, the app saved
  assert.equal(h.files()[0].queued, false);
  await h.f.idb.open(OFF_DB, 1);   // (the store exists)
  const other = makeOffline({ db: offDb(h.f.idb), uid: () => 'u2', now: () => 5, onLine: () => true, line: () => null, fetchJson: async () => ({}), remember: () => {}, recall: () => null, onNet: null });
  await other.write('notes', 'entry-z.json', '{"v":1}', async () => NET);
  assert.equal(await h.s.drain(), 'drained');
  assert.deepEqual(h.node.posts, [], 'superseded: nothing posted');
  assert.deepEqual(h.node.reads, [], 'nor read');
  assert.deepEqual(h.writes().map((r) => r.uid), ['u2'], 'u2\'s row stays for u2\'s own sign-in');
  assert.equal(h.o.status().pending, 1, 'the count is the store\'s count (the line shows every row on this device)');
  assert.equal(await harness({ db: 'no' }).s.drain(), 'no-db');
});

// ── The broker as shipped (R6): away, then back, then the merge — through PAOffline, the merge and PASync's own wiring.
// Nightly 2026-12-27: the user flow behind "a bookmark saved on one device wipes another device's".
test('reading ribbons on the way up: a ribbon saved offline and one saved on another device meanwhile both reach the node', async () => {
  const h = harness();
  const mark = (verse, at) => ({ book: 42, chapter: 3, verse, at });
  const base = JSON.stringify([mark(16, 10)]);
  await h.o.read('bible', 'verse-bookmarks.json', async () => ({ ok: true, text: base }));   // read online: the base
  await h.o.write('bible', 'verse-bookmarks.json', JSON.stringify([mark(1, 30), mark(16, 10)]), async () => NET);   // saved with the node away
  h.node.files.set('bible/verse-bookmarks.json', JSON.stringify([mark(5, 20)]));   // another device: added verse 5, removed verse 16
  assert.equal(await h.s.drain(), 'drained');
  assert.deepEqual(JSON.parse(h.node.files.get('bible/verse-bookmarks.json')), [mark(1, 30), mark(5, 20)]);
  assert.equal(h.writes().length, 0);
});

// Review of the fix: a removal must survive a second local edit and a save made after a merged drain.
test('reading ribbons: a ribbon removed after an earlier queued add, or after a merged drain, stays removed', async () => {
  const P = 'verse-bookmarks.json', K = 'bible/' + P;
  const mark = (verse, at) => ({ book: 42, chapter: 3, verse, at });
  const text = (...m) => JSON.stringify(m);
  // Two edits while away: add verse 1, then remove verse 16.
  let h = harness();
  await h.o.read('bible', P, async () => ({ ok: true, text: text(mark(16, 10)) }));
  await h.o.write('bible', P, text(mark(1, 30), mark(16, 10)), async () => NET);
  assert.equal((await h.o.read('bible', P, async () => NET)).text, text(mark(1, 30), mark(16, 10)), 'the ribbon tap reads the queued list');
  await h.o.write('bible', P, text(mark(1, 30)), async () => NET);
  h.node.files.set(K, text(mark(16, 10)));
  assert.equal(await h.s.drain(), 'drained');
  assert.deepEqual(JSON.parse(h.node.files.get(K)), [mark(1, 30)]);
  // A merged drain, then a removal with the node reachable.
  h = harness();
  const get = async () => ({ ok: true, text: h.node.files.get(K) });
  h.node.files.set(K, text(mark(16, 10)));
  await h.o.read('bible', P, get);
  await h.o.write('bible', P, text(mark(1, 30), mark(16, 10)), async () => NET);
  h.node.files.set(K, text(mark(5, 20), mark(16, 10)));
  assert.equal(await h.s.drain(), 'drained');
  const next = JSON.stringify(JSON.parse((await h.o.read('bible', P, get)).text).filter((m) => m.verse !== 16));
  await h.o.write('bible', P, next, async () => { h.node.files.set(K, next); return { ok: true }; });
  await h.s.drain();
  assert.deepEqual(JSON.parse(h.node.files.get(K)), [mark(1, 30), mark(5, 20)]);
});

test('broker flow: read online, save with the node gone, node back → one drain posts entry then index with rule A applied; the line clears', async () => {
  const base = nb(10, [page('p', 10, 'base')]);
  const node = standInNode(new Map([['data/notes/entry-e1.json', base]]));
  const port = await node.listen(); const url = `http://127.0.0.1:${port}`;
  const f = fakeIndexedDB(), line = lineStub();
  const B = loadShellBroker(url, { app: 'notes', offline: { idb: f.idb, line } });
  assert.deepEqual(Object.fromEntries(Object.entries(B.triggers).map(([k, v]) => [k, v.length])), { online: 1, visible: 1, poll: 1, click: 1 }, 'PASync wired itself to online, visible, the poll and the tap');
  assert.equal(B.triggers.poll[0].ms, 15 * 60 * 1000, 'PAUpdate\'s cadence');
  await B.post({ id: 1, kind: 'data', path: 'entry-e1.json' }); await settle();
  assert.equal(B.reply(1).text, base);
  await node.close();
  await B.post({ id: 2, kind: 'save-data', path: 'journal.json', data: '{"v":1,"entries":[{"id":"e1","updated":30}]}' }); await settle();
  await B.post({ id: 3, kind: 'save-data', path: 'entry-e1.json', data: nb(30, [page('p', 30, 'mine')]) }); await settle();
  assert.equal(B.reply(3).offline, true);
  assert.equal(line.textContent, '离线 · Offline — 保存在本设备 · saving on this device · 请检查 Tailscale 或节点 · check Tailscale or the node · 待同步 2 · 2 to sync');
  assert.equal(await B.sync.drain(), 'unreachable', 'still gone: the drain asks /api/build and stops');
  node.files.set('data/notes/entry-e1.json', nb(20, [page('p', 20, 'theirs')]));   // the Mac wrote meanwhile
  await node.listen(port);
  try {
    B.triggers.online[0]();   // the browser's online event
    await settle(200);
    assert.deepEqual(node.posts, ['data/notes/entry-e1.json', 'data/notes/journal.json'], 'entry before index, through the shipped POST');
    const merged = JSON.parse(node.files.get('data/notes/entry-e1.json'));
    assert.deepEqual(merged.pages.map((p) => p.pageHtml.replace(/<p><b>冲突副本 · Conflict copy \([^)]*\)<\/b><\/p>/, 'COPY:')), ['mine', 'COPY:theirs']);
    assert.equal(f.rows(OFF_DB, 'writes').length, 0);
    assert.equal(line.textContent, '');
    assert.equal(B.sync.inFlight(), false);
    await B.post({ id: 4, kind: 'data', path: 'entry-e1.json' }); await settle();
    assert.equal(B.reply(4).offline, undefined, 'online again: the node answers reads');
    assert.equal(JSON.parse(B.reply(4).text).pages.length, 2);
    // A 5xx from the node: the sentence on the line, the row kept; a tap on the line retries.
    await node.close();
    await B.post({ id: 5, kind: 'save-data', path: 'entry-fail.json', data: nb(1, [page('x', 1)]) }); await settle();
    await node.listen(port);
    B.triggers.click[0]({ target: { id: 'offLine' } });
    await settle(200);
    assert.equal(line.textContent, '同步失败 · Sync failed — 保存失败 · save failed · 点按重试 · tap to retry');
    assert.equal(f.rows(OFF_DB, 'writes').length, 1);
  } finally { await node.close(); }
});

test('wiring in the shell as served: merge then sync after PAOffline, the boot drain, shellBusy reads inFlight, the deps', () => {
  const at = (m) => SHELL.indexOf(m);
  assert.ok(at('/* ══ PA_OFFLINE_END ══ */') < at('/* ══ PA_MERGE_BEGIN ══ */') && at('/* ══ PA_MERGE_END ══ */') < at('/* ══ PA_SYNC_BEGIN ══ */'), 'PAOffline, the merge, then PASync');
  assert.match(SHELL, /PAOffline\.boot\(\);[^\n]*\n\s*PASync\.drain\(\);/, 'the boot drain follows PAOffline.boot');
  assert.match(SHELL, /shellBusy:\(\)=>!!\(\$\('#box'\)\.value\.trim\(\)\|\|\$\('#log'\)\.querySelector\('\.msg\.status'\)\|\|\(typeof PASync!=='undefined'&&PASync\.inFlight\(\)\)\|\|document\.querySelector\('dialog\[open\]'\)\|\|attachments\.length>0/, 'PAUpdate never reloads under a drain');
  assert.match(SHELL, /reachable:\(\)=>PAOrigin\.reachable\(\),/, 'the reachability question goes to PAOrigin (web/offline-origin.js): the public name, then the home name');
  assert.match(SHELL, /read:\(slug,path\)=>relayCall\(dataReadUrl\(offDataPath\(slug,path\)\)/, 'the sync read asks ?absent=empty (test/data-absent)');
  assert.match(SHELL, /post:\(slug,path,text\)=>relayCall\('\/api\/save-data',\{method:'POST'/);
  assert.match(SHELL, /merge:mergeOffline, state:PAOffline\.syncState,/);
  assert.match(SHELL, /setInterval\(\(\)=>\{ if\(document\.visibilityState==='visible'\) fn\(\); \},UPDATE_POLL_MS\);/, 'one cadence (R3)');
  assert.match(SHELL, /if\(e\.target&&e\.target\.id==='offLine'\) fn\(\);/, 'the line: tap to retry');
  for (const s of ['同步中 · Syncing', '同步失败 · Sync failed — ', '冲突副本 · Conflict copy']) assert.equal(SHELL.split(`'${s}'`).length, 2, `${s} is written once`);
});

// ── Regressions (review of session 3): a queued path survives an online read and a save that lands mid-drain.
test('regression: an online read of a queued path answers the mirror and leaves the row queued; the drain still posts it', async () => {
  const h = harness();
  await h.o.boot();
  const base = nb(10, [page('p', 10, 'base')]);
  h.node.files.set('notes/entry-a.json', base);
  await h.o.read('notes', 'entry-a.json', async () => ({ ok: true, text: base }));
  const mine = nb(30, [page('p', 30, 'mine')]);
  await queue(h, 'entry-a.json', mine);
  // The app frame's startup read beside the boot drain: the node answers its (older) file.
  const r = await h.o.read('notes', 'entry-a.json', async () => ({ ok: true, text: base }));
  const { ts: queuedTs, ...queuedRead } = r;
  assert.deepEqual(queuedRead, { ok: true, text: mine, offline: true }, 'the device holds the newest text until the drain posts it'); assert.equal(typeof queuedTs, 'number');
  assert.equal(h.files()[0].queued, true, 'the mirror row is still queued');
  assert.equal(h.files()[0].base, base, 'with its base');
  assert.equal(await h.s.drain(), 'drained');
  assert.deepEqual(h.node.posts.map((x) => x[0]), ['entry-a.json'], 'one POST: the queued edit reached the node');
  assert.equal(h.node.files.get('notes/entry-a.json'), mine);
  assert.equal(h.writes().length, 0);
  assert.equal(h.files()[0].queued, false);
  // Online again with nothing queued: a read warms the row as before.
  const newer = nb(40, [page('p', 40, 'from the Mac')]);
  const r2 = await h.o.read('notes', 'entry-a.json', async () => ({ ok: true, text: newer }));
  assert.equal(r2.offline, undefined);
  assert.equal(h.files()[0].text, newer);
});

test('regression: a save queued while the POST is in flight keeps its row queued (the posted text as its base); the next drain posts it', async () => {
  const h = harness();
  await h.o.boot();
  await queue(h, 'entry-a.json', nb(30, [page('p', 30, 'v1')]));
  let release; const gate = new Promise((r) => { release = r; });
  // A second PASync over the same store whose first POST waits on `gate` (stubbed: setImmediate only).
  const node = h.node;
  const origFiles = node.files;
  let gated = false;
  const sync = makeSync({ db: offDb(h.f.idb), uid: () => 'u1', now: () => 9000 + node.posts.length,
    reachable: async () => true,
    read: async (slug, path) => { const t = origFiles.get(`${slug}/${path}`); return t == null ? { ok: false, code: 'not-found', status: 404 } : { ok: true, text: t }; },
    post: async (slug, path, text) => { if (!gated) { gated = true; await gate; } node.posts.push([path, text]); origFiles.set(`${slug}/${path}`, text); return { ok: true, bytes: text.length }; },
    merge: mergeOffline, state: h.o.syncState, onTrigger: null });
  const p = sync.drain();
  await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));
  assert.equal(sync.inFlight(), true);
  const v2 = nb(40, [page('p', 40, 'v2')]);
  await queue(h, 'entry-a.json', v2);   // the network flapped during the POST: v2 is queued under the drain
  assert.equal(h.files()[0].queued, true);
  release();
  assert.equal(await p, 'drained');
  assert.deepEqual(h.node.posts.map((x) => JSON.parse(x[1]).updated), [30], 'the first drain posted v1 only');
  assert.equal(h.files()[0].queued, true, 'the row queued under the drain is still queued');
  assert.equal(h.files()[0].text, v2, 'with v2');
  assert.equal(JSON.parse(h.files()[0].base).updated, 30, 'and the posted text as its base');
  assert.equal(h.writes().length, 1, 'v2\'s row stays for the next drain');
  assert.equal(await sync.drain(), 'drained');
  assert.deepEqual(h.node.posts.map((x) => JSON.parse(x[1]).updated), [30, 40], 'v2 reached the node');
  assert.equal(origFiles.get('notes/entry-a.json'), v2);
  assert.equal(h.files()[0].queued, false);
  assert.equal(h.writes().length, 0);
});

// ── Review finding 1: a replay after the POST reached the node must not merge again.
test('regression: the store fails after the POST (a reload under the drain) → the next drain sees its own text on the node, posts nothing, cleans up; no second conflict copy', async () => {
  const h = harness();
  await h.o.boot();
  const base = nb(10, [page('p', 10, 'base')]);
  await h.o.read('notes', 'entry-a.json', async () => ({ ok: true, text: base }));
  await queue(h, 'entry-a.json', nb(30, [page('p', 30, 'mine')]));
  h.node.files.set('notes/entry-a.json', nb(50, [page('p', 50, 'theirs')]));   // the node's page is NEWER: this device's edit becomes the copy
  // A store that dies right after the POST: the same drain over a db whose next update after a POST throws.
  const real = offDb(h.f.idb); let crashNext = false, crashAfterPost = true;
  const db = { ...real, update: async (...args) => { if (crashNext) { crashNext = false; throw new Error('store gone'); } return real.update(...args); } };
  const sync = makeSync({ db, uid: () => 'u1', now: () => 7000 + h.node.posts.length, reachable: async () => true,
    read: async (slug, path) => { const t = h.node.files.get(`${slug}/${path}`); return t == null ? { ok: false, code: 'not-found', status: 404 } : { ok: true, text: t }; },
    post: async (slug, path, text) => { h.node.posts.push([path, text]); h.node.files.set(`${slug}/${path}`, text); crashNext = crashAfterPost; return { ok: true, bytes: text.length }; },
    merge: mergeOffline, state: h.o.syncState, onTrigger: null });
  assert.equal(await sync.drain(), 'error');
  assert.equal(h.node.posts.length, 1);
  const onNode = JSON.parse(h.node.files.get('notes/entry-a.json'));
  assert.equal(onNode.pages.length, 2, 'the node holds the merged notebook: theirs + one copy of mine');
  assert.equal(h.writes().length, 1, 'the queue row survived the crash');
  assert.equal(h.files()[0].queued, true);
  assert.equal(await sync.drain(), 'drained');
  assert.equal(h.node.posts.length, 1, 'nothing posted again: the node already holds this drain\'s text');
  assert.equal(JSON.parse(h.node.files.get('notes/entry-a.json')).pages.length, 2, 'before the fix: a SECOND conflict copy (3 pages)');
  assert.deepEqual(sync.status().log, [{ path: 'entry-a.json', did: 'committed' }]);
  assert.equal(h.writes().length, 0);
  assert.equal(h.files()[0].queued, false);
  assert.equal(h.files()[0].text, h.node.files.get('notes/entry-a.json'), 'the mirror holds what the node holds');
  assert.equal(h.files()[0].prepared, undefined, 'the prepared record is gone with the row');
  // CONTROL: the node moved AGAIN after the crash (another device wrote) → a real merge, one new POST.
  await queue(h, 'entry-a.json', nb(60, [page('p', 60, 'mine 2')]));
  h.node.files.set('notes/entry-a.json', nb(70, [page('p', 70, 'theirs 2')]));
  assert.equal(await sync.drain(), 'error');
  h.node.files.set('notes/entry-a.json', nb(80, [page('p', 80, 'theirs 3')]));
  crashAfterPost = false;
  assert.equal(await sync.drain(), 'drained');
  assert.equal(h.node.posts.length, 3, 'the prepared text no longer matches the node: merged and posted again');
});

// TODO(R4): split the in-flight save cases into their own suite with a shared sync harness.
for (const stage of ['reachable', 'read']) {
  test('keep a newer offline edit queued during ' + stage, async () => {
    const h = harness();
    await h.o.boot();
    const path = 'entry-a.json';
    const v2 = nb(40, [page('p', 40, 'newer')]);
    await queue(h, 'journal.json', JSON.stringify({ entries: [{ id: 'a' }] }));
    await queue(h, path, nb(30, [page('p', 30, 'older')]));
    const sync = makeSync({
      db: offDb(h.f.idb), uid: () => 'u1', now: () => 9000,
      reachable: async () => {
        if (stage === 'reachable') assert.equal((await queue(h, path, v2)).offline, true);
        return true;
      },
      read: async () => {
        if (stage === 'read') assert.equal((await queue(h, path, v2)).offline, true);
        return { ok: false, code: 'not-found', status: 404 };
      },
      post: async (slug, name, text) => {
        h.node.files.set(slug + '/' + name, text);
        return { ok: true };
      },
      merge: mergeOffline, state: h.o.syncState, onTrigger: null
    });
    assert.equal(await sync.drain(), 'deferred');
    assert.equal(h.node.files.size, 0, 'the journal waits for its entry');
    await h.s.drain();
    assert.equal(h.node.files.get('notes/' + path), v2);
    assert.equal(h.writes().length, 0);
  });
}

for (const phase of ['POST', 'cleanup']) test('preserve remote pages for an edit during ' + phase, async () => {
  const h = harness();
  await h.o.boot();
  const path = 'entry-a.json';
  const key = 'notes/' + path;
  const original = page('p', 10, 'base');
  await h.o.read('notes', path, async () => ({ ok: true, text: nb(10, [original]) }));
  await queue(h, path, nb(30, [page('p', 30, 'first')]));
  h.node.files.set(key, nb(20, [original, page('q', 20, 'remote')]));
  const edit = () => queue(h, path, nb(40, [page('p', 40, 'second')]));
  const db = offDb(h.f.idb);
  const del = db.del;
  if (phase === 'cleanup') db.del = async (...args) => {
    await edit();
    return del(...args);
  };
  const sync = makeSync({
    db, uid: () => 'u1', now: () => 9000,
    reachable: async () => true,
    read: async () => ({ ok: true, text: h.node.files.get(key) }),
    post: async (_, name, text) => {
      if (phase === 'POST') await edit();
      h.node.files.set(key, text);
      return { ok: true };
    },
    merge: mergeOffline, state: h.o.syncState, onTrigger: null
  });
  await sync.drain();
  const contents = () => JSON.parse(h.node.files.get(key)).pages.map(p => p.pageHtml).sort();
  assert.deepEqual(contents(), ['first', 'remote']);
  await h.s.drain();
  assert.deepEqual(contents(), ['remote', 'second']);
});

test('a read warming the mirror cannot supersede a save after the lookup', async () => {
  const h = harness(), path = 'entry-read.json';
  const update = h.store.update;
  h.store.update = async (...args) => {
    h.store.update = update;
    await queue(h, path, '{"new":true}');
    return update(...args);
  };
  await h.o.read('notes', path, async () => ({ ok: true, text: '{}' }));
  assert.equal(h.files()[0].queued, true);
  assert.equal(await h.s.drain(), 'drained');
  assert.equal(h.node.files.get('notes/' + path), '{"new":true}');
});

for (const [path, first, second] of [
  ['entry-online.json', '{"edit":1}', '{"edit":2}'],
  ['tasks.md', '- [ ] Walk', '- [x] Walk']
]) test('online edit during an older POST is sent after it: ' + path, async () => {
  const h = harness();
  await queue(h, path, first);
  let direct = 0;
  const sync = makeSync({
    db: h.store, uid: () => 'u1', now: () => 9000, reachable: async () => true,
    read: async () => ({ ok: false, code: 'not-found' }),
    post: async (_, name, text) => {
      const result = await h.o.write('notes', name, second, async () => {
        direct++;
        return { ok: true };
      });
      assert.equal(result.offline, true);
      h.node.files.set('notes/' + name, text);
      return { ok: true };
    },
    merge: mergeOffline, state: h.o.syncState
  });
  assert.equal(await sync.drain(), 'drained');
  assert.equal(direct, 0);
  assert.equal(h.writes().length, 1);
  assert.equal(await h.s.drain(), 'drained');
  assert.equal(h.node.files.get('notes/' + path), second);
});

test('a late transaction abort rolls back both stores and cannot acknowledge a failed prepare', async () => {
  const h = harness(), path = 'entry-abort.json';
  h.f.state.abortPut = 'files';
  assert.equal((await queue(h, path, '{}')).ok, false);
  assert.deepEqual(h.writes(), []);
  assert.deepEqual(h.files(), []);
  await queue(h, path, '{}');
  h.f.state.abortPut = 'files';
  assert.equal(await h.s.drain(), 'error');
  assert.equal(h.writes().length, 1);
  assert.equal(h.node.posts.length, 0);
  assert.equal(await h.s.drain(), 'drained');
});

for (const reader of ['same tab', 'another tab', 'online tab']) test('only the editor that saw a merged page can delete it: ' + reader, async () => {
  const h = harness(), path = 'entry-deleted.json', key = 'notes/' + path;
  const original = page('a', 1, 'original');
  await h.o.read('notes', path, async () => ({ ok: true, text: nb(1, [original]) }));
  await queue(h, path, nb(2, [page('a', 2, 'updated')]));
  h.node.files.set(key, nb(3, [original, page('b', 3, 'remote')]));
  assert.equal(await h.s.drain(), 'drained');
  const tab = reader === 'same tab' ? h.o : makeOffline({ db: offDb(h.f.idb), uid: () => 'u1',
    now: () => 1000, onLine: () => true, line: () => null, recall: () => null });
  const reopened = await tab.read('notes', path, async () =>
    reader === 'online tab' ? { ok: true, text: h.node.files.get(key) } : NET);
  const pages = JSON.parse(reopened.text).pages;
  assert.deepEqual(pages.map(p => p.id), ['a', 'b']);
  await queue(h, path, nb(4, pages.slice(0, 1)));
  assert.equal(await h.s.drain(), 'drained');
  assert.deepEqual(JSON.parse(h.node.files.get(key)).pages.map(p => p.id), reader === 'same tab' ? ['a'] : ['a', 'b']);
});

test('an older Markdown write stays superseded under warm cache pressure', async () => {
  const h = harness();
  await h.o.boot();
  await queue(h, 'tasks.md', 'old');
  await h.o.write('notes', 'tasks.md', 'new', async () => {
    h.node.files.set('notes/tasks.md', 'new');
    return { ok: true };
  });
  for (let i = 0; i < 55; i++) await h.o.read('notes', i + '.json', async () => ({ ok: true, text: '{}' }));
  assert.equal(await h.s.drain(), 'drained');
  assert.equal(h.node.files.get('notes/tasks.md'), 'new');
  assert.equal(h.writes().length, 0);
});

test('a read begun before a merge and later online edits cannot drop an unseen page', async () => {
  const h = harness(), path = 'entry-new.json', key = 'notes/' + path;
  const base = nb(1, [page('p', 1, 'base')]);
  await h.o.read('notes', path, async () => ({ ok: true, text: base }));
  await queue(h, path, nb(2, [page('p', 2, 'local')]));
  h.node.files.set(key, nb(3, [page('p', 1, 'base'), page('q', 3, 'remote')]));
  const other = makeOffline({ db: offDb(h.f.idb), uid: () => 'u1', now: () => 2000,
    onLine: () => true, line: () => null, recall: () => null });
  let reads = 0;
  const result = await other.read('notes', path, async () => {
    if (++reads === 1) { await h.s.drain(); return { ok: true, text: base }; }
    return { ok: true, text: h.node.files.get(key) };
  });
  assert.equal(JSON.parse(result.text).pages.length, 2);
  for (const revision of [4, 5]) {
    const text = nb(revision, [page('p', revision, 'edit' + revision)]);
    const saved = await h.o.write('notes', path, text, async () => {
      h.node.files.set(key, text);
      return { ok: true };
    });
    assert.equal(saved.offline, true);
  }
  assert.equal(await h.s.drain(), 'drained');
  assert.deepEqual(JSON.parse(h.node.files.get(key)).pages.map(p => p.pageHtml), ['edit5', 'remote']);
});

test('an older tab deletes only the journal entries it actually saw across successive merges', async () => {
  const h = harness(), path = 'journal.json', key = 'notes/' + path;
  const index = (...ids) => JSON.stringify({ entries: ids.map(id => ({ id, updated: 1 })) });
  const read = async () => ({ ok: true, text: h.node.files.get(key) });
  const other = makeOffline({ db: offDb(h.f.idb), uid: () => 'u1', now: () => 1000,
    onLine: () => true, line: () => null, recall: () => null });
  h.node.files.set(key, index('a'));
  await h.o.read('notes', path, read);
  await queue(h, path, index('a', 'b'));
  h.node.files.set(key, index('a', 'q'));
  await h.s.drain();
  assert.equal((await other.read('notes', path, read)).text, index('a', 'b', 'q'));
  await queue(h, path, index('a', 'b', 'c'));
  await h.s.drain();
  assert.equal(h.node.files.get(key), index('a', 'b', 'c', 'q'));
  await other.write('notes', path, index('a', 'b'), async () => NET);
  assert.equal(await h.s.drain(), 'drained');
  assert.equal(h.node.files.get(key), index('a', 'b', 'c'));
});

// TODO(R4): move the journal race cases into a suite sharing the sync harness.
const journalPath = 'journal.json';
const journalText = letters => JSON.stringify({ entries: [...letters].map(id => ({ id, updated: 1 })) });
const openJournal = (client, text) => client.read('notes', journalPath, async () => ({ ok: true, text }));

test('two tabs retain both additions during an upload', async () => {
  const h = harness(), key = 'notes/' + journalPath;
  const other = makeOffline({ db: offDb(h.f.idb), uid: () => 'u1', now: () => 1234,
    onLine: () => true, line: () => null, recall: () => null });
  h.node.files.set(key, journalText('a'));
  for (const client of [h.o, other]) await openJournal(client, h.node.files.get(key));
  await queue(h, journalPath, journalText('ab'));
  const drain = makeSync({
    db: h.store, uid: () => 'u1', now: () => 2000, reachable: async () => true,
    state: h.o.syncState, merge: mergeOffline,
    read: async () => ({ ok: true, text: h.node.files.get(key) }),
    post: async (_, name, text) => {
      const result = await other.write('notes', name, journalText('ac'), async () => NET);
      assert.ok(result.ok);
      h.node.files.set(key, text);
      return { ok: true };
    }
  });
  assert.equal(await drain.drain(), 'drained');
  assert.equal(await h.s.drain(), 'drained');
  assert.deepEqual(JSON.parse(h.node.files.get(key)).entries.map(e => e.id).sort(), ['a', 'b', 'c']);
});

test('an old response cannot overwrite a newer save on offline reopen', async () => {
  const h = harness();
  await openJournal(h.o, journalText('a'));
  const delayed = Promise.withResolvers(), started = Promise.withResolvers();
  const request = h.o.read('notes', journalPath, async () => { started.resolve(); return delayed.promise; });
  await started.promise;
  const saved = await h.o.write('notes', journalPath, journalText('ab'), async () => ({ ok: true }));
  assert.ok(saved.ok);
  delayed.resolve({ ok: true, text: journalText('a') });
  assert.equal((await request).text, journalText('ab'));
  assert.equal((await h.o.read('notes', journalPath, async () => NET)).text, journalText('ab'));
});

test('a failed mirror lookup leaves the online write available', async () => {
  const h = harness();
  await openJournal(h.o, journalText('a'));
  h.store.get = h.store.enqueue = h.store.update = async () => { throw Error('store closed'); };
  let calls = 0;
  const r = await h.o.write('notes', journalPath, journalText('ab'), async () => {
    calls++;
    return { ok: true };
  });
  assert.equal(calls, 1);
  assert.equal(r.ok, true);
});

for (const status of [403, 413]) test('a rejected sync does not mask another HTTP ' + status, async () => {
  const h = harness();
  await openJournal(h.o, journalText('a'));
  await queue(h, journalPath, journalText('ab'));
  const denied = { ok: false, code: status === 413 ? 'too-large' : 'unauthorized', status };
  h.node.postFail = denied;
  assert.equal(await h.s.drain(), 'failed');
  assert.equal(h.files()[0].prepared, undefined);
  let calls = 0;
  const r = await h.o.write('notes', journalPath, journalText('abc'), async () => {
    calls++;
    return denied;
  });
  assert.equal(calls, 1);
  assert.deepEqual(r, denied);
  assert.equal(h.writes().length, 1);
});

test('a foreground POST cannot supersede another tab’s newer queued draft', async () => {
  const h = harness(), key = 'notes/' + journalPath;
  const other = makeOffline({ db: offDb(h.f.idb), uid: () => 'u1', now: () => 1000,
    onLine: () => true, line: () => null, recall: () => null });
  for (const client of [h.o, other]) await openJournal(client, journalText('a'));
  const saved = await h.o.write('notes', journalPath, journalText('ab'), async () => {
    const edit = await other.write('notes', journalPath, journalText('ac'), async () => NET);
    assert.equal(edit.offline, true);
    h.node.files.set(key, journalText('ab'));
    return { ok: true };
  });
  assert.ok(saved.ok);
  assert.equal(h.files()[0].queued, true);
  assert.equal(await h.s.drain(), 'drained');
  assert.deepEqual(JSON.parse(h.node.files.get(key)).entries.map(e => e.id).sort(), ['a', 'b', 'c']);
});

for (const first of [0, 1]) test('overlapping reads retain the latest request, first response ' + first, async () => {
  const h = harness();
  await openJournal(h.o, journalText('a'));
  const calls = [];
  for (const text of [journalText('ab'), journalText('abc')]) {
    const start = Promise.withResolvers(), reply = Promise.withResolvers();
    const result = h.o.read('notes', journalPath, async () => { start.resolve(); return reply.promise; });
    await start.promise;
    calls.push(async () => { reply.resolve({ ok: true, text }); return (await result).text; });
  }
  await calls[first]();
  assert.equal(await calls[1 - first](), journalText('abc'));
  assert.equal((await h.o.read('notes', journalPath, async () => NET)).text, journalText('abc'));
});

for (const status of [403, 413]) test('an edit during upload still exposes a later ' + status, async () => {
  const h = harness();
  await openJournal(h.o, journalText('a'));
  await queue(h, journalPath, journalText('ab'));
  const sync = makeSync({
    db: h.store, uid: () => 'u1', now: () => 2000, reachable: async () => true,
    state: h.o.syncState, merge: mergeOffline, read: async () => ({ ok: true, text: journalText('a') }),
    post: async (_, name, text) => {
      await queue(h, name, journalText('abc'));
      h.node.files.set('notes/' + name, text);
      return { ok: true };
    }
  });
  assert.equal(await sync.drain(), 'drained');
  const denied = { ok: false, code: 'refused', status };
  h.node.postFail = denied;
  assert.equal(await h.s.drain(), 'failed');
  let calls = 0;
  const result = await h.o.write('notes', journalPath, journalText('abcd'), async () => {
    calls++;
    return denied;
  });
  assert.deepEqual(result, denied);
  assert.equal(calls, 1);
});

for (const fault of ['evicted', 'stalled']) test('online save survives a missing or blocked mirror: ' + fault, { timeout: 3000 }, async () => {
  const h = harness();
  await openJournal(h.o, journalText('a'));
  if (fault === 'evicted') await h.store.del('files', h.files()[0].key);
  else h.store.get = () => new Promise(() => {});
  h.store.enqueue = h.store.update = async () => { throw new DOMException('full', 'QuotaExceededError'); };
  let calls = 0;
  const result = await h.o.write('notes', journalPath, journalText('ab'), async () => {
    calls++;
    return { ok: true };
  });
  assert.equal(calls, 1);
  assert.ok(result.ok);
});

test('a refused merge keeps unseen pages and reports the refusal until a successful drain', async () => {
  const h = harness(), key = 'notes/' + journalPath;
  await openJournal(h.o, journalText('a'));
  await queue(h, journalPath, journalText('ab'));
  h.node.files.set(key, journalText('aq'));
  const denied = { ok: false, status: 403, code: 'refused', error: 'denied' };
  h.node.postFail = denied;
  assert.equal(await h.s.drain(), 'failed');
  const result = await h.o.write('notes', journalPath, journalText('abc'), async () => assert.fail('blind POST'));
  assert.deepEqual(result, denied);
  assert.equal(await h.s.drain(), 'drained');
  assert.equal(h.node.files.get(key), journalText('abcq'));
  assert.equal(h.files()[0].refusal, undefined);
});
