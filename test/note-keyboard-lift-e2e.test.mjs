// 键盘不再盖住光标 · The keyboard no longer covers the line being typed (Journal, Text mode), in a REAL browser.
// Cause, watched in the iOS 27.2 Simulator (iPad Pro 11", 2026-12-08): keyboard up, only the SHELL's visualViewport
// shrinks (1078 -> 738); the app frame's own stays full height and the shell cannot scroll, so iOS leaves a low
// caret under the keyboard. The shell now posts {pa:'kb',inset}; PANote scrolls its stage so the caret line clears
// the keyboard and the floating toolbar riding on it, and scrolls back when the keyboard goes.
// A desktop browser has no software keyboard, so this test plays the shell's message (the same postMessage the
// shell sends, from the shell window). What only the Simulator proves: that iOS sends the viewport events at all,
// and the real keyboard height (docs: memory note "iOS keyboard covers iframe input", screenshots in the PR).
// PA_E2E_ENGINE=webkit runs it in iPad Safari's engine. [webkit-ci]
import { test, before, after, beforeEach } from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, textMode, notesDir } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';

before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);
// Each test starts from an empty Journal. They shared one note: the last test's typing, still being saved when its
// browser closed, could reach the server after the next test opened that note and replace the page under its caret
// (2 of 8 runs failed with the page never lifted when the file ran whole; never alone, 2026-12-12).
beforeEach(() => { if (!skip) fs.rmSync(notesDir(), { recursive: true, force: true }); });

const KB = 340;   // the iPad Pro 11" software keyboard over the frame, measured in the Simulator
const kb = (p, inset) => p.evaluate((n) => document.querySelector('#fr').contentWindow.postMessage({ pa: 'kb', inset: n }, '*'), inset);
// The caret, put on the lowest line of a full page that still shows above the frame's bottom edge. caretLowIn waits
// until that line is really in the keyboard's band: right after the page opens its layout can still be settling, and a
// caret placed then sat above the band, so nothing needed a lift and the CONTROL read 0 (2 of 8 runs, 2026-12-12; the
// app's own log showed one kb message and no stage scroll: the page was never asked to move).
const caretLowIn = async (f, band) => { let low = 0;
  await waitFor(async () => { low = await caretLow(f); return low > (await f.evaluate(() => innerHeight)) - band; }, `a caret line inside the lowest ${band} px`, { timeoutMs: 10000 });
  return low; };
const caretLow = (f) => f.evaluate(() => {
  const tl = document.querySelector('.pan-textlayer');
  tl.innerHTML = Array.from({ length: 40 }, (_, i) => `<div>Line ${i + 1} of a full page</div>`).join('');
  const lines = [...tl.children].filter((d) => d.getBoundingClientRect().bottom < innerHeight - 20);
  const t = lines[lines.length - 1].firstChild, rg = document.createRange();
  rg.setStart(t, 3); rg.collapse(true); tl.focus(); const s = getSelection(); s.removeAllRanges(); s.addRange(rg);
  return Math.round(rg.getClientRects()[0].bottom);
});
const where = (f) => f.evaluate(() => {
  const rg = getSelection().getRangeAt(0), r = rg.getClientRects()[0] || rg.getBoundingClientRect(), bar = document.querySelector('.panf'), b = bar && bar.getBoundingClientRect();
  return { caret: Math.round(r.bottom), bar: b ? Math.round(b.top) : null, barBottom: b ? Math.round(b.bottom) : null,
    scroll: document.querySelector('.pan-stage').scrollTop, ih: innerHeight };
});

test('iPad portrait: a low caret is lifted above the keyboard and the toolbar, and put back after', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 834, height: 1078 } }); const p = await ctx.newPage();
  const frame = await openJournal(p); await textMode(frame);
  const low = await caretLowIn(frame, KB);
  const ih = await frame.evaluate(() => innerHeight);
  // CONTROL (R14): the case is real — without the lift this caret line would sit under the keyboard.
  assert.ok(low > ih - KB, `the caret starts where the keyboard will cover it (${low} > ${ih - KB})`);
  const base = (await where(frame)).scroll;
  await kb(p, KB);
  const up = await waitFor(async () => { const w = await where(frame); return w.caret <= w.ih - KB && w.scroll > base ? w : null; },
    'the caret line is lifted above the keyboard');
  assert.ok(up.barBottom === null || up.barBottom <= up.ih - KB, `the toolbar sits above the keyboard (${JSON.stringify(up)})`);
  assert.ok(up.bar === null || up.caret <= up.bar, `the caret line clears the toolbar (${JSON.stringify(up)})`);
  await kb(p, 0);
  await waitFor(async () => (await where(frame)).scroll === base, 'the page goes back where it was when the keyboard closes');
  await ctx.close();
});

test('a page that scrolls only a little: closing the keyboard returns to the same scroll, not past it', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 834, height: 1078 } }); const p = await ctx.newPage();
  const frame = await openJournal(p); await textMode(frame);
  // Text mode places its default caret on the next frame. Set our own range after that.
  await frame.waitForFunction(() => document.activeElement === document.querySelector('.pan-textlayer'));
  // Just enough text for the page to scroll a little; the user has scrolled to its end; the caret on the last line.
  const base = await frame.evaluate(() => {
    const tl = document.querySelector('.pan-textlayer'), st = document.querySelector('.pan-stage');
    let n = 0; tl.innerHTML = '';
    while (st.scrollHeight <= st.clientHeight + 60 && n < 200) { tl.insertAdjacentHTML('beforeend', `<div>Line ${++n}</div>`); }
    st.scrollTop = st.scrollHeight;
    const last = tl.lastElementChild.firstChild, rg = document.createRange(); rg.setStart(last, 2); rg.collapse(true);
    tl.focus(); const s = getSelection(); s.removeAllRanges(); s.addRange(rg);
    return st.scrollTop;
  });
  assert.ok(base > 0, `CONTROL (R14): the page is scrolled (${base}), so a clamp could show`);
  // CONTROL: the caret line is inside the keyboard's band, or nothing needs a lift (a layout still settling put it
  // above the band in 1 of 10 runs, 2026-12-12). The view is re-scrolled to the end until it is.
  let base2 = base;
  await waitFor(async () => { const r = await frame.evaluate((band) => { const st = document.querySelector('.pan-stage'); st.scrollTop = st.scrollHeight;
    const rg = getSelection().getRangeAt(0), b = (rg.getClientRects()[0] || rg.getBoundingClientRect()).bottom; return { ok: b > innerHeight - band, top: st.scrollTop }; }, KB);
    base2 = r.top; return r.ok; }, 'the caret line inside the keyboard band', { timeoutMs: 10000 });
  const base3 = base2;
  await kb(p, KB);
  await waitFor(async () => (await where(frame)).scroll > base3, 'lifted');
  await kb(p, 0);
  await waitFor(async () => (await where(frame)).scroll === base3, `back to exactly ${base3}`);
  await ctx.close();
});

// 打字时屏幕不跳 · Typing does not move the page (owner 2026-12-08: "the screen jumps while typing"). Calm zone, as in
// mac-remote-desktop viewer-typing.js: no scroll while the caret line is visible above the toolbar and keyboard.
const typeWatch = async (p, f, n) => { const seen = [];
  for (let i = 0; i < n; i++) { await p.keyboard.type('x'); await f.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    seen.push(await f.evaluate(() => document.querySelector('.pan-stage').scrollTop)); }
  return seen; };

test('[webkit-ci] keyboard up, typing 20 characters on a visible line: scrollTop never changes', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 834, height: 1078 } }); const p = await ctx.newPage();
  const frame = await openJournal(p); await textMode(frame);
  // The previous mode's left offset must not temporarily wrap Text tools before the placer centers them.
  const heights=await frame.locator('.panf').evaluate(bar=>{
    const left=bar.style.left, normal=bar.offsetHeight;
    bar.style.left='160px';
    const shifted=bar.offsetHeight;
    bar.style.left=left;
    return [normal,shifted];
  });
  assert.equal(heights[0],heights[1],'the keyboard lift measures the final toolbar height');
  await caretLowIn(frame, KB);
  await kb(p, KB);
  await waitFor(async () => { const w = await where(frame); return w.caret <= w.ih - KB ? w : null; }, 'the caret line is lifted first');
  await frame.evaluate(() => new Promise((r) => setTimeout(r, 300)));
  const start = (await where(frame)).scroll;
  // CI run 48726177358 failed here once (scroll 0) and 24 CI repeats did not: the state rides in the message, so the next
  // miss names its cause (caret left the page, the list docked, the note reloaded, the keyboard inset lost).
  const state = start > 0 ? '' : JSON.stringify(await frame.evaluate(() => { const sel = getSelection(), tl = document.querySelector('.pan-textlayer'), rg = sel.rangeCount ? sel.getRangeAt(0) : null;
    return { inLayer: !!(rg && tl.contains(rg.startContainer)), lines: tl.children.length, docked: !!document.querySelector('.pac-drawerhost.on'), inset: window.PAKeyboard && PAKeyboard.inset(),
      ih: innerHeight, iw: innerWidth, tip: window.PATips && PATips.current(), active: document.activeElement && document.activeElement.className, sy: scrollY, se: document.scrollingElement.scrollTop, pw: Math.round(document.querySelector(".pan-pageInner").getBoundingClientRect().width), caret: Math.round(rg.getClientRects()[0]?.bottom || 0) }; }));
  assert.ok(start > 0, `CONTROL (R14): the page is lifted (${start}), the case where a spacer reset could clamp it ${state}`);
  const seen = await typeWatch(p, frame, 20);
  assert.deepEqual([...new Set(seen)], [start], `no jump while typing (${seen.join(',')})`);
  const w = await where(frame); assert.ok(w.caret <= w.ih - KB, 'and the caret is still visible');
  await ctx.close();
});

// 收起的键盘小条不压住工具栏 · The minimized keyboard's small bar (inset 0, cover 68: measured in the Simulator) must not
// sit on the floating toolbar, or its grip cannot be reached (nightly review 2026-12-09).
test('[webkit-ci] minimized keyboard bar: a toolbar parked at the bottom moves above the covered band', { skip, timeout: 120000 }, async () => {
  const BAR = 68;
  const ctx = await newContext({ viewport: { width: 834, height: 1078 } }); const p = await ctx.newPage();
  const frame = await openJournal(p);
  const toFrame = (m) => p.evaluate((d) => document.querySelector('#fr').contentWindow.postMessage(d, '*'), m);
  const bar = () => frame.evaluate(() => { const b = document.querySelector('.panf'); return b && b.offsetParent ? { bottom: Math.round(b.getBoundingClientRect().bottom), ih: innerHeight } : null; });
  await toFrame({ pa: 'prefs', floatBar: '500,1000,0' });   // parked at the very bottom of its room
  const low = await waitFor(async () => { const b = await bar(); return b && b.bottom > b.ih - BAR ? b : null; },
    'CONTROL (R14): the toolbar starts inside the band the small bar will cover');
  await toFrame({ pa: 'kb', inset: 0, cover: BAR });
  const up = await waitFor(async () => { const b = await bar(); return b && b.bottom <= b.ih - BAR ? b : null; }, 'the toolbar clears the small bar');
  assert.ok(up.bottom < low.bottom);
  await toFrame({ pa: 'kb', inset: 0, cover: 0 });
  await waitFor(async () => { const b = await bar(); return b && b.bottom === low.bottom; }, 'and returns when the small bar goes');
  await ctx.close();
});
