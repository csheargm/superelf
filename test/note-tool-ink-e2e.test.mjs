// Draw tools keep their own colour and size · 每个工具有自己的颜色和粗细 (owner iPad 2026-12-08)
// The Pen button gets you back from the highlighter; the lit button says which of pen / highlighter / eraser is on;
// the colour dot shows the active tool's colour (a ring sized to the eraser when the eraser is on) and opens a popover
// that follows the tool: pen = colour + size, highlighter = its own colour + size, eraser = size only.
// Real shell + Journal on a throwaway root (helpers-note-link). [webkit-ci] runs it in WebKit too.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal } from './helpers-note-link.mjs';

before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);

const state = (f) => f.evaluate(() => { const pop = document.querySelector('.pan-inkpop'), dot = document.querySelector('.panf .pan-inkdot'), rng = pop.querySelector('.pan-sizerange');
  const vis = (s) => !!pop.querySelector(s).getClientRects().length;
  return { on: [...document.querySelectorAll('.panf .pan-tool.on')].map((b) => b.dataset.tool), popTool: pop.dataset.tool, colours: vis('.pan-swgrid'), size: vis('.pan-sizerange'),
    value: +rng.value, dotBg: getComputedStyle(dot).backgroundColor, ring: dot.classList.contains('pan-dot-erase'), dotW: dot.getBoundingClientRect().width }; });
const pick = async (f, t) => { await f.locator(`.panf .pan-tool[data-tool=${t}]`).click(); await f.page().waitForTimeout(150); };
const openPop = async (f) => { await f.locator('.panf .pan-inkbtn').click(); await f.waitForFunction(() => document.querySelector('.pan-inkpop').classList.contains('on')); };
const setRange = (f, v) => f.evaluate((x) => { const r = document.querySelector('.pan-inkpop .pan-sizerange'); r.value = x; r.dispatchEvent(new Event('input', { bubbles: true })); }, v);
const closePop = (f) => f.page().keyboard.press('Escape');

test('pen / highlighter / eraser: lit button, dot and popover follow the tool; each keeps its own size and colour', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext(); const p = await ctx.newPage(); const frame = await openJournal(p);
  await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));
  await pick(frame, 'pen'); await openPop(frame);
  let s = await state(frame);
  assert.deepEqual(s.on, ['pen']); assert.equal(s.popTool, 'pen'); assert.ok(s.colours && s.size, 'pen: colour + size');
  await frame.locator('.pan-inkpop .pan-sw[data-color="#1e40af"]').click(); await openPop(frame); await setRange(frame, 6); await closePop(frame);
  assert.equal((await state(frame)).dotBg, 'rgb(30, 64, 175)', 'the dot shows the pen colour');

  await pick(frame, 'highlighter'); await openPop(frame); s = await state(frame);
  assert.deepEqual(s.on, ['highlighter'], 'the highlighter is lit'); assert.ok(s.colours && s.size, 'highlighter: colour + size');
  assert.equal(s.value, 22, 'its own size (the old fixed width), not the pen\'s 6');
  assert.equal(s.dotBg, 'rgb(250, 204, 21)', 'its own colour (yellow), not the pen\'s blue');
  await frame.locator('.pan-inkpop .pan-sw[data-color="#22c55e"]').click(); await openPop(frame); await setRange(frame, 30); await closePop(frame);

  await pick(frame, 'erase'); await openPop(frame); s = await state(frame);
  assert.deepEqual(s.on, ['erase']); assert.ok(!s.colours && s.size, 'eraser: size only, no colour');
  assert.equal(s.value, 18, 'the eraser\'s own size'); assert.ok(s.ring, 'the dot is a ring');
  const small = s.dotW; await setRange(frame, 60); s = await state(frame);
  assert.ok(s.dotW > small, `the ring grows with the eraser size (${small} → ${s.dotW})`);
  assert.deepEqual(s.on, ['erase'], 'a size change keeps the eraser'); await closePop(frame);

  await pick(frame, 'pen'); await openPop(frame); s = await state(frame);   // the Pen button gets you back
  assert.deepEqual(s.on, ['pen']); assert.equal(s.value, 6, 'the pen remembered 6'); assert.equal(s.dotBg, 'rgb(30, 64, 175)'); assert.ok(!s.ring);
  await closePop(frame); await pick(frame, 'highlighter'); await openPop(frame); s = await state(frame);
  assert.equal(s.value, 30, 'the highlighter remembered 30'); assert.equal(s.dotBg, 'rgb(34, 197, 94)', 'and its green');
  await closePop(frame); await pick(frame, 'erase'); await openPop(frame);
  assert.equal((await state(frame)).value, 60, 'the eraser remembered 60');

  // A stroke drawn with the highlighter is saved in ITS colour and width.
  await closePop(frame); await pick(frame, 'highlighter');
  const box = await frame.evaluate(() => { const r = document.querySelector('.pan-ink').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 3 }; });
  const fr = await p.locator('#fr').boundingBox();
  await p.mouse.move(fr.x + box.x, fr.y + box.y); await p.mouse.down(); await p.mouse.move(fr.x + box.x + 120, fr.y + box.y, { steps: 6 }); await p.mouse.up();
  await p.waitForTimeout(300);
  const px = await frame.evaluate(() => { const c = document.querySelector('.pan-ink'), r = c.getBoundingClientRect(), k = c.width / r.width;
    const d = c.getContext('2d').getImageData(Math.round((r.width / 2 + 60) * k), Math.round((r.height / 3) * k), 1, 1).data; return [...d]; });
  assert.ok(px[3] > 0 && px[1] > px[0] && px[1] > px[2], `the highlighter stroke is drawn in ITS green (${px})`);
  await ctx.close();
});
