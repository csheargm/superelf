// 两台设备同改一页，两边的笔画都保留 · Two devices (or tabs) editing ONE page keep both edits (docs/adr/0057).
// In a REAL browser on a throwaway root (helpers-note-link: never the live node): two browser contexts are two devices
// (each its own IndexedDB, so its own local-first store), both open the same one-page note. Each edits the page with
// the real tools — pen, eraser, lasso move, typed text, undo — then both sync; the node's file must hold the union with
// every erase honoured, and a reload on either device shows the same page. A second case does it with both devices
// offline, then back online. Pictures merge by the same id rule (unit: test/ink-merge.test.mjs); not driven here.
// The whole-page last-writer control lives in test/ink-merge.test.mjs ("control: without a tombstone…") and the
// page-store unit tests. PA_E2E_ENGINE=webkit runs it in Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, drawMode, textMode } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';
import { readNoteJson } from '../lib/page-store.mjs';

const line = (y, c) => ({ c, w: 0.004, p: Array.from({ length: 12 }, (_, i) => [Math.round((0.15 + i * 0.05) * 1e4) / 1e4, y, 0.5]) });
const SEED = [line(0.2, '#111111'), line(0.5, '#222222')];   // legacy strokes: no ids (an old note)
const file = (id) => path.join(notesDir(), `entry-${id}.json`);
const seed = (id) => {
  fs.writeFileSync(file(id), JSON.stringify({ pages: [{ id: id + 'p', strokes: SEED, images: [], pageHtml: '<div>BASE</div>' }] }));
  fs.writeFileSync(path.join(notesDir(), 'journal.json'), JSON.stringify({ v: 1, entries: [{ id, title: '', created: Date.now() - 1000, updated: Date.now() - 1000, preview: '' }] }));
};
before(async () => { if (skip) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); fs.mkdirSync(notesDir(), { recursive: true }); });
after(teardown);

// A point on the live page, normalised by the page WIDTH in both axes (the stroke model), in page coordinates.
async function at(p, frame, nx, ny) {
  const box = await p.locator('#fr').boundingBox();
  const r = await frame.evaluate(() => { const b = document.querySelector('.pan-ink').getBoundingClientRect(); return { l: b.left, t: b.top, w: b.width }; });
  return { x: box.x + r.l + nx * r.w, y: box.y + r.t + ny * r.w };
}
const tool = (frame, t) => frame.evaluate((x) => document.querySelector(`.pan-tool[data-tool="${x}"]`).click(), t);
async function drag(p, a, b) { await p.mouse.move(a.x, a.y); await p.mouse.down(); await p.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 }); await p.mouse.move(b.x, b.y, { steps: 4 }); await p.mouse.up(); }
const pen = async (p, frame, y) => { await drawMode(frame); await tool(frame, 'pen'); await drag(p, await at(p, frame, 0.2, y), await at(p, frame, 0.6, y)); };
const sync = (p) => p.evaluate(() => PALocalSave.syncNow());   // eslint-disable-line no-undef -- the shell's own store, as its 5 s tick would
const strokes = () => readNoteJson(file(cur)).pages[0].strokes;
let cur = '';

async function device() {
  const ctx = await newContext({ viewport: { width: 820, height: 1180 } }); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '0'); } catch { /* app frame */ } });
  const frame = await openJournal(p); await drawMode(frame);
  return { ctx, p, frame };
}

for (const offline of [false, true]) test(`two devices edit one page with pen, eraser, lasso, text and undo: the union is kept, erases honoured${offline ? ' (both offline, then synced)' : ''}`, { skip, timeout: 180000 }, async () => {
  cur = offline ? 'mo' : 'mm'; seed(cur);
  const A = await device(), B = await device();
  try {
    if (offline) { await A.ctx.setOffline(true); await B.ctx.setOffline(true); }
    await pen(A.p, A.frame, 0.8);                                                // A: a new stroke
    await pen(B.p, B.frame, 0.9);                                                // B: a new stroke on the same page
    await tool(A.frame, 'erase'); const e = await at(A.p, A.frame, 0.4, 0.2); await A.p.mouse.click(e.x, e.y);   // A erases seed line 1
    await tool(B.frame, 'select');                                               // B lassoes seed line 2 and moves it down
    await drag(B.p, await at(B.p, B.frame, 0.1, 0.46), await at(B.p, B.frame, 0.8, 0.54));
    await drag(B.p, await at(B.p, B.frame, 0.4, 0.5), await at(B.p, B.frame, 0.4, 0.65));
    await pen(B.p, B.frame, 1.0);                                                // B: one more stroke, then undoes it
    await B.frame.evaluate(() => document.querySelector('.pan-undo').click());
    await textMode(A.frame); await A.frame.evaluate(() => { const t = document.querySelector('.pan-textlayer'); const r = document.createRange(); r.selectNodeContents(t); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
    await A.frame.evaluate(() => document.execCommand('insertParagraph')); await A.frame.evaluate(() => document.execCommand('insertText', false, 'FROM-A'));   // a new paragraph at the end, the same in both engines
    await textMode(B.frame); await B.frame.evaluate(() => { const t = document.querySelector('.pan-textlayer'); const r = document.createRange(); r.selectNodeContents(t); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
    await B.frame.evaluate(() => document.execCommand('insertParagraph')); await B.frame.evaluate(() => document.execCommand('insertText', false, 'FROM-B'));   // a new paragraph at the end, the same in both engines
    for (const d of [A, B]) await drawMode(d.frame);
    for (const d of [A, B]) await d.frame.evaluate(async () => { await pad.flush(); });   // eslint-disable-line no-undef -- the Journal's pad, flushed as a note switch would
    if (offline) { assert.notEqual(await sync(A.p), 'ok'); await A.ctx.setOffline(false); await B.ctx.setOffline(false); }
    assert.equal(await sync(A.p), 'ok'); assert.equal(await sync(B.p), 'ok'); assert.equal(await sync(A.p), 'ok');
    await waitFor(() => { try { return strokes().length === 3; } catch { return false; } }, 'three strokes on the node', { timeoutMs: 20000 });
    const s = strokes(), ys = s.map((x) => x.p[0][1]).sort();
    assert.equal(s.filter((x) => x.c === '#111111').length, 0, 'A\'s erase is honoured');
    const moved = s.find((x) => x.c === '#222222'); assert.ok(moved && moved.p[0][1] > 0.55, 'B\'s lasso move is kept, once: ' + JSON.stringify(ys));
    assert.equal(s.filter((x) => x.c !== '#111111' && x.c !== '#222222').length, 2, 'both new pen strokes kept; B\'s undone stroke is gone');
    // Typed text changed on both devices: one version stays on the page, the other is a Conflict copy right after it (ADR 0065).
    const pg = readNoteJson(file(cur)).pages, html = pg[0].pageHtml, copy = (pg[1] || {}).pageHtml || '';
    assert.equal(pg.length, 2, 'the page and its copy');
    assert.ok((html + copy).includes('FROM-A') && (html + copy).includes('FROM-B') && html.split('BASE').length === 2, 'both typed versions kept, one per page: ' + html + ' | ' + copy);
    for (const d of [A, B]) {   // a reload on each device shows the node's union
      const f = await openJournal(d.p); await drawMode(f);
      // The open reads the node after the frame boots; openJournal only waits a guessed 300 ms (its PANotesBoot wait
      // is a no-op), so wait for the read itself, bounded. CI run 49169973127 (webkit 2/3) read the text before it.
      const both = () => { const t = document.querySelector('.pan-textlayer').textContent; return (t.includes('FROM-A') || t.includes('FROM-B')) && document.querySelector('.pan-lbl').dataset.page === '1 / 2'; };
      await f.waitForFunction(both, null, { timeout: 15000 }).catch(() => { /* reported by the assert below, with the text */ });
      const n = await f.evaluate(() => document.querySelector('.pan-textlayer').textContent);
      // The wait above only reports; the copy is asserted here (nightly review 2026-12-19: a device that never got the
      // Conflict copy passed, its page text alone matched). The counter names two pages and the second one shows the copy's text.
      assert.equal(await f.evaluate(() => document.querySelector('.pan-lbl').dataset.page), '1 / 2', 'the reloaded device has the page and its Conflict copy');
      const copyText = readNoteJson(file(cur)).pages[1].pageHtml.replace(/<[^>]+>/g, '');
      await f.evaluate(() => pad.goPage(1));   // eslint-disable-line no-undef -- the Journal's pad
      await f.waitForFunction((t) => document.querySelector('.pan-textlayer').textContent === t, copyText, { timeout: 15000 }).catch(() => { /* reported by the assert below, with the text */ });
      assert.equal(await f.evaluate(() => document.querySelector('.pan-textlayer').textContent), copyText, 'its second page shows the copy\'s text, as the node holds it');
      assert.ok(n === readNoteJson(file(cur)).pages[0].pageHtml.replace(/<[^>]+>/g, ''), 'the reloaded page shows the node\'s page: ' + n);
    }
  } finally { await A.ctx.close(); await B.ctx.close(); }
});

test('undo by ids: draw, move an old stroke, undo twice puts it back where it was (GPT r2: no shared snapshot object)', { skip, timeout: 120000 }, async () => {
  cur = 'mu'; seed(cur);
  const A = await device();
  try {
    await pen(A.p, A.frame, 0.8);
    await tool(A.frame, 'select');
    await drag(A.p, await at(A.p, A.frame, 0.1, 0.46), await at(A.p, A.frame, 0.8, 0.54));
    await drag(A.p, await at(A.p, A.frame, 0.4, 0.5), await at(A.p, A.frame, 0.4, 0.65));
    for (let i = 0; i < 2; i++) await A.frame.evaluate(() => document.querySelector('.pan-undo').click());
    await A.frame.evaluate(async () => { await pad.flush(); });   // eslint-disable-line no-undef
    assert.equal(await sync(A.p), 'ok');
    await waitFor(() => { try { const s = strokes(); return s.length === 2 && s.find((x) => x.c === '#222222').p[0][1] === 0.5; } catch { return false; } }, 'both seed lines, line 2 back at 0.5, the new stroke undone', { timeoutMs: 20000 });
  } finally { await A.ctx.close(); }
});
