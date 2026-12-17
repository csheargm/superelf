// 拖动被打断 · A selection drag cut short with no lift (the tool changes under the finger) while the drag has NO layer
// (the canvas memory fallback, mostly the 12.9-inch iPad). Nightly review 2026-12-17: without a layer the items take
// every move as it comes, with no bound; clearSelection kept and saved the move only when a layer existed, so the writing
// was left outside the page (drawn nowhere, selectable nowhere) and unsaved. Now it goes back inside the page and is
// saved, as a drop does (v5.74.9 clampDrop). With a layer the same cut was already kept inside the page: the control.
// On a throwaway root (helpers-note-link: never a live node) with generated pages. PA_E2E_ENGINE=webkit runs it in
// iPad Safari's engine. A finger aimed at the ink layer, as iPad Safari sends it. [webkit-ci]
// R11 searched: "landFlat", "drag cut", "pointercancel" in test/ (note-select-drop-clamp-e2e covers a lifted drop only).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, drawMode } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';
import { readNoteJson } from '../lib/page-store.mjs';
import { DRAG, densePage } from './helpers-select-drag.mjs';

const EXACT = 0.0002;   // stored coordinates are rounded to 1e-4 of the page width (round4)
const PORTRAIT = { viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2, hasTouch: true };   // iPad portrait: one page
const IDS = ['cutflat', 'cutlayer'];   // one note per case, both listed from the start: each case opens its own by id
const PG = densePage({ lines: 1, perLine: 10, y0: 0.3 });   // 10 strokes, x 0.30-0.44
const entryFile = (id) => path.join(notesDir(), `entry-${id}.json`);
const onDisk = (id) => { try { return readNoteJson(entryFile(id)).pages[0]; } catch { return null; /* mid-write: the next poll reads it */ } };
const xs = (pg) => pg.strokes.flatMap((s) => s.p.map((q) => q[0]));
const X0 = Math.min(...xs(PG)), X1 = Math.max(...xs(PG));
before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); fs.mkdirSync(notesDir(), { recursive: true });
  const now = Date.now();
  for (const id of IDS) fs.writeFileSync(entryFile(id), JSON.stringify({ pages: [{ ...PG, id: 'pg' + id }] }));
  fs.writeFileSync(path.join(notesDir(), 'journal.json'), JSON.stringify({ v: 1, entries: IDS.map((id, i) => ({ id, title: id, created: now - i, updated: now - i, preview: '' })) }));
});
after(teardown);

// layer false: no canvas can be had for the drag's layer (its context comes back null, as when the memory is spent),
// so liftLayer falls back to moving the items on every move.
async function cutShort(id, layer) {
  const ctx = await newContext(PORTRAIT);
  try {
    const p = await ctx.newPage(), frame = await openJournal(p);
    await frame.evaluate((i) => openEntry(i), id);   // eslint-disable-line no-undef
    await frame.waitForFunction((i) => curId === i && pad.inkBoxes().strokes.length === 10, id);   // eslint-disable-line no-undef
    await drawMode(frame);
    await frame.waitForFunction(() => document.querySelector('.pan-ink').width > 0);
    await frame.evaluate(DRAG);
    await frame.evaluate(() => document.querySelector('.pan-tool[data-tool="select"]').click());
    await p.waitForTimeout(1200);   // the open's own save settled
    await frame.evaluate(async ([x, w]) => { const [ax, ay] = __drag.at(x - 0.03, 0.27), [bx, by] = __drag.at(x + w + 0.03, 0.33);   // eslint-disable-line no-undef
      await __drag.run(Array.from({ length: 7 }, (_, i) => [ax + (bx - ax) * i / 6, ay + (by - ay) * i / 6])); }, [X0, X1 - X0]);   // eslint-disable-line no-undef
    assert.ok(await frame.evaluate(() => !!pad.inkBoxes().sel), 'CONTROL: the line is selected');   // eslint-disable-line no-undef
    // The finger goes down on the selection and drags it 1.3 page widths to the right, far past the edge. No lift.
    const during = await frame.evaluate(async ([layer, x]) => {
      const ink = document.querySelector('.pan-ink'), raf = () => new Promise((r) => requestAnimationFrame(r));
      const pe = (t, [cx, cy]) => ink.dispatchEvent(new PointerEvent(t, { pointerId: 31, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true, composed: true, clientX: cx, clientY: cy, buttons: 1, pressure: 0.5, width: 20, height: 20 }));
      const ce = Document.prototype.createElement; let made = 0;
      if (!layer) Document.prototype.createElement = function (t, o) { const e = ce.call(this, t, o); if (String(t).toLowerCase() === 'canvas') { made++; e.getContext = () => null; } return e; };
      try { const [ax, ay] = __drag.at(x, 0.3), [bx] = __drag.at(x + 1.3, 0.3);   // eslint-disable-line no-undef
        pe('pointerdown', [ax, ay]);
        for (let i = 1; i <= 12; i++) { await raf(); pe('pointermove', [ax + (bx - ax) * i / 12, ay]); }
        await raf();
      } finally { Document.prototype.createElement = ce; }
      const b = pad.inkBoxes();   // eslint-disable-line no-undef
      return { made, maxX: Math.max(...b.strokes.map((s) => s.x + s.w)) }; }, [layer, (X0 + X1) / 2]);
    if (layer) assert.ok(during.maxX <= 1 + EXACT, `CONTROL: with a layer the items wait for the drop (${during.maxX})`);
    else { assert.ok(during.made > 0, 'CONTROL: the layer\'s canvas was asked for and refused');
      assert.ok(during.maxX > 1.5, `CONTROL: no layer, so the items already moved past the page edge (${during.maxX})`); }
    // The drag is cut short: the pen tool is picked while the finger is still down (clearSelection).
    await frame.evaluate(() => document.querySelector('.pan-tool[data-tool="pen"]').click());
    const mem = await frame.evaluate(() => { const b = pad.inkBoxes(); return { sel: b.sel, maxX: Math.max(...b.strokes.map((s) => s.x + s.w)), minX: Math.min(...b.strokes.map((s) => s.x)) }; });   // eslint-disable-line no-undef
    assert.equal(mem.sel, null, 'the selection ended');
    assert.ok(mem.maxX <= 1 + EXACT && mem.minX >= -EXACT, `the writing is inside the page (${mem.minX} to ${mem.maxX})`);
    assert.ok(Math.abs(mem.maxX - 1) <= EXACT, `against the edge it was dragged past (${mem.maxX})`);
    await waitFor(() => { const d = onDisk(id); return !!d && d.strokes.length === PG.strokes.length && Math.abs(Math.max(...xs(d)) - X1) > EXACT; }, 'the move was saved', { timeoutMs: 15000 });
    const d = onDisk(id);
    assert.ok(Math.min(...xs(d)) >= -EXACT && Math.max(...xs(d)) <= 1 + EXACT, `the stored writing is inside the page (${Math.min(...xs(d))} to ${Math.max(...xs(d))})`);
    assert.ok(Math.abs(Math.max(...xs(d)) - 1) <= EXACT, `and against that edge (${Math.max(...xs(d))})`);
    assert.ok(await frame.evaluate(([x, y]) => __drag.inkAt(x, y), d.strokes[0].p[5]), 'and it is drawn where it is stored');   // eslint-disable-line no-undef
    await frame.evaluate(() => document.querySelector('.pan-undo').click());
    await waitFor(() => { const e = onDisk(id); return !!e && Math.abs(Math.max(...xs(e)) - X1) <= EXACT; }, 'one undo puts it back where it started', { timeoutMs: 15000 });
  } finally { await ctx.close(); }
}

test('no layer (canvas memory fallback): a drag past the edge cut short by a tool change ends inside the page and is saved', { skip, timeout: 180000 },
  () => cutShort(IDS[0], false));
test('CONTROL with a layer: the same cut ends inside the page and is saved', { skip, timeout: 180000 }, () => cutShort(IDS[1], true));
