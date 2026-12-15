// The PICTURE of a page (pad.printPage: the scroll view's pictures, the book spread, print) must break typed text
// into the SAME lines as the live text layer, left aligned. Chinese has no spaces, so a CJK paragraph is one "word"
// to a space splitter; the renderer drew it on one line off the right edge with the next word pushed right
// (owner video 2026-12-11, iPad landscape, scroll view). Seeds a long mixed CJK+English paragraph, renders the page
// through printPage with fillText recorded, and compares lines with the live layer. PA_E2E_ENGINE=webkit for Safari.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, layoutSettled } from './helpers-note-link.mjs';

const TEXT = 'Spouse Relationship：家里不是讲理的地方，只有讲感情，一切都可以过去的，不上纲上线，不翻旧账。要知道女人很重感情，所以这一点要特别留意，多说温暖的话，少讲道理。';
const ID = 'cjknote', NOW = Date.now();
before(async () => {
  if (skip) return;
  await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  const pages = [{ id: 'p1', strokes: [], images: [], pageHtml: `<div>${TEXT}</div><div>This is a test.</div>` }];
  fs.writeFileSync(path.join(d, `entry-${ID}.json`), JSON.stringify({ pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [{ id: ID, title: '', created: NOW, updated: NOW, preview: '' }] }));
});
after(teardown);

// Lines of the live layer: [{top, left, text}] from each character's box, grouped by line.
const liveLines = (f) => f.evaluate(() => {
  const el = document.querySelector('.pan-textlayer'), base = el.getBoundingClientRect(), out = [];
  const z = base.width / el.offsetWidth;   // the page is CSS-zoomed to fit; the picture draws in page px
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), r = document.createRange();
  for (let n; (n = w.nextNode());) for (let i = 0; i < n.nodeValue.length; i++) {
    if (!/\S/.test(n.nodeValue[i])) continue;
    r.setStart(n, i); r.setEnd(n, i + 1);
    // WebKit gives a wrapped line's first character an empty box at the end of the line above first: take the box with width.
    const rc = [...r.getClientRects()].find((x) => x.width > 0); if (!rc) continue;
    const last = out[out.length - 1];
    if (last && Math.abs((rc.top - base.top) / z - last.top) < rc.height / z / 2) last.text += n.nodeValue[i];
    else out.push({ top: (rc.top - base.top) / z, left: (rc.left - base.left) / z, text: n.nodeValue[i] }); }
  return { lines: out, W: el.offsetWidth };
});
// Lines of the picture: every fillText call printPage makes, grouped by baseline.
const pictureLines = (f) => f.evaluate(() => {
  const cv = document.createElement('canvas'); cv.width = 10; cv.height = 10; const ctx = cv.getContext('2d'), calls = [];
  const real = ctx.fillText.bind(ctx);
  // In page px: a screen picture scales each word to its live width (fillToWidth), so read the call through the transform.
  const T0 = ctx.getTransform().inverse();
  ctx.fillText = (t, x, y) => { const m = T0.multiply(ctx.getTransform()), p = m.transformPoint({ x, y });
    calls.push({ t, x: p.x, y: p.y, w: ctx.measureText(t).width * m.a }); real(t, x, y); };
  pad.printPage(0, ctx, 1, 2000, null, null);   // eslint-disable-line no-undef -- the Journal's top-level pad
  const out = [];
  for (const c of calls.sort((a, b) => a.y - b.y || a.x - b.x)) {
    const last = out[out.length - 1];
    if (last && Math.abs(c.y - last.y) < 4) { last.text += c.t; last.right = Math.max(last.right, c.x + c.w); }
    else out.push({ y: c.y, left: c.x, right: c.x + c.w, text: c.t }); }
  return out;
});

for (const vp of [{ name: 'iPad landscape', width: 1180, height: 820 }, { name: 'phone', width: 390, height: 844 }]) {
  test(`page picture breaks typed CJK+English text on the live lines, left aligned (${vp.name})`, { skip, timeout: 120000 }, async () => {
    const ctx = await newContext({ viewport: { width: vp.width, height: vp.height } });
    const p = await ctx.newPage(); const frame = await openJournal(p);
    await frame.waitForFunction((t) => document.querySelector('.pan-textlayer')?.textContent.includes(t.slice(0, 10)), TEXT);
    await layoutSettled(frame);
    const live = await liveLines(frame), pic = await pictureLines(frame);
    assert.ok(live.lines.length >= 3, `the paragraph wraps on the live page (${live.lines.length} lines)`);
    assert.deepEqual(pic.map((l) => l.text), live.lines.map((l) => l.text), 'the picture has the live page\'s line breaks');
    for (let i = 0; i < pic.length; i++) {
      assert.ok(Math.abs(pic[i].left - live.lines[i].left) < 2, `line ${i + 1} starts where the live line starts (left aligned)`);
      assert.ok(pic[i].right <= live.W + 2, `line ${i + 1} stays inside the page (right ${pic[i].right} vs width ${live.W})`); }
    await ctx.close();
  });
}
