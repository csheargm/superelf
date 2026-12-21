// 圣经从本机打开 · The Bible opens from this device, in a REAL browser (owner iPad 2026-12-20: "briefly displays loading the
// bible verses, but I expect the bible should have already been available in the iPad cache"). A throwaway node with
// generated notes only, behind the shaping proxy (test/helpers-shape-proxy.mjs); EVERY node answer is held DELAY ms.
// The device is warmed first on a fast link: Romans 8 (the last chapter READ, so this device's place and reading.json's
// last record, NOT the default John 3), 9 and 12 are in the worker's Bible cache and one Pencil stroke is saved on Romans 8.
// Then the shell is launched cold. PA_E2E_ENGINE=webkit
// runs it in iPad Safari's engine (a normal context). A MutationObserver in the app frame (from the frame's first
// node) sees every moment a visible "加载中… · Loading…" line is in the page.
// USER FLOWS at +300 and +1500 ms:
//  a. no Loading line is painted on a cold open or on a chapter change;  b. no /api/bible request reaches the node;
//  c. the verses show before /api/ping answers;  f. the last chapter (Romans 8) is kept, also past the old 1.5 s cap;
//  d. during the notes wait a stroke takes no ink and the notes file does not change; then the note and ink show and a
//     stroke saves beside the note (the write lock is unchanged);
//  e. reading.json names a chapter read later (another device): the app moves there ONCE and a stroke lands in its file;
//  g. signed out: no app, no chapter, no read; another account: no remembered chapter, no user data before the gate;
//  h. a chapter not in the cache with the node slow still says Loading, then loads.
// MEASURE: Loading visible time and time to verses, cold open and chapter change, at 0 / +300 / +1500 ms ('# MEASURE').
// The reader-first cases (i, e2, j) are test/bible-open-reader-e2e.test.mjs; the rig is test/helpers-bible-open.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ENG, OTHER_TOKEN, MARK, DELAYS, N, useRig, ctxOf, frameOf, state, until, stroke, settle, go, leave, warm, launch, trace, skip } from './helpers-bible-open.mjs';

useRig();

test('MEASURE: Loading visible and time to verses, cold open and chapter change, at 0 / +300 / +1500 ms', { skip, timeout: 240000 }, async () => {
  const ctx = await ctxOf(); await warm(ctx);
  for (const delay of [0, ...DELAYS]) {
    const L = await launch(ctx, delay);
    const open = await until(L.p, (s) => s.verses > 5 && s.loading === false, delay * 4 + 20000, `open at +${delay}`);
    const cold = await state(open.f);
    const t1 = Date.now(); await go(open.f, 9);
    const ch = await until(L.p, (s) => s.at === '44.9' && s.verses > 5, delay * 4 + 20000, 'Romans 9');
    const at9 = ch.s.seq.find(([a]) => a === '44.9')[1];
    const sw = await L.p.evaluate(() => window.__sw); await trace(`+${delay}`, L, open.f);
    console.log(`# MEASURE ${JSON.stringify({ engine: ENG, delay, sw: { controlledAtStart: sw.start, takenAtMs: sw.changeAt ? sw.changeAt - L.t0 : 0 }, bibleAsksMs: L.bibleAsks().map(([u, t]) => `${u.replace(/.*book=(\d+)&chapter=(\d+)/, '$1:$2')}@${t - L.t0}`), cold: { loadingVisibleMs: cold.visMs, loadingShown: cold.shown, versesMs: cold.versesAt - L.t0, firstChapter: cold.seq[0] && cold.seq[0][0], pingMs: L.pingAt() - L.t0, appPageMs: L.pageAt() ? L.pageAt() - L.t0 : 'cache' },
      change: { loadingVisibleMs: ch.s.visMs - cold.visMs, loadingShown: ch.s.shown - cold.shown, versesMs: at9 - t1 }, bibleToNode: L.bibleAsks().length })}`);
    N.proxy.rule = () => 0; await go(ch.f, 8); await until(L.p, (s) => s.at === '44.8' && s.loading === false, 20000, 'back to Romans 8');
    await leave(L.p);
  }
  await ctx.close();
});

for (const delay of DELAYS) test(`+${delay} ms: no Loading painted (open, chapter change), no /api/bible to the node, verses before the ping, the last chapter kept; the notes lock holds`, { skip, timeout: 180000 }, async () => {
  const ctx = await ctxOf(); await warm(ctx);
  const m8 = N.disk(8), L = await launch(ctx, delay);
  const notes8 = /^\/api\/data\/data\/bible\/notes\/45-8\.json/, rule = N.proxy.rule;
  if (delay >= 1500) N.proxy.rule = (u) => rule(u) + (notes8.test(u) ? 3000 : 0);   // d: the notes held 3 s more, so the stroke is surely inside their wait
  const shown = await until(L.p, (s) => s.verses > 5, delay * 4 + 15000, 'the verses'); await trace(`+${delay} case`, L, shown.f);
  assert.equal(shown.s.at, '44.8', `f: the last chapter read, never the default (${JSON.stringify(shown.s.seq)})`);
  // c with every answer held alike: the app page itself comes from the node (the P1 race keeps the node's page when it answers
  // within shell_timeout_ms), at about the time the ping does; the verses follow the page, not the ping (see the next test).
  console.log(`# +${delay}: app page ${L.pageAt() ? L.pageAt() - L.t0 : 'cache'} ms, ping ${L.pingAt() ? L.pingAt() - L.t0 : 'not yet'} ms, verses ${shown.s.versesAt - L.t0} ms, Loading ${shown.s.visMs} ms; worker ${JSON.stringify(await L.p.evaluate(() => window.__sw))}; to the node ${JSON.stringify(L.bibleAsks().map(([u, t]) => [u, t - L.t0]))}`);
  if (delay >= 1500) {   // d: the notes are still out (ping, then the notes read, each +delay): the pen is locked
    assert.equal(shown.s.loading, true, 'the notes are still out');
    assert.equal(await stroke(shown.f, 1), false, 'd: the pen takes no ink while the notes load');
    assert.equal(N.disk(8), m8, 'd: the notes file is unchanged');
  }
  const open = await until(L.p, (s) => s.loading === false && s.dots >= 1, delay * 6 + 20000, 'the notes');
  assert.equal(open.s.ink, 1, 'd: the saved stroke shows'); assert.deepEqual(open.s.seq.map(([a]) => a), ['44.8'], 'f: one chapter, kept');
  const dataFirst = L.arrivals.find(([u]) => u.startsWith('/api/data/'));
  assert.ok(dataFirst && dataFirst[1] >= L.pingAt(), 'no user data is asked of the node before the sign-in answered');
  assert.equal(await stroke(open.f, 2), true, 'd: now the pen writes');
  await settle(() => N.inkN(8) === 2, 'd: the stroke reached the node');
  assert.equal(JSON.parse(N.disk(8)).notes.v28, MARK, 'd: beside the note, which is kept');
  await go(open.f, 9);
  const ch = await until(L.p, (s) => s.at === '44.9' && s.verses > 5, delay * 4 + 15000, 'Romans 9');
  assert.equal(ch.s.shown, 0, `a: no Loading line painted on the open or the chapter change (visible ${ch.s.visMs} ms)`);
  assert.deepEqual(L.bibleAsks(), [], 'b: every chapter came from this device');
  await leave(L.p); await ctx.close();
});

test('c: the sign-in answer held 3 s past every other answer (+300 ms): the verses show before it', { skip, timeout: 180000 }, async () => {
  const ctx = await ctxOf(); await warm(ctx);
  const L = await launch(ctx, 300); const rule = N.proxy.rule; N.proxy.rule = (u) => rule(u) + (u.startsWith('/api/ping') ? 3000 : 0);
  const shown = await until(L.p, (s) => s.verses > 5, 20000, 'the verses');
  assert.equal(L.pingAt(), 0, `c: the verses (${shown.s.versesAt - L.t0} ms) are up while the ping is still out`);
  assert.equal(shown.s.at, '44.8'); assert.equal(shown.s.shown, 0, 'no Loading line');
  assert.equal(shown.s.loading, true, 'the notes wait for the sign-in (the gate holds every data read)');
  assert.equal(L.arrivals.filter(([u]) => u.startsWith('/api/data/')).length, 0, 'no data read has reached the node');
  await until(L.p, (s) => s.loading === false && s.dots >= 1, 30000, 'the notes after the sign-in');
  await leave(L.p); await ctx.close();
});

test('+300 ms, reading.json names Romans 12 read later on another device: the app moves there once; a stroke lands in Romans 12', { skip, timeout: 180000 }, async () => {
  const ctx = await ctxOf(); await warm(ctx);
  N.reading(12, Date.now());
  const L = await launch(ctx, 300);
  const open = await until(L.p, (s) => s.at === '44.12' && s.verses > 5 && s.loading === false, 20000, 'Romans 12');
  await L.p.waitForTimeout(1500); await trace('e', L, open.f);
  const s = await state(open.f);
  assert.deepEqual(s.seq.map(([a]) => a), ['44.8', '44.12'], 'this device\'s place first, then ONE move');
  console.log(`# e: Loading shown ${s.shown} times, ${s.visMs} ms (logged, not asserted: on the test machine WebKit's worker sometimes missed its Bible cache after the warm-up, origin/main too)`);
  assert.equal(await stroke(open.f, 0), true);
  await settle(() => N.inkN(12) === 1, 'the stroke is in Romans 12');
  assert.equal(N.inkN(8), 1, 'Romans 8 keeps its one stroke');
  await leave(L.p); await ctx.close();
});

test('+1500 ms, a chapter not on this device: the Loading line shows, then the chapter loads', { skip, timeout: 180000 }, async () => {
  const ctx = await ctxOf(); await warm(ctx);
  const rj = JSON.parse(fs.readFileSync(path.join(N.root, 'workspace', 'data', 'bible', 'reading.json'), 'utf8')).last;
  const L = await launch(ctx, 1500);
  const open = await until(L.p, (s) => s.at === '44.8' && s.loading === false, 30000, 'Romans 8')
    .catch(async (e) => { const f = await frameOf(L.p); console.log(`# h: node reading.json ${JSON.stringify(rj)}; place ${f && JSON.stringify(await f.evaluate(() => PABibleFirst.place()))}; device ${await L.p.evaluate(() => localStorage.getItem('pa_bible_place'))}`); throw e; });   // eslint-disable-line no-undef
  await go(open.f, 16);
  const miss = await until(L.p, (s) => s.at === '44.16' && s.verses > 5, 30000, 'Romans 16');
  assert.ok(miss.s.shown >= 1, 'a real miss still says Loading');
  assert.equal(L.bibleAsks().filter(([u]) => /book=45&chapter=16\b/.test(u)).length, 1, 'it was asked of the node');
  await leave(L.p); await ctx.close();
});

test('signed out: no app and no read; another account: no remembered chapter and no user data before the sign-in', { skip, timeout: 180000 }, async () => {
  const ctx = await ctxOf(); await warm(ctx);
  const q = await ctx.newPage(); await q.goto(N.url); await q.evaluate(() => localStorage.removeItem('pa_session')); await q.close();
  await new Promise((r) => setTimeout(r, 2000));   // that page's own requests (it booted signed in) are done before the launch is watched
  const out = await launch(ctx, 300);
  await out.p.waitForSelector('#login[open], #setup[open]', { timeout: 20000 });   // the sign-in (or, on this node with no password set, the setup) dialog
  await out.p.waitForTimeout(1500);
  assert.equal(await frameOf(out.p), null, 'no Bible page'); assert.deepEqual(out.arrivals.filter(([u]) => /^\/api\/(data|bible)/.test(u)), [], `no read (${JSON.stringify(out.arrivals.map(([u]) => u))})`);
  await out.p.close();
  const r = await ctx.newPage(); await r.goto(N.url);
  await r.evaluate((t) => { localStorage.setItem('pa_session', t); localStorage.setItem('pa_uid', JSON.stringify('other')); }, OTHER_TOKEN); await r.close();
  await new Promise((rr) => setTimeout(rr, 2000));
  const L = await launch(ctx, 1500);
  let f = null; for (let i = 0; i < 60 && !(f = await frameOf(L.p)); i++) await L.p.waitForTimeout(100);   // an early open, if the last-app record leads to one
  const early = !!f;
  if (!f) { await L.p.waitForFunction(() => document.querySelector('#dot.ok'), null, { timeout: 30000 }); await L.p.evaluate(() => openApp('other', 'bible', 'bible')); }   // eslint-disable-line no-undef
  const shown = await until(L.p, (s) => s.verses > 5, 30000, 'the Bible of the other account');
  assert.equal(await shown.f.evaluate(() => PABibleFirst.place()), null, 'the owner\'s place is not handed to another account');   // eslint-disable-line no-undef
  assert.notEqual(shown.s.seq[0][0], '44.8', `no remembered chapter of the owner (${JSON.stringify(shown.s.seq)})`);
  const dataFirst = L.arrivals.find(([u]) => u.startsWith('/api/data/'));
  assert.ok(!dataFirst || dataFirst[1] >= L.pingAt(), 'no user data asked before the sign-in answered');
  console.log(`# another account: ${early ? 'opened early (last-app record)' : 'opened after sign-in'}; first chapter ${shown.s.seq[0][0]}`);
  await leave(L.p); await ctx.close();
});

// Security review 2026-12-20: on a shared device the session and its account are remembered TOGETHER. Another account signs in
// with the real doAuth (a token sign-in, as an invite code), and the page reloads before any ping answers: the early open and
// the Bible's place used to speak for the owner (pa_uid was set only by the next ping). Then a sign-out removes the place.
test('account switch: another account signs in and the page reloads before any ping answers: nothing of the owner\'s; sign-out removes the place', { skip, timeout: 180000 }, async () => {
  const ctx = await ctxOf(); await warm(ctx);   // the owner's place is Romans 8 and the last app is the owner's Bible
  const p = await ctx.newPage(); await p.goto(N.url);
  await p.waitForFunction(() => typeof doAuth === 'function' && document.querySelector('#dot.ok'), null, { timeout: 30000 });   // eslint-disable-line no-undef
  assert.equal((await p.evaluate(() => JSON.parse(localStorage.getItem('pa_bible_place') || 'null'))).uid, 'owner', 'CONTROL: the owner\'s place is on the device');
  await p.evaluate(() => { goHome(); localStorage.removeItem('pa_last_app_run'); });   // eslint-disable-line no-undef
  assert.equal(await p.evaluate(async (t) => { document.getElementById('ltok').value = t; return doAuth(); }, OTHER_TOKEN), true, 'CONTROL: the token sign-in went through');   // eslint-disable-line no-undef
  const remembered = await p.evaluate(() => JSON.parse(localStorage.getItem('pa_uid')));   // asserted below, after what a reload shows
  await p.close();
  const L = await launch(ctx, 300); const rule = N.proxy.rule; N.proxy.rule = (u) => rule(u) + (u.startsWith('/api/ping') ? 20000 : 0);   // the reload, its ping held
  let drawn = null, place = null;
  for (let i = 0; i < 50; i++) { const f = await frameOf(L.p), s = f && await state(f); if (s && s.seq.length) { drawn = s.seq; place = await f.evaluate(() => PABibleFirst.place()).catch(() => null); break; } await L.p.waitForTimeout(100); }   // eslint-disable-line no-undef
  assert.equal(L.pingAt(), 0, 'CONTROL: still before the ping answered');
  assert.equal(place, null, `no place of the owner reaches a frame (${JSON.stringify(place)})`);
  assert.ok(!drawn || drawn[0][0] !== '44.8', `no chapter of the owner is drawn (${JSON.stringify(drawn)})`);
  console.log(`# account switch: device uid ${remembered} at the sign-in; ${drawn ? `a frame drew ${drawn[0][0]}` : 'no early open'} before the ping`);
  assert.equal(remembered, 'other', 'the device remembered the new account at the sign-in itself');
  N.proxy.rule = () => 0;
  await L.p.waitForFunction(() => document.querySelector('#dot.ok'), null, { timeout: 40000 });
  await L.p.evaluate(() => logout()).catch(() => { /* the sign-out reloads the page under this call */ });   // eslint-disable-line no-undef
  await L.p.waitForSelector('#login[open], #setup[open]', { timeout: 20000 });
  assert.equal(await L.p.evaluate(() => localStorage.getItem('pa_bible_place')), null, 'sign-out removes the device place');
  await L.p.close(); await ctx.close();
});
