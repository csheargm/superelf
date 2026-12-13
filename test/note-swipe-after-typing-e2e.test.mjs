// 打字后翻页失灵 · Owner iPad, live v5.53.0 (2026-12-08): after reading a few notes and typing, finger swipes stopped
// turning pages until the Journal was reopened. Two swipe guards could stay set for good: `composing` (an IME word
// open) cleared ONLY by compositionend, which iOS does not always send (blur, leaving Text mode, a note switch
// mid-word), and the finger count `touchesDown`, cleared only by a pointerup/cancel that a native text gesture can
// swallow. These tests type (an IME word left open, a finger that never lifts), switch notes, and then swipe.
// Throwaway root (helpers-note-link), never the live node. PA_E2E_ENGINE=webkit runs it in iPad Safari's engine.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, textMode } from './helpers-note-link.mjs';

const now = Date.now();
const page = (id, txt) => ({ id, strokes: [], images: [], pageHtml: `<div>${txt}</div>` });
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'entry-aa.json'), JSON.stringify({ pages: [page('a1', 'AA-ONE'), page('a2', 'AA-TWO')] }));
  fs.writeFileSync(path.join(d, 'entry-bb.json'), JSON.stringify({ pages: [page('b1', 'BB-ONE'), page('b2', 'BB-TWO')] }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [
    { id: 'aa', title: '', created: now - 5000, updated: now - 4000, preview: '' },
    { id: 'bb', title: '', created: now - 3000, updated: now - 500, preview: '' }] }));
}
before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); seed(); });
after(teardown);

const shows = (f, x) => f.waitForFunction((t) => document.querySelector('.pan-textlayer').textContent.includes(t), x, { timeout: 10000 });
// A full leftward finger swipe on the ink (to the next page), released.
const swipeNext = (f) => f.evaluate(() => {
  const c = document.querySelector('.pan-ink'), r = c.getBoundingClientRect(), y = r.top + r.height / 2, x0 = r.left + r.width * 0.85;
  const ev = (t, x) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 71, isPrimary: true, clientX: x, clientY: y });
  c.dispatchEvent(ev('pointerdown', x0));
  for (const k of [0.15, 0.3, 0.45, 0.6]) c.dispatchEvent(ev('pointermove', x0 - r.width * k));
  c.dispatchEvent(ev('pointerup', x0 - r.width * 0.6));
});

async function typeSwitchSwipe({ ime, strayTouch }) {
  const ctx = await newContext({ viewport: { width: 834, height: 1078 }, hasTouch: true }); const p = await ctx.newPage();
  const frame = await openJournal(p);
  await shows(frame, 'BB-ONE');                                   // the Journal opens the last edited note
  await textMode(frame);
  await frame.evaluate(({ ime, strayTouch }) => { const tl = document.querySelector('.pan-textlayer'), d = tl.querySelector('div'), rg = document.createRange();
    rg.selectNodeContents(d); rg.collapse(false); tl.focus(); const s = getSelection(); s.removeAllRanges(); s.addRange(rg);
    if (ime) { tl.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));      // a pinyin word opens…
      tl.dispatchEvent(new CompositionEvent('compositionupdate', { bubbles: true, data: 'ni' })); }
    // …a touch on the page whose pointerup a native text gesture swallowed
    if (strayTouch) document.querySelector('.pan').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', pointerId: 99, clientX: 300, clientY: 300 }));
  }, { ime, strayTouch });
  await p.keyboard.type('typed');
  // Switch notes from the list (the app's own open), mid-word: iOS sends no compositionend here.
  await frame.evaluate(() => openEntry('aa'));
  await shows(frame, 'AA-ONE');
  // The Journal opens a note in Draw: the text layer must not stay editable under the pen. It did (CI run
  // 49165956285, webkit 3/3): the open's "Opening…" lock lifted while the tool was still Text and re-entered Text
  // mode, then the open chose the pen without leaving it, so the layer kept focus and the IME guard stayed set.
  assert.deepEqual(await frame.evaluate(() => ({ editable: document.querySelector('.pan-textlayer').isContentEditable,
    pen: document.querySelector('.pan-tool[data-tool=pen]').classList.contains('on') })), { editable: false, pen: true }, 'the new note opened in Draw, its text layer not editable');
  await frame.evaluate(() => document.querySelector('.pan-tool[data-tool=pen]').click());   // back to the pen, keyboard down
  await p.waitForTimeout(300);
  await swipeNext(frame);
  await shows(frame, 'AA-TWO');                                   // the swipe turned the page
  await ctx.close();
}
test('[webkit-ci] an IME word left open (no compositionend), then a note switch: swipes still turn pages', { skip, timeout: 120000 }, () => typeSwitchSwipe({ ime: true, strayTouch: false }));
test('[webkit-ci] a touch whose lift was never seen, then a note switch: swipes still turn pages', { skip, timeout: 120000 }, () => typeSwitchSwipe({ ime: false, strayTouch: true }));
test('[webkit-ci] CONTROL: typing and a note switch with no stuck state: the swipe turns the page', { skip, timeout: 120000 }, () => typeSwitchSwipe({ ime: false, strayTouch: false }));

// WebKit (iPad Safari's engine) blurs a focused layer made non-editable only LATER (measured, Playwright WebKit 1.58:
// still document.activeElement after a frame; Chromium blurs at once), so its focusout cannot be what closes the
// word. Draw pressed mid-word and a swipe in the SAME task meet that window every time.
test('[webkit-ci] an IME word open, Draw pressed and a swipe in the same frame: the page turns', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 834, height: 1078 }, hasTouch: true }); const p = await ctx.newPage();
  const frame = await openJournal(p);
  await shows(frame, 'BB-ONE');
  await textMode(frame);
  await frame.evaluate(() => { const tl = document.querySelector('.pan-textlayer'); tl.focus();
    tl.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' })); });
  const kept = await frame.evaluate(() => { const tl = document.querySelector('.pan-textlayer');
    document.querySelector('.pan-mtext').click();                 // Text → Draw (the mode toggle's own tab)
    const k = document.activeElement === tl && !tl.isContentEditable;
    const c = document.querySelector('.pan-ink'), r = c.getBoundingClientRect(), y = r.top + r.height / 2, x0 = r.left + r.width * 0.85;
    const ev = (t, x) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 72, isPrimary: true, clientX: x, clientY: y });
    c.dispatchEvent(ev('pointerdown', x0)); for (const f of [0.15, 0.3, 0.45, 0.6]) c.dispatchEvent(ev('pointermove', x0 - r.width * f));
    c.dispatchEvent(ev('pointerup', x0 - r.width * 0.6)); return k; });
  if (process.env.PA_E2E_ENGINE === 'webkit') assert.equal(kept, true, 'WebKit still had focus on the non-editable layer at the swipe: the case was built');
  await shows(frame, 'BB-TWO');
  await ctx.close();
});
