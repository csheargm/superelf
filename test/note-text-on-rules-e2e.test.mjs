// 文字落在横线上 · Typed text sits on the ruled lines on EVERY lined paper (owner, Cream Letter on a 13-inch iPad:
// the lines fell between the text rows). Every lined stationery design is enumerated from the bundled designs file,
// plus the ruled basic templates; for each, the baselines of the first 5 text lines must fall within 2 css px of a
// ruled line, measured in a real browser (PA_E2E_ENGINE=webkit is iPad Safari's engine) at two page sizes.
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
const BASELINE_TOL = 2;   // css px, the owner's bound

test('every lined stationery design is enumerated', () => { assert.ok(LINED.length >= 2, `found ${LINED.map((d) => d.id)}`); });

before(async () => {
  if (skip) return;
  await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  const t = Date.now() - 86400000, entries = [];
  CASES.forEach((c, i) => {
    const id = `n${i}`, at = t + i * 1000;
    fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created: at, updated: at, bgColor: '#ffffff', ...c.note,
      pages: [{ id: `${id}p`, created: 1, updated: 1, images: [], strokes: [], pageHtml: '<div>line one</div><div>line two</div><div>line three</div><div>line four</div><div>line five</div>' }] }));
    entries.push({ id, title: c.name, created: at, updated: at, preview: '', pc: 1 });
  });
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries }));
});
after(teardown);

// Baselines: a zero-height inline-block at the end of each text line has its bottom on that line's baseline.
// Rules: runs of rows in the paper canvas's middle column with the rule colour. Both in css px from the canvas top.
const measure = (frame, color) => frame.evaluate((hex) => {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const c = document.querySelector('.pan-bg'), r = c.getBoundingClientRect(), k = c.height / r.height;
  const d = c.getContext('2d').getImageData(Math.round(c.width / 2), 0, 1, c.height).data, runs = [];
  for (let y = 0; y < c.height; y++) { const i = y * 4; if (Math.abs(d[i] - rgb[0]) < 14 && Math.abs(d[i + 1] - rgb[1]) < 14 && Math.abs(d[i + 2] - rgb[2]) < 14) {
    const l = runs[runs.length - 1]; if (l && y - l[l.length - 1] <= 1) l.push(y); else runs.push([y]); } }
  const rules = runs.map((l) => (l.reduce((a, b) => a + b, 0) / l.length + 0.5) / k);
  const base = [...document.querySelectorAll('.pan-textlayer > div')].slice(0, 5).map((div) => {
    const s = document.createElement('span'); s.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline'; div.appendChild(s);
    const y = s.getBoundingClientRect().bottom - r.top; s.remove(); return y; });
  return { rules, base };
}, color);

for (const [w, h] of SIZES) {
  test(`${w}x${h}: the first 5 typed baselines sit on a rule, every lined paper`, { skip, timeout: 300000 }, async () => {
    const ctx = await newContext({ viewport: { width: w, height: h }, hasTouch: true, deviceScaleFactor: 2 }); const p = await ctx.newPage();
    try {
      const frame = await openJournal(p, { touch: true });
      const bad = [];
      for (let i = 0; i < CASES.length; i++) {
        const c = CASES[i];
        await frame.evaluate((id) => openEntry(id), `n${i}`);   // eslint-disable-line no-undef -- the Journal's own opener
        await frame.waitForFunction(() => document.querySelector('.pan-textlayer').textContent.includes('line five'), null, { timeout: 10000 });
        await p.waitForTimeout(700);                              // the design decodes, then the paper repaints
        const { rules, base } = await measure(frame, c.color);
        assert.equal(base.length, 5, `${c.name}: five text lines`);
        for (const [j, y] of base.entries()) {
          const off = Math.min(...rules.map((ry) => Math.abs(ry - y)));
          if (!(off <= BASELINE_TOL)) bad.push(`${c.name} line ${j + 1}: baseline ${y.toFixed(1)} is ${off.toFixed(1)} px from the nearest rule`);
        }
      }
      assert.deepEqual(bad, [], `${w}x${h}`);
    } finally { await ctx.close(); }
  });
}
