// 翻页途中打字不丢失、不写错页 · Typing while a Text-mode swipe is held must not land on the page being dragged in,
// nor be lost silently into it (GPT review of v5.52, High). A swipe swaps the INCOMING page into the text layer at
// once; a hardware-keyboard key pressed while the finger holds the page used to go into that page and be saved
// there by the 200 ms debounce, then the snap-back put the original page back. Now no edit lands during a flip.
// Throwaway root (helpers-note-link), never the live node. PA_E2E_ENGINE=webkit runs it in iPad Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, textMode } from './helpers-note-link.mjs';
import { readNoteJson } from '../lib/page-store.mjs';   // a note saved by pages reads as written (ADR 0056)

const now = Date.now();
const page = (id, txt) => ({ id, strokes: [], images: [], pageHtml: `<div>${txt}</div>` });
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'entry-two.json'), JSON.stringify({ pages: [page('p1', 'PAGE-ONE'), page('p2', 'PAGE-TWO')] }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [{ id: 'two', title: '', created: now - 1000, updated: now - 500, preview: '' }] }));
}
before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); seed(); });
after(teardown);

const saved = () => readNoteJson(path.join(notesDir(), 'entry-two.json')).pages.map((p) => p.pageHtml || '');

test('a key typed while a Text-mode swipe is held lands on neither page; both pages keep their text', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 834, height: 1078 }, hasTouch: true }); const p = await ctx.newPage();
  const frame = await openJournal(p);
  await frame.waitForFunction(() => document.querySelector('.pan-textlayer').textContent.includes('PAGE-ONE'), null, { timeout: 10000 });
  await textMode(frame);
  // The caret at the end of page 1's text, as after a tap.
  await frame.evaluate(() => { const tl = document.querySelector('.pan-textlayer'), d = tl.querySelector('div'), rg = document.createRange();
    rg.selectNodeContents(d); rg.collapse(false); tl.focus(); const s = getSelection(); s.removeAllRanges(); s.addRange(rg); });
  // Hold a short leftward drag (toward page 2) on the page, not released.
  const started = await frame.evaluate(() => {
    const tl = document.querySelector('.pan-textlayer'), r = tl.getBoundingClientRect(), y = r.top + r.height / 2, x0 = r.left + r.width * 0.8;
    const ev = (t, x) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 61, isPrimary: true, clientX: x, clientY: y });
    window.__drag = { tl, ev, x: x0 - r.width * 0.15 };
    tl.dispatchEvent(ev('pointerdown', x0));
    for (const k of [0.25, 0.5, 0.75, 1]) tl.dispatchEvent(ev('pointermove', x0 - r.width * 0.15 * k));
    return getComputedStyle(document.querySelector('.pan-flip')).display !== 'none';
  });
  assert.ok(started, 'CONTROL (R14): the drag really started a flip, so the incoming page is in the layer');
  await p.keyboard.type('Z');
  await frame.evaluate(() => { const dt = new DataTransfer(); dt.setData('text/plain', 'PASTED');   // a paste mid-swipe too
    document.querySelector('.pan-textlayer').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); });
  await p.waitForTimeout(600);                                  // proof of ABSENCE: longer than the 200 ms text debounce, so a leaked edit would have saved
  await frame.evaluate(() => { const d = window.__drag; d.tl.dispatchEvent(d.ev('pointerup', d.x)); });   // short drag: snaps back
  // The snap-back slide has settled (the outgoing layer is hidden again), however slow the machine; not a fixed 800 ms,
  // which a loaded CI WebKit outran (9ae45be8). A timeout falls through to the asserts below (R14).
  await frame.waitForFunction(() => getComputedStyle(document.querySelector('.pan-flip')).display === 'none', null, { timeout: 10000 })
    .catch(() => { /* reported by the asserts that follow */ });
  const [one, two] = saved();
  assert.ok(!two.includes('Z') && !two.includes('PASTED'), `neither the key nor the paste landed on the page being dragged in (${two})`);
  assert.ok(!one.includes('PASTED'), 'nor on the original page');
  assert.ok(one.includes('PAGE-ONE') && two.includes('PAGE-TWO'), 'both pages keep their own text');
  const shown = await frame.evaluate(() => document.querySelector('.pan-textlayer').textContent);
  assert.ok(shown.includes('PAGE-ONE') && !shown.includes('PAGE-TWO'), 'after the snap-back the original page is shown');
  await ctx.close();
});
