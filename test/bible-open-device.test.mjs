// 圣经从本机打开 · The Bible opens from this device (owner iPad 2026-12-20: "briefly displays loading the bible verses, but
// I expect the bible should have already been available in the iPad cache"). Measured: the chapter text was never the
// wait; the shell held kind 'bible' behind the sign-in gate, then the boot waited for reading.json (capped at 1.5 s, after
// which the DEFAULT chapter opened and the last one was lost). Fixed, and pinned here on the real sources:
//  1. the shell broker answers 'bible' (public text, from the worker's cache) and cf-flags before PABootFirst.gate; every
//     kind that reads or writes user data stays behind it (a scan of the broker, not a hand list);
//  2. the shell keeps the Bible's place per device AND account ({uid, book, chapter, at}, one key: pa_bible_book) and hands
//     it back to the same account only;
//  3. the boot draws that place at once; reading.json naming a chapter read later moves there with ONE goChapter, never
//     when the reader already moved; with no place (first run) the boot is today's;
//  4. the Loading line shows only when the text is not there within loadingMs().
// The browser flows (both engines, slow node, notes lock) are test/bible-open-device-e2e.test.mjs.
// R11: searched "pa_bible_book", "noteBook", "bibleAt", "place()", "loadingMs", "bible_loading_ms", "RH_NOT_YET" in web/,
// shared-apps/, workspace*/, lib/, test/: only the store key existed (a bare book number for the prefetch).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, SHELL, between } from './helpers-app.mjs';
import { CACHE_FIRST_DEFAULTS } from '../lib/offline.mjs';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const BIBLES = ['shared-apps/bible/index.html', 'workspace/apps/bible/index.html', 'workspace.example/apps/bible/index.html'];
const COMP = read('web/bible-first.inline.html');
const COMP_JS = COMP.slice(COMP.indexOf('<script>') + 8, COMP.lastIndexOf('</script>'));
const tick = async (n = 4) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };

// The Bible's boot restore, goChapter and load(), sliced from the page, against fakes. Each chapter text answers when the
// test says; reading.json (RH.restore) answers when the test says; the shell's cf-flags answer carries `place`.
function boot(f, { place = null, hash = false } = {}) {
  const src = read(f);
  const cut = (from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a); assert.ok(a >= 0 && b > a, `${f}: ${from}`); return src.slice(a, b); };
  const fnOf = (head) => { const a = src.indexOf(head); assert.ok(a >= 0, `${f}: ${head}`); return src.slice(a, src.indexOf('\n}\n', a) + 3); };
  let answerRh; const rh = new Promise((r) => { answerRh = r; });
  const pend = new Map(), asked = [];
  const ctx = {
    RH: { restore: () => rh, record() {} }, BOOKS: Array.from({ length: 66 }, () => ['x', 'x', 50]),
    bookIdx: 42, chapter: 3, bookSel: { value: 42 }, selV: { clear() {} }, updateFab() {}, followSelection() {}, fillChapters() {},
    document: { getElementById: () => ({ scrollTop: 0, addEventListener() {}, removeEventListener() {}, set innerHTML(v) {} }) },
    setTimeout, clearTimeout, Promise, loadAnn: async () => true, INK: { load() {} }, ANN: {}, drawPad: null, paNotice() {},
    renderVerses() {}, chapterFailed() {}, recordWhenRead() {},
    PABibleFirst: { on: () => Promise.resolve(false), place: () => place, loadingLater() {} },
    paFlags() {},
    paBible: (b, c) => new Promise((res) => { const k = `${b - 1}:${c}`; asked.push(k); pend.set(k, () => res({ ok: true, data: { verses: [1] } })); }),
  };
  vm.createContext(ctx);
  vm.runInContext(cut('const RH_BOOT_WAIT_MS=', 'function searchIdle(').replace('let _hashBoot=false', `let _hashBoot=${hash}`)
    .replace(/\nfunction recordWhenRead[^]*?\n}\n/, '\n') + cut('let _navSeq=', 'async function goChapter(') + fnOf('async function goChapter(') + fnOf('async function load(){') +
    ';globalThis.load=load;globalThis.goChapter=goChapter;globalThis.at=()=>[bookIdx,chapter];', ctx);
  return { ctx, asked, pend, answerRh, done: async () => { for (const fn of pend.values()) fn(); await tick(); } };
}

for (const f of BIBLES) {
  test(`${f}: the boot draws this device's place at once, without waiting for reading.json`, async () => {
    const h = boot(f, { place: { book: 45, chapter: 8, at: 1000 } });   // Romans 8 (bookIdx 44)
    const p = h.ctx.load(); await tick();
    assert.deepEqual(h.asked, ['44:8'], 'Romans 8 is asked while reading.json is still out');
    h.pend.get('44:8')(); await p;
    h.answerRh({ b: 44, c: 8, at: 2000 }); await tick();
    assert.deepEqual(h.asked, ['44:8'], 'reading.json naming the same chapter moves nothing');
  });
  test(`${f}: reading.json naming a chapter read later (another device) moves there with exactly ONE load`, async () => {
    const h = boot(f, { place: { book: 45, chapter: 8, at: 1000 } });
    const p = h.ctx.load(); await tick(); h.pend.get('44:8')(); await p;
    h.answerRh({ b: 44, c: 12, at: 5000 }); await tick(8);
    assert.deepEqual(h.asked, ['44:8', '44:12'], 'one superseding load of Romans 12');
    assert.deepEqual([...h.ctx.at()], [44, 12]);
    await h.done(); await tick(8);
    assert.deepEqual(h.asked, ['44:8', '44:12'], 'and nothing more');
  });
  test(`${f}: reading.json older than this device's place (read here since) moves nothing`, async () => {
    const h = boot(f, { place: { book: 45, chapter: 9, at: 9000 } });
    const p = h.ctx.load(); await tick(); h.pend.get('44:9')(); await p;
    h.answerRh({ b: 44, c: 8, at: 5000 }); await tick(8);
    assert.deepEqual(h.asked, ['44:9'], 'Romans 9 stays (opened here after reading.json\'s last chapter)');
  });
  test(`${f}: no jump when the reader already moved before reading.json answered`, async () => {
    const h = boot(f, { place: { book: 45, chapter: 8, at: 1000 } });
    const p = h.ctx.load(); await tick(); h.pend.get('44:8')(); await p;
    const q = h.ctx.goChapter(44, 9); await tick(); h.pend.get('44:9')(); await q;   // the reader turns the page
    h.answerRh({ b: 44, c: 12, at: 5000 }); await tick(8);
    assert.deepEqual(h.asked, ['44:8', '44:9'], 'the reader\'s page stays');
  });
  test(`${f}: reading.json already in when the shell answers: the newer chapter is drawn first, no jump`, async () => {
    const h = boot(f, { place: { book: 45, chapter: 8, at: 1000 } });
    h.answerRh({ b: 44, c: 12, at: 5000 }); await tick();
    const p = h.ctx.load(); await tick(); h.pend.get('44:12')(); await p; await tick(8);
    assert.deepEqual(h.asked, ['44:12']);
  });
  test(`${f}: first run (no place): today's boot, reading.json decides, capped`, async () => {
    const h = boot(f);
    const p = h.ctx.load(); await tick();
    assert.deepEqual(h.asked, [], 'waits for reading.json (up to RH_BOOT_WAIT_MS), as before');
    h.answerRh({ b: 44, c: 8, at: 1 }); await tick();
    assert.deepEqual(h.asked, ['44:8']); h.pend.get('44:8')(); await p;
    assert.match(read(f), /const RH_BOOT_WAIT_MS=1500;/, `${f}: the first-run cap is unchanged`);
  });
  test(`${f}: a hash boot ignores both the place and reading.json`, async () => {
    const h = boot(f, { place: { book: 45, chapter: 8, at: 1000 }, hash: true });
    h.ctx.bookIdx = 18; h.ctx.chapter = 23; const p = h.ctx.load(); await tick();
    assert.deepEqual(h.asked, ['18:23']); h.pend.get('18:23')(); await p;
  });
}

// ── The shell's store: one key, per account ──
const BLOCK = between(SHELL, '/* ══ PA_SW_CLIENT_BEGIN', 'PA_SW_CLIENT_END ══ */');
// eslint-disable-next-line no-new-func
const { makeSwClient, swBookOf } = new Function(`${BLOCK.slice(0, BLOCK.indexOf('const PASW=makeSwClient('))}\nreturn { makeSwClient, swBookOf };`)();
const store = (m = new Map()) => ({ m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v) });

test('the place comes back only for the account that read it; another account or none gets nothing', () => {
  const s = store(), c = makeSwClient({ storage: s, now: () => 777 });
  c.noteBook('owner', 45, 8);
  assert.deepEqual(c.bibleAt('owner'), { book: 45, chapter: 8, at: 777 });
  assert.equal(c.bibleAt('other'), null, 'another account');
  assert.equal(c.bibleAt(null), null, 'signed out');
  c.noteBook(null, 46, 1);   // read with no account known: kept for the prefetch's book, handed to nobody
  assert.equal(c.bibleAt('owner'), null);
  c.noteBook('owner', 'x', 1); c.noteBook('owner', 0, 1);
  assert.deepEqual(JSON.parse(s.m.get('pa_bible_book')), { uid: null, book: 46, chapter: 1, at: 777 }, 'only a real book is kept');
  const old = makeSwClient({ storage: store(new Map([['pa_bible_book', '5']])) });
  assert.equal(old.bibleAt('owner'), null, 'an older device\'s bare book number names no account');
  assert.deepEqual([swBookOf(5), swBookOf({ uid: 'u', book: 45, chapter: 8 }), swBookOf(null) > 0], [5, 45, false], 'the prefetch reads the book of either shape');
});
test('one key name in one place: pa_bible_book only in web/sw-client.js', () => {
  const hits = [];
  for (const dir of ['web', 'shared-apps', 'workspace/apps', 'workspace.example/apps', 'lib']) {
    const walk = (d) => { for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
      const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(m?js|html)$/.test(e.name) && read(p).includes('pa_bible_book')) hits.push(p); } };
    walk(dir);
  }
  assert.deepEqual(hits, [path.join('web', 'sw-client.js')]);
});

// ── The broker's order ──
test('broker order: only cf-flags, bible (and the older pref, open-url) are answered before the sign-in gate; every other kind after', () => {
  const src = read('web/index.html');
  const a = src.indexOf('const needsNode=PAOffline.refuse(m.kind);'), end = src.indexOf('\n});', a), body = src.slice(a, end);
  const gate = body.indexOf('PABootFirst.gate(fr)&&');
  assert.ok(a > 0 && gate > 0, 'the broker and its gate');
  const kinds = [...body.matchAll(/m\.kind===(?:'([a-z0-9-]+)'|(PACacheFirst\.FLAGS_KIND))/g)].map((x) => ({ k: x[1] || 'cf-flags', at: x.index }));
  const before = [...new Set(kinds.filter((x) => x.at < gate).map((x) => x.k))].sort();
  const after = new Set(kinds.filter((x) => x.at > gate).map((x) => x.k));
  // pref (a device UI preference) and open-url (a tap's activation must not be spent waiting) were before it already.
  assert.deepEqual(before, ['bible', 'cf-flags', 'open-url', 'pref']);
  assert.ok(after.size > 30, `CONTROL: the scan sees the broker's kinds (${after.size})`);
  for (const k of ['data', 'ink-add', 'save-data', 'attach-url', 'notes-list', 'note-text', 'chat', 'app-settings']) assert.ok(after.has(k), `${k} stays behind the gate`);
  for (const k of before) assert.ok(!after.has(k), `${k} is answered in one place`);
  assert.match(body, /if\(m\.kind==='bible'\)\{ if\(PABootFirst\.closed\(fr\)\) return;/, 'a page closed by a refused sign-in gets no text either');
  assert.match(src, /const bibleOwnPlace=\(fr\)=>BIBLE_SLUG===fr\.slug&&!PABootFirst\.closed\(fr\)\?\{place:PASW\.bibleAt\(bibleWho\(\)\)\}:\{\};/, 'the place: the Bible only, this account only');
  assert.match(src, /const bibleWho=\(\)=>UID\|\|\(T\?PASW\.recall\(SW_UID_KEY\):null\);/, 'no session: no account');
});

// ── The component: place, Loading wait ──
function component() {
  const window = {}; const timers = [];
  // eslint-disable-next-line no-new-func
  new Function('window', 'setTimeout', 'clearTimeout', COMP_JS)(window, (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, () => {});
  return { B: window.PABibleFirst, timers };
}
test('the component keeps the place and the Loading wait from the shell\'s answer; a refusal keeps neither', async () => {
  const { B } = component();
  assert.equal(B.place(), null); assert.equal(B.loadingMs(), B.LOADING_MS);
  await B.on(async () => ({ ok: true, bible: true, loadingMs: 250, place: { book: 45, chapter: 8, at: 3 } }));
  assert.deepEqual(B.place(), { book: 45, chapter: 8, at: 3 }); assert.equal(B.loadingMs(), 250);
  await new Promise((r) => setTimeout(r, 0)); B.on(async () => ({ ok: true, bible: true, loadingMs: 0, place: null })); await new Promise((r) => setTimeout(r, 0));
  assert.equal(B.place(), null, 'another account now: gone'); assert.equal(B.loadingMs(), 0);
  assert.equal(B.LOADING_MS, CACHE_FIRST_DEFAULTS.bible_loading_ms, 'the default before an answer == the node\'s default (R3)');
});
test('loadingLater: hidden at first, shown after the wait only if still current and on screen', () => {
  const { B, timers } = component();
  const mk = () => { const wrap = { set innerHTML(v) { this.html = v; this.firstChild = { hidden: /hidden/.test(v), isConnected: true }; } }; return wrap; };
  const w = mk(); let live = true; B.loadingLater(w, () => live);
  assert.match(w.html, /id="loading" hidden/); assert.equal(w.firstChild.hidden, true);
  assert.equal(timers.at(-1).ms, B.LOADING_MS); timers.at(-1).fn(); assert.equal(w.firstChild.hidden, false, 'a real miss still says Loading');
  const w2 = mk(); B.loadingLater(w2, () => live); w2.firstChild.isConnected = false; timers.at(-1).fn(); assert.equal(w2.firstChild.hidden, true, 'the text came: never shown');
  const w3 = mk(); B.loadingLater(w3, () => live); live = false; timers.at(-1).fn(); assert.equal(w3.firstChild.hidden, true, 'a newer load owns the page');
});
test('pins: every Bible copy starts with its Loading line hidden and lets the component show it', () => {
  for (const f of BIBLES) {
    const s = read(f);
    assert.equal(s.split('<div id="verses"><div id="loading" hidden>加载中… · Loading…</div></div>').length, 2, `${f}: hidden at first paint`);
    assert.match(s, /PABibleFirst\.loadingLater\(wrap,\(\)=>g===_loadSeq\);/, `${f}: each load`);
    assert.doesNotMatch(s, /innerHTML='<div id="loading">加载中/, `${f}: no Loading line painted at once`);
    assert.match(s, /if\(_rhBoot\) await restoreReading\(g,first\);/, `${f}: the boot restore gets the shell's answer`);
  }
  assert.equal(read(BIBLES[0]), read(BIBLES[1]), 'the shelf copy == the owner copy');
});
