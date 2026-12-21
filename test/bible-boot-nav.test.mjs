// 圣经启动时换章 · A chapter chosen while the Bible is still opening (nightly 2026-12-21).
// The boot's first load waits for the shell's answer (PABibleFirst.on, up to ASK_MS) and then for reading.json. Three faults:
//   · a chapter chosen during that wait ran the boot branch too, and the last-read place REPLACED the chosen chapter;
//   · the boot's own load, answered later, wrote the hidden Loading line over the chapter already drawn (a BLANK page);
//   · with no place on this device the two waits added up (ASK_MS + RH_BOOT_WAIT_MS) when the shell did not answer.
// The REAL boot code of each Bible copy (sliced from the shipped page) and the REAL component run against fakes that
// answer when the test says. R11: searched "_bootAt", "bible-boot", "boot-nav" in test/, web/, shared-apps/: none before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const COMP = read('web/bible-first.inline.html');
const COMP_JS = COMP.slice(COMP.indexOf('<script>') + 8, COMP.lastIndexOf('</script>'));
const BIBLES = ['shared-apps/bible/index.html', 'workspace/apps/bible/index.html', 'workspace.example/apps/bible/index.html'];
const between = (s, a, endOf) => { const i = s.indexOf(a), j = s.indexOf(endOf, i); assert.ok(i > 0 && j > i, `slice ${a}`); return s.slice(i, j + endOf.length); };
// The boot restore (RH_BOOT_WAIT_MS … setPlace), goChapter and load(), as shipped.
function bootCode(src) {
  const restore = src.slice(src.indexOf('const RH_BOOT_WAIT_MS='), src.indexOf('\n', src.indexOf('function setPlace(')) + 1);
  const nav = src.slice(src.indexOf('let _navSeq=0'), src.indexOf('\n}\n', src.indexOf('async function goChapter(')) + 3);
  return restore + nav + between(src, 'async function load(){', '\n}\n') + ';Object.assign(globalThis,{load,goChapter});';
}
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };
// history: the reading.json read (a promise). → the page as the test sees it: what #verses holds, the place, the asks.
function boot(src, { history = new Promise(() => {}) } = {}) {
  const asks = [], wrap = { shows: 'nothing', set innerHTML(v) { wrap.shows = /id="loading"/.test(v) ? 'the Loading line' : 'other'; } };
  const ctx = {
    RH: { restore: () => history }, BOOKS: Array.from({ length: 66 }, () => ['x', 'x', 50]), bookIdx: 42, chapter: 3, bookSel: {},
    drawPad: null, paNotice() {}, paNoticeOk() {}, selV: { clear() {} }, updateFab() {}, fillChapters() {}, followSelection() {},
    recordWhenRead() {}, chapterFailed() { wrap.shows = 'failed'; }, INK: { load() {} }, ANN: {}, loadAnn: async () => true, asked: [],
    document: { getElementById: () => wrap }, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout, Promise,
    renderVerses: (vs) => { wrap.shows = `chapter ${vs[0]}`; },
    paFlags: () => new Promise((res) => asks.push(res)),
    paBible: (b, c) => { ctx.asked.push([`${b - 1}:${c}`, Date.now()]); return Promise.resolve({ ok: true, data: { verses: [`${b - 1}:${c}`] } }); },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  // eslint-disable-next-line no-new-func
  new Function('window', 'setTimeout', 'clearTimeout', COMP_JS)(ctx, setTimeout, clearTimeout);   // the real component
  vm.runInContext(bootCode(src), ctx);
  return { ctx, wrap, asks, place: () => `${vm.runInContext('bookIdx', ctx)}:${vm.runInContext('chapter', ctx)}` };
}
const PLACE = { ok: true, bible: false, place: { book: 45, chapter: 8, at: 5 } };   // this device's last place: Romans 8

for (const f of BIBLES) {
  test(`${f}: CONTROL (R14): an undisturbed boot opens this device's last place`, async () => {
    const h = boot(read(f));
    const p = h.ctx.load(); await tick();
    assert.equal(h.asks.length, 1, 'the boot asked the shell'); h.asks[0](PLACE);
    await p; await tick();
    assert.equal(h.place(), '44:8'); assert.equal(h.wrap.shows, 'chapter 44:8');
  });

  for (const first of ['the boot\'s', 'the chosen chapter\'s']) {
    test(`${f}: a chapter chosen while the boot waits is kept and stays drawn (${first} ask answered first)`, async () => {
      const h = boot(read(f));
      const b = h.ctx.load(); await tick();
      const n = h.ctx.goChapter(0, 1); await tick();
      assert.equal(h.asks.length, 2, 'CONTROL: both loads wait for the shell\'s answer');
      const order = first === 'the boot\'s' ? [0, 1] : [1, 0];
      h.asks[order[0]](PLACE); await tick(); h.asks[order[1]](PLACE);
      assert.equal(await b, false, 'the boot\'s load reports itself superseded'); await n; await tick();
      assert.equal(h.place(), '0:1', 'the chosen chapter, never replaced by the last-read place');
      assert.equal(h.wrap.shows, 'chapter 0:1', 'and its text is not blanked by the boot\'s late Loading line');
      assert.deepEqual(h.ctx.asked.map((a) => a[0]), ['0:1'], 'only the chosen chapter was fetched');
    });
  }

  test(`${f}: no place and a shell that never answers: the first chapter is asked for within RH_BOOT_WAIT_MS of the boot, not ASK_MS later`, async () => {
    const t0 = Date.now(), h = boot(read(f));   // reading.json never answers either
    h.ctx.load();
    const ASK_MS = h.ctx.PABibleFirst.ASK_MS, CAP = vm.runInContext('RH_BOOT_WAIT_MS', h.ctx);
    assert.ok(ASK_MS >= 500 && CAP > ASK_MS, `CONTROL: the two waits are distinct (${ASK_MS}, ${CAP})`);
    while (!h.ctx.asked.length && Date.now() - t0 < ASK_MS + CAP + 1000) await new Promise((r) => setTimeout(r, 20));
    assert.equal(h.ctx.asked.length, 1, 'the chapter was asked for');
    const took = h.ctx.asked[0][1] - t0;
    assert.ok(took < CAP + ASK_MS / 2, `asked after ${took} ms: the waits must not add up to ${ASK_MS + CAP} ms`);
    assert.equal(h.ctx.asked[0][0], '42:3', 'John 3, the first-run chapter');
  });
}

test('PABibleFirst.loadingLater: a load that is no longer live leaves the page alone', () => {
  const window = {};
  // eslint-disable-next-line no-new-func
  new Function('window', 'setTimeout', 'clearTimeout', COMP_JS)(window, setTimeout, clearTimeout);
  let writes = 0; const wrap = { set innerHTML(_v) { writes++; } };
  window.PABibleFirst.loadingLater(wrap, () => false);
  assert.equal(writes, 0);
  window.PABibleFirst.loadingLater(wrap, () => true);
  assert.equal(writes, 1, 'CONTROL (R14): a live load does place the line');
});
