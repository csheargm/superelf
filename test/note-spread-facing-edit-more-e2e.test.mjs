// 双页两边都能编辑（续）· The facing page takes the FIRST press with work still unsaved on the live page, from a finger tap, and
// offline (owner PC 2026-12-17; the slot sweep itself is test/note-spread-facing-edit-e2e.test.mjs). Generated days d0 (1 page),
// d1 (2 pages), d2 (1 page, today), each page with one seeded stroke and a typed line. Results are read from the notes ON DISK,
// and again after the page is reloaded. Engines: Chromium (default) and WebKit (PA_E2E_ENGINE=webkit). The finger is in-page
// touch PointerEvents (as test/note-spread-lastsheet-e2e). Throwaway root, generated data, never a live node.
// INVARIANTS: every edit lands once, on the page it was made on; work on the live page is never lost or doubled by a press
// on the facing page; offline, a press on the next day either opens it (and the edit lands there) or is refused with a word.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, textMode } from './helpers-note-link.mjs';
import { readNoteJson } from '../lib/page-store.mjs';

const ENGINE = process.env.PA_E2E_ENGINE || 'chromium';
const PCS = [1, 2, 1];                           // pages per day, oldest first; the last day is today
const ids = PCS.map((_, i) => `d${i}`);
const today = new Date(); today.setHours(9, 0, 0, 0);
const createdOf = (i) => today.getTime() - (PCS.length - 1 - i) * 864e5;
const tooEarly = new Date(createdOf(0)).getFullYear() !== today.getFullYear() ? 'needs three days of this year (runs from Jan 3)' : false;
const WAIT_MS = 15000;   // a day's open, a save, under load: as the other spread suites (guessed margin)
const VP = { width: 1280, height: 800 };
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const f of fs.readdirSync(d)) if (/^entry-.*\.json$/.test(f)) fs.unlinkSync(path.join(d, f));   // throwaway root only
  const rows = PCS.map((n, i) => { const id = ids[i], created = createdOf(i);
    const pages = Array.from({ length: n }, (_, j) => ({ id: `${id}p${j}`, created, updated: created, images: [], pageHtml: `<p>Day ${i + 1}, page ${j + 1}.</p>`,
      strokes: [{ id: `${id}p${j}s0`, c: '#2040c0', w: 0.01, p: [[0.1, 0.3, 0.5], [0.5, 0.31, 0.5], [0.9, 0.3, 0.5]] }] }));
    fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created, updated: created, pages }));
    return { id, title: '', created, updated: created, preview: '', pc: n }; });
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: rows }));
}
// id → ['<strokes>s <html words>', …] per page, from disk.
function disk() { const out = {};
  for (const f of fs.readdirSync(notesDir())) { if (!/^entry-.*\.json$/.test(f)) continue;
    try { const j = readNoteJson(path.join(notesDir(), f)); out[j.id] = (j.pages || []).map((p) => `${(p.strokes || []).length}s${(String(p.pageHtml || '').match(/Qz\w+/g) || []).map((w) => ' ' + w).join('')}`); }
    catch { /* a half-written file: read again on the next poll */ } }
  return out; }
const SEEDED = () => Object.fromEntries(ids.map((id, i) => [id, Array.from({ length: PCS[i] }, () => '1s')]));
async function diskIs(page, want, what) { let got = null;
  for (const t0 = Date.now(); Date.now() - t0 < WAIT_MS;) { got = disk(); if (JSON.stringify(got) === JSON.stringify(want)) return; await page.waitForTimeout(200); }
  assert.deepEqual(got, want, what); }

before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);

async function open(ctx) {
  const page = await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(String(e && e.message || e)));
  await page.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* the app's sandboxed frame has no storage */ } });
  const frame = await openJournal(page);
  await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) })).catch(() => { /* no tips module */ });
  const fr = await page.locator('#fr').boundingBox();
  const quiet = () => frame.waitForFunction(() => !document.querySelector('.pnsp-leaf') && !document.querySelector('.pan-lock.on'), null, { timeout: WAIT_MS, polling: 50 });
  // A day opened from the list, at its first page, laid out as a spread. inked: the facing picture must show a page with the
  // seeded stroke (the next day's copy, once read), never the empty sheet, so the press is on the slot meant.
  const day = async (id, inked = false) => { await frame.evaluate((id) => openEntry(id), id); await frame.waitForFunction((id) => curId === id && pad.inkBoxes().cur === 0, id, { timeout: WAIT_MS });
    await frame.waitForFunction((inked) => { const p = document.querySelector('.pnsp-pic'); if (!p || p.style.display !== 'block') return false; if (!inked) return true;
      const w = p.width, cx = p.getContext('2d'), d = cx.getImageData(Math.round(w * 0.3), Math.round(w * 0.29), Math.round(w * 0.4), Math.max(1, Math.round(w * 0.03))).data;
      for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 140 && d[i] < 110 && d[i + 3] > 0) return true; return false; }, inked, { timeout: WAIT_MS, polling: 100 });
    await quiet(); await page.waitForTimeout(400); };
  const tool = (t) => frame.evaluate((t) => document.querySelector(`.pan-tool[data-tool=${t}]`).click(), t);
  // A slot's screen point (page coords) at fractions of its box: side 0 the live left page, 1 the facing picture.
  const at = async (side, fx, fy) => { const b = await frame.evaluate((s) => { const el = document.querySelector(s ? '.pnsp-pic' : '.pan-ink'), r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }, side);
    return { x: fr.x + b.x + b.w * fx, y: fr.y + b.y + b.h * fy }; };
  const stroke = async (side, fy) => { const p0 = await at(side, 0.2, fy), p1 = await at(side, 0.7, fy + 0.02);
    await page.mouse.move(p0.x, p0.y); await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(p0.x + (p1.x - p0.x) * i / 10, p0.y + (p1.y - p0.y) * i / 10);
    await page.mouse.up(); };
  // A finger tap (touch PointerEvents in the page) on the facing picture, at fractions of its box.
  const fingerTap = (fx, fy) => frame.evaluate(([fx, fy]) => { const r = document.querySelector('.pnsp-pic').getBoundingClientRect(), x = r.left + r.width * fx, y = r.top + r.height * fy, tgt = document.elementFromPoint(x, y);
    const ev = (ty) => new PointerEvent(ty, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 95, isPrimary: true, clientX: x, clientY: y, width: 30, height: 30, pressure: ty === 'pointerup' ? 0 : 0.5, buttons: ty === 'pointerup' ? 0 : 1 });
    tgt.dispatchEvent(ev('pointerdown')); tgt.dispatchEvent(ev('pointerup')); return tgt.className; }, [fx, fy]);
  const caret = () => frame.waitForFunction(() => { const a = document.activeElement; return !!(a && a.closest && a.closest('.pan-textlayer')); }, null, { timeout: WAIT_MS, polling: 50 });
  const typeWord = async (w) => { await caret(); await page.keyboard.type(w); await page.waitForTimeout(150); await frame.evaluate(() => { const t = document.querySelector('.pan-textlayer'); if (t) t.blur(); }); };
  const flush = () => frame.evaluate(() => pad.flush());
  return { page, frame, errs, day, tool, stroke, fingerTap, typeWord, flush, quiet };
}

test(`${ENGINE} spread, mouse: a press on the facing page with unsaved ink on the live page keeps both, on disk and after a reload`, { skip: skip || tooEarly, timeout: 300000 }, async () => {
  seed(); const ctx = await newContext({ viewport: VP });
  try {
    let A = await open(ctx); const want = SEEDED();
    // 1) d0 (one page): the right shows the NEXT DAY d1#1. Ink on the live page, then at once a stroke on d1's page.
    await A.day('d0', true); await A.tool('pen');
    await A.stroke(0, 0.55); await A.stroke(1, 0.6);   // no flush between: the live page's stroke is still unsaved
    await A.frame.waitForFunction(() => curId === 'd1', null, { timeout: WAIT_MS });
    want.d0[0] = '2s'; want.d1[0] = '2s';
    await A.flush(); await diskIs(A.page, want, 'd0#1 kept its new stroke; the press went on as a stroke on d1#1, once');
    // 2) d1 (two pages): the right is this note's page 2. Ink on the left, then a stroke on the right.
    await A.day('d1', true); await A.tool('pen');
    await A.stroke(0, 0.7); await A.stroke(1, 0.6);
    want.d1[0] = '3s'; want.d1[1] = '2s';
    await A.flush(); await diskIs(A.page, want, 'both pages of d1 took their stroke');
    // 3) d2 (today, one page): the right is the empty next sheet. Ink on the left, then a click there in T and a word.
    await A.day('d2'); await A.tool('pen'); await A.stroke(0, 0.55);
    await textMode(A.frame); const p = await (async () => { const r = await A.frame.evaluate(() => { const e = document.querySelector('.pnsp-pic').getBoundingClientRect(); return { x: e.left + e.width * 0.3, y: e.top + e.height * 0.4 }; }); const f = await A.page.locator('#fr').boundingBox(); return { x: f.x + r.x, y: f.y + r.y }; })();
    await A.page.mouse.click(p.x, p.y); await A.typeWord('Qzsheet');
    want.d2[0] = '2s'; want.d2[1] = '0s Qzsheet';
    await A.flush(); await diskIs(A.page, want, 'the sheet became d2#2 and holds the word; d2#1 kept its stroke');
    assert.deepEqual(A.errs, [], 'no page error');
    // 4) Reloaded: the same notes come back from the node, nothing lost, nothing doubled.
    await A.page.close(); A = await open(ctx);
    for (const id of ids) { await A.day(id);
      const got = await A.frame.evaluate(async () => { const out = []; const n = pad.inkBoxes().pages; for (let i = 0; i < n; i++) { await pad.goPage(i); out.push(pad.inkBoxes().strokes.length); } return out; });
      assert.deepEqual(got, want[id].map((s) => parseInt(s, 10)), `${id} after a reload`); }
    assert.deepEqual(disk(), want, 'the disk after the reload');
  } finally { await ctx.close(); }
});

test(`${ENGINE} spread, finger: a tap on each kind of facing page in T places the caret there; in Draw a tap on the next day opens it`, { skip: skip || tooEarly, timeout: 300000 }, async () => {
  seed(); const ctx = await newContext({ viewport: VP, hasTouch: true });
  try {
    const A = await open(ctx); const want = SEEDED();
    // This note's other page (d1#2), the next day's page (d0 → d1#1), the empty next sheet (d2 → d2#2).
    for (const [id, word, note, pg] of [['d1', 'Qzpage', 'd1', 1], ['d0', 'Qzday', 'd1', 0], ['d2', 'Qzsheet', 'd2', 1]]) {
      await A.day(id, id !== 'd2'); await textMode(A.frame);
      const on = await A.fingerTap(0.3, 0.45); assert.match(on, /pnsp-pic/, `${id}: the tap fell on the facing picture`);
      await A.typeWord(word);
      if (note === 'd2') want.d2[1] = '0s';
      want[note][pg] += ' ' + word;
      await A.flush(); await diskIs(A.page, want, `${id}: the word typed after the tap is on ${note}#${pg + 1}`); }
    // Draw: a finger tap on the next day's page opens that day (a finger never draws); nothing is written.
    await A.day('d0', true); await A.tool('pen'); await A.fingerTap(0.5, 0.5);
    await A.frame.waitForFunction(() => curId === 'd1' && pad.inkBoxes().cur === 0, null, { timeout: WAIT_MS });
    await A.flush(); await diskIs(A.page, want, 'a Draw tap opened the day and wrote nothing');
    assert.deepEqual(A.errs, [], 'no page error');
  } finally { await ctx.close(); }
});

test(`${ENGINE} spread, mouse, offline: the empty sheet takes the stroke; the next day opens or says why; nothing lost or misplaced`, { skip: skip || tooEarly, timeout: 300000 }, async () => {
  seed(); const ctx = await newContext({ viewport: VP });
  try {
    const A = await open(ctx); const want = SEEDED();
    // The empty next sheet needs no network: offline it becomes d2#2 with the stroke, saved once the network is back.
    await A.day('d2'); await A.tool('pen');
    await ctx.setOffline(true);
    const before = disk(); await A.stroke(0, 0.55); await A.stroke(1, 0.6); await A.flush().catch(() => { /* offline: the save fails and is kept */ }); await A.page.waitForTimeout(800);
    assert.equal(await A.frame.evaluate(() => pad.inkBoxes().pages), 2, 'offline, the sheet became the note\'s second page');
    assert.deepEqual(disk(), before, 'really offline: nothing reached the node yet');
    await ctx.setOffline(false); await A.flush();
    want.d2[0] = '2s'; want.d2.push('1s');
    await diskIs(A.page, want, 'back online: both strokes of d2 on disk, on their pages');
    // The next day's page offline: the day opens from its copy and takes the stroke, or the open fails and says so; the
    // live page's unsaved stroke is kept either way and nothing lands on another note.
    await A.day('d0', true); await A.tool('pen');
    await ctx.setOffline(true);
    await A.stroke(0, 0.55); await A.stroke(1, 0.6);
    const how = await A.frame.waitForFunction(() => curId === 'd1' ? 'opened' : (document.querySelector('.pan-flash.on') ? 'said: ' + document.querySelector('.pan-flash.on').textContent : null), null, { timeout: WAIT_MS, polling: 100 }).then((h) => h.jsonValue());
    console.log(`OFFLINE ${ENGINE} next-day press: ${how}`);
    await A.page.waitForTimeout(1500); await ctx.setOffline(false); await A.page.waitForTimeout(500);
    await A.flush();
    want.d0[0] = '2s'; if (how === 'opened') want.d1[0] = '2s';
    await diskIs(A.page, want, `offline next-day press (${how}): d0 kept its stroke, the press's stroke only on d1#1 if d1 opened`);
    assert.deepEqual(A.errs, [], 'no page error');
  } finally { await ctx.close(); }
});
