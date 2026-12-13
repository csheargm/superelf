// 文字居中于两线之间 · Typed text is centred BETWEEN two ruled lines on EVERY lined paper (owner 2026-12-12, Cream paper:
// the rules cut through the foot of the Chinese characters). Every lined stationery design is enumerated from the bundled
// designs file, plus the ruled basic templates; for each, the INK centre of the first 5 text lines (a CJK glyph, from the
// rendered baseline and the font's own glyph box) must fall within 2 css px of the midpoint of the rule above and the rule
// below, measured in a real browser (PA_E2E_ENGINE=webkit is iPad Safari's engine) at two page sizes, which are two font sizes.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

const DESIGNS = fs.readFileSync(new URL('../web/stationery-designs.inline.html', import.meta.url), 'utf8');
const LINED = [...DESIGNS.matchAll(/\{"id":"([^"]+)"[^\n]*?"lines":\{"gap":[\d.]+,"top":[\d.]+,"color":"(#[0-9a-f]{6})"\}/gi)].map((m) => ({ id: m[1], color: m[2] }));
const RULE_INK = '#e7e6e1';   // RULE_INK in web/note-ui.inline.html
const CASES = [...LINED.map((d) => ({ name: d.id, color: d.color, note: { template: 'plain', stationery: { id: d.id, source: 'bundled' } } })),
  ...['ruled', 'notebook', 'college'].map((t) => ({ name: t, color: RULE_INK, note: { template: t } }))];
const SIZES = [[1032, 1376], [834, 1194]];
const CENTRE_TOL = 2;   // css px, the owner's bound

test('every lined stationery design is enumerated', () => { assert.ok(LINED.length >= 2, `found ${LINED.map((d) => d.id)}`); });

before(async () => {
  if (skip) return;
  await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  const t = Date.now() - 86400000, entries = [];
  CASES.forEach((c, i) => {
    const id = `n${i}`, at = t + i * 1000;
    fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created: at, updated: at, bgColor: '#ffffff', ...c.note,
      pages: [{ id: `${id}p`, created: 1, updated: 1, images: [], strokes: [], pageHtml: '<div>中文一</div><div>中文二</div><div>中文三</div><div>中文四</div><div>中文五</div>' }] }));
    entries.push({ id, title: c.name, created: at, updated: at, preview: '', pc: 1 });
  });
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries }));
});
after(teardown);

// Ink centre: a zero-height inline-block at the end of each text line has its bottom on that line's baseline; the glyph's
// ink runs actualBoundingBoxAscent above it and actualBoundingBoxDescent below, in the layer's own computed font.
// Rules: runs of rows in the paper canvas's middle column with the rule colour. Both in css px from the canvas top.
const measure = (frame, color) => frame.evaluate((hex) => {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const c = document.querySelector('.pan-bg'), r = c.getBoundingClientRect(), k = c.height / r.height;
  const d = c.getContext('2d').getImageData(Math.round(c.width / 2), 0, 1, c.height).data, runs = [];
  for (let y = 0; y < c.height; y++) { const i = y * 4; if (Math.abs(d[i] - rgb[0]) < 14 && Math.abs(d[i + 1] - rgb[1]) < 14 && Math.abs(d[i + 2] - rgb[2]) < 14) {
    const l = runs[runs.length - 1]; if (l && y - l[l.length - 1] <= 1) l.push(y); else runs.push([y]); } }
  const rules = runs.map((l) => (l.reduce((a, b) => a + b, 0) / l.length + 0.5) / k);
  const lay = document.querySelector('.pan-textlayer'), cs = getComputedStyle(lay), zk = lay.getBoundingClientRect().width / lay.offsetWidth;
  const g = document.createElement('canvas').getContext('2d'); g.font = cs.fontSize + ' ' + cs.fontFamily;
  const m = g.measureText('\u4e2d'), inkMid = (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2 * zk;
  const mid = [...lay.querySelectorAll(':scope > div')].slice(0, 5).map((div) => {
    const s = document.createElement('span'); s.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline'; div.appendChild(s);
    const y = s.getBoundingClientRect().bottom - r.top - inkMid; s.remove(); return y; });
  return { rules, mid, font: cs.fontSize };
}, color);

for (const [w, h] of SIZES) {
  test(`${w}x${h}: the first 5 typed lines are centred between two rules, every lined paper`, { skip, timeout: 300000 }, async () => {
    const ctx = await newContext({ viewport: { width: w, height: h }, hasTouch: true, deviceScaleFactor: 2 }); const p = await ctx.newPage();
    try {
      const frame = await openJournal(p, { touch: true });
      const bad = [];
      for (let i = 0; i < CASES.length; i++) {
        const c = CASES[i];
        await frame.evaluate((id) => openEntry(id), `n${i}`);   // eslint-disable-line no-undef -- the Journal's own opener
        await frame.waitForFunction(() => document.querySelector('.pan-textlayer').textContent.includes('中文五'), null, { timeout: 10000 });
        await p.waitForTimeout(700);                              // the design decodes, then the paper repaints
        const { rules, mid, font } = await measure(frame, c.color);
        assert.equal(mid.length, 5, `${c.name}: five text lines`);
        assert.ok(rules.length >= 6, `${c.name}: rules found (${rules.length})`);
        for (const [j, y] of mid.entries()) {
          const above = Math.max(...rules.filter((ry) => ry <= y)), below = Math.min(...rules.filter((ry) => ry > y));
          const off = Math.abs(y - (above + below) / 2);
          if (!(off <= CENTRE_TOL)) bad.push(`${c.name} (${font}) line ${j + 1}: ink centre ${y.toFixed(1)} is ${off.toFixed(1)} px from the midpoint of rules ${above.toFixed(1)} / ${below.toFixed(1)}`);
        }
      }
      assert.deepEqual(bad, [], `${w}x${h}`);
    } finally { await ctx.close(); }
  });
}
