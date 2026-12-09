// 浮动工具栏的复审修复 · Fixes from the GPT review of v5.52 to the Journal's floating toolbar, in a REAL browser:
// a popover from a bar lifted onto the keyboard opens UP (not under the keyboard); a phone's ⋯ page rows keep their
// pad twin's disabled state; only the shell (the parent) can move or collapse the bar.
// Throwaway root (helpers-note-link), never the live node. PA_E2E_ENGINE=webkit runs it in iPad Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, textMode } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';

before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);
const noTips = (f) => f.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));

test('iPad landscape, keyboard up: the Aa style popover opens above the bar, inside the uncovered part', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 1180, height: 820 } }); const p = await ctx.newPage();
  const frame = await openJournal(p); await noTips(frame); await textMode(frame);
  const KB = 400;   // a landscape keyboard plus its bar: the lifted toolbar ends up in the frame's UPPER half
  await p.evaluate((n) => document.querySelector('#fr').contentWindow.postMessage({ pa: 'kb', inset: n }, '*'), KB);
  const bar = await waitFor(async () => { const r = await frame.evaluate(() => { const b = document.querySelector('.panf').getBoundingClientRect(); return { top: b.top, bottom: b.bottom, ih: innerHeight }; });
    return r.bottom <= r.ih - KB ? r : null; }, 'the bar rides on the keyboard');
  assert.ok(bar.top < bar.ih / 2, `CONTROL (R14): the bar is in the upper half (${bar.top} < ${bar.ih / 2}), where the old rule opened down`);
  await frame.locator('.panf .pan-fstyle').click();
  const pop = await frame.evaluate(() => { const r = document.querySelector('.pan-stylepop').getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; });
  assert.ok(pop.bottom <= bar.ih - KB + 1, `the popover stays above the keyboard (${JSON.stringify(pop)}, keyboard top ${bar.ih - KB})`);
  await ctx.close();
});

test('phone: on the first page the ⋯ "previous page" row is disabled like the pad\'s own button', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 390, height: 844 }, hasTouch: true }); const p = await ctx.newPage();
  const frame = await openJournal(p); await noTips(frame);
  assert.equal(await frame.evaluate(() => document.querySelector('.pan-prev').disabled), true, 'CONTROL (R14): the pad\'s previous-page button is disabled');
  await frame.locator('.panf-more').click();
  assert.equal(await frame.evaluate(() => { const b = document.querySelector('.panf-menu [data-panf=prev]'); return b ? b.disabled : 'missing'; }), true);
  await ctx.close();
});

test('a bar-spot message from anyone but the shell is ignored; the shell\'s own is obeyed', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 1280, height: 800 } }); const p = await ctx.newPage();
  const frame = await openJournal(p); await noTips(frame);
  const min = () => frame.evaluate(() => document.querySelector('.panf').classList.contains('panf-min'));
  assert.equal(await min(), false);
  await frame.evaluate(() => window.postMessage({ pa: 'prefs', floatBar: '500,500,1' }, '*'));   // from the frame itself, not the shell
  await p.waitForTimeout(300);
  assert.equal(await min(), false, 'a message not from the parent does not collapse the bar');
  await p.evaluate(() => document.querySelector('#fr').contentWindow.postMessage({ pa: 'prefs', floatBar: '500,500,1' }, '*'));
  await waitFor(min, 'CONTROL (R14): the same message from the shell collapses it');
  await ctx.close();
});
