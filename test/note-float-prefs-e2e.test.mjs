// 工具栏选择在重新载入后保留 · The Journal toolbar's choices survive a reload (owner iPad 2026-12-11: More formatting
// reset to Fewer on every visit). Each choice the user makes on the floating toolbar is a device pref through the
// shell (kind:'pref', the same round-trip as finger drawing and print ink only): More formatting, the tucked bar
// and Scroll / Flip. Real web.mjs on a throwaway root (helpers-note-link), the shipped Journal.
// PA_E2E_ENGINE=webkit runs it in iPad Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, textMode } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';

before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);

const state = (f) => f.evaluate(() => { const b = document.querySelector('.panf'), s = document.querySelector('.panf-scroll');
  return { all: b.classList.contains('panf-all'), min: b.classList.contains('panf-min'), scroll: s && !s.hidden ? s.dataset.on : null }; });
const stored = (p, key) => p.evaluate((k) => localStorage.getItem(k), key);

test('More formatting, the tucked bar and Scroll/Flip each keep their value after a reload', { skip, timeout: 180000 }, async () => {
  const ctx = await newContext({ viewport: { width: 1100, height: 850 } }); let p = await ctx.newPage();
  let frame = await openJournal(p);
  await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));   // no tip over the bar
  await textMode(frame);
  const was = await state(frame);
  assert.equal(was.all, false, 'precondition: a fresh device shows Fewer formatting');
  await frame.locator('.panf-more').click(); await frame.locator('.panf-menu [data-panf=fmt]').click();
  await frame.waitForFunction(() => document.querySelector('.panf').classList.contains('panf-all'));
  const scrollWas = was.scroll;
  if (scrollWas !== null) { await frame.locator('.panf-scroll').click(); await waitFor(async () => (await state(frame)).scroll !== scrollWas, 'Scroll/Flip switched'); }
  await frame.locator('.panf-grip').click();
  await frame.waitForFunction(() => document.querySelector('.panf').classList.contains('panf-min'));
  await waitFor(async () => /^\d+,\d+,1,1$/.test(String(await stored(p, 'pa_floatbar'))), 'the shell stored tucked + More formatting');

  await p.close(); p = await ctx.newPage(); frame = await openJournal(p);
  await frame.waitForFunction(() => document.querySelector('.panf').classList.contains('panf-min'), null, { timeout: 8000 });
  await frame.locator('.panf-grip').click();                     // open the tucked bar
  await frame.waitForFunction(() => !document.querySelector('.panf').classList.contains('panf-min'));
  await textMode(frame);
  const now = await state(frame);
  assert.equal(now.all, true, 'More formatting kept after the reload');
  if (scrollWas !== null) assert.notEqual(now.scroll, scrollWas, 'Scroll/Flip kept after the reload');
  assert.match(String(await stored(p, 'pa_floatbar')), /^\d+,\d+,0,1$/, 'opening the bar keeps More formatting stored');

  // Fewer formatting sticks too (the choice, not just a one-way switch), on a fresh page.
  await frame.locator('.panf-more').click(); await frame.locator('.panf-menu [data-panf=fmt]').click();
  await waitFor(async () => /^\d+,\d+,0,0$/.test(String(await stored(p, 'pa_floatbar'))), 'Fewer stored');
  await p.close(); p = await ctx.newPage(); frame = await openJournal(p); await textMode(frame);
  assert.equal((await state(frame)).all, false, 'Fewer formatting kept after the reload');
  await ctx.close();
});
