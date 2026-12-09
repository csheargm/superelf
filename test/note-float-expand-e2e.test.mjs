// 圆点展开没有动画 · The panel opens from the dot at full size in ONE frame, no motion (owner 2026-12-08).
// Before: three different frames (wrapped to two rows at the dot's spot, then moved left, then down).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal } from './helpers-note-link.mjs';
before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);
test('[webkit-ci] iPad width: dot -> panel is one frame, and nothing in it transitions', { skip, timeout: 60000 }, async () => {
  const ctx = await newContext({ viewport: { width: 834, height: 1078 } }); const p = await ctx.newPage();
  const f = await openJournal(p);
  await f.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));
  await f.locator('.panf-grip').click(); await p.waitForTimeout(400);
  const out = await f.evaluate(() => new Promise((res) => { const el = document.querySelector('.panf'), log = [];
    const tr = [el, ...el.querySelectorAll("*")].filter((e) => getComputedStyle(e).transitionDuration.split(",").some((d) => parseFloat(d) > 0) || getComputedStyle(e).animationName !== "none").map((e) => e.className.baseVal ?? e.className);
    document.querySelector('.panf-grip').click();
    let n = 0; const tick = () => { const r = el.getBoundingClientRect(); log.push([Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)].join(',')); if (++n < 30) requestAnimationFrame(tick); else res({ tr, log }); }; tick(); }));
  assert.deepEqual(out.tr, [], 'no transition or animation on the panel or its children while it opens');
  assert.deepEqual([...new Set(out.log)], [out.log[out.log.length - 1]], `every frame is the final size and place (${out.log.slice(0, 4).join(' | ')})`);
  await ctx.close();
});
