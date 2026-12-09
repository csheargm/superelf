// ⋯ 菜单贴着 ⋯ 按钮右对齐 · The ⋯ menu opens right-aligned to the ⋯ button (owner 2026-12-08), measured in a real browser.
// WebKit sizes the menu a frame late; without the second placement it sat 76 px left of ⋯ (watched in the Simulator too).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal } from './helpers-note-link.mjs';
before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);
test('[webkit-ci] iPad width: the ⋯ menu right edge lines up with the ⋯ button, above the bar', { skip, timeout: 60000 }, async () => {
  const ctx = await newContext({ viewport: { width: 834, height: 1078 } }); const p = await ctx.newPage();
  const f = await openJournal(p);
  await f.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));
  await f.locator('.panf-more').click(); await p.waitForTimeout(300);
  const g = await f.evaluate(() => { const a = document.querySelector('.panf-more').getBoundingClientRect(), m = document.querySelector('.panf-menu').getBoundingClientRect(), b = document.querySelector('.panf').getBoundingClientRect();
    return { more: a.right, menu: m.right, menuBottom: m.bottom, barTop: b.top }; });
  assert.ok(Math.abs(g.more - g.menu) <= 1, `right-aligned (${JSON.stringify(g)})`);
  assert.ok(g.menuBottom <= g.barTop, 'above the bar');
  await ctx.close();
});

// GPT review r1 (2026-12-08): a keyboard that rises while the ⋯ menu is open moved the bar but left the menu
// where it was, under the keyboard and off the ⋯ button. The menu must follow the bar.
test('[webkit-ci] the keyboard rises with the ⋯ menu open: the menu follows the bar', { skip, timeout: 60000 }, async () => {
  const ctx = await newContext({ viewport: { width: 834, height: 1078 } }); const p = await ctx.newPage();
  const f = await openJournal(p);
  await f.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));
  await f.locator('.panf-more').click(); await p.waitForTimeout(300);
  const geo = () => f.evaluate(() => { const a = document.querySelector('.panf-more').getBoundingClientRect(), m = document.querySelector('.panf-menu').getBoundingClientRect(), b = document.querySelector('.panf').getBoundingClientRect();
    return { more: a.right, menu: m.right, menuBottom: m.bottom, barTop: b.top }; });
  const g0 = await geo();
  await p.evaluate(() => document.querySelector('#fr').contentWindow.postMessage({ pa: 'kb', inset: 400, cover: 400 }, '*'));
  await p.waitForTimeout(300);
  const g = await geo();
  assert.ok(g.barTop < g0.barTop - 100, `CONTROL: the bar rose with the keyboard (${g0.barTop} -> ${g.barTop})`);
  assert.ok(Math.abs(g.more - g.menu) <= 1, `still right-aligned (${JSON.stringify(g)})`);
  assert.ok(g.menuBottom <= g.barTop, `still above the bar (${JSON.stringify(g)})`);
  await ctx.close();
});
