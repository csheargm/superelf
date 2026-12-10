// 旋转手机后不再"卡住" · Rotating the iPhone no longer leaves the Journal stuck (owner report v5.58.5: "freezes after
// rotating back and forth, must kill the app"). Seen in the iPhone 18 Pro Simulator (pa-live-shots/rotfreeze-*):
//  1. keyboard up + rotation: the Journal's keyboard lift piled up (stage scrolled ~623 px); typed text went off screen;
//  2. Home Screen app landscape: the keyboard covered 146 px of a 402 px viewport, under the shell's fixed 150 px gate,
//     so the shell said "no keyboard" (inset 0) and the floating toolbar sat on the text;
//  3. phone portrait: the Journal's title bar (with ← Home) is an overlay hidden at open, and the top handle was not
//     shown, so a Home Screen app (no browser Back) had no visible way out.
// A desktop engine has no software keyboard: the tests play the shell's {pa:'kb'} message (1) or stand in a
// visualViewport for the shell (2), as note-keyboard-lift-e2e does. iOS's own events are checked in the Simulator.
// PA_E2E_ENGINE=webkit runs it in Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, textMode, layoutSettled } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';

before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);

const PORTRAIT = { width: 402, height: 874 }, LANDSCAPE = { width: 874, height: 402 };   // iPhone 18 Pro, CSS px
const KB_PORTRAIT = 336, KB_LANDSCAPE = 200;   // software keyboard over the frame, read from the Simulator log (rounded)
const PHONE = { isMobile: true, hasTouch: true };
const kb = (p, inset) => p.evaluate((n) => document.querySelector('#fr').contentWindow.postMessage({ pa: 'kb', inset: n, cover: n }, '*'), inset);
const settle = (f) => f.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 80)))));
const where = (f) => f.evaluate(() => {
  const rg = getSelection().getRangeAt(0), r = rg.getClientRects()[0] || rg.getBoundingClientRect();
  return { top: Math.round(r.top), bottom: Math.round(r.bottom), scroll: document.querySelector('.pan-stage').scrollTop, ih: innerHeight };
});

test('rotation with the keyboard up leaves no stale scroll, and the caret stays on screen', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: PORTRAIT, ...PHONE }); const p = await ctx.newPage();
  const f = await openJournal(p, { touch: true }); await textMode(f);
  const base = await f.evaluate(() => {
    const tl = document.querySelector('.pan-textlayer');
    tl.innerHTML = Array.from({ length: 40 }, (_, i) => `<div>Line ${i + 1} of a full page</div>`).join('');
    const lines = [...tl.children].filter((d) => d.getBoundingClientRect().bottom < innerHeight - 20);
    const t = lines[lines.length - 1].firstChild, rg = document.createRange();
    rg.setStart(t, 3); rg.collapse(true); tl.focus(); const s = getSelection(); s.removeAllRanges(); s.addRange(rg);
    return document.querySelector('.pan-stage').scrollTop;
  });
  for (let i = 0; i < 3; i++) {
    await p.setViewportSize(PORTRAIT); await settle(f); await kb(p, KB_PORTRAIT); await settle(f);
    const up = await where(f);
    assert.ok(up.top >= 0 && up.bottom <= up.ih - KB_PORTRAIT, `portrait, keyboard up: caret visible (${JSON.stringify(up)})`);
    await p.setViewportSize(LANDSCAPE); await settle(f); await kb(p, KB_LANDSCAPE); await settle(f);
    const land = await where(f);
    assert.ok(land.top >= 0, `landscape, keyboard up: the caret is not scrolled off the top (${JSON.stringify(land)})`);
  }
  await p.setViewportSize(PORTRAIT); await settle(f); await kb(p, KB_PORTRAIT); await settle(f);
  await kb(p, 0);
  const back = await waitFor(async () => { const w = await where(f); return w.scroll === base ? w : null; },
    `keyboard closed after rotations: the page is back at ${base}`);
  assert.ok(back.top >= 0 && back.bottom <= back.ih, `the caret line is on screen (${JSON.stringify(back)})`);
  await ctx.close();
});

test('Home Screen app landscape (402 px tall, keyboard 146 px): the shell counts the keyboard as open', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: LANDSCAPE, ...PHONE });
  // The shell's visualViewport, stood in (top window only): height is set by the test, events are fired by it.
  await ctx.addInitScript(() => { if (window !== window.top) return;
    const vv = new EventTarget(); Object.assign(vv, { width: innerWidth, height: innerHeight, offsetTop: 0, offsetLeft: 0, pageTop: 0, scale: 1 });
    Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => vv }); window.__vv = vv; });
  const p = await ctx.newPage();
  const f = await openJournal(p, { touch: true });
  const set = (h) => p.evaluate((x) => { window.__vv.height = x; window.__vv.dispatchEvent(new Event('resize')); }, h);
  await set(402 - 146);
  await waitFor(async () => (await f.evaluate(() => PAKeyboard.inset())) > 0, 'the frame hears a keyboard inset > 0');
  await set(402);
  await waitFor(async () => (await f.evaluate(() => PAKeyboard.inset())) === 0, 'keyboard closed: inset 0');
  await ctx.close();
});

test('phone portrait: a way out of the Journal is visible, and it leads Home', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: PORTRAIT, ...PHONE }); const p = await ctx.newPage();
  const f = await openJournal(p, { touch: true });
  await f.evaluate(() => PAAppBar.hold(false));
  // The title bar hidden, as the Journal opens and as ⋯ → 隐藏顶栏 leaves it (openJournal's hold may have shown it).
  if (await f.evaluate(() => document.querySelector('.pan').classList.contains('pan-topshow'))) {
    await f.locator('.panf-more').tap(); await f.locator('.panf-menu [data-panf=top]').tap();
    await f.waitForFunction(() => !document.querySelector('.pan').classList.contains('pan-topshow')); await layoutSettled(f);
  }
  const inView = (sel) => f.evaluate((s) => { const e = document.querySelector(s); if (!e) return false; const r = e.getBoundingClientRect();
    return getComputedStyle(e).display !== 'none' && r.width >= 40 && r.height >= 20 && r.top >= 0 && r.bottom <= innerHeight; }, sel);
  const way = await waitFor(async () => ((await inView('.paab-home')) ? '.paab-home' : (await inView('.paab-handle')) ? '.paab-handle' : null),
    '← Home or the top handle is on screen');
  if (way === '.paab-handle') { await f.locator('.paab-handle').tap(); await waitFor(() => inView('.paab-home'), 'the handle brings ← Home'); }
  await f.locator('.paab-home').tap();
  await waitFor(async () => p.evaluate(() => getComputedStyle(document.querySelector('#frame')).display === 'none'), 'Home: the app frame is closed');
  await ctx.close();
});
