// 翻页时不做后台活 · While a finger turns a page, the Journal's background work waits: the idle fill (reading and decoding
// every other day into memory) and the day previews (warmPeek). Owner iPad 2026-12-14: turns felt sluggish; the fill held
// off only for a scroll, and a preview paint only for the pen, so both ran under a finger swipe. Counted by wrapping
// decodeEntry and warmPeek in the served page (a test-only route; the product files are not changed).
// Throwaway root (helpers-note-link), generated data, never the live node. PA_E2E_ENGINE=webkit runs iPad Safari's engine.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

const Y = new Date().getFullYear(), at = (m, d, h) => new Date(Y, m - 1, d, h).getTime();
const DAYS = 40;   // enough days that the fill is still at work when the drag starts (each is read and decoded in turn)
const tooEarly = Date.now() < at(2, 12, 0) ? `needs ${DAYS} earlier days in this year (runs from Feb 12)` : false;
const strokes = (tag) => Array.from({ length: 200 }, (_, i) => ({ id: `${tag}s${i}`, t: 'pen', c: '#222222', w: 0.004,
  p: Array.from({ length: 12 }, (_, k) => [0.05 + (i % 20) * 0.045 + k * 0.002, 0.08 + Math.floor(i / 20) * 0.09 + k * 0.001, 0.5]) }));
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  const rows = [];
  for (let i = 0; i < DAYS; i++) {
    const id = `g${String(i).padStart(2, '0')}`, created = at(1, 1 + i, 9), updated = created + 3600e3;
    const pages = [0, 1, 2, 3].map((j) => ({ id: `${id}p${j}`, created, updated: created, strokes: strokes(`${id}p${j}`), images: [], pageHtml: '' }));
    fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created, updated, pages }));
    rows.push({ id, title: '', created, updated, preview: '', pc: 4 });
  }
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: rows }));
}
before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); seed(); });
after(teardown);

const COUNTED = ['decodeEntry', 'warmPeek'];
function instrument(html) {
  for (const n of COUNTED) {
    const re = new RegExp(`(^|[\\n;{}])([ \\t]*)function[ \\t]+${n}\\(`, 'g');
    html = html.replace(re, (m, a, ws) => `${a}${ws}function ${n}(...__a){(window.__N||(window.__N={}))['${n}']=(window.__N['${n}']||0)+1;return ${n}__o.apply(this,__a);}\n${ws}function ${n}__o(`);
  }
  return html;
}

test('[webkit-ci] the idle fill and the day previews wait while a finger drags a page, then go on', { skip: skip || tooEarly, timeout: 180000 }, async () => {
  const ctx = await newContext({ viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2, hasTouch: true });
  await ctx.route(/\/app\/owner\/notes\/(index\.html)?(\?.*)?$/, async (route) => {
    const resp = await route.fetch(); const body = instrument(await resp.text());
    await route.fulfill({ response: resp, body, headers: { ...resp.headers(), 'content-length': String(Buffer.byteLength(body)) } });
  });
  try {
    const p = await ctx.newPage();
    await p.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* the app's sandboxed frame has no storage */ } });   // the Continuous book
    const frame = await openJournal(p, { touch: true });
    // Boot done before the drag. openJournal's PANotesBoot wait is a no-op on this copy (docs/TODO.md), so on a slow
    // runner the drag began while boot was still running: boot's own first read-ahead of the day before then decoded
    // inside the drag (CI webkit 1/3, run 49285782030). That read-ahead is not the idle fill this test is about; wait for
    // it to hold the day before, with no read-ahead left in flight.
    await frame.waitForFunction(() => { const n = PAYearBook.step(S.entries, curId, -1, Date.now()); return !!n && VISITS.has(n.id) && AHEAD_REQ.size === 0; }, null, { timeout: 15000 });
    await frame.evaluate(() => { const b = document.querySelector('.pan-tool[data-tool=pen]'); if (b) b.click(); });
    // A finger drag held on the page for 3 s (the book opens the newest day at its last page: back is the page before).
    const r = await frame.evaluate(() => new Promise((done) => {
      const c = document.querySelector('.pan-ink'), b = c.getBoundingClientRect(), y = b.top + b.height * 0.45, x0 = b.left + b.width * 0.15;
      const ev = (t, x) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 81, isPrimary: true, clientX: x, clientY: y, width: 40, height: 40 });
      const heldAtStart = VISITS.ids().length;
      window.__N = {};
      c.dispatchEvent(ev('pointerdown', x0));
      const t0 = performance.now(); let k = 0, asked = false;
      const tick = () => {
        const t = performance.now() - t0;
        if (t < 3000) {
          k++; c.dispatchEvent(ev('pointermove', x0 + Math.min(200, k * 12) + (k % 2)));   // past the swipe threshold, then held, still moving a hair
          if (!asked && t > 500) { asked = true; const n = PAYearBook.step(S.entries, curId, -1, Date.now()); const raw = n && VISITS.peek(n.id); if (raw) pad.warmPeek(raw); }   // a neighbour copy arrives mid-drag
          requestAnimationFrame(tick); return;
        }
        const during = { ...window.__N }, dragging = document.querySelector('.pan-flip').style.display === 'block';
        c.dispatchEvent(ev('pointerup', x0 + 200));
        done({ heldAtStart, during, dragging, asked });
      };
      requestAnimationFrame(tick);
    }));
    assert.ok(r.dragging, 'the drag was a page turn under the finger the whole time');
    assert.ok(r.heldAtStart < DAYS - 1, `the fill still had days to read when the drag began (held ${r.heldAtStart}), or this proves nothing`);
    assert.equal(r.during.decodeEntry || 0, 0, `no note decoded by the fill during the drag, got ${JSON.stringify(r.during)}`);
    assert.equal(r.during.warmPeek || 0, 0, 'no day preview painted during the drag');
    // Released: the turn lands, then both go on.
    await frame.waitForFunction(() => (window.__N.warmPeek || 0) >= 1, null, { timeout: 8000 });
    await frame.waitForFunction(() => (window.__N.decodeEntry || 0) >= 1, null, { timeout: 15000 });
  } finally { await ctx.close(); }
});
