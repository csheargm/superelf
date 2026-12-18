// 冲突副本页的随机模型 · A random model of the copy page (docs/adr/0065) over 2, 3 and 4 devices on the real merge
// code (test/helpers-copy-page.mjs): random typing on any page (copy pages too), ink, page deletes, saves (a push that
// keeps showing the device's own copy, as web/local-save.js does), reads (an open or a reload), in random order.
// ASSERTED, at every save and at the end:
//   1. merge only ADDS typed text: every text a device ever saved is on a page or on a copy page (anywhere: a device
//      or the node), unless that device deleted the page it was on or typed over it there (it had seen it);
//   2. every stroke ever drawn is on a page, unless the device that drew or saw it deleted its page;
//   3. one typed text per page: a page never holds two typed versions joined (the copy page's whole point);
// and after a full sync (every device saves, then reads, a few rounds):
//   4. convergence: every device shows exactly the node's notebook, and one more round changes nothing;
//   5. no unbounded copies: no two copies of one page hold the same text, and copy pages <= typed edits.
// Deterministic (seeded); a failure prints its seed and the last steps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run, STEPS } from './copy-page-model.mjs';

// MEASURED (2026-12-18, a laptop): 150 runs x 3 device counts at 100 steps take a few seconds. The long run is
// PA_FUZZ_RUNS=7000 (and PA_FUZZ_SEED0 to move the window), done by hand before a merge touching the merge code.
const RUNS = Number(process.env.PA_FUZZ_RUNS || 150);
const SEED0 = Number(process.env.PA_FUZZ_SEED0 || 0);


for (const nd of [2, 3, 4]) test(`fuzz: ${nd} devices, ${RUNS} runs x ${STEPS} steps from seed window ${SEED0}: nothing typed is lost, one text per page, converges, copies bounded`, (tc) => {
  let copies = 0;
  for (let s = 1; s <= RUNS; s++) copies += run(SEED0 + s * 7919 + nd, nd).copies;
  tc.diagnostic(`devices ${nd}: runs ${RUNS}, copy pages at the end ${copies}`);
});

// The old design's failing seeds (feat/cache-step6 review rounds 4-8), replayed on this model with 2, 3 and 4 devices.
for (const seed of [20201384, 9844588, 402159453]) for (const nd of [2, 3, 4]) {
  test(`fuzz regression: seed ${seed}, ${nd} devices`, () => { run(seed, nd); });
}
// Review round 1: a device that typed on the page that stayed carried the copy's version in its history (the page took
// it in) and was routed onto the copy as an edit of it, replacing the copy's text (seed 39927602, 4 devices, window 0).
test('fuzz regression: seed 39927602, 4 devices (routing by history alone lost a copy\'s text)', () => { run(39927602, 4); });

// CONTROL (R14): the same model with the switch off (offline.text_copy = false, ADR 0057's paragraph join) fails
// assertion 3 (two typed versions joined on one page), so the model sees what this change changes.
test('fuzz CONTROL: with offline.text_copy off the model finds two texts joined on one page', () => {
  let failed = 0;
  for (let s = 1; s <= 40; s++) { try { run(s * 7919 + 2, 2, { copyText: false }); } catch (e) { if (/two texts joined/.test(e.message)) failed++; else throw e; } }
  assert.ok(failed > 0, 'the join was never seen: the model is too weak to test the copy page');
});
