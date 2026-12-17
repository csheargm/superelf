// 双页：下一天打开时的按下 · Presses and keys made WHILE the next day opens from a press on its page (review 2026-12-17:
// B1 two quick strokes, B2 a left-page stroke meanwhile, B5 typing at once after a click in T) and a press when the
// picture has no 2D context (B4, iOS canvas-memory pressure). Generated days d0 (1 page), d1 (2 pages), d2 (1 page, today),
// each page with one seeded stroke. d1's fresh read is held HOLD_MS in the page (paLoad), so the open is still running
// when the next press or key comes. Results are read from the notes ON DISK. Engines: Chromium (default) and WebKit
// (PA_E2E_ENGINE=webkit). Throwaway root, generated data, never a live node. The unit-level rules: test/note-spread-press.test.mjs.
// INVARIANTS: every stroke made on the next day's page lands on that day's first page, once; a stroke that cannot be kept
// is said, never dropped silently (R5); keys typed during the open reach that page, in order; a press goes to the page
// its slot holds even when the picture could not be painted.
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
const HOLD_MS = 2500;    // d1's read held back: the reviewer's 2.5 s, longer than two quick strokes or a typed word take
const KEY_MS = 60;       // a fast typist's key gap (the reviewer's 60 ms)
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
  // A day opened from the list at its first page, laid out as a spread; inked: the picture shows the next day's copy (its stroke).
  const day = async (id, inked = false) => { await frame.evaluate((id) => openEntry(id), id); await frame.waitForFunction((id) => curId === id && pad.inkBoxes().cur === 0, id, { timeout: WAIT_MS });
    await frame.waitForFunction((inked) => { const p = document.querySelector('.pnsp-pic'); if (!p || p.style.display !== 'block') return false; if (!inked) return true;
      const w = p.width, cx = p.getContext('2d'), d = cx.getImageData(Math.round(w * 0.3), Math.round(w * 0.29), Math.round(w * 0.4), Math.max(1, Math.round(w * 0.03))).data;
      for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 140 && d[i] < 110 && d[i + 3] > 0) return true; return false; }, inked, { timeout: WAIT_MS, polling: 100 });
    await quiet(); await page.waitForTimeout(400); };
  const tool = (t) => frame.evaluate((t) => document.querySelector(`.pan-tool[data-tool=${t}]`).click(), t);
  const at = async (side, fx, fy) => { const b = await frame.evaluate((s) => { const el = document.querySelector(s ? '.pnsp-pic' : '.pan-ink'), r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }, side);
    return { x: fr.x + b.x + b.w * fx, y: fr.y + b.y + b.h * fy }; };
  // Both ends measured first, so a stroke never re-reads the layout mid-open (the next day may already lie there).
  const stroke = async (p0, p1) => { await page.mouse.move(p0.x, p0.y); await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(p0.x + (p1.x - p0.x) * i / 10, p0.y + (p1.y - p0.y) * i / 10);
    await page.mouse.up(); };
  // d1's reads (the open's fresh read) held HOLD_MS from now; the read-ahead copy the picture shows is already in.
  const holdD1 = () => frame.evaluate((ms) => { const real = paLoad; paLoad = (p, f) => (/entry-d1\b/.test(p) ? new Promise((r) => setTimeout(r, ms)).then(() => real(p, f)) : real(p, f)); }, HOLD_MS);
  const openedD1 = () => frame.waitForFunction(() => curId === 'd1' && pad.inkBoxes().cur === 0 && !document.querySelector('.pnsp-leaf'), null, { timeout: WAIT_MS, polling: 50 });
  // Every flash said meanwhile (the note's word line), from now on.
  const watchFlash = () => frame.evaluate(() => { window.__said = []; const el = () => document.querySelector('.pan-flash');
    const t = setInterval(() => { const e = el(); if (e && e.classList.contains('on') && !window.__said.includes(e.textContent)) window.__said.push(e.textContent); }, 20); window.__saidStop = () => clearInterval(t); });
  const said = () => frame.evaluate(() => window.__said.slice());
  return { page, frame, errs, day, tool, at, stroke, holdD1, openedD1, watchFlash, said, flush: () => frame.evaluate(() => pad.flush()) };
}

test(`${ENGINE} B1: two quick mouse strokes on the next day's page, the second before it opened, both land on that day's first page`, { skip: skip || tooEarly, timeout: 300000 }, async () => {
  seed(); const ctx = await newContext({ viewport: VP });
  try {
    const A = await open(ctx); const want = SEEDED();
    await A.day('d0', true); await A.tool('pen');
    const a0 = await A.at(1, 0.2, 0.55), a1 = await A.at(1, 0.7, 0.57), b0 = await A.at(1, 0.2, 0.7), b1 = await A.at(1, 0.7, 0.72);
    await A.holdD1(); await A.watchFlash();
    const t0 = Date.now(); await A.stroke(a0, a1); await A.stroke(b0, b1); const took = Date.now() - t0;
    assert.ok(took < HOLD_MS, `control: both strokes were made within the held open (${took} ms)`);
    await A.openedD1(); await A.page.waitForTimeout(300);
    want.d1[0] = '3s';
    await A.flush(); await diskIs(A.page, want, 'both strokes on d1#1, once; d1#2 and d0 untouched');
    assert.deepEqual(await A.said(), [], 'nothing to say: nothing lost');
    assert.deepEqual(A.errs, [], 'no page error');
  } finally { await ctx.close(); }
});

test(`${ENGINE} B2: a stroke on the left page while the next day opens is said, not swallowed; the next-day stroke lands once`, { skip: skip || tooEarly, timeout: 300000 }, async () => {
  seed(); const ctx = await newContext({ viewport: VP });
  try {
    const A = await open(ctx); const want = SEEDED();
    await A.day('d0', true); await A.tool('pen');
    const a0 = await A.at(1, 0.2, 0.55), a1 = await A.at(1, 0.7, 0.57), l0 = await A.at(0, 0.2, 0.7), l1 = await A.at(0, 0.7, 0.72);
    await A.holdD1(); await A.watchFlash();
    await A.stroke(a0, a1); await A.stroke(l0, l1);
    await A.openedD1(); await A.page.waitForTimeout(600);
    want.d1[0] = '2s';
    await A.flush(); await diskIs(A.page, want, 'the next-day stroke on d1#1 once; the left stroke made during the open on no note');
    const s = await A.said(); assert.ok(s.some((m) => /没有记下|write it again/.test(m)), `the dropped left stroke is said (R5): ${JSON.stringify(s)}`);
    assert.deepEqual(A.errs, [], 'no page error');
  } finally { await ctx.close(); }
});

test(`${ENGINE} B5: in T, a word typed at once after a click on the next day's page lands there, whole`, { skip: skip || tooEarly, timeout: 300000 }, async () => {
  seed(); const ctx = await newContext({ viewport: VP });
  try {
    const A = await open(ctx); const want = SEEDED();
    await A.day('d0', true); await textMode(A.frame);
    const p = await A.at(1, 0.3, 0.45);
    await A.holdD1(); await A.watchFlash();
    const t0 = Date.now(); await A.page.mouse.click(p.x, p.y); await A.page.keyboard.type('QzEarly', { delay: KEY_MS }); const took = Date.now() - t0;
    assert.ok(took < HOLD_MS, `control: the word was typed while d1's read was still held (${took} ms)`);
    await A.openedD1(); await A.page.waitForTimeout(500);
    await A.frame.evaluate(() => { const t = document.querySelector('.pan-textlayer'); if (t) t.blur(); });
    want.d1[0] = '1s QzEarly';
    await A.flush(); await diskIs(A.page, want, 'the whole word on d1#1; nothing on d0');
    assert.deepEqual(await A.said(), [], 'nothing lost');
    assert.deepEqual(A.errs, [], 'no page error');
  } finally { await ctx.close(); }
});

test(`${ENGINE} B4: with no 2D context for the picture, a press on the note's own page 2 goes there, never to the next day`, { skip: skip || tooEarly, timeout: 300000 }, async () => {
  seed(); const ctx = await newContext({ viewport: VP });
  try {
    const A = await open(ctx); const want = SEEDED();
    await A.day('d0', true);                       // the picture painted the next day ('day')
    await A.frame.evaluate(() => { const g = HTMLCanvasElement.prototype.getContext;   // iOS under canvas-memory pressure (CTX_NULL_WHITE)
      HTMLCanvasElement.prototype.getContext = function (...a) { return this.classList && this.classList.contains('pnsp-pic') ? null : g.apply(this, a); }; });
    await A.day('d1'); await A.tool('pen');
    await A.stroke(await A.at(1, 0.2, 0.6), await A.at(1, 0.7, 0.62));
    await A.page.waitForTimeout(800);
    assert.equal(await A.frame.evaluate(() => curId), 'd1', 'still d1: the press did not open another day');
    want.d1[1] = '2s';
    await A.flush(); await diskIs(A.page, want, 'the stroke on d1#2');
    assert.deepEqual(A.errs, [], 'no page error');
  } finally { await ctx.close(); }
});
