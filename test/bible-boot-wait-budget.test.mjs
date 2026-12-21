// 圣经启动：壳回答的等待与历史读取的等待不叠加 · Bible boot: the shell-answer wait and the history wait do not add up.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

test('shared-apps/bible: no-place boot waits RH_BOOT_WAIT_MS in total, counted from boot start', async () => {
  const src = fs.readFileSync(new URL('../shared-apps/bible/index.html', import.meta.url), 'utf8');
  const a = src.indexOf('const RH_BOOT_WAIT_MS='), b = src.indexOf('function searchIdle(');
  const c = src.indexOf('async function load(){'), d = src.indexOf('\n}\n', c) + 3;
  let seen = null;
  const el = { scrollTop: 0, addEventListener() {}, removeEventListener() {}, innerHTML: '' };
  const ctx = {
    RH: { restore: () => new Promise(() => {}), record() {} }, BOOKS: Array.from({ length: 66 }, () => ['x', 'x', 50]),
    bookIdx: 42, chapter: 3, bookSel: { value: 42 }, selV: { clear() {} }, updateFab() {}, followSelection() {}, fillChapters() {},
    document: { getElementById: () => el }, clearTimeout, setTimeout, Promise, Date, Math, loadAnn: async () => true, INK: { load() {} }, ANN: {},
    renderVerses() {}, chapterFailed() {}, paFlags() {}, _navSeq: 0,
    PABibleFirst: { on: () => new Promise((r) => setTimeout(() => r(false), 1000)), place: () => null, loadingLater() {} },
    paBible: () => { seen = Date.now(); return new Promise(() => {}); },
  };
  vm.createContext(ctx);
  vm.runInContext(src.slice(a, b).replace('let _hashBoot=false', 'let _hashBoot=false') + src.slice(c, d) + ';globalThis.load=load;', ctx);
  const t0 = Date.now(); ctx.load();
  while (seen === null && Date.now() - t0 < 4000) await new Promise((r) => setTimeout(r, 20));
  assert.ok(seen !== null, 'the chapter was asked for');
  assert.ok(seen - t0 < 2000, `first chapter requested after ${seen - t0} ms; the two waits must not add up to ~2.5 s`);
});
