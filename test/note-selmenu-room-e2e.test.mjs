// The selection menu stays on screen and off the floating toolbar · 选区菜单不被工具栏挡住 (press audit 2026-12-14).
// A lasso selection near the bottom of the view opened its menu at the handle + 16 px with no bottom clamp: on an iPad
// in portrait (820x1180) 问一问 sat under the toolbar's Undo and 删除 · Delete ran off the screen, so a tap on it deleted
// nothing. Now every row of the menu, opened by the ⋯ handle or by a right-click, is inside the view and clear of the
// toolbar, and a tap on Delete deletes. CONTROL (R14): the selection really is just above the toolbar, where the old
// placement ran off. Real shell + owner Journal on a throwaway root. PA_E2E_ENGINE=webkit runs it in WebKit. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, putListAway, notesDir } from './helpers-note-link.mjs';

const PAD = { width: 820, height: 1180 };
const line = (y) => ({ t: 'pen', c: '#000000', w: 0.006, p: [[0.3, y, 0.5], [0.5, y + 0.01, 0.5], [0.7, y, 0.5]] });
const YS = Array.from({ length: 28 }, (_, i) => +(0.05 + i * 0.05).toFixed(2));   // short lines down the whole page, 0.05 apart
const IDS = ['shandle', 'sright'];
before(async () => {
  await setup({ slugs: ['notes'], from: path.join('workspace', 'apps', 'notes') });   // the owner's Journal: the floating toolbar
  if (skip) return;
  const d = notesDir(); fs.mkdirSync(d, { recursive: true }); const t = Date.now();
  for (const id of IDS) fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created: t, updated: t, template: 'plain',
    pages: [{ id: 'p' + id, created: t, updated: t, strokes: YS.map(line), pageHtml: '', images: [] }] }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: IDS.map((id, i) => ({ id, title: id, created: t - i, updated: t - i, preview: '' })) }));
});
after(teardown);

async function open(id) {
  const ctx = await newContext({ viewport: PAD }); const page = await ctx.newPage(); const frame = await openJournal(page);
  await frame.evaluate(() => { PATips.dismiss(); return PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }); });
  await frame.evaluate((i) => openEntry(i), id);
  await frame.waitForFunction((n) => pad.inkBoxes().strokes.length === n, YS.length, { timeout: 8000 });
  await putListAway(page, frame, false);
  await frame.evaluate(() => { const b = document.querySelector('.pan-tool[data-tool=select]'); if (b) b.click(); });
  return { ctx, page, frame };
}
// Page-normalised point → window px (the app frame sits at #fr's offset).
async function toPx(page, frame, x, y) {
  const fr = await page.locator('#fr').boundingBox();
  const r = await frame.evaluate(() => { const r = document.querySelector('.pan-ink').getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width }; });
  return { x: fr.x + r.l + x * r.w, y: fr.y + r.t + y * r.w, frTop: fr.y };
}
// The lowest line whose box ends at least 30 px above the toolbar: a selection just above it, as in the report.
async function lowestAboveBar(page, frame) {
  const barTop = await frame.evaluate(() => document.querySelector('.panf').getBoundingClientRect().top);
  let pick = null;
  for (const y of YS) { const p = await toPx(page, frame, 0.5, y + 0.01); if (p.y - p.frTop < barTop - 30) pick = y; }
  assert.ok(pick !== null, 'a line above the toolbar');
  return pick;
}
async function selectLine(page, frame, y) {
  const a = await toPx(page, frame, 0.25, y - 0.02), b = await toPx(page, frame, 0.75, y + 0.03);
  await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 6 }); await page.mouse.up();
  const s = await frame.evaluate(() => pad.inkBoxes().sel); assert.ok(s, `the line at y ${y} is selected`);
  return s;
}
// Every visible row of the menu: inside the view, clear of the toolbar, and the topmost element at its centre.
const menuRoom = (frame) => frame.evaluate(() => {
  const pop = document.querySelector('.pan-selpop.on'); if (!pop) return { open: false };
  const bar = document.querySelector('.panf').getBoundingClientRect(), m = pop.getBoundingClientRect();
  const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const rows = [...pop.querySelectorAll('[data-sel]')].filter((r) => r.offsetParent).map((r) => { const b = r.getBoundingClientRect();
    return { k: r.dataset.sel, top: b.top, bottom: b.bottom, mine: document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.closest('[data-sel]') === r }; });
  return { open: true, top: m.top, bottom: m.bottom, H: innerHeight, barTop: bar.top, onBar: hit(m, bar), rows };
});
function assertRoom(r, how) {
  assert.ok(r.open, `${how}: the menu opened`);
  assert.ok(r.top >= 0 && r.bottom <= r.H, `${how}: the menu is inside the view (${r.top}-${r.bottom} of ${r.H})`);
  assert.equal(r.onBar, false, `${how}: the menu is clear of the floating toolbar`);
  for (const x of r.rows) assert.ok(x.mine, `${how}: the ${x.k} row is the element under its own centre (${x.top}-${x.bottom})`);
}
async function deleteByTap(page, frame, how) {
  const n = (await frame.evaluate(() => pad.inkBoxes().strokes.length));
  const d = await frame.locator('.pan-selpop.on [data-sel=delete]').boundingBox();   // page px (Playwright adds the frame's offset)
  await page.mouse.click(d.x + d.width / 2, d.y + d.height / 2);
  await frame.waitForFunction((k) => pad.inkBoxes().strokes.length === k - 1, n, { timeout: 4000 }).catch(() => { /* asserted next */ });
  assert.equal(await frame.evaluate(() => pad.inkBoxes().strokes.length), n - 1, `${how}: a tap on 删除 · Delete deleted the selection`);
}

test('the ⋯ handle of a selection just above the toolbar opens a menu that is all on screen; Delete deletes', { skip, timeout: 120000 }, async () => {
  const { ctx, page, frame } = await open('shandle');
  const y = await lowestAboveBar(page, frame); const s = await selectLine(page, frame, y);
  const h = await toPx(page, frame, s.x + s.w, s.y);   // the ⋯ handle: the selection's top-right corner
  await page.mouse.click(h.x, h.y);
  const r = await menuRoom(frame); assertRoom(r, 'handle');
  if (process.env.PA_SHOTS) await page.screenshot({ path: path.join(process.env.PA_SHOTS, 'selmenu-handle.png') });   // evidence, on request only
  const oldBottom = h.y - h.frTop + 16 + (r.bottom - r.top);   // where the old placement (handle + 16 px) put the menu's bottom
  assert.ok(oldBottom > r.barTop, `CONTROL: at handle + 16 px this menu would run under the toolbar (${oldBottom} > ${r.barTop})`);
  await deleteByTap(page, frame, 'handle');
  await ctx.close();
});

test('a right-click just above the toolbar opens the same menu all on screen; Delete deletes', { skip, timeout: 120000 }, async () => {
  const { ctx, page, frame } = await open('sright');
  const y = await lowestAboveBar(page, frame); await selectLine(page, frame, y);
  const p = await toPx(page, frame, 0.5, y + 0.005);
  await page.mouse.click(p.x, p.y, { button: 'right' });
  assertRoom(await menuRoom(frame), 'right-click');
  await deleteByTap(page, frame, 'right-click');
  await ctx.close();
});
