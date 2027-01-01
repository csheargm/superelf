// A new page continues the paper · 新页沿用上一页的纸 (owner iPad, 2026-12-09): the previous note was lined on cream, but
// the new day's note (Wed 2026-12-09, 1/1) opened plain white. Pins, in a real browser on a throwaway root
// (helpers-note-link, never a live node): ＋ on a lined cream note gives a lined cream page, and a new day's note takes the
// template and ground colour of the newest note before it. PA_E2E_ENGINE=webkit: iPad Safari's engine.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, journalToday, journalContext as newContext, openJournal, notesDir } from './helpers-note-link.mjs';

const CREAM = [0xfb, 0xf5, 0xe6];   // PAPER_BGS 'Cream' in web/note-ui.inline.html
before(async () => {
  if (skip) return;
  await setup({ from: path.join('workspace.example', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  const t = journalToday - 86400000, pg = { id: 'p0', created: t, updated: t, strokes: [], pageHtml: '<div>yesterday</div>', images: [] };
  fs.writeFileSync(path.join(d, 'entry-old.json'), JSON.stringify({ v: 2, id: 'old', created: t, updated: t, template: 'ruled', bgColor: '#fbf5e6', pages: [pg] }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [{ id: 'old', title: 'old', created: t, updated: t, preview: '' }] }));
});
after(teardown);

// What the user sees: the ticked template button, and the paper's colour at a corner of the background canvas.
const paper = (frame) => frame.evaluate(() => {
  const on = document.querySelector('.pan-tpl.on'), c = document.querySelector('.pan-bg');
  const px = [...c.getContext('2d').getImageData(4, 4, 1, 1).data].slice(0, 3);
  return { tpl: on ? on.dataset.tpl : null, px };
});
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 3);

test('＋ on a lined cream note, then a new day: both lined cream', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 1210, height: 834 }, hasTouch: true }); const p = await ctx.newPage();
  const frame = await openJournal(p);
  const first = await paper(frame);
  assert.equal(first.tpl, 'ruled', 'control: the old note opens ruled'); assert.ok(near(first.px, CREAM), `control: cream ${first.px}`);
  await frame.evaluate(() => document.querySelector('.panf .pan-add, .pan-add').click()); await p.waitForTimeout(800);
  const added = await paper(frame);
  assert.equal(added.tpl, 'ruled', 'the added page is ruled'); assert.ok(near(added.px, CREAM), `the added page is cream ${added.px}`);
  await frame.evaluate(() => newEntry()); await p.waitForTimeout(800);   // the new day's blank note (book.blank → newEntry)
  const fresh = await paper(frame);
  assert.equal(await frame.evaluate(() => curId), null, 'control: a new, unsaved note is open');
  assert.equal(fresh.tpl, 'ruled', 'the new day takes the last note\'s template'); assert.ok(near(fresh.px, CREAM), `and its cream ground ${fresh.px}`);
  await ctx.close();
});
