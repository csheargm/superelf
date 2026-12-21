// 圣经从本机打开 · The Bible opens from this device (owner iPad 2026-12-20: "briefly displays loading the bible verses, but
// I expect the bible should have already been available in the iPad cache"). The chapter text was never the wait: the
// shell held kind 'bible' behind the sign-in gate, then the boot waited for reading.json (capped at 1.5 s, after which the
// DEFAULT chapter opened and the last one was lost). The design pinned here (round 2, after review):
//  1. the shell broker answers 'bible' (public text) and cf-flags before PABootFirst.gate; a text request NEVER moves the
//     reading place (it only feeds the prefetch's book, as before);
//  2. the place is a MIRROR of the Bible's reading-history record: when PAReadingHistory records a chapter, the Bible sends
//     that same {book, chapter, at} as kind 'bible-place', kept by the shell per device AND account, accepted only from the
//     Bible's own frame. A boot never writes it, so it compares with reading.json as two records of one kind;
//  3. the boot draws the place at once; a LATER reading.json record (another device) wins: drawn first when already in,
//     else ONE goChapter, cancelled for good by the reader's first input of any kind (so never inside a stroke);
//  4. the Loading line shows only when the text is not there within loadingMs(), whose one source is the node's config.
// RUN, not stubbed: the Bible's own broker plumbing, reading-history wiring, boot restore, dwell record, goChapter and
// load() sliced from each copy; the REAL PAReadingHistory and PABibleFirst; the REAL shell broker and sw-client
// (test/helpers-shell-broker.mjs) against a stand-in node for /api/bible. Only DATA (reading.json's store) is a fake.
// The browser flows (both engines, slow node, notes lock, a held Pencil) are test/bible-open-device-e2e.test.mjs and
// test/bible-open-reader-e2e.test.mjs.
// R11: searched "pa_bible_place", "bible-place", "keepBiblePlace", "biblePlace", "onRecord", "untouched", "TOUCHED" in web/,
// shared-apps/, workspace*/, lib/, test/: none existed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { loadShellBroker } from './helpers-shell-broker.mjs';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const BIBLES = ['shared-apps/bible/index.html', 'workspace/apps/bible/index.html', 'workspace.example/apps/bible/index.html'];
const COMP = read('web/bible-first.inline.html');
const COMP_JS = COMP.slice(COMP.indexOf('<script>') + 8, COMP.lastIndexOf('</script>'));
const RHS = read('web/reading-history.inline.html');
const RH_JS = RHS.slice(RHS.indexOf('<script id="prh-script">') + 24, RHS.lastIndexOf('</script>'));
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };
const PLACE_KEY = 'pa_bible_place';

// A stand-in node: /api/bible answers a chapter of 3 verses; every text request is logged.
let NODE, BASE; const TEXT_ASKS = [];
before(async () => {
  NODE = http.createServer((req, res) => {
    const m = /book=(\d+)&chapter=(\d+)/.exec(req.url || ''); TEXT_ASKS.push(m ? `${m[1]}:${m[2]}` : req.url);
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ verses: [{ n: 1 }, { n: 2 }, { n: 3 }] }));
  });
  await new Promise((r) => NODE.listen(0, '127.0.0.1', r)); BASE = `http://127.0.0.1:${NODE.address().port}`;
});
after(() => new Promise((r) => NODE.close(r)));

// One device: the shell's localStorage (the sw-client keeps the place in it) and the node's reading.json (one file for
// every device of the account). `rj.hold()` makes the next reads wait until `rj.answer()`; `rj.fail()` a failed read.
function device() {
  const m = new Map(), storage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
  const rj = { file: null, mode: 'now', waiting: [], writes: [] };
  rj.hold = () => { rj.mode = 'hold'; }; rj.fail = () => { rj.mode = 'fail'; };
  rj.answer = () => { rj.mode = 'now'; for (const w of rj.waiting.splice(0)) w(); };
  rj.set = (b, c, at) => { rj.file = JSON.stringify({ v: 1, last: { b, c, at }, history: [{ b, c, at }] }); };
  return { m, storage, rj, place: () => (m.has(PLACE_KEY) ? JSON.parse(m.get(PLACE_KEY)) : null) };
}
const ST = { loaded: 'loaded', absent: 'absent', failed: 'failed' };
function dataOf(rj) {
  const now = () => (rj.mode === 'fail' ? { status: ST.failed, error: 'offline' } : rj.file ? { status: ST.loaded, data: JSON.parse(rj.file) } : { status: ST.absent });
  return { ST,
    read: (p) => { assert.equal(p, 'reading.json'); if (rj.mode !== 'hold') return Promise.resolve(now()); return new Promise((res) => rj.waiting.push(() => res(now()))); },
    write: async (p, t) => { assert.equal(p, 'reading.json'); rj.file = t; rj.writes.push(JSON.parse(t)); return { ok: true }; } };
}

// One app frame of the shell (the real broker on this device's storage), signed in as `uid`.
const shellFor = (d, app, uid = 'u1') => loadShellBroker(BASE, { app, offline: { uid, swStorage: d.storage, cacheFirst: { bible_verses_first: true, bible_loading_ms: 400 } } });

// Boot one Bible page (a fresh frame, as a launch) of copy `f` on device d. Its posts go to the broker; the broker's replies
// come back to its message listener. The verses scroller is a fake whose scroll the test drives.
function bootBible(f, d, { uid = 'u1', hash = null } = {}) {
  const src = read(f);
  const cut = (from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a); assert.ok(a >= 0 && b > a, `${f}: ${from}`); return src.slice(a, b); };
  const fnOf = (head) => { const a = src.indexOf(head); assert.ok(a >= 0, `${f}: ${head}`); return src.slice(a, src.indexOf('\n}\n', a) + 3); };
  const sh = shellFor(d, 'bible', uid), fr = sh.live(), toShell = fr.win.postMessage, listeners = new Map(), drawn = [], asked = [];
  const on = (t) => listeners.get(t) || (listeners.set(t, new Set()), listeners.get(t));
  const scroller = { scrollTop: 0, sl: new Set(), addEventListener(t, fn) { if (t === 'scroll') this.sl.add(fn); }, removeEventListener(t, fn) { if (t === 'scroll') this.sl.delete(fn); },
    set innerHTML(v) { this.html = v; }, get innerHTML() { return this.html; }, firstChild: null, childNodes: [] };
  const ctx = {
    BOOKS: null, bookIdx: 42, chapter: 3, bookSel: { value: 42 }, selV: { clear() {} }, updateFab() {}, followSelection() {}, fillChapters() {},
    document: { getElementById: (id) => (id === 'verses' ? scroller : { classList: { remove() {}, add() {} } }) },
    setTimeout, clearTimeout, Promise, JSON, Number, Math, Object, Array, Map, Set, String, isFinite,
    loadAnn: async () => true, INK: { load() {} }, ANN: {}, drawPad: null, paNotice() {}, paNoticeOk() {}, annNotice() {}, renderDots() {}, VM: { render() {} },
    renderVerses: (vs) => { drawn.push(`${ctx.bookIdx}:${ctx.chapter}`); scroller.verses = vs.length; }, chapterFailed() {}, _vfAt: 0,
    DATA: dataOf(d.rj), PANet: { report: (r, fn) => fn() },
    parent: { postMessage: (m) => { if (m.kind === 'bible') asked.push(`${m.book - 1}:${m.chapter}`); sh.post(m, fr); } },
    addEventListener: (t, fn) => on(t).add(fn), removeEventListener: (t, fn) => on(t).delete(fn),
  };
  ctx.window = ctx;
  fr.win.postMessage = (msg) => { toShell(msg); for (const fn of [...on('message')]) fn({ data: msg }); };   // the broker's reply reaches the page
  vm.createContext(ctx);
  vm.runInContext(`${COMP_JS}\n${RH_JS}\n${cut('const BOOKS=[', '\n];\n')}\n];\nglobalThis.BOOKS=BOOKS;`, ctx);
  vm.runInContext(cut('let _id=0; const _wait={};', 'function paLoad(')
    + cut('const RH=PAReadingHistory.attach(', 'function searchIdle(').replace('let _hashBoot=false', `let _hashBoot=${!!hash}`)
    + cut('let _navSeq=', 'async function goChapter(') + fnOf('async function goChapter(') + fnOf('async function load(){')
    + ';globalThis.load=load;globalThis.goChapter=goChapter;globalThis.at=()=>[bookIdx,chapter];', ctx);
  if (hash) { ctx.bookIdx = hash[0]; ctx.chapter = hash[1]; }
  const fire = (t) => { for (const fn of [...on(t)]) fn({ type: t, pointerType: 'pen' }); };
  // The reader scrolls the verses past RH_SCROLL_PX: reading history records the chapter (F2-09), and its window sees the scroll.
  const scrollRead = () => { scroller.scrollTop += 200; for (const fn of [...scroller.sl]) fn(); fire('scroll'); };
  return { ctx, sh, asked, drawn, fire, scrollRead, settled: () => d.rj.writes.length };
}
const romans = (c) => `44:${c}`;   // bookIdx 44 = Romans (book 45)

for (const f of BIBLES) {
  test(`${f}: a passage insert of another chapter, then a reboot: the chapter being READ opens; no other page moves the place`, async () => {
    const d = device(); d.rj.set(44, 8, Date.now() - 60000);
    const a = bootBible(f, d); await a.ctx.load(); await tick();
    assert.deepEqual(a.asked, [romans(8)], 'first run: reading.json decides (Romans 8)');
    assert.equal(d.place(), null, 'opening a chapter is not reading it: no place yet');
    a.scrollRead(); await tick();
    const rec = JSON.parse(d.rj.file).last;
    assert.deepEqual(d.place(), { uid: 'u1', book: 45, chapter: 8, at: rec.at }, 'the place mirrors the reading-history record: same chapter, same at');
    // A verse lookup for a note (insertPassage) in the Bible itself, and another app asking for Bible text.
    a.sh.post({ id: 900, kind: 'bible', book: 19, chapter: 23 }); await tick();
    const j = shellFor(d, 'notes');
    await j.post({ id: 1, kind: 'bible', book: 1, chapter: 1 });
    await j.post({ id: 2, kind: 'bible-place', book: 1, chapter: 1, at: rec.at + 1e6 });
    assert.equal(j.reply(2).ok, false, 'another app\'s frame cannot write the place');
    assert.equal(a.sh.reply(900).ok, true, 'CONTROL: the text request was answered');
    assert.deepEqual(d.place(), { uid: 'u1', book: 45, chapter: 8, at: rec.at }, 'no text request and no other page moved it');
    d.rj.hold();   // the reboot: reading.json slow
    const b = bootBible(f, d), p = b.ctx.load(); await tick();
    assert.deepEqual(b.asked, [romans(8)], 'Romans 8 at once, while reading.json is still out');
    d.rj.answer(); await p; await tick(8);
    assert.deepEqual(b.drawn, [romans(8)], 'and nothing else');
  });

  test(`${f}: an offline open, then an online one where reading.json holds a newer record from another device: the app moves there`, async () => {
    const d = device(); d.rj.set(44, 8, Date.now() - 60000);
    const a = bootBible(f, d); await a.ctx.load(); a.scrollRead(); await tick();
    const mine = d.place();
    await new Promise((r) => setTimeout(r, 5)); d.rj.set(44, 12, Date.now());   // another device reads Romans 12 since
    d.rj.fail();   // an offline (or interrupted) open
    const b = bootBible(f, d); await b.ctx.load(); await tick(8);
    assert.deepEqual(b.drawn, [romans(8)], 'offline: this device\'s place');
    assert.deepEqual(d.place(), mine, 'a boot never re-stamps the place');
    d.rj.answer(); d.rj.hold();   // online again, reading.json slower than the first chapter
    const c = bootBible(f, d); await c.ctx.load(); await tick();
    assert.deepEqual(c.drawn, [romans(8)]);
    d.rj.answer(); await tick(12);
    assert.deepEqual(c.drawn, [romans(8), romans(12)], 'the newer record from the other device wins, with ONE move');
    assert.deepEqual([...c.ctx.at()], [44, 12]);
  });

  for (const ev of ['pointerdown', 'touchstart', 'wheel', 'scroll', 'keydown', 'beforeinput', 'input']) {
    test(`${f}: the reader starts (${ev}) while the newer reading.json is still out: no jump, ever`, async () => {
      const d = device(); d.rj.set(44, 8, Date.now() - 60000);
      const a = bootBible(f, d); await a.ctx.load(); a.scrollRead(); await tick();
      await new Promise((r) => setTimeout(r, 5)); d.rj.set(44, 12, Date.now()); d.rj.hold();
      const b = bootBible(f, d); await b.ctx.load(); await tick();
      b.fire(ev);   // a pen down on a verse, a finger, a wheel, a scroll, a key, typing in a note
      d.rj.answer(); await tick(12);
      assert.deepEqual(b.drawn, [romans(8)], 'the chapter under the reader stays');
    });
  }

  test(`${f}: reading.json naming the same chapter, or an older record, moves nothing`, async () => {
    const d = device(); d.rj.set(44, 9, Date.now() - 60000);
    const a = bootBible(f, d); await a.ctx.load(); a.scrollRead(); await tick();   // Romans 9 read here: the place
    d.rj.set(44, 8, Date.now() - 120000); d.rj.hold();   // reading.json older (e.g. this device's write did not reach the node)
    const b = bootBible(f, d); await b.ctx.load(); d.rj.answer(); await tick(12);
    assert.deepEqual(b.drawn, [romans(9)]);
    d.rj.set(44, 9, d.place().at);   // the very record the place mirrors
    const c = bootBible(f, d); await c.ctx.load(); await tick(12);
    assert.deepEqual(c.drawn, [romans(9)]);
  });

  test(`${f}: the reader turned the page before reading.json answered: no jump; reading.json already in: the newer chapter is drawn first`, async () => {
    const d = device(); d.rj.set(44, 8, Date.now() - 60000);
    const a = bootBible(f, d); await a.ctx.load(); a.scrollRead(); await tick();
    await new Promise((r) => setTimeout(r, 5)); d.rj.set(44, 12, Date.now()); d.rj.hold();
    const b = bootBible(f, d); await b.ctx.load(); await b.ctx.goChapter(44, 9); d.rj.answer(); await tick(12);
    assert.deepEqual(b.drawn, [romans(8), romans(9)], 'the reader\'s page stays');
    const c = bootBible(f, d); await c.ctx.load(); await tick(12);   // reading.json answers at once (before the shell's answer is used)
    assert.deepEqual(c.drawn, [romans(12)], 'no Romans 8 first, no jump');
  });

  test(`${f}: first run (no place) waits for reading.json as before; a hash boot ignores both; another account gets no place`, async () => {
    const d = device(); d.rj.set(44, 8, Date.now()); d.rj.hold();
    const a = bootBible(f, d), p = a.ctx.load(); await tick();
    assert.deepEqual(a.asked, [], 'waits for reading.json (up to RH_BOOT_WAIT_MS)');
    d.rj.answer(); await p; assert.deepEqual(a.drawn, [romans(8)]);
    assert.match(read(f), /const RH_BOOT_WAIT_MS=1500;/, 'the first-run cap is unchanged');
    a.scrollRead(); await tick(); assert.equal(d.place().uid, 'u1');
    const h = bootBible(f, d, { hash: [18, 23] }); await h.ctx.load(); await tick(8);
    assert.deepEqual(h.drawn, ['18:23'], 'a #b..c.. link wins');
    d.rj.set(0, 1, 1); d.rj.hold();
    const o = bootBible(f, d, { uid: 'u2' }), q = o.ctx.load(); await tick();
    assert.deepEqual(o.asked, [], 'another account: no place, so today\'s wait');
    d.rj.answer(); await q; assert.deepEqual(o.drawn, ['0:1']);
  });
}

// ── The shell: kinds on each side of the sign-in gate ──
test('broker order: only cf-flags, bible (and the older pref, open-url) are answered before the sign-in gate; bible-place after it', () => {
  const src = read('web/index.html');
  const a = src.indexOf('const needsNode=PAOffline.refuse(m.kind);'), end = src.indexOf('\n});', a), body = src.slice(a, end);
  const gate = body.indexOf('PABootFirst.gate(fr)&&');
  assert.ok(a > 0 && gate > 0, 'the broker and its gate');
  const kinds = [...body.matchAll(/m\.kind===(?:'([a-z0-9-]+)'|(PACacheFirst\.FLAGS_KIND))/g)].map((x) => ({ k: x[1] || 'cf-flags', at: x.index }));
  const before = [...new Set(kinds.filter((x) => x.at < gate).map((x) => x.k))].sort();
  const after = new Set(kinds.filter((x) => x.at > gate).map((x) => x.k));
  assert.deepEqual(before, ['bible', 'cf-flags', 'open-url', 'pref']);
  assert.ok(after.size > 30, `CONTROL: the scan sees the broker's kinds (${after.size})`);
  for (const k of ['data', 'ink-add', 'save-data', 'attach-url', 'notes-list', 'note-text', 'chat', 'app-settings', 'bible-place']) assert.ok(after.has(k), `${k} stays behind the gate`);
  for (const k of before) assert.ok(!after.has(k), `${k} is answered in one place`);
  assert.match(body, /if\(m\.kind==='bible'\)\{ if\(PABootFirst\.closed\(fr\)\) return;\n\s+PASW\.noteBook\(m\.book\);/, 'a page closed by a refused sign-in gets no text; the text feeds only the prefetch book');
  assert.equal((src.match(/PASW\.keepBiblePlace\(/g) || []).length, 1, 'ONE writer of the place');
});
test('the place is kept per account and handed back to the same account only; only a whole record is kept', async () => {
  const d = device(), b = shellFor(d, 'bible');
  await b.post({ id: 1, kind: 'bible-place', book: 45, chapter: 8, at: 1234 });
  assert.equal(b.reply(1).ok, true);
  for (const [id, bad] of [[2, { book: 0, chapter: 1, at: 5 }], [3, { book: 45, chapter: 'x', at: 5 }], [4, { book: 45, chapter: 1 }], [5, { book: 45, chapter: 1, at: -1 }]]) {
    await b.post({ id, kind: 'bible-place', ...bad }); assert.equal(b.reply(id).ok, false, JSON.stringify(bad));
  }
  assert.deepEqual(d.place(), { uid: 'u1', book: 45, chapter: 8, at: 1234 });
  await b.post({ id: 6, kind: 'cf-flags' });
  assert.deepEqual(b.reply(6).place, { book: 45, chapter: 8, at: 1234 });
  const o = shellFor(d, 'bible', 'u2'); await o.post({ id: 1, kind: 'cf-flags' });
  assert.equal(o.reply(1).place, null, 'another account: nothing');
  const n = shellFor(d, 'notes'); await n.post({ id: 1, kind: 'cf-flags' });
  assert.equal(n.reply(1).place, undefined, 'another app: nothing');
});

// ── The component: place, Loading wait (one source), untouched ──
function component() {
  const window = {}; const timers = [];
  // eslint-disable-next-line no-new-func
  new Function('window', 'setTimeout', 'clearTimeout', COMP_JS)(window, (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, () => {});
  return { B: window.PABibleFirst, timers };
}
test('the component takes the place and the Loading wait from the shell\'s answer only; before any (or an older shell): 0', async () => {
  const { B } = component();
  assert.equal(B.place(), null); assert.equal(B.loadingMs(), 0, 'no number of its own (R3: the node\'s config is the one source)');
  assert.doesNotMatch(COMP_JS, /\b400\b/, 'no copy of the default here');
  await B.on(async () => ({ ok: true, bible: true, loadingMs: 250, place: { book: 45, chapter: 8, at: 3 } }));
  assert.deepEqual(B.place(), { book: 45, chapter: 8, at: 3 }); assert.equal(B.loadingMs(), 250);
  await tick(); B.on(async () => ({ ok: true, bible: true, loadingMs: 0, place: { book: 45, chapter: 8 } })); await tick();
  assert.equal(B.place(), null, 'a place with no time is no place'); assert.equal(B.loadingMs(), 0);
});
test('loadingLater: hidden at first, shown after the wait only if still current and on screen; a line already alone there is kept', () => {
  const { B, timers } = component();
  B.on(async () => ({ ok: true, loadingMs: 400 }));
  return tick().then(() => {
    const mk = () => ({ childNodes: [], set innerHTML(v) { this.html = v; this.firstChild = { id: 'loading', textContent: '加载中… · Loading…', hidden: /hidden/.test(v), isConnected: true }; this.childNodes = [this.firstChild]; } });
    const w = mk(); let live = true; B.loadingLater(w, () => live);
    assert.match(w.html, /id="loading" hidden/); assert.equal(timers.at(-1).ms, 400);
    timers.at(-1).fn(); assert.equal(w.firstChild.hidden, false, 'a real miss still says Loading');
    const el = w.firstChild; w.html = 'untouched'; B.loadingLater(w, () => live);
    assert.equal(w.html, 'untouched', 'the line already there stays (no flash off and on)'); assert.equal(w.firstChild, el);
    const w2 = mk(); B.loadingLater(w2, () => live); w2.firstChild.isConnected = false; timers.at(-1).fn(); assert.equal(w2.firstChild.hidden, true, 'the text came: never shown');
    const w3 = mk(); B.loadingLater(w3, () => live); live = false; timers.at(-1).fn(); assert.equal(w3.firstChild.hidden, true, 'a newer load owns the page');
  });
});
test('untouched: calm until the first input of any kind, then for good; its listeners go', () => {
  const { B } = component(); const ls = new Map();
  const win = { addEventListener: (t, fn, o) => { assert.equal(o.capture, true, `${t}: capture, ahead of the ink layer`); ls.set(t, fn); }, removeEventListener: (t) => ls.delete(t) };
  const calm = B.untouched(win);
  assert.deepEqual([...ls.keys()].sort(), ['beforeinput', 'input', 'keydown', 'pointerdown', 'scroll', 'touchstart', 'wheel']);
  assert.equal(calm(), true); ls.get('pointerdown')({}); assert.equal(calm(), false); assert.equal(ls.size, 0);
});
test('pins: every Bible copy starts with its Loading line hidden, sends the place from reading history only, and has no timer of its own', () => {
  for (const f of BIBLES) {
    const s = read(f);
    assert.equal(s.split('<div id="verses"><div id="loading" hidden>加载中… · Loading…</div></div>').length, 2, `${f}: hidden at first paint`);
    assert.match(s, /PABibleFirst\.loadingLater\(wrap,\(\)=>g===_loadSeq\);/, `${f}: each load`);
    assert.doesNotMatch(s, /innerHTML='<div id="loading">加载中/, `${f}: no Loading line painted at once`);
    assert.doesNotMatch(s, /LOADING_MS/, `${f}: no Loading timer of the page's own`);
    assert.equal((s.match(/kind:'bible-place'/g) || []).length, 1, `${f}: one sender`);
    assert.equal((s.match(/paPlace\(/g) || []).length, 2, `${f}: defined once, called once`);
    assert.match(s, /onRecord:\(b,c,at\)=>paPlace\(b\+1,c,at\) \}\);/, `${f}: called by the reading-history record only`);
  }
  assert.equal(read(BIBLES[0]), read(BIBLES[1]), 'the shelf copy == the owner copy');
});
