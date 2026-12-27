// Text mode: a double tap on a photo selects it for moving · 文字模式：双击照片即可选中移动
// Owner iPad 2026-12-08: in Text mode a double tap on a photo did nothing, because the editable page covers the
// ink layer where the double-tap check lived. Now one path (selectImageAt) serves ink, touch and the Text page.
// Also pinned: a single tap still places the caret (tap-to-line), a double click on a word over a photo still selects the word.
// Real shell + Journal on a throwaway root. [webkit-ci] runs it in WebKit too.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, teardown, newContext, openJournal, notesDir, textMode, wordAt, putListAway } from './helpers-note-link.mjs';
import { DRAG } from './helpers-select-drag.mjs';
import { setupXmove, disk } from './helpers-xmove.mjs';
import { waitFor } from './helpers-web.mjs';

const IMG = { path: 'uploads/selphoto0.png', x: 0.2, y: 0.5, w: 0.4, h: 0.3 };
const lines = '<div>Hi</div>'.repeat(28);
const IDS = ['pmouse', 'ptouch', 'psingle', 'pword', 'pmove', 'ptap'];
before(async () => {
  if (skip) return;
  await setupXmove();
  const d = notesDir(); const t = Date.now();
  for (const id of IDS) fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created: t, updated: t, template: 'plain',
    pages: [{ id: 'p' + id, created: t, updated: t, strokes: [], pageHtml: ['pmove', 'ptap'].includes(id) ? lines : '<div>Line 1</div>', images: [id === 'pword' ? { ...IMG, x: 0, y: 0 } : IMG] }] }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: IDS.map((id, i) => ({ id, title: id, created: t - i, updated: t - i, preview: '' })) }));
});
after(teardown);

async function open(id, opts = {}) {
  const ctx = await newContext(opts); const page = await ctx.newPage(); const frame = await openJournal(page, { touch: !!opts.hasTouch });
  await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));
  await frame.evaluate((i) => openEntry(i), id);
  // CI WebKit (983dd930): the list was still docked here; the double click's first click closed it, the page widened
  // under the second click, and it missed the photo. Measure only with the list away and the page still.
  await putListAway(page, frame, !!opts.hasTouch); await textMode(frame);
  const fr = await page.locator('#fr').boundingBox();
  const c = await frame.evaluate((im) => { const r = document.querySelector('.pan-ink').getBoundingClientRect();
    return { x: r.left + (im.x + im.w / 2) * r.width, y: r.top + (im.y + im.h / 2) * r.width }; }, IMG);
  return { ctx, page, frame, at: { x: fr.x + c.x, y: fr.y + c.y } };
}
const state = (f) => f.evaluate(() => ({ editing: !!document.querySelector('.pan-textlayer.pan-txted'), tool: (document.querySelector('.pan-tool.on') || {}).dataset?.tool || '',
  sel: String(getSelection()) }));
// Wait for the state the gesture should reach, then read it; a timeout is not a pass, the asserts below still run (R14).
const settled = async (f, want) => { await f.waitForFunction(want, null, { timeout: 5000 }).catch(() => { /* reported by the asserts that follow */ }); return state(f); };
const SELECTED = () => !document.querySelector('.pan-textlayer.pan-txted') && (document.querySelector('.pan-tool.on') || {}).dataset?.tool === 'select';

test('mouse: a double click on the photo in Text mode → Select, the photo selected', { skip }, async () => {
  const { ctx, page, frame, at } = await open('pmouse');
  await page.mouse.dblclick(at.x, at.y);
  const s = await settled(frame, SELECTED);
  assert.equal(s.editing, false, 'text editing ends'); assert.equal(s.tool, 'select', 'Select is on');
  assert.equal(await frame.evaluate(() => document.querySelector('.pan-textlayer').innerHTML), '<div>Line 1</div>', 'the first click\'s padding was trimmed');
  await ctx.close();
});

test('finger: a double tap on the photo in Text mode → Select', { skip }, async () => {
  const { ctx, page, frame, at } = await open('ptouch', { hasTouch: true });
  await page.touchscreen.tap(at.x, at.y); await page.waitForTimeout(80);   // the gap inside a real double tap, not a settle wait
  await page.touchscreen.tap(at.x, at.y);
  const s = await settled(frame, SELECTED);
  assert.equal(s.editing, false); assert.equal(s.tool, 'select');
  await ctx.close();
});

test('a single tap on the photo still places the caret (Text mode stays)', { skip }, async () => {
  const { ctx, page, frame, at } = await open('psingle');
  await page.mouse.click(at.x, at.y);
  await frame.waitForFunction(() => document.activeElement === document.querySelector('.pan-textlayer'), null, { timeout: 5000 });
  await page.waitForTimeout(500);   // proof of ABSENCE: past the double-tap window nothing switched to Select
  const s = await state(frame);
  assert.equal(s.editing, true, 'still typing'); assert.notEqual(s.tool, 'select', 'not switched to Select');
  assert.ok(await frame.evaluate(() => document.activeElement === document.querySelector('.pan-textlayer')), 'the caret is in the page');
  await ctx.close();
});

test('a double click on a word over a photo still selects the word', { skip }, async () => {
  const { ctx, page, frame } = await open('pword');
  const w = await wordAt(page, frame, 'Line'); await page.mouse.dblclick(w.x, w.y);
  const s = await settled(frame, () => String(getSelection()).trim() === 'Line');
  assert.equal(s.editing, true); assert.equal(s.sel.trim(), 'Line', 'the word is selected');
  await ctx.close();
});

for (const touch of [false, true]) {
  test(`Text mode: ${touch ? 'double tap' : 'double click'} the photo beside a typed line and move it`, { skip }, async () => {
    const id = touch ? 'ptap' : 'pmove';
    const { ctx, page, frame, at } = await open(id, { hasTouch: touch });
    try {
      const ink = await frame.locator('.pan-ink').boundingBox();
      if (touch) {
        await page.touchscreen.tap(at.x, at.y);
        await page.touchscreen.tap(at.x, at.y);
      } else await page.mouse.dblclick(at.x, at.y);
      assert.equal((await settled(frame, SELECTED)).tool, 'select');
      if (touch) {
        await frame.evaluate(DRAG);
        await frame.evaluate(() => __drag.run([0.4, 0.45, 0.5].map(x => __drag.at(x, 0.65))));
      } else {
        await page.mouse.move(at.x, at.y);
        await page.mouse.down();
        await page.mouse.move(at.x + ink.width * 0.1, at.y, { steps: 8 });
        await page.mouse.up();
      }
      await frame.evaluate(() => flushAll());
      await waitFor(() => Math.abs(disk(id)?.pages[0].images[0].x - 0.3) < 0.01, 'drag saved at new location');
      assert.equal(disk(id).pages[0].pageHtml, lines);
      const reopened = await openJournal(page);
      await reopened.evaluate(i => openEntry(i), id);
      await reopened.evaluate(() => pad.printPrime(4000));
      const [oldSpot, newSpot] = await reopened.evaluate(() => {
        const c = document.querySelector('.pan-ink');
        const sample = x => c.getContext('2d').getImageData(c.width*x, c.width*0.65, 1, 1).data[3];
        return [sample(0.25), sample(0.65)];
      });
      assert.deepEqual([oldSpot, newSpot], [0, 255], 'photo visible only at the moved position');
    } finally { await ctx.close(); }
  });
}
