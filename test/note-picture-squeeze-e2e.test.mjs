// Typed lines must never draw squeezed (owner iPad 2026-12-14, page 108/110: wrapped mixed Chinese+English lines showed
// as 1-character blobs at the left margin until the page went live). The page PICTURE (scroll view, the spread's facing
// page) fitted each wrapped line into the width of its FIRST character. Seeds stored typed pages exactly as the owner's
// were written (plain <div> lines, no special markup), opens them in paged portrait, the two-page spread and the scroll
// view, records every canvas fillText glyph by glyph, and checks the live text layer the same way.
// Invariant, per typed line: no two adjacent characters overlap by more than half a glyph, and the line is at least 60%
// as wide as the sum of its glyphs' natural advances. PA_E2E_ENGINE=webkit for Safari; SQ_SHOTS=<dir> saves screenshots.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, layoutSettled } from './helpers-note-link.mjs';

const MAX_OVERLAP = 0.5, MIN_WIDTH = 0.6;   // the task's invariant: a squeezed line measured 0.027 (1/37)
const LINES = ['<div>今天的反思</div>',
  '<div>今天早上我起得很早，然后去散步了大约四十分钟，感觉身体比昨天好很多，也想了很多事情</div>',
  '<div>另外呢，我觉得也需要take 一些时间来休息和反思，不要一直工作到很晚才睡觉，这样第二天才有精神</div>',
  '<div>让codex 去review一下今天写的代码，看看有没有什么bug需要修复的地方，然后再写测试</div>',
  '<div>我们生活要有purpose， 要有意志力，要positive。</div>'].join('');
const Y = new Date().getFullYear(), at = (m, d, h) => new Date(Y, m - 1, d, h).getTime();
const pg = (id) => ({ id, strokes: [], images: [], pageHtml: LINES });
const NOTES = [
  { id: 'd1', created: at(1, 1, 8), updated: at(1, 1, 9), pages: [pg('a1'), pg('a2')] },
  { id: 'd2', created: at(1, 2, 8), updated: at(1, 2, 9), pages: [pg('b1'), pg('b2'), pg('b3')] },
];
before(async () => {
  if (skip) return;
  await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '' })) }));
});
after(teardown);

// Every fillText, glyph by glyph, in device px: x of each glyph as drawn (through the transform, so a horizontal fit
// shows), its natural advance, and the baseline. Runs in the app frame before any page script.
const HOOK = () => {
  const P = CanvasRenderingContext2D.prototype, orig = P.fillText, ids = new WeakMap(); let n = 0; window.__calls = [];
  P.fillText = function (t, x, y, ...r) {
    try {
      const s = String(t), m = this.getTransform(), cv = this.canvas, k = Math.abs(m.d) || 1;
      if (!ids.has(cv)) ids.set(cv, ++n);
      // A glyph's x comes from the width of the whole prefix, so kerning and shaping match what fillText lays out.
      const g = []; let acc = '';
      for (const ch of s) { g.push({ ch, x: m.a * (x + this.measureText(acc).width) + m.c * y + m.e, adv: this.measureText(ch).width * k }); acc += ch; }
      window.__calls.push({ cv: ids.get(cv), y: m.b * x + m.d * y + m.f, g });
    } catch { /* recording only: never change what the page draws */ }
    return orig.call(this, t, x, y, ...r);
  };
};
// Lines of the pictures: consecutive calls on one canvas with one baseline (a redraw starts a new run of calls).
function pictureLines(calls) {
  const out = [];
  for (const c of calls) {
    const last = out[out.length - 1];
    if (last && last.cv === c.cv && Math.abs(last.y - c.y) < 3) last.g.push(...c.g);
    else out.push({ cv: c.cv, y: c.y, g: [...c.g] });
  }
  return out.map((l) => ({ text: l.g.map((x) => x.ch).join(''), g: l.g.filter((x) => /\S/.test(x.ch) && x.adv > 0) }));
}
// The live text layer, character by character: its rects are the browser's own layout.
const liveLines = (f) => f.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('.pan-textlayer')) {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), r = document.createRange();
    for (let n; (n = w.nextNode());) for (let i = 0; i < n.nodeValue.length; i++) {
      if (!/\S/.test(n.nodeValue[i])) continue;
      r.setStart(n, i); r.setEnd(n, i + 1);
      // WebKit gives a wrapped line's first character an empty box at the end of the line above first: take the box with width.
      const rc = [...r.getClientRects()].find((x) => x.width > 0); if (!rc) continue;
      const last = out[out.length - 1], gl = { ch: n.nodeValue[i], x: rc.left, adv: rc.width };
      if (last && Math.abs(rc.top - last.top) < rc.height / 2) { last.text += gl.ch; last.g.push(gl); }
      else out.push({ top: rc.top, text: gl.ch, g: [gl] });
    }
  }
  return out;
});
// The invariant on one line; returns a reason or ''. Glyphs are taken in x order (a line is drawn left to right).
function squeezed(line) {
  const g = [...line.g].sort((a, b) => a.x - b.x); if (g.length < 2) return '';
  for (let i = 1; i < g.length; i++) {
    const a = g[i - 1], b = g[i], over = (a.x + a.adv - b.x) / Math.min(a.adv, b.adv);
    if (over > MAX_OVERLAP) return `"${a.ch}${b.ch}" overlap ${over.toFixed(2)} in "${line.text.slice(0, 24)}"`;
  }
  const sum = g.reduce((s, x) => s + x.adv, 0), width = g[g.length - 1].x + g[g.length - 1].adv - g[0].x;
  return width < MIN_WIDTH * sum ? `width ${(width / sum).toFixed(3)} of the glyphs in "${line.text.slice(0, 24)}"` : '';
}
const CJK = /[一-鿿]{6}/;

const VIEWS = [
  { name: 'paged portrait', vp: { width: 820, height: 1180 }, scroll: false, picture: false },
  { name: 'two-page spread', vp: { width: 1180, height: 820 }, scroll: false, picture: true },
  { name: 'scroll view', vp: { width: 820, height: 1180 }, scroll: true, picture: true },
];
for (const v of VIEWS) {
  test(`typed lines are never drawn squeezed (${v.name}, cold open and reload)`, { skip, timeout: 180000 }, async () => {
    const ctx = await newContext({ viewport: v.vp, hasTouch: true, deviceScaleFactor: 2 });
    await ctx.addInitScript(HOOK);
    await ctx.addInitScript((s) => { try { localStorage.setItem('pa_notescroll', s ? '1' : '0'); } catch { /* the app's sandboxed frame */ } }, v.scroll);
    const page = await ctx.newPage();
    for (const pass of ['cold', 'reload']) {   // reload: the same page opened again, browser cache warm
      const frame = await openJournal(page, { touch: true });
      await frame.waitForFunction(() => [...document.querySelectorAll('.pan-textlayer')].some((e) => e.textContent.includes('今天早上')));
      await layoutSettled(frame);
      if (v.scroll) {   // bring the other day's pages, drawn as pictures, into view
        await frame.evaluate(() => { const st = document.querySelector('.pan-stage'); if (st) st.scrollTop -= 1600; });
      }
      await page.waitForTimeout(1500);   // pictures are drawn after layout and after a scroll settles (IDLE_MS 120 / DAY_IDLE_MS 400)
      if (process.env.SQ_SHOTS) await page.screenshot({ path: path.join(process.env.SQ_SHOTS, `${process.env.PA_E2E_ENGINE || 'chromium'}-${v.name.replace(/\W+/g, '-')}-${v.vp.width}x${v.vp.height}-${pass}.png`) });
      const calls = await frame.evaluate(() => { const c = window.__calls || []; window.__calls = []; return c; });
      const pic = pictureLines(calls), live = await liveLines(frame);
      assert.ok(live.some((l) => CJK.test(l.text)), `${pass}: the live layer shows the typed lines`);
      if (v.picture) assert.ok(pic.some((l) => CJK.test(l.text) && l.g.length >= 8), `${pass}: the typed page was drawn as a picture (${pic.length} lines)`);
      // Every seeded page holds the same text at the same width, so each picture line is one of the live lines: a
      // character carried onto the line above (WebKit's empty box at a line end) shows here.
      const liveTexts = new Set(live.map((l) => l.text));
      const moved = pic.filter((l) => CJK.test(l.text) && !liveTexts.has(l.text.replace(/\s/g, ''))).map((l) => l.text);
      assert.deepEqual(moved.slice(0, 3), [], `${pass}: picture lines break where the live lines break`);
      const bad = [...pic.map(squeezed), ...live.map(squeezed)].filter(Boolean);
      assert.deepEqual(bad.slice(0, 5), [], `${pass}: ${bad.length} squeezed line(s)`);
    }
    await ctx.close();
  });
}
