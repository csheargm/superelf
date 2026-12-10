// Print from the date range must not call window.print() outside the tap · 按日期打印：不在点按之外调用 print()
// Owner iPad 2026-12-08: ⋯ → Print → a range → Print → nothing happened. Cause (read in the code, reproduced here):
// PAPrint.notes stamped the "tap time" AFTER the sheet's own awaits (flush + loading every note), so a tap seconds
// old looked fresh and the shell called print() straight from its message handler, outside any gesture; iOS ignores
// that silently. Fixed: the sheet reads the tap time first, so a slow job goes through the shell's Print button,
// whose tap calls print(). Real shell + Journal on a throwaway root; the note loads are slowed past the 1 s window.
// [webkit-ci] runs it in WebKit too.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

const SLOW_MS = 1500;   // past the shell's PRINT_GESTURE_MS (1000): the tap is stale by the time the pages exist
before(async () => {
  if (skip) return;
  await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true }); const t = Date.now();
  fs.writeFileSync(path.join(d, 'entry-slow.json'), JSON.stringify({ v: 2, id: 'slow', template: 'plain',
    pages: [{ id: 's1', strokes: [{ c: '#d00000', w: 0.02, p: [[0.1, 0.1, 0.5], [0.3, 0.1, 0.5]] }], pageHtml: '', images: [] }] }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [{ id: 'slow', title: '', created: t, updated: t }] }));
});
after(teardown);

test('a slow range print asks for one more tap instead of calling print() outside the gesture', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 1280, height: 850 } }); const p = await ctx.newPage();
  const frame = await openJournal(p);
  await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) }));
  await p.evaluate(() => { window.__calls = []; window.print = () => { window.__calls.push(!!(window.__inTap)); }; });
  // The shell's Print button marks its own tap, so a call from it is "in the tap" and any other call is not.
  await p.evaluate(() => document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('#acOk')) { window.__inTap = true; setTimeout(() => { window.__inTap = false; }, 0); } }, true));
  await p.evaluate((ms) => { window.__hits = 0; const read = PAOffline.read; PAOffline.read = async (...a) => {   // the shell's ONE read path, slowed for this note
    if (String(a[1]).includes('entry-slow')) { window.__hits++; await new Promise((ok) => setTimeout(ok, ms)); } return read.apply(PAOffline, a); }; }, SLOW_MS);
  await frame.locator('.panf-more').click(); await frame.locator('.panf-menu [data-panf=print]').click();
  await frame.waitForFunction(() => document.querySelector('dialog.paprr') && document.querySelector('dialog.paprr').open);
  // A date range (Today): it LOADS each note, the slow path. 这篇笔记 prints the open pad with no load (v5.58.1).
  await frame.locator('.paprr [data-q=today]').click();
  await frame.locator('.paprr-go').click();
  await p.waitForFunction(() => window.__calls.length > 0 || (document.getElementById('actConfirm') && document.getElementById('actConfirm').open), null, { timeout: 30000 });
  const hits = await p.evaluate(() => window.__hits); assert.ok(hits > 0, "control: the note load was slowed"); assert.deepEqual(await p.evaluate(() => window.__calls), [], `print() was NOT called from the stale message handler (hits ${hits})`);
  assert.match(await p.evaluate(() => document.getElementById('actConfirm').textContent), /打印/, 'the shell shows its Print button (中文 first)');
  await p.locator('#acOk').click();
  await p.waitForFunction(() => window.__calls.length > 0, null, { timeout: 10000 });
  assert.deepEqual(await p.evaluate(() => window.__calls), [true], 'print() ran once, inside the tap on Print');
  await ctx.close();
});
