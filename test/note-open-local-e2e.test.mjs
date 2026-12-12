// 看过的日子立即打开，先写的笔画不丢 · A day this device holds opens at once, and ink written before the fresh copy lands
// is kept (coordinator 2026-12-12: "a page they have seen never waits on the server"). In a REAL browser on a throwaway
// root (helpers-note-link: never the live node): three days, every note read from the node held HOLD_MS. Day 2 was read
// once (so the shell's mirror holds it) and then dropped from PANoteVisits, so its instant picture can only come from the
// mirror. Opening it must show its ink in the first frame after the text shows, with no "Opening..." pill; a stroke
// written while the node read is still held must be in the saved file afterwards, together with the node's own ink.
// The pen waits only for the turn animation in the flip view, never for the node. PA_E2E_ENGINE=webkit runs it in Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, pageCmd, drawMode } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';
import { readNoteJson } from '../lib/page-store.mjs';   // a note saved by pages reads as written (ADR 0056)

const Y = new Date().getFullYear(), at = (m, d, h) => new Date(Y, m - 1, d, h).getTime();
const tooEarly = Date.now() < at(1, 4, 0) ? 'needs three earlier days in this year (runs from Jan 4)' : false;
const HOLD_MS = 4000;   // longer than any instant picture may take; a page that waited on the node would show the pill
const ink = (k) => Array.from({ length: 30 }, (_, s) => ({ c: '#123a80', w: 0.004, p: [[0.1, 0.1 + s * 0.02 + k * 0.001, 0.5], [0.8, 0.1 + s * 0.02, 0.5]] }));
const NOTES = [1, 2, 3].map((d) => ({ id: `ol${d}`, created: at(1, d, 8), updated: at(1, d, 9), pages: [{ id: `ol${d}p`, strokes: ink(d), images: [], pageHtml: `<div>LOCAL-${d}</div>` }] }));
const file = (id) => path.join(notesDir(), `entry-${id}.json`);
before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(file(n.id), JSON.stringify({ pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '' })) })); });
after(teardown);

async function penStroke(p, frame, at = 0.6) {   // the recipe of note-scroll-days-e2e: a mouse drag inside the app frame
  await frame.evaluate(() => document.querySelector('.pan-tool[data-tool="pen"]').click());   // each open picks its own tool: take the pen
  const box = await p.locator('#fr').boundingBox();
  const pt = await frame.evaluate((a) => { const r = document.querySelector('.pan-ink').getBoundingClientRect(), st = document.querySelector('.pan-stage').getBoundingClientRect();
    const top = Math.max(r.top, st.top), bot = Math.min(r.bottom, st.bottom);   // the part of the live page in view (the scroll view places it in its column)
    return { x: r.left + r.width * 0.2, y: top + (bot - top) * a }; }, at);
  await p.mouse.move(box.x + pt.x, box.y + pt.y); await p.mouse.down();
  for (const dx of [30, 60, 90]) await p.mouse.move(box.x + pt.x + dx, box.y + pt.y, { steps: 3 });
  await p.mouse.up();
}
const ARM = () => { const w = window.__ol = { pill: 0, firstInk: null, run: true };
  const inked = () => { const c = document.querySelector('.pan-ink'); if (!c || !c.width) return false;
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 64) if (d[i] > 0) return true; return false; };
  const tick = () => { if (!w.run) return; if (document.querySelector('.pan-lock.on:not(.quiet)')) w.pill++;
    if (w.firstInk === null && document.querySelector('.pan-textlayer').textContent.includes('LOCAL-2')) w.firstInk = inked(); requestAnimationFrame(tick); };
  requestAnimationFrame(tick); };

for (const [scroll, away] of [[false, false], [true, false], [false, true]]) test(`a day this device holds opens with its ink at once; a stroke written before the fresh copy lands is kept (${scroll ? 'scroll' : 'flip'} view${away ? ', then another note and a reload inside the read' : ''})`, { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const ctx = await newContext({ viewport: { width: 820, height: 1180 } }); const p = await ctx.newPage();
  await p.addInitScript((s) => { try { localStorage.setItem('pa_yearbook', '1'); localStorage.setItem('pa_notescroll', s ? '1' : '0'); } catch { /* app frame */ } }, scroll);
  let hold = false, held = 0;
  await ctx.route(/entry-ol\d/, async (r) => { if (hold) { held++; await new Promise((x) => setTimeout(x, HOLD_MS)); } await r.continue().catch(() => { /* closed */ }); });
  await p.addInitScript((ms) => { const f = window.fetch; window.__held = 0; window.fetch = async (u, o) => {
    if (window.__hold && /entry-ol\d/.test(String(u) + (o && typeof o.body === 'string' ? o.body : ''))) { window.__held++; await new Promise((x) => setTimeout(x, ms)); } return f(u, o); }; }, HOLD_MS);
  try {
    const frame = await openJournal(p); await drawMode(frame);
    const shows = async (w) => { try { await frame.waitForFunction((x) => document.querySelector('.pan-textlayer').textContent.includes(x) && !document.querySelector('.pan-lock.on'), w, { timeout: 15000 }); }
      catch (e) { throw new Error(w + ' ' + JSON.stringify(await frame.evaluate(() => [document.querySelector('.pan-textlayer').textContent.slice(0, 40), document.querySelector('.pan-lock').className, document.querySelector('.pan-lock').textContent]))); } };
    const go = async (k, w) => { await pageCmd(frame, k); await shows(w); await p.waitForTimeout(300); };
    await shows('LOCAL-3'); await go('prev', 'LOCAL-2'); await go('prev', 'LOCAL-1');
    await frame.evaluate(() => VISITS.drop('ol2'));   // eslint-disable-line no-undef -- the Journal's own cache: only the mirror holds day 2 now
    // Another device adds a stroke to day 2 on the node: the fresh copy differs from this device's.
    const other = { c: '#000000', w: 0.004, p: [[0.2, 0.9, 0.5], [0.7, 0.9, 0.5]] };
    fs.writeFileSync(file('ol2'), JSON.stringify({ pages: [{ ...NOTES[1].pages[0], strokes: [...NOTES[1].pages[0].strokes, other] }] }));
    hold = true; for (const f of p.frames()) await f.evaluate(() => { window.__hold = true; }).catch(() => { /* navigating */ });
    await frame.evaluate(ARM);
    await pageCmd(frame, 'next');
    await frame.waitForFunction(() => document.querySelector('.pan-textlayer').textContent.includes('LOCAL-2'), null, { timeout: 3000 });   // well inside HOLD_MS
    // A stroke now, while the node read is still held.
    await p.waitForTimeout(800);   // the turn's own animation (not the node read: HOLD_MS is far longer)
    await penStroke(p, frame);
    const w = await frame.evaluate(() => { window.__ol.run = false; return window.__ol; });
    let heldN = held; for (const f of p.frames()) heldN += await f.evaluate(() => window.__held || 0).catch(() => 0);   // the shell makes the read, not the app frame
    assert.ok(heldN > 0, 'control: the node read of day 2 was really held');
    assert.equal(w.firstInk, true, 'day 2 showed its ink in the first frame its text showed');
    assert.equal(w.pill, 0, 'no "Opening..." pill while the node read was held');
    if (away) {   // the user moves on while the read is still held, then the page reloads: only the local-first store has the stroke
      await p.waitForTimeout(300); await pageCmd(frame, 'prev'); await p.waitForTimeout(300);
      hold = false; for (const f of p.frames()) await f.evaluate(() => { window.__hold = false; }).catch(() => { /* navigating */ });
      await openJournal(p);   // a fresh page load: in-memory state is gone
    }
    // After the fresh copy lands: the stroke written on the shown copy and the other device's stroke are both saved, once.
    await waitFor(() => { try { const pg = readNoteJson(file('ol2')).pages[0];
      return pg.strokes.length === 32 && pg.strokes.filter((s) => s.c === '#000000').length === 1; } catch { return false; } }, 'both strokes on disk, each once', { timeoutMs: 2 * HOLD_MS + 40000 });
  } finally { await ctx.close(); }
});

// Two tabs of one device write on day 2 while each one's node read is held; tab A is closed and tab B moves on before
// either read lands; then tab B reloads. Both strokes reach the server copy, each once (coordinator 2026-12-12: the
// whole-file store let the second tab's sync drop the first tab's ink; now one shell record per stroke).
test('two tabs hold ink on the same note, one closes, one reloads: both strokes reach the server, each once', { skip: skip || tooEarly, timeout: 180000 }, async () => {
  fs.writeFileSync(file('ol2'), JSON.stringify({ pages: NOTES[1].pages }));
  const ctx = await newContext({ viewport: { width: 820, height: 1180 } });
  await ctx.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); localStorage.setItem('pa_notescroll', '0'); } catch { /* app frame */ } });
  let hold = false;
  await ctx.route(/entry-ol\d/, async (r) => { if (hold) await new Promise((x) => setTimeout(x, HOLD_MS)); await r.continue().catch(() => { /* closed */ }); });
  await ctx.addInitScript((ms) => { const f = window.fetch; window.fetch = async (u, o) => {
    if (window.__hold && /entry-ol\d/.test(String(u) + (o && typeof o.body === 'string' ? o.body : ''))) await new Promise((x) => setTimeout(x, ms)); return f(u, o); }; }, HOLD_MS);
  const tab = async (p) => { const frame = await openJournal(p); await drawMode(frame);
    const shows = (w) => frame.waitForFunction((x) => document.querySelector('.pan-textlayer').textContent.includes(x) && !document.querySelector('.pan-lock.on'), w, { timeout: 15000 });
    await shows('LOCAL-3'); await pageCmd(frame, 'prev'); await shows('LOCAL-2'); await p.waitForTimeout(300); await pageCmd(frame, 'prev'); await shows('LOCAL-1'); await p.waitForTimeout(300);
    return frame; };
  const holdAll = async (p, on) => { for (const f of p.frames()) await f.evaluate((v) => { window.__hold = v; }, on).catch(() => { /* navigating */ }); };
  try {
    const pa = await ctx.newPage(), pb = await ctx.newPage();
    const fa = await tab(pa), fb = await tab(pb);
    hold = true; await holdAll(pa, true); await holdAll(pb, true);
    for (const [p, f, at] of [[pa, fa, 0.4], [pb, fb, 0.7]]) {
      await f.evaluate(() => VISITS.drop('ol2'));   // eslint-disable-line no-undef -- the Journal's own cache
      await pageCmd(f, 'next'); await f.waitForFunction(() => document.querySelector('.pan-textlayer').textContent.includes('LOCAL-2'), null, { timeout: 3000 });
      await p.waitForTimeout(800); await penStroke(p, f, at); await p.waitForTimeout(300);
    }
    await pa.close();                                   // tab A goes away with its read still held
    await pageCmd(fb, 'prev'); await pb.waitForTimeout(300);   // tab B moves on inside its read
    hold = false; await holdAll(pb, false);
    await openJournal(pb);                              // tab B reloads: in-memory state is gone
    await waitFor(() => { try { const pg = readNoteJson(file('ol2')).pages[0], mine = pg.strokes.filter((s) => s.c === '#141414');
      return pg.strokes.length === 32 && mine.length === 2 && new Set(mine.map((s) => s.p[0][1])).size === 2; } catch { return false; } }, 'both tabs\' strokes on disk, each once', { timeoutMs: 2 * HOLD_MS + 60000 });
  } finally { await ctx.close(); }
});

// v5.63.7 kept held ink in one file (held-ink.json). Ink still pending there after the upgrade joins its note once; the
// file is left as it is, for a v5.63.7 tab still open (GPT review 2026-12-12: an upgrade must not strand it).
test('held ink left in the v5.63.7 file joins its note after the upgrade, once', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  fs.writeFileSync(file('ol1'), JSON.stringify({ pages: NOTES[0].pages }));
  const old = { c: '#0a0a0a', w: 0.004, p: [[0.3, 0.33, 0.5], [0.6, 0.33, 0.5]] };
  fs.writeFileSync(path.join(notesDir(), 'held-ink.json'), JSON.stringify({ v: 1, id: 'held-ink', pages: [{ id: 'ol1::ol1p::oldtab', strokes: [old], pageHtml: '', images: [] }] }));
  const ctx = await newContext({ viewport: { width: 820, height: 1180 } }); const p = await ctx.newPage();
  try {
    await openJournal(p);
    await waitFor(() => { try { const pg = readNoteJson(file('ol1')).pages[0];
      return pg.strokes.filter((s) => s.c === '#0a0a0a').length === 1 && pg.strokes.length === 31; } catch { return false; } }, 'the old held stroke in its note, once', { timeoutMs: 30000 });
    await p.waitForTimeout(3000);   // a second drain (an import that runs again) adds nothing
    assert.equal(readNoteJson(file('ol1')).pages[0].strokes.filter((s) => s.c === '#0a0a0a').length, 1, 'still once');
  } finally { await ctx.close(); }
});

// GPT review r9: the page keeps a receipt of each held stroke it took, in the same save as the stroke. Erased after the
// merge, the stroke stays gone: a fresh browser (another device, an empty held-ink store) imports the v5.63.7 file again
// and finds the receipt on the node's page. Runs after the upgrade test above (same note, same file).
test('held ink the user erased after it merged never comes back, not even from another device', { skip: skip || tooEarly, timeout: 120000 }, async () => {
  const pg0 = readNoteJson(file('ol1')).pages[0];
  assert.ok(Array.isArray(pg0.hd) && pg0.hd.length === 1, 'the merge saved its receipt with the stroke');
  const erased = { ...pg0, strokes: pg0.strokes.filter((s) => s.c !== '#0a0a0a') };   // the user's erase, as it reaches the node
  fs.writeFileSync(file('ol1'), JSON.stringify({ pages: [erased] }));
  const ctx = await newContext({ viewport: { width: 820, height: 1180 } }); const p = await ctx.newPage();
  try {
    await openJournal(p);
    await p.waitForTimeout(6000);   // the import and a drain run at boot (a 5 s retry would come after them)
    const pg = readNoteJson(file('ol1')).pages[0];
    assert.equal(pg.strokes.filter((s) => s.c === '#0a0a0a').length, 0, 'the erased stroke is not put back');
    assert.equal(pg.strokes.length, 30);
    // control: the same file without the receipt is what the r8 code met; the old stroke would come back
    fs.writeFileSync(file('ol1'), JSON.stringify({ pages: [{ ...erased, hd: [] }] }));
    const ctx2 = await newContext({ viewport: { width: 820, height: 1180 } }); const p2 = await ctx2.newPage();
    try { await openJournal(p2);
      await waitFor(() => readNoteJson(file('ol1')).pages[0].strokes.some((s) => s.c === '#0a0a0a'), 'without its receipt the old stroke returns (the control)', { timeoutMs: 30000 });
    } finally { await ctx2.close(); }
  } finally { await ctx.close(); }
});
