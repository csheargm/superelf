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
