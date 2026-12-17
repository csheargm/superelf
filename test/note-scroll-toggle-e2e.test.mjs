// 上下滚动 / 翻页 · The floating toolbar's Scroll / Flip switch (owner 2026-12-10), in a REAL browser: the owner's Journal
// (workspace/apps/notes) on a throwaway root (helpers-note-link: never the live node).
// Pins: the switch flips the SAME device pref as ⚙ (pa_notescroll) and the ⚙ row follows, both ways; its icon and label
// follow the view; ‹ › ＋ are ⋯ rows (with n / m) that turn and add pages; a phone has the switch as a ⋯ row; the
// one-time tip, 中文 first, beside the switch, shown once. PA_E2E_ENGINE=webkit runs it in Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, showTopBar, pageCmd } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';

before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);

const DESK = { viewport: { width: 820, height: 1180 }, hasTouch: true };   // an iPad (touch: a PC has ‹ › in the bar, test/note-pc-pages-e2e), portrait: one page at a time
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true };
const ID = 'note-scroll-toggle';
const allTipsSeen = (f) => f.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));
const view = (f) => f.evaluate(() => { const b = document.querySelector('.panf-scroll');
  return { on: document.querySelector('.pan').classList.contains('pans-on'), cb: document.querySelector('.pans-cb').checked,
    pressed: b.getAttribute('aria-pressed'), label: b.getAttribute('aria-label'), icon: b.innerHTML }; });
const counter = (f) => f.evaluate(() => document.querySelector('.pan-lbl').dataset.page);

test('iPad portrait: the switch flips the view and the ⚙ row follows; ⋯ turns and adds pages', { skip, timeout: 180000 }, async () => {
  const ctx = await newContext(DESK); const p = await ctx.newPage(); const frame = await openJournal(p); await allTipsSeen(frame);
  const bar = await frame.evaluate(() => { const r = document.querySelector('.panf-scroll').getBoundingClientRect();
    return { w: r.width, h: r.height, arrows: ['.pan-prev', '.pan-next', '.pan-add', '.pan-lbl'].filter((s) => document.querySelector('.panf ' + s).getClientRects().length) }; });
  assert.ok(bar.w >= 44 && bar.h >= 44, `a 44 px target (${bar.w}x${bar.h})`);
  assert.deepEqual(bar.arrows, [], 'no ‹ n/m › or ＋ on the toolbar any more');
  let v = await view(frame);
  assert.deepEqual([v.on, v.cb, v.pressed], [false, false, 'false'], 'flip view by default');
  assert.match(v.label, /^切换到上下滚动/, '中文 first (zh-CN locale: PALang shows the 中文 side), names what a tap does');
  assert.deepEqual(await frame.evaluate(() => [PANoteFloat.TXT.toScroll, PANoteFloat.TXT.toFlip]), ['切换到上下滚动 · Switch to scrolling', '切换到翻页 · Switch to flipping'], 'bilingual at the source');
  const flipIcon = v.icon;

  await frame.locator('.panf-scroll').click();
  await frame.waitForFunction(() => document.querySelector('.pan').classList.contains('pans-col') || document.querySelector('.pan').classList.contains('pans-on'));
  v = await view(frame);
  assert.deepEqual([v.on, v.cb, v.pressed], [true, true, 'true'], 'the switch turned the scroll view on, through the same checkbox');
  assert.match(v.label, /^切换到翻页/); assert.notEqual(v.icon, flipIcon, 'the icon shows the current view');
  await waitFor(async () => (await p.evaluate(() => localStorage.getItem('pa_notescroll'))) === '1', 'the shell stored the same device pref as ⚙');

  await showTopBar(frame); await frame.locator('.pag-gear').click();
  const row = frame.locator('.pag-dev-noteScroll');
  assert.equal(await row.isChecked(), true, 'the ⚙ row follows the toolbar');
  await row.uncheck();
  await frame.waitForFunction(() => !document.querySelector('.pan').classList.contains('pans-on'));
  v = await view(frame); assert.deepEqual([v.on, v.pressed, v.icon === flipIcon], [false, 'false', true], 'and the toolbar follows ⚙');
  await waitFor(async () => (await p.evaluate(() => localStorage.getItem('pa_notescroll'))) === '0', 'stored off');
  await p.keyboard.press('Escape'); await frame.evaluate(() => { for (const d of document.querySelectorAll('dialog[open]')) d.close(); });

  // ⋯ rows: 加一页, then 上一页 / 下一页, each labelled with where you are.
  assert.equal(await counter(frame), '1 / 1');
  await pageCmd(frame, 'add'); await frame.waitForFunction(() => document.querySelector('.pan-lbl').textContent === '2 / 2', null, { timeout: 10000 });
  await frame.waitForTimeout(500);
  await frame.locator('.panf-more').click();
  assert.match(await frame.locator('.panf-menu [data-panf=prev]').textContent(), /^上一页.*2 \/ 2$/);
  assert.match(await frame.locator('.panf-menu [data-panf=next]').textContent(), /^下一页.*2 \/ 2$/);
  await frame.locator('.panf-menu [data-panf=prev]').click();
  await frame.waitForFunction(() => document.querySelector('.pan-lbl').textContent === '1 / 2', null, { timeout: 10000 });
  await frame.waitForTimeout(500);
  await pageCmd(frame, 'next');
  await frame.waitForFunction(() => document.querySelector('.pan-lbl').textContent === '2 / 2', null, { timeout: 10000 });
  await ctx.close();
});

test('phone 390: one row, no sideways scroll; the switch is a ⋯ row and works', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext(PHONE); const p = await ctx.newPage(); const frame = await openJournal(p); await allTipsSeen(frame);
  const fit = await frame.evaluate(() => { const b = document.querySelector('.panf').getBoundingClientRect();
    return { right: b.right, h: b.height, sw: document.documentElement.scrollWidth, shown: !!document.querySelector('.panf-scroll').getClientRects().length }; });
  assert.ok(fit.right <= 390 && fit.sw <= 390 && fit.h < 60, `one row inside 390 px (${JSON.stringify(fit)})`);
  assert.equal(fit.shown, false, 'no room for a ninth button: the switch waits in ⋯');
  await frame.locator('.panf-more').click();
  const r = frame.locator('.panf-menu [data-panf=scroll]');
  assert.match(await r.textContent(), /^切换到上下滚动/);
  await r.click();
  await frame.waitForFunction(() => document.querySelector('.pan').classList.contains('pans-on') && document.querySelector('.pans-cb').checked);
  await ctx.close();
});

test('the one-time tip: 中文 first, beside the switch, gone for good after one tap', { skip, timeout: 120000 }, async () => {
  let ctx = await newContext(DESK); let p = await ctx.newPage(); let frame = await openJournal(p);
  await frame.evaluate((id) => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id).filter((x) => x !== id) }), ID);
  await ctx.close(); ctx = await newContext(DESK); p = await ctx.newPage(); frame = await openJournal(p);
  await frame.waitForFunction((id) => window.PATips.current() === id, ID, { timeout: 8000 });
  const tip = await frame.evaluate(() => { const t = document.querySelector('.pat-tip').getBoundingClientRect(), b = document.querySelector('.panf-scroll').getBoundingClientRect();
    return { text: document.querySelector('.pat-tip').textContent, gap: Math.max(t.top - b.bottom, b.top - t.bottom, t.left - b.right, b.left - t.right), in: t.left >= 0 && t.right <= innerWidth && t.top >= 0 && t.bottom <= innerHeight }; });
  assert.match(tip.text, /^新功能：这个按钮在翻页和上下滚动之间切换/, '中文 first');
  assert.match(await frame.evaluate(() => PANoteFloat.TXT.scrollTip), /^新功能：[^·]+ · New: /, 'bilingual at the source');
  assert.ok(tip.gap <= 16 && tip.in, `beside the switch, on screen (${JSON.stringify(tip)})`);
  await frame.locator('.pat-x').click();
  // seen() is null while a prefs push from the shell is being re-read (web/tips.inline.html): not decided yet, ask again (CI run 48729161841).
  await waitFor(async () => ((await frame.evaluate(() => PATips.seen())) || []).includes(ID), 'stored as seen');
  await frame.evaluate(() => PATips.whenIdle()); await frame.waitForTimeout(1500);   // the account write reaches the shell
  await ctx.close(); ctx = await newContext(DESK); p = await ctx.newPage(); frame = await openJournal(p);
  await frame.waitForTimeout(2500);
  assert.notEqual(await frame.evaluate(() => PATips.current()), ID, 'not shown again');
  await ctx.close();
});
