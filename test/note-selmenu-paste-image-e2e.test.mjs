// 选区菜单粘贴图片 · The handwriting selection's ⋯ menu shows Paste whenever the pad's clipboard holds something, a copied
// PICTURE included (syncPasteRows), but its Paste ran pasteSel, which knows only a copied selection: over a copied picture
// it pasted nothing and said "nothing to paste" (nightly review 2026-12-17). It now runs the one Paste every other
// control runs (pasteAny). The user flow, in a real browser: copy a picture from its own menu, select a line of writing,
// open its menu, press Paste: the picture is pasted, selected, and saved.
// On a throwaway root (helpers-note-link: never a live node) with a generated page and a generated picture.
// PA_E2E_ENGINE=webkit runs it in iPad Safari's engine. [webkit-ci]
// R11 searched: "selpasteopt", "data-sel", "pasteAny" in test/ (note-paste-place-e2e covers the toolbar and the pill).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { skip, setup, teardown, newContext, openJournal, notesDir, drawMode } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';
import { readNoteJson } from '../lib/page-store.mjs';
import { DRAG, densePage, solidPng } from './helpers-select-drag.mjs';

const ID = 'selpaste', IM = { id: 'img0', path: 'uploads/selpaste0.png', photoStyle:{frame:'white',angle:-6}, x: 0.3, y: 0.5, w: 0.2, h: 0.15 };
const PG = { ...densePage({ lines: 1, perLine: 10, y0: 0.3 }), images: [IM] };   // a line of writing (x 0.30-0.44, y ~0.30) and a picture below it
const entryFile = () => path.join(notesDir(), `entry-${ID}.json`);
const onDisk = () => { try { return readNoteJson(entryFile()).pages[0]; } catch { return null; /* mid-write: the next poll reads it */ } };
before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); fs.mkdirSync(notesDir(), { recursive: true });
  const up = path.join(path.dirname(path.dirname(notesDir())), 'uploads'); fs.mkdirSync(up, { recursive: true });
  fs.writeFileSync(path.join(up, 'selpaste0.png'), solidPng(zlib, 800, 600));
  const now = Date.now();
  fs.writeFileSync(entryFile(), JSON.stringify({ pages: [PG] }));
  fs.writeFileSync(path.join(notesDir(), 'journal.json'), JSON.stringify({ v: 1, entries: [{ id: ID, title: '', created: now, updated: now, preview: '' }] }));
});
after(teardown);

// A finger tap at a page point, and a finger drag from one page point to another (helpers-select-drag __drag).
const tap = (f, x, y) => f.evaluate(([x, y]) => __drag.run([__drag.at(x, y), __drag.at(x, y)]), [x, y]);   // eslint-disable-line no-undef
const drag = (f, x, y, x2, y2) => f.evaluate(([x, y, x2, y2]) => { const a = __drag.at(x, y), b = __drag.at(x2, y2);   // eslint-disable-line no-undef
  return __drag.run(Array.from({ length: 7 }, (_, i) => [a[0] + (b[0] - a[0]) * i / 6, a[1] + (b[1] - a[1]) * i / 6])); }, [x, y, x2, y2]);   // eslint-disable-line no-undef
const flash = (f) => f.evaluate(() => (document.querySelector('.pan-flash.on') || {}).textContent || '');

test('a copied picture, then Paste from a handwriting selection\'s menu: the picture is pasted, selected and saved', { skip, timeout: 180000 }, async () => {
  const ctx = await newContext({ viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2, hasTouch: true });
  try {
    const p = await ctx.newPage(), frame = await openJournal(p); await drawMode(frame);
    await frame.waitForFunction(() => document.querySelector('.pan-ink').width > 0);
    await frame.evaluate(DRAG);
    await frame.evaluate(() => { PATips.dismiss(); document.querySelector('.pan-tool[data-tool="select"]').click(); });   // eslint-disable-line no-undef
    await p.waitForTimeout(1200);   // the picture decoded, the open's own save settled
    // 1. The picture: a tap selects it, its ⋯ handle (top right) opens its menu, Copy.
    await tap(frame, IM.x + IM.w / 2, IM.y + IM.h / 2);
    await tap(frame, IM.x + IM.w, IM.y);
    await frame.locator('.pan-imgpop.on [data-img="copy"]').click();
    assert.match(await flash(frame), /Image copied|已复制图片/, 'CONTROL: the picture is on the pad\'s clipboard');
    // 2. The writing: a box around the line selects it, its ⋯ handle opens the selection's menu.
    await drag(frame, 0.27, 0.27, 0.47, 0.34);
    const sel = await frame.evaluate(() => pad.inkBoxes().sel);   // eslint-disable-line no-undef
    assert.ok(sel && sel.y < 0.4, `CONTROL: the line of writing is selected (${JSON.stringify(sel)})`);
    await tap(frame, sel.x + sel.w, sel.y);
    const row = frame.locator('.pan-selpop.on .pan-selpasteopt');
    assert.ok(await row.isVisible(), 'the selection\'s menu offers Paste while a picture is copied');
    // 3. Paste.
    await row.click();
    assert.doesNotMatch(await flash(frame), /Nothing to paste|没有可粘贴的内容/, 'Paste does not answer "nothing to paste"');
    await waitFor(() => { const d = onDisk(); return !!d && d.images.length === 2; }, 'the pasted picture is saved', { timeoutMs: 15000 });
    const d = onDisk(), pasted = d.images.find((im) => im.id !== IM.id && !(Math.abs(im.x - IM.x) < 1e-4 && Math.abs(im.y - IM.y) < 1e-4)) || d.images[1];
    assert.equal(pasted.path, IM.path, 'it is the copied picture'); assert.ok(Math.abs(pasted.w - IM.w) < 1e-4 && Math.abs(pasted.h - IM.h) < 1e-4, 'at its size');
    assert.deepEqual(pasted.photoStyle,IM.photoStyle,'a copy retains its frame and rotation');
    assert.equal(d.strokes.length, PG.strokes.length, 'the writing is untouched');
    const now = await frame.evaluate(() => pad.inkBoxes().sel);   // eslint-disable-line no-undef
    assert.ok(now && Math.abs(now.w - IM.w) < 1e-3 && Math.abs(now.x - pasted.x) < 1e-3, `the pasted picture is the selection now (${JSON.stringify(now)})`);
    assert.deepEqual(await frame.evaluate(() => window.__errs || []), []);
  } finally { await ctx.close(); }
});
