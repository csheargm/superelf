// 无条目 · no entry (live v5.57.2, iPad, 2026-12-09): a NEW user's first tap into the Journal fired `focus`; the list's wake
// handler re-read journal.json from disk while the tap on ＋ promoted the blank page, and the stale disk copy replaced the
// in-memory index. The new entry was gone, every save said "no entry — Not saved — retrying", and Print "This note" found
// no pages. Pins, in a REAL browser with real touch on a throwaway root (helpers-note-link, never a live node): a new user
// (empty data) and an existing user (old notes) add pages and swipe with no error banner, the index lists the note with
// its page count, and Print "This note" prints > 0 pages. PA_E2E_ENGINE=webkit: iPad Safari's engine.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';
import { readNoteJson } from '../lib/page-store.mjs';   // a note saved by pages reads as written (ADR 0056)

const VIEW = { viewport: { width: 1210, height: 834 }, hasTouch: true };   // iPad Pro 11-inch landscape
const ERR = /no entry|无条目|Not saved|未保存/;
before(async () => { if (!skip) await setup({ from: path.join('workspace.example', 'apps', 'notes') }); });
after(teardown);

const banner = (frame) => frame.evaluate((re) => [...document.querySelectorAll('body *:not(script):not(style)')]
  .filter((e) => e.children.length === 0 && e.offsetParent && new RegExp(re).test(e.textContent)).map((e) => e.textContent), ERR.source);
async function tapAdd(page, frame) {
  const fb = await page.locator('#fr').boundingBox();
  const at = (sel) => frame.evaluate((s) => { const b = document.querySelector(s).getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; }, sel);
  // ⋯ → 加一页 · Add page: the floating toolbar has no ＋ of its own (owner 2026-12-10).
  let r = await at('.panf-more'); await page.touchscreen.tap(fb.x + r.x, fb.y + r.y);
  await frame.waitForFunction(() => document.querySelector('.panf-menu.on [data-panf=add]:not([disabled])')); await page.waitForTimeout(50);   // placed (nearBar re-places a frame later)
  r = await at('.panf-menu [data-panf=add]');
  await page.touchscreen.tap(fb.x + r.x, fb.y + r.y);
}
const swipe = (frame, dir) => frame.evaluate((dir) => {   // one finger across the page (touch pointer), as the book's page turn reads it
  const c = document.querySelector('.pan-ink'), r = c.getBoundingClientRect(), y = r.top + r.height / 2, x0 = dir < 0 ? r.left + r.width * 0.8 : r.left + r.width * 0.2;
  const ev = (t, x) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 31, isPrimary: true, clientX: x, clientY: y });
  c.dispatchEvent(ev('pointerdown', x0)); for (const f of [0.1, 0.25, 0.4]) c.dispatchEvent(ev('pointermove', x0 + dir * r.width * f)); c.dispatchEvent(ev('pointerup', x0 + dir * r.width * 0.5));
}, dir);
const index = () => { try { return readNoteJson(path.join(notesDir(), 'journal.json')).entries; } catch { return []; } };

async function addSwipePrint(minPages) {
  const ctx = await newContext(VIEW); const p = await ctx.newPage();
  const frame = await openJournal(p);   // the docked list (existing notes) is put away by a click, as the helpers do
  await p.evaluate(() => { if (document.activeElement) document.activeElement.blur(); window.focus(); });   // focus back on the shell: the next tap into the Journal fires `focus`, as a first tap does
  await frame.evaluate(() => { PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }); window.__focus = 0; addEventListener('focus', () => window.__focus++); });
  await tapAdd(p, frame); await p.waitForTimeout(150); await tapAdd(p, frame);   // the second tap lands inside the 600 ms index wait
  await p.waitForTimeout(1500);
  assert.ok(await frame.evaluate(() => window.__focus) >= 1, 'control: the real tap fired focus, the race path ran');
  await swipe(frame, 1); await p.waitForTimeout(1200); await swipe(frame, -1); await p.waitForTimeout(2500);
  assert.deepEqual(await banner(frame), [], 'no "no entry / Not saved" banner');
  const rows = index(); assert.ok(rows.length >= 1, 'the note is in journal.json');
  assert.ok(rows.some((e) => (e.pc || 0) >= minPages), `a row carries its page count (>= ${minPages}): ${JSON.stringify(rows)}`);
  await p.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  await frame.locator('.panf-more').click(); await frame.locator('.panf-menu [data-panf=print]').click();
  await frame.waitForFunction(() => document.querySelector('dialog.paprr') && document.querySelector('dialog.paprr').open);
  await frame.locator('.paprr [data-q=note]').click();   // prints at once (v5.58.2 NOTE_TAP_PRINTS): no Print press
  await p.waitForFunction(() => window.__printed > 0 || (document.getElementById('actConfirm') && document.getElementById('actConfirm').open), null, { timeout: 30000 });
  if (await p.evaluate(() => window.__printed === 0)) await p.locator('#acOk').click();
  await p.waitForFunction(() => window.__printed > 0, null, { timeout: 10000 });
  assert.ok(await p.evaluate(() => document.querySelectorAll('#printRoot img').length) > 0, 'This note prints > 0 pages');
  await ctx.close();
}

test('a new user (empty Journal): add pages + swipe save with no error, This note prints', { skip, timeout: 120000 }, () => addSwipePrint(3));

test('an existing user (old notes, no pc in the index): the same flow saves and prints', { skip, timeout: 120000 }, async () => {
  const d = notesDir(); fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true });
  const t = Date.now() - 3600000, pg = (i) => ({ id: 'p' + i, created: t, updated: t, strokes: [], pageHtml: `<div>old ${i}</div>`, images: [] });
  fs.writeFileSync(path.join(d, 'entry-old.json'), JSON.stringify({ v: 2, id: 'old', created: t, updated: t, template: 'plain', pages: [pg(0), pg(1), pg(2)] }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [{ id: 'old', title: 'old', created: t, updated: t, preview: '' }] }));
  await addSwipePrint(4);
});
