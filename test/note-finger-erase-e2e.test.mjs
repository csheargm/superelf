// 手指画模式下，手指跟随所选工具：选了橡皮就擦，不画 · With finger drawing on, a finger is the SELECTED tool.
// Before: finger-draw mode always started a pen stroke, so with the eraser selected a finger drew a line.
// Real browser, throwaway root (helpers-note-link: never the live node). Finger drawing is switched on the way the
// shell stores it (pa_fingerdraw), the eraser is picked from the toolbar, and a synthetic TOUCH drag crosses a stroke.
// The stroke must be gone from the page and from the node's file, and no new stroke may appear. A control runs the
// same drag with the pen selected and must ADD a stroke, so the touch events are proven to reach the ink surface.
// PA_E2E_ENGINE=webkit runs it in Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, drawMode } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';
import { readNoteJson } from '../lib/page-store.mjs';

const line = (y) => ({ id: 'seed' + y, c: '#111111', w: 0.004, p: Array.from({ length: 12 }, (_, i) => [Math.round((0.15 + i * 0.05) * 1e4) / 1e4, y, 0.5]) });
const file = (id) => path.join(notesDir(), `entry-${id}.json`);
const seed = (id) => {
  fs.writeFileSync(file(id), JSON.stringify({ pages: [{ id: id + 'p', strokes: [line(0.3)], images: [], pageHtml: '' }] }));
  fs.writeFileSync(path.join(notesDir(), 'journal.json'), JSON.stringify({ v: 1, entries: [{ id, title: '', created: Date.now() - 1000, updated: Date.now() - 1000, preview: '' }] }));
};
before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); fs.mkdirSync(notesDir(), { recursive: true }); });
after(teardown);

// A vertical finger drag across y=0.3 at x=0.4, as touch PointerEvents on the ink surface (page-width units).
const fingerDrag = (frame) => frame.evaluate(() => {
  const ink = document.querySelector('.pan-ink'); const r = ink.getBoundingClientRect();
  const x = r.left + 0.4 * r.width; const ys = [0.2, 0.25, 0.3, 0.35, 0.4].map((v) => r.top + v * r.width);
  const ev = (t, y) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 61, isPrimary: true, clientX: x, clientY: y, buttons: t === 'pointerup' ? 0 : 1 });
  ink.dispatchEvent(ev('pointerdown', ys[0])); for (const y of ys.slice(1)) ink.dispatchEvent(ev('pointermove', y)); ink.dispatchEvent(ev('pointerup', ys[4]));
});
const tool = (frame, t) => frame.evaluate((x) => document.querySelector(`.pan-tool[data-tool="${x}"]`).click(), t);
const sync = async (p,frame,expected) => {
  assert.equal(await frame.evaluate(()=>pad.inkBoxes().strokes.length),expected,'stroke count before saving');
  await frame.evaluate(()=>flushAll()); // send the debounced edit before asking the shell to sync
  await p.evaluate(()=>PALocalSave.syncNow());
};   // eslint-disable-line no-undef -- the shell's own store
const saved = (id) => readNoteJson(file(id)).pages[0].strokes;

async function open() {
  const ctx = await newContext({ viewport: { width: 820, height: 1180 }, hasTouch: true }); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '0'); localStorage.setItem('pa_fingerdraw', '1'); } catch { /* app frame */ } });
  const frame = await openJournal(p); await drawMode(frame);
  await waitFor(() => frame.evaluate(() => document.querySelector('.pan-fingerbtn.on, .pan-fingercb:checked') !== null), 'finger drawing enabled', {timeoutMs:5000});
  return { ctx, p, frame };
}

test('finger drawing on, eraser selected: a finger drag over a stroke erases it and draws nothing', { skip, timeout: 120000 }, async () => {
  seed('fe'); const { ctx, p, frame } = await open();
  try {
    await tool(frame, 'erase'); await fingerDrag(frame); await sync(p,frame,0);
    await waitFor(() => saved('fe').length === 0, 'the updated ink on disk', {timeoutMs:10000});
    assert.deepEqual(saved('fe').map((s) => s.id), [], 'the crossed stroke is erased and no finger stroke was added');
    assert.ok(readNoteJson(file('fe')).pages[0].del && 'seed0.3' in readNoteJson(file('fe')).pages[0].del, 'the erase is a tombstone, so it merges');
  } finally { await ctx.close(); }
});

test('control: the same finger drag with the pen selected adds a stroke (the touch reaches the ink)', { skip, timeout: 120000 }, async () => {
  seed('fp'); const { ctx, p, frame } = await open();
  try {
    await tool(frame, 'pen'); await fingerDrag(frame); await sync(p,frame,2);
    await waitFor(() => saved('fp').length === 2, 'the updated ink on disk', {timeoutMs:10000});
    assert.equal(saved('fp').length, 2, 'the seed stroke plus the finger stroke');
  } finally { await ctx.close(); }
});
