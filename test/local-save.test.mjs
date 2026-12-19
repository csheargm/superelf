// Local-first save（本机优先保存）, docs/adr/0056 — the user flow on the REAL web.mjs: an app's
// save-data and data requests go through the shell's broker AS SERVED (helpers-shell-broker), with
// web/local-save.js on an in-memory IndexedDB. Proves: a save is answered from the device before any
// network; a reload before the sync restores the ink; the sync sends only the change (bytes asserted);
// an old whole note opens and migrates; a note over the old 16 MB cap saves with no cap message;
// offline then online; two tabs on two pages; one failed sync shows no red error.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { freePort, mkWebRoot, startWeb, stopWeb, waitReady, OWNER_TOKEN } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { loadShellBroker, SHELL } from './helpers-shell-broker.mjs';
import { fakeIndexedDB, lineStub, settle } from './helpers-offline.mjs';
import { fakeClock } from './helpers-sandbox-app.mjs';
import { SAVE_PAGES_PATH } from '../lib/page-store.mjs';
import { BODY_LIMITS } from '../lib/webutil.mjs';
import { notebook } from './page-store.test.mjs';

let web, root, port, base, ids = 0;
before(async () => { port = await freePort(); root = mkWebRoot({ port }); web = startWeb(root); await waitReady(port); base = `http://127.0.0.1:${port}`; });
after(async () => { await stopWeb(web); rmTemp(root); });

const DATA = () => path.join(root, 'workspace', 'data', 'journal');
const shell = (idb, { tab = 't1', at = base, line = null } = {}) => loadShellBroker(at, { token: OWNER_TOKEN, timers: fakeClock(), offline: { lsIdb: idb, tab, line } });
async function ask(sh, m) { const id = 'r' + (++ids); await sh.post({ id, ...m }); await settle(); return sh.reply(id); }
const save = (sh, p, data) => ask(sh, { kind: 'save-data', path: p, data: JSON.stringify(data) });
const read = async (sh, p) => { const r = await ask(sh, { kind: 'data', path: p }); return r.ok ? JSON.parse(r.text) : r; };
const onNode = (p) => fetch(`${base}/api/data/data/journal/${p}`, { headers: { authorization: `Bearer ${OWNER_TOKEN}` } }).then((r) => r.text());

test('the save path constant matches the node (R3)', () => {
  assert.ok(SHELL.includes(`const LS_SAVE_PAGES_URL='${SAVE_PAGES_PATH}'`));
});

test('a save is answered from the device; a reload before the sync restores it; the sync lands it whole', async () => {
  const idb = fakeIndexedDB().idb, sh = shell(idb), nb = notebook(3);
  const r = await save(sh, 'entry-a.json', nb);
  assert.equal(r.ok, true); assert.equal(r.local, true);
  assert.equal(fs.existsSync(path.join(DATA(), 'entry-a.json')), false, 'nothing reached the node yet');
  const reloaded = shell(idb, { tab: 't2' });   // a new tab id: the reload; the old tab's row is not yet an orphan
  assert.deepEqual(await read(reloaded, 'entry-a.json'), nb, 'restored from this device');
  assert.equal(await sh.localSave.syncNow(), 'ok');
  assert.equal(await onNode('entry-a.json'), JSON.stringify(nb));
});

test('an old whole note opens unchanged, migrates, and later syncs send only the changed page', async () => {
  fs.mkdirSync(DATA(), { recursive: true });
  const nb = notebook(40, 6), whole = JSON.stringify(nb);
  fs.writeFileSync(path.join(DATA(), 'entry-old.json'), whole);
  const sh = shell(fakeIndexedDB().idb);
  assert.deepEqual(await read(sh, 'entry-old.json'), nb, 'the old note opens');
  nb.pages[5].strokes.push(nb.pages[0].strokes[0]); await save(sh, 'entry-old.json', nb);
  assert.equal(await sh.localSave.syncNow(), 'ok');
  const first = sh.localSave.last().bytes;
  nb.pages[7].strokes.push(nb.pages[1].strokes[0]); await save(sh, 'entry-old.json', nb);
  assert.equal(await sh.localSave.syncNow(), 'ok');
  const delta = sh.localSave.last().bytes;
  const before = JSON.stringify({ path: 'data/journal/entry-old.json', data: whole }).length;
  console.log(`# bytes per sync: whole-note save-data ${before} B; first page-sync (migration) ${first} B; one-stroke delta ${delta} B`);
  assert.ok(delta * 20 < before, `delta ${delta} B is under 5% of the whole note's ${before} B`);
  assert.equal(await onNode('entry-old.json'), JSON.stringify(nb));
});

test('a note over the old 16 MB cap saves with no cap message', async () => {
  const sh = shell(fakeIndexedDB().idb), nb = notebook(260, 80);
  assert.ok(JSON.stringify(nb).length > BODY_LIMITS.appData, 'bigger than the whole-file cap');
  const r = await save(sh, 'entry-big.json', nb);
  assert.equal(r.ok, true); assert.equal(r.text, undefined, 'no message');
  assert.equal(await sh.localSave.syncNow(), 'ok');
  assert.equal((await onNode('entry-big.json')).length, JSON.stringify(nb).length);
});

test('offline then online: kept on the device, synced when the node answers', async () => {
  const idb = fakeIndexedDB().idb, deadPort = await freePort(), nb = notebook(2);
  const away = shell(idb, { at: `http://127.0.0.1:${deadPort}` });
  assert.equal((await save(away, 'entry-off.json', nb)).ok, true);
  assert.equal(await away.localSave.syncNow(), 'unreachable');
  assert.equal(away.offline.offline(), true, 'the line says offline');
  assert.deepEqual(await read(away, 'entry-off.json'), nb, 'readable offline');
  const back = shell(idb, { tab: 't1' });
  assert.equal(await back.localSave.syncNow(), 'ok');
  assert.equal(await onNode('entry-off.json'), JSON.stringify(nb));
});

test('two tabs editing two pages of one note both keep their page', async () => {
  const idb = fakeIndexedDB().idb, nb = notebook(3);
  const s0 = shell(idb, { tab: 'seed' }); await save(s0, 'entry-two.json', nb); await s0.localSave.syncNow();
  const a = shell(idb, { tab: 'A' }), b = shell(idb, { tab: 'B' });
  const na = await read(a, 'entry-two.json'), nbb = await read(b, 'entry-two.json');
  na.pages[0].pageHtml = 'from A'; nbb.pages[2].pageHtml = 'from B';
  await save(a, 'entry-two.json', na); await save(b, 'entry-two.json', nbb);
  assert.equal(await a.localSave.syncNow(), 'ok'); assert.equal(await b.localSave.syncNow(), 'ok');
  const got = JSON.parse(await onNode('entry-two.json'));
  assert.deepEqual(got.pages.map((p) => p.pageHtml), ['from A', nb.pages[1].pageHtml, 'from B']);
});

test('one failed sync shows no red error; the note stays on the device and the next sync lands it', async () => {
  let fails = 1;
  const proxy = http.createServer((req, res) => {
    if (req.url === SAVE_PAGES_PATH && fails-- > 0) { req.resume(); res.writeHead(500, { 'content-type': 'application/json' }); return res.end('{"ok":false,"error":"boom","code":"write_failed"}'); }
    const up = http.request({ port, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    req.pipe(up);
  });
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  const line = lineStub(), sh = shell(fakeIndexedDB().idb, { at: `http://127.0.0.1:${proxy.address().port}`, line }), nb = notebook(1);
  assert.equal((await save(sh, 'entry-f.json', nb)).ok, true);
  assert.equal(await sh.localSave.syncNow(), 'failed');
  assert.equal(sh.offline.status().fail, '', 'no failure on the line after one failed try');
  assert.doesNotMatch(line.textContent, /失败|fail|error/i);
  assert.equal(await sh.localSave.syncNow(), 'ok');
  assert.equal(await onNode('entry-f.json'), JSON.stringify(nb));
  proxy.close();
});

// ── GPT review 2026-12-11 ──────────────────────────────────────────────────────────────────────
test('a save that lands while a sync is in flight stays dirty and syncs next', async () => {
  const sh = shell(fakeIndexedDB().idb), nb = notebook(2);
  await save(sh, 'entry-race.json', nb);
  const syncing = sh.localSave.syncNow();
  nb.pages[1].pageHtml = 'later'; await save(sh, 'entry-race.json', nb);
  assert.equal(await syncing, 'ok');
  assert.equal(await sh.localSave.pending(), 1, 'the newer save is still owed');
  assert.equal(await sh.localSave.syncNow(), 'ok');
  assert.equal(JSON.parse(await onNode('entry-race.json')).pages[1].pageHtml, 'later');
});

test('a refused whole-file save keeps the notebook rows; a delete that lands retires them for good', async () => {
  const idb = fakeIndexedDB().idb, deadPort = await freePort(), nb = notebook(1);
  const away = shell(idb, { at: `http://127.0.0.1:${deadPort}` });
  await save(away, 'entry-del.json', nb);
  const back = shell(idb, { tab: 't1' });
  assert.equal(await back.localSave.syncNow(), 'ok');
  nb.pages[0].pageHtml = 'stale edit'; await save(away, 'entry-del.json', nb);   // a row still owed
  assert.equal((await ask(back, { kind: 'save-data', path: 'entry-del.json', data: '{"deleted":true}' })).ok, true);
  assert.equal(await back.localSave.pending(), 0, 'the delete retired the rows');
  assert.equal(await onNode('entry-del.json'), '{"deleted":true}', 'not resurrected');
});

// ── save-node: a write only the node may confirm (the Journal's next-day move, docs/adr/0064, review B4) ──────────────
const saveNode = (sh, p, data) => ask(sh, { kind: 'save-node', path: p, data: JSON.stringify(data) });
test('save-node: answered ok only when the node holds it; merged against the read; no row is left on the device', async () => {
  const idb = fakeIndexedDB().idb, s0 = shell(idb, { tab: 'seed' }), nb = notebook(2);
  await save(s0, 'entry-sn.json', nb); assert.equal(await s0.localSave.syncNow(), 'ok');
  const sh = shell(idb, { tab: 'A' }), got = await read(sh, 'entry-sn.json');
  got.pages[0].pageHtml = 'moved in';
  const r = await saveNode(sh, 'entry-sn.json', got);
  assert.equal(r.ok, true); assert.equal(r.node, true, 'the node\'s word'); assert.equal(r.local, undefined);
  assert.equal(JSON.parse(await onNode('entry-sn.json')).pages[0].pageHtml, 'moved in', 'on the node at once');
  assert.equal(await sh.localSave.pending(), 0, 'nothing owed by this device');
});
test('save-node: this device\'s unsynced edit of that note is synced first, then the write merges with it', async () => {
  const idb = fakeIndexedDB().idb, sh = shell(idb), nb = notebook(2);
  await save(sh, 'entry-sn2.json', nb); assert.equal(await sh.localSave.syncNow(), 'ok');
  nb.pages[1].pageHtml = 'owed edit'; await save(sh, 'entry-sn2.json', nb);   // a dirty row of this note
  const got = await read(sh, 'entry-sn2.json'); got.pages[0].pageHtml = 'moved in';
  const r = await saveNode(sh, 'entry-sn2.json', got);
  assert.equal(r.ok, true);
  assert.deepEqual(JSON.parse(await onNode('entry-sn2.json')).pages.slice(0, 2).map((p) => p.pageHtml), ['moved in', 'owed edit']);
  assert.equal(await sh.localSave.pending(), 0);
});
test('save-node unreachable: refused with code network and sent (the write left; no answer); nothing kept here, nothing queued', async () => {
  const idb = fakeIndexedDB().idb, deadPort = await freePort(), nb = notebook(1);
  const away = shell(idb, { at: `http://127.0.0.1:${deadPort}` });
  const r = await saveNode(away, 'entry-snoff.json', nb);
  assert.equal(r.ok, false); assert.equal(r.code, 'network', JSON.stringify(r));
  assert.equal(r.sent, true, 'a network failure of the write itself may have reached the node: the move must name the copy');
  away.offline.noteNet(false);   // the shell now knows it is offline: refused before anything is sent (PAOffline.refuse)
  const r2 = await saveNode(away, 'entry-snoff.json', nb);
  assert.equal(r2.code, 'offline', JSON.stringify(r2)); assert.ok(!r2.sent, 'nothing sent: the offline text is true');
  assert.equal(await away.localSave.pending(), 0, 'no local row, no queued write: a refused move leaves no copy behind');
  const back = shell(idb, { tab: 't1' }); assert.equal(await back.localSave.syncNow(), 'ok');
  assert.equal(fs.existsSync(path.join(DATA(), 'entry-snoff.json')), false, 'never reaches the node later either');
});
test('save-node over a note deleted on the node: refused with code note_deleted; the delete stands', async () => {
  const sh = shell(fakeIndexedDB().idb), nb = notebook(1);
  await save(sh, 'entry-sngone.json', nb); assert.equal(await sh.localSave.syncNow(), 'ok');
  const got = await read(sh, 'entry-sngone.json');
  assert.equal((await ask(sh, { kind: 'save-data', path: 'entry-sngone.json', data: '{"deleted":true}' })).ok, true);   // another device's delete
  got.pages[0].pageHtml = 'moved in';
  const r = await saveNode(sh, 'entry-sngone.json', got);
  assert.equal(r.ok, false); assert.equal(r.code, 'note_deleted', JSON.stringify(r));
  assert.equal(await onNode('entry-sngone.json'), '{"deleted":true}', 'not resurrected');
});

test('every inline script of the shell as served parses (a comment must not swallow a line)', async () => {
  const vm = await import('node:vm');
  const re = /<script>([\s\S]*?)<\/script>/g; let m, n = 0;
  while ((m = re.exec(SHELL))) { n++; assert.doesNotThrow(() => new vm.Script(m[1]), `script block ${n}`); }
  assert.ok(n > 0);
});

test('pending adds (ADR 0057): kept on the device, joined on read, synced once; an undo during the add\'s POST still lands', async () => {
  const idb = fakeIndexedDB().idb, sh = shell(idb), nb = notebook(1), pid = nb.pages[0].id, n0 = nb.pages[0].strokes.length;
  await save(sh, 'entry-add.json', nb); assert.equal(await sh.localSave.syncNow(), 'ok');
  const h = { id: 'held1', c: '#000', w: 0.002, p: [[0.1, 0.1, 0.5], [0.2, 0.2, 0.5]] };
  const got = await ask(sh, { kind: 'ink-add', path: 'entry-add.json', page: pid, items: [h] }); assert.equal(got.ok, true, JSON.stringify(got));
  assert.equal((await read(shell(idb, { tab: 't9' }), 'entry-add.json')).pages[0].strokes.length, n0 + 1, 'a reload shows it before the node has it');
  const syncing = sh.localSave.syncNow();
  await ask(sh, { kind: 'ink-add', path: 'entry-add.json', page: pid, items: [{ id: 'held1', del: true }] });   // undone while the add is on the wire
  await syncing; assert.equal(await sh.localSave.syncNow(), 'ok');
  const pg = JSON.parse(await onNode('entry-add.json')).pages[0];
  assert.equal(pg.strokes.some((s) => s.id === 'held1'), false, 'the undo won'); assert.ok('held1' in pg.del);
  assert.equal(await sh.localSave.pending(), 0);
});

test('pending adds refuse a page id that is a prototype name only if invalid, and never jam the queue', async () => {
  const sh = shell(fakeIndexedDB().idb), nb = { pages: [{ id: '__proto__', strokes: [], images: [], pageHtml: '' }] };
  await save(sh, 'entry-pr.json', nb); assert.equal(await sh.localSave.syncNow(), 'ok');
  const h = { id: 'h2', c: '#000', w: 0.002, p: [[0.1, 0.1, 0.5], [0.2, 0.2, 0.5]] };
  assert.equal((await ask(sh, { kind: 'ink-add', path: 'entry-pr.json', page: '__proto__', items: [h] })).ok, true);
  assert.equal((await ask(sh, { kind: 'ink-add', path: 'entry-pr.json', page: '', items: [h] })).ok, false, 'an empty page id is refused');
  assert.equal(await sh.localSave.syncNow(), 'ok');
  assert.equal(await sh.localSave.pending(), 0, 'synced, nothing stuck');
  assert.equal(JSON.parse(await onNode('entry-pr.json')).pages[0].strokes.length, 1);
});

// ── Nightly review 2026-12-12 ──────────────────────────────────────────────────────────────────
// A closed tab's synced row was deleted by the next tab's first sync, so reopening the shell OFFLINE showed the
// mirror's older copy. The newest row of a note now stays until a node read replaces it.
test('reopening the shell offline after a sync shows the newest copy; a later node read retires that row', async () => {
  const lsIdb = fakeIndexedDB().idb, mirror = fakeIndexedDB().idb, deadPort = await freePort();
  const open = (tab, at = base) => loadShellBroker(at, { token: OWNER_TOKEN, timers: fakeClock(), offline: { lsIdb, idb: mirror, tab } });
  const old = notebook(2), p = 'entry-reopen.json';
  fs.mkdirSync(DATA(), { recursive: true }); fs.writeFileSync(path.join(DATA(), p), JSON.stringify(old));
  const t1 = open('t1');
  assert.deepEqual(await read(t1, p), old, 'the first tab read the node (the mirror holds this copy)');
  const newer = structuredClone(old); newer.pages[1].pageHtml = 'written before closing';
  await save(t1, p, newer); assert.equal(await t1.localSave.syncNow(), 'ok');
  assert.equal(JSON.parse(await onNode(p)).pages[1].pageHtml, 'written before closing', 'CONTROL: the sync reached the node');
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 120000;   // past LS_ORPHAN_MS: the first tab is closed, its row an orphan
    const off = open('t2', `http://127.0.0.1:${deadPort}`);
    await off.localSave.syncNow();   // the reopened shell's first sync, which used to delete the row
    assert.equal((await read(off, p)).pages[1].pageHtml, 'written before closing', 'offline: the newest copy, not the mirror\'s older one');
    // Another device changes the note; this device reads it online: the mirror now holds the newer text.
    const other = structuredClone(newer); other.pages[0].pageHtml = 'from another device';
    fs.writeFileSync(path.join(DATA(), p), JSON.stringify(other));
    Date.now = () => realNow() + 240000;
    assert.equal((await read(open('t3'), p)).pages[0].pageHtml, 'from another device', 'online: the node\'s copy');
    Date.now = () => realNow() + 360000;
    assert.equal((await read(open('t4', `http://127.0.0.1:${deadPort}`), p)).pages[0].pageHtml, 'from another device', 'offline again: the old row does not come back over the newer read');
  } finally { Date.now = realNow; }
});

// GPT review 2026-12-12: a closed tab's UNSYNCED save, synced later by another tab, was deleted once synced, and
// the mirror still held the copy from before: offline showed that old copy although the newest had synced.
test('a closed tab\'s unsynced save, synced by a later tab, is still what an offline reopen shows', async () => {
  const f = fakeIndexedDB(), mirror = fakeIndexedDB().idb, deadPort = await freePort(), dead = `http://127.0.0.1:${deadPort}`;
  const open = (tab, at = base) => loadShellBroker(at, { token: OWNER_TOKEN, timers: fakeClock(), offline: { lsIdb: f.idb, idb: mirror, tab } });
  const v1 = notebook(1), p = 'entry-orphan.json';
  fs.mkdirSync(DATA(), { recursive: true }); fs.writeFileSync(path.join(DATA(), p), JSON.stringify(v1));
  assert.deepEqual(await read(open('t1'), p), v1, 'the mirror holds V1');
  const v3 = structuredClone(v1); v3.pages[0].pageHtml = 'V3, saved offline, tab closed';
  await save(open('t1', dead), p, v3);
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 120000;   // past LS_ORPHAN_MS
    assert.equal(await open('t2').localSave.syncNow(), 'ok', 'a later tab syncs the orphan');
    assert.match(JSON.parse(await onNode(p)).pages[0].pageHtml, /^V3, saved offline/, 'CONTROL: V3 reached the node (merged there with V1: this tab had read nothing)');
    Date.now = () => realNow() + 240000;
    assert.match((await read(open('t3', dead), p)).pages[0].pageHtml, /^V3, saved offline/, 'offline: V3, not the mirror\'s V1');
    Date.now = () => realNow() + 360000;
    await read(open('t4'), p);   // a node read retires the row
    assert.equal(f.rows('pa-local-save', 'rows').filter((r) => r.path === p).length, 0, 'the row is gone after a node read');
  } finally { Date.now = realNow; }
});

// GPT review 2026-12-12 r2: a read that was in flight while another tab saved and synced a newer revision must not
// retire that newer row (it read the older text).
test('a slow read does not retire a row another tab saved and synced while the read was in flight', async () => {
  const f = fakeIndexedDB(), mirror = fakeIndexedDB().idb, deadPort = await freePort(), p = 'entry-slow.json';
  const open = (tab, at = base) => loadShellBroker(at, { token: OWNER_TOKEN, timers: fakeClock(), offline: { lsIdb: f.idb, idb: mirror, tab } });
  let release, heldReads = 0; const gate = new Promise((r) => { release = r; });
  const proxy = http.createServer((req, res) => {   // a read of the note is fetched at once, and its answer held
    const up = http.request({ port, path: req.url, method: req.method, headers: req.headers }, (r) => {
      const hold = req.method === 'GET' && req.url.includes('entry-slow'); const chunks = [];
      r.on('data', (c) => chunks.push(c)); r.on('end', async () => { if (hold) { heldReads++; await gate; } res.writeHead(r.statusCode, r.headers); res.end(Buffer.concat(chunks)); });
    });
    req.pipe(up);
  });
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  const realNow = Date.now;
  try {
    const tA = open('tA'), v1 = notebook(1);
    fs.mkdirSync(DATA(), { recursive: true }); fs.writeFileSync(path.join(DATA(), p), JSON.stringify(v1));   // no row on this device yet (r3: a row first made during the read)
    const tB = open('tB', `http://127.0.0.1:${proxy.address().port}`);
    const slow = read(tB, p);
    const t0 = realNow(); while (!heldReads && realNow() - t0 < 5000) await new Promise((r) => setTimeout(r, 10));
    assert.equal(heldReads, 1, 'CONTROL (R14): the read is in flight, holding the V1 answer');
    const v2 = structuredClone(v1); v2.pages[0].pageHtml = 'V2 while the read was in flight';
    await save(tA, p, v2); assert.equal(await tA.localSave.syncNow(), 'ok');
    Date.now = () => realNow() + 120000;   // tab A is closed: its row an orphan
    release(); await slow; await settle();
    Date.now = () => realNow() + 240000;
    assert.equal((await read(open('tC', `http://127.0.0.1:${deadPort}`), p)).pages[0].pageHtml, 'V2 while the read was in flight', 'offline: V2');
  } finally { Date.now = realNow; proxy.close(); }
});

// Reviewer 2026-12-12: the mirror's copy wins offline when it is the newer one (a row of a still-open other tab stays).
test('offline: a mirror copy read after another tab\'s synced row is the one shown', async () => {
  const f = fakeIndexedDB(), mirror = fakeIndexedDB().idb, deadPort = await freePort(), p = 'entry-mirror-newer.json';
  const open = (tab, at = base) => loadShellBroker(at, { token: OWNER_TOKEN, timers: fakeClock(), offline: { lsIdb: f.idb, idb: mirror, tab } });
  const tA = open('tA'), v1 = notebook(1);
  await save(tA, p, v1); assert.equal(await tA.localSave.syncNow(), 'ok');
  const v2 = structuredClone(v1); v2.pages[0].pageHtml = 'V2 from another device';
  fs.writeFileSync(path.join(DATA(), p), JSON.stringify(v2));
  await new Promise((r) => setTimeout(r, 5));   // the mirror's write is later than the row's save
  assert.equal((await read(open('tB'), p)).pages[0].pageHtml, 'V2 from another device', 'online: the node');
  assert.equal(f.rows('pa-local-save', 'rows').filter((r) => r.path === p).length, 1, 'CONTROL (R14): the open tab\'s V1 row is still there');
  assert.equal((await read(open('tC', `http://127.0.0.1:${deadPort}`), p)).pages[0].pageHtml, 'V2 from another device', 'offline: the newer mirror copy, not the V1 row');
});

// GPT review 2026-12-16 #5 (R6, the broker as served): no device store at all and the node gone. Before the fix the
// ink-add and the save answered {code:'network'}, web/net-quiet.js hid the notice, and the strokes lived only in memory.
test('no device store and no node: ink-add and save-data answer "not kept", which the app shows in red', async () => {
  // eslint-disable-next-line no-new-func
  const PANet = new Function('addEventListener', 'parent', 'setTimeout', 'navigator', `${fs.readFileSync(new URL('../web/net-quiet.js', import.meta.url), 'utf8')}\nreturn PANet;`)(() => {}, {}, () => {}, { onLine: true });
  const gone = `http://127.0.0.1:${await freePort()}`;   // nothing listens: a refused connection, a network cause
  const sh = shell(null, { at: gone });
  const h = { id: 'nk1', c: '#000', w: 0.002, p: [[0.1, 0.1, 0.5], [0.2, 0.2, 0.5]] };
  const ink = await ask(sh, { kind: 'ink-add', path: 'entry-nk.json', page: 'p1', items: [h] });
  assert.equal(ink.ok, false); assert.equal(ink.code, 'offline-store', JSON.stringify(ink));
  assert.equal(PANet.quiet(ink), false, 'the Journal\'s heldAdd shows "not saved"');
  const saved = await ask(sh, { kind: 'save-data', path: 'index.json', data: '{"a":1}' });
  assert.equal(saved.ok, false); assert.equal(saved.code, 'offline-store', JSON.stringify(saved));
  assert.equal(PANet.quiet(saved), false, 'writeNote / flushAll show "not saved"');
});

// Copy page, review round 2 (docs/adr/0065 7a): each sync sends its base pages' text versions (bhv) beside their
// hashes, so the node's three-way text rule still holds after it collected those base pages.
test('a sync sends its base pages\' text versions beside their hashes', async () => {
  const commits = [], real = globalThis.fetch;
  globalThis.fetch = (u, o) => { if (String(u).includes(SAVE_PAGES_PATH) && o && typeof o.body === 'string') { const b = JSON.parse(o.body); if (b.skel) commits.push(b); } return real(u, o); };
  try {
    const sh = shell(fakeIndexedDB().idb), pg = (id, html, hv, hh) => ({ id, created: 1, updated: 1, strokes: [], pageHtml: html, images: [], hv, hh });
    const nb = { title: 'n', pages: [pg('a', '<div>A</div>', 'va', []), pg('b', '<div>B</div>', 'vb', [])] };
    await save(sh, 'entry-bhv.json', nb); assert.equal(await sh.localSave.syncNow(), 'ok');
    nb.pages[0] = pg('a', '<div>A2</div>', 'va2', ['va']);
    await save(sh, 'entry-bhv.json', nb); assert.equal(await sh.localSave.syncNow(), 'ok');
  } finally { globalThis.fetch = real; }
  assert.equal(commits.length, 2, 'CONTROL: two commits seen on the wire');
  assert.equal(commits[0].bhv, undefined, 'the first save has no base');
  assert.deepEqual(commits[1].bhv, { '/pages': { a: 'va', b: 'vb' } }, 'the second names the versions it sent first');
});
