// 换工具立即生效 · A tool change takes effect at once (CI 2026-12-12, note-merge-e2e, read in the Pencil log): the pad
// awaited the save BEFORE switching, so a stroke drawn right after tapping Pen went to the OLD tool (Select: a lasso
// that dropped the selection, and the next Undo took back the move instead). In a REAL browser on a throwaway root
// (helpers-note-link: never the live node): select a line with the lasso, tap Pen, and draw in the SAME task, before
// any save can settle. The stroke must be ink. CONTROL: the lasso did select (a move happened first).
// PA_E2E_ENGINE=webkit runs it in Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, drawMode } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';
import { readNoteJson } from '../lib/page-store.mjs';

const line = (y, c) => ({ c, w: 0.004, p: Array.from({ length: 12 }, (_, i) => [Math.round((0.15 + i * 0.05) * 1e4) / 1e4, y, 0.5]) });
before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'entry-ts.json'), JSON.stringify({ pages: [{ id: 'tsp', strokes: [line(0.5, '#222222')], images: [], pageHtml: '<div>BASE</div>' }] }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: [{ id: 'ts', title: '', created: Date.now() - 1000, updated: Date.now() - 1000, preview: '' }] })); });
after(teardown);

test('a stroke drawn in the same moment as tapping Pen is ink, not a lasso of the old Select tool', { skip, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 820, height: 1180 } }); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '0'); } catch { /* app frame */ } });
  const frame = await openJournal(p); await drawMode(frame);
  await frame.evaluate(async () => {
    const c = document.querySelector('.pan-ink'), r = c.getBoundingClientRect(), W = r.width;
    const ev = (t, nx, ny) => c.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'mouse', pointerId: 1, isPrimary: true, buttons: t === 'pointerup' ? 0 : 1, pressure: t === 'pointerup' ? 0 : 0.5, clientX: r.left + nx * W, clientY: r.top + ny * W }));
    const drag = (a, b) => { ev('pointerdown', a[0], a[1]); for (let i = 1; i <= 8; i++) ev('pointermove', a[0] + (b[0] - a[0]) * i / 8, a[1] + (b[1] - a[1]) * i / 8); ev('pointerup', b[0], b[1]); };
    const tool = (t) => document.querySelector(`.pan-tool[data-tool="${t}"]`).click();
    tool('select'); await new Promise((x) => setTimeout(x, 300));
    drag([0.1, 0.46], [0.8, 0.54]); drag([0.4, 0.5], [0.4, 0.65]);   // lasso the line, move it down
    await new Promise((x) => setTimeout(x, 300));
    tool('pen'); drag([0.2, 0.9], [0.6, 0.9]);                       // tap Pen and draw at once, in one task
    await new Promise((x) => setTimeout(x, 500));
    await pad.flush();   // eslint-disable-line no-undef -- the Journal's pad
  });
  assert.equal(await p.evaluate(() => PALocalSave.syncNow()), 'ok');   // eslint-disable-line no-undef -- the shell's store
  await waitFor(() => { try { return readNoteJson(path.join(notesDir(), 'entry-ts.json')).pages[0].strokes.length === 2; } catch { return false; } }, 'two strokes on the node', { timeoutMs: 15000 }).catch(() => { /* asserted below */ });
  const st = readNoteJson(path.join(notesDir(), 'entry-ts.json')).pages[0].strokes, ys = st.map((x) => [x.c, x.p[0][1]]);
  const moved = st.find((x) => x.c === '#222222');
  assert.ok(moved && moved.p[0][1] > 0.55, `CONTROL: the lasso selected the line and moved it (${JSON.stringify(ys)})`);
  assert.equal(st.length, 2, `the stroke drawn right after tapping Pen is ink (${JSON.stringify(ys)})`);
  await ctx.close();
});
