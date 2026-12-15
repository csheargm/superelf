// 夜间审查 2026-12-15 的三处笔记问题 · Three note findings of the 2026-12-15 nightly review, in a REAL browser (R6):
//   1. a quick finger loop that starts on a link and ends where it began was dropped and the link opened;
//   2. a page drawn ahead kept its grey placeholders for photos decoded since, when another photo of the page never loads;
//   3. a turn into the two-page view kept the single-page day previews beside the spread's own.
// The served page gets test-only hooks (a route; the product file is not changed): what the pad holds drawn ahead, the open
// note, and every link the pad opened. Throwaway root (helpers-note-link), generated data, never the live node.
// PA_E2E_ENGINE=webkit runs iPad Safari's engine.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, TARGET } from './helpers-note-link.mjs';

const Y = new Date().getFullYear(), at = (m, d, h) => new Date(Y, m - 1, d, h).getTime();
const tooEarly = Date.now() < at(1, 4, 0) ? 'needs three earlier days in this year (runs from Jan 4)' : false;
const stroke = (id, y) => ({ id, t: 'pen', c: '#1a1a1a', w: 0.004, p: [[0.1, y, 0.5], [0.3, y + 0.01, 0.5], [0.5, y, 0.5]] });
const LINK = `<div><a href="${TARGET}" target="_blank" rel="noopener noreferrer">LINKWORD LINKWORD LINKWORD</a></div>`;
// Three days; the last (the one the book opens on, at its last page) has three pages and a link on the last.
const DAYS = [['d1', 2], ['d2', 1], ['d3', 3]];
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  const rows = DAYS.map(([id, n], i) => {
    const created = at(1, 1 + i, 9), updated = at(1, 1 + i, 10);
    const pages = Array.from({ length: n }, (_, j) => ({ id: `${id}p${j}`, created, updated: created, strokes: [stroke(`${id}p${j}s`, 1.0 + j * 0.05)], images: [],
      pageHtml: id === 'd3' && j === n - 1 ? LINK : `<div>${id}p${j}</div>` }));
    fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created, updated, pages }));
    return { id, title: '', created, updated, preview: '', pc: n };
  });
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: rows }));
}
before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); seed(); });
after(teardown);

const HOOKS = [
  ['function dropPageShots(){', 'window.__held=()=>({f:!!peekShots.f,b:!!peekShots.b,shots:pageShots.length}); function dropPageShots(){'],
  ['function rebuildCommitted(){', 'window.__nb=()=>NB; function rebuildCommitted(){'],
  ['function openLink(raw){', 'function openLink(raw){ (window.__opened=window.__opened||[]).push(String(raw));'],
];
function instrument(html) { for (const [from, to] of HOOKS) { assert.ok(html.includes(from), `the page still declares ${from}`); html = html.replace(from, to); } return html; }
async function open(viewport, store = {}) {
  const ctx = await newContext({ viewport, deviceScaleFactor: 2, hasTouch: true });
  await ctx.route(/\/app\/owner\/notes\/(index\.html)?(\?.*)?$/, async (route) => {
    const resp = await route.fetch(); const body = instrument(await resp.text());
    await route.fulfill({ response: resp, body, headers: { ...resp.headers(), 'content-length': String(Buffer.byteLength(body)) } });
  });
  const p = await ctx.newPage();
  await p.addInitScript((s) => { try { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); } catch { /* the app's sandboxed frame has no storage */ } },
    { pa_yearbook: '1', pa_notescroll: '0', ...store });
  const frame = await openJournal(p, { touch: true });
  await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) })).catch(() => { /* no tips module */ });
  await frame.evaluate(() => { const b = document.querySelector('.pan-tool[data-tool=pen]'); if (b) b.click(); });
  await frame.waitForFunction(() => curId === 'd3' && document.querySelector('.pan-lbl').dataset.page === '3 / 3', null, { timeout: 15000 });
  return { ctx, p, frame };
}
const PORTRAIT = { width: 820, height: 1180 }, LANDSCAPE = { width: 1180, height: 820 };
const idle = (f) => f.waitForTimeout(900);   // the pad's idle work (the pages drawn ahead) has run, as in note-flip-under-e2e
const held = (f) => f.evaluate(() => window.__held());
const turnBack = async (f, lbl) => { await f.evaluate(() => document.querySelector('.pan-prev').click());
  await f.waitForFunction((l) => document.querySelector('.pan-lbl').dataset.page === l && document.querySelector('.pan-flip').style.display !== 'block' && !document.querySelector('.pan-lock.on'), lbl, { timeout: 10000 }); };

// A finger on the link's middle: `loop` draws a circle of 30 px through that point and lifts where it began (12 moves, all
// inside one task: far under the tap's 500 ms); else it lifts at once (a tap).
const finger = (f, loop) => f.evaluate((loop) => {
  const ink = document.querySelector('.pan-ink'), r = document.querySelector('.pan-textlayer a[href]').getClientRects()[0];
  const x0 = r.left + r.width / 2, y0 = r.top + r.height / 2, R = 30;
  const ev = (t, x, y) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 91, isPrimary: true, clientX: x, clientY: y, buttons: t === 'pointerup' ? 0 : 1 });
  ink.dispatchEvent(ev('pointerdown', x0, y0));
  if (loop) for (let k = 1; k < 12; k++) { const a = 2 * Math.PI * k / 12; ink.dispatchEvent(ev('pointermove', x0 + R * (1 - Math.cos(a)), y0 + R * Math.sin(a))); }
  ink.dispatchEvent(ev('pointerup', x0, y0));
}, loop);
const inkOn = (f) => f.evaluate(() => window.__nb().pages[2].strokes.length);
const opened = (f) => f.evaluate(() => (window.__opened || []).slice());

test('[webkit-ci] finger drawing: a quick loop that starts and ends on a link is a stroke, and the link stays shut', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const { ctx, frame } = await open(PORTRAIT, { pa_fingerdraw: '1' });
  try {
    await frame.waitForFunction(() => document.querySelector('.pan-fingerbtn.on, .pan-fingercb:checked') !== null, null, { timeout: 5000 });
    await frame.waitForFunction(() => { const a = document.querySelector('.pan-textlayer a[href]'); return !!a && a.getClientRects().length > 0; }, null, { timeout: 10000 });
    const n0 = await inkOn(frame);
    await finger(frame, true);
    await frame.waitForFunction((n) => window.__nb().pages[2].strokes.length === n + 1, n0, { timeout: 5000 });   // the loop was kept
    assert.deepEqual(await opened(frame), [], 'the loop opened no link');
    // CONTROL (R14): the same finger, lifted at once on the same spot, IS a tap: the link opens and no dot is kept.
    await finger(frame, false);
    await frame.waitForFunction(() => (window.__opened || []).length === 1, null, { timeout: 5000 });
    assert.deepEqual(await opened(frame), [TARGET]);
    assert.equal(await inkOn(frame), n0 + 1, 'the tap left no ink');
  } finally { await ctx.close(); }
});

// Page 2 gets two photos this device has not drawn yet: one answers when the test lets it (red), one never loads.
const twoPhotos = (f) => f.evaluate(() => {
  const cv = document.createElement('canvas'); cv.width = 40; cv.height = 40; const x = cv.getContext('2d'); x.fillStyle = '#f00'; x.fillRect(0, 0, 40, 40);
  const url = cv.toDataURL('image/png'), gate = new Promise((r) => { window.__letPhotoIn = r; });
  window.paAttachUrl = (p) => /never/.test(p) ? Promise.resolve({ ok: false }) : gate.then(() => ({ ok: true, dataUrl: url }));
  window.__nb().pages[1].images.push({ id: 'late', path: 'uploads/late.png', x: 0.1, y: 0.2, w: 0.4, h: 0.2 }, { id: 'never', path: 'uploads/never.png', x: 0.1, y: 0.6, w: 0.4, h: 0.2 });
  pad.resize();   // a relayout: the idle warm draws page 2 ahead again, with both placeholders
});
// The live page's ink canvas at a point given in page widths.
const pixel = (f, x, y) => f.evaluate(({ x, y }) => { const c = document.querySelector('.pan-ink'); return [...c.getContext('2d').getImageData(Math.round(c.width * x), Math.round(c.width * y), 1, 1).data].slice(0, 3); }, { x, y });

test('[webkit-ci] a page drawn ahead shows a photo decoded since, though another photo of the page never loads', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const { ctx, frame } = await open(PORTRAIT);
  try {
    await idle(frame);
    await twoPhotos(frame);
    await idle(frame);
    assert.equal((await held(frame)).shots, 1, 'CONTROL: page 2 is drawn ahead while neither photo is in');
    await frame.evaluate(() => window.__letPhotoIn());
    await idle(frame);   // the photo's onload asks for the idle warm
    await turnBack(frame, '2 / 3');
    assert.deepEqual(await pixel(frame, 0.3, 0.3), [255, 0, 0], 'the decoded photo shows on the page turned to, not its placeholder');
    const never = await pixel(frame, 0.3, 0.7);
    assert.notDeepEqual(never, [255, 0, 0], 'CONTROL: the photo that never loads is still a placeholder');
  } finally { await ctx.close(); }
});

test('[webkit-ci] turning the iPad to the two-page view keeps no single-page day preview', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const { ctx, p, frame } = await open(PORTRAIT);
  try {
    await turnBack(frame, '2 / 3'); await turnBack(frame, '1 / 3');
    // CONTROL: on the day's first page the day before is drawn ahead as a preview (a backward swipe shows it).
    await frame.waitForFunction(() => window.__held().b === true, null, { timeout: 30000 });
    await p.setViewportSize(LANDSCAPE);
    await frame.waitForFunction(() => { const c = document.querySelector('.pnsp-pic'); return !!c && c.style.display === 'block'; }, null, { timeout: 15000 });
    // Polled, not a fixed wait: the idle warm puts itself off while a turn or the pen is busy.
    await frame.waitForFunction(() => { const h = window.__held(); return !h.f && !h.b && !h.shots; }, null, { timeout: 15000 }).catch(() => { /* the assert below reports what stayed */ });
    assert.deepEqual(await held(frame), { f: false, b: false, shots: 0 }, 'the spread draws its own pages ahead: no day preview and no single page stays in memory');
  } finally { await ctx.close(); }
});
