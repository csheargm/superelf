// 双页两边都能编辑 · Every page the landscape spread shows takes a mouse's pen stroke, typed text and a box select.
// Owner report 2026-12-17 (a PC with a mouse, Journal, landscape two-page spread): the newest two pages edit, but after
// turning back to earlier days only the LEFT page edits, in Draw mode and in Text mode; "for some other pages, both pages
// can be edited". Generated days with 1, 2, 3, 2, 2 pages (ink + a typed line each, the last one today), opened at the
// book's end as the owner does, then turned back day by day with the page command, and forward again. On every spread,
// on BOTH slots: a mouse stroke with the pen, a click + typing in the T tool, a marquee with the select tool. The result
// is read from the notes ON DISK (which note and page gained the stroke / the typed word), never from the screen.
// INVARIANTS: a mouse edit on this note's other page or on the empty sheet lands on the page that slot shows, at the first
// press; a first press on a NEIGHBOUR DAY's page (the next day's first, or the day before's last beside a day that starts on
// the right: continuous pages, docs/adr/0066) opens that day in place: a pen stroke is kept on that page; a click in T or a
// select only opens it (nothing written or selected anywhere, a word typed at once lands nowhere, the tool kept), and the
// same edit then lands on that page. Engines: Chromium (default) and WebKit
// (PA_E2E_ENGINE=webkit). Throwaway root, generated data, never a live node. Prints the measured table (PA_E2E_TABLE=1).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, textMode, drawMode } from './helpers-note-link.mjs';
import { readNoteJson } from '../lib/page-store.mjs';

const ENGINE = process.env.PA_E2E_ENGINE || 'chromium';
// The last day fills its spread: past the year's last day comes today's blank page, which a press opens in place as any
// day (continuous pages; test/note-spread-today-e2e), so the sweep ends on the last day's own two pages.
const PCS = [1, 2, 3, 2, 2];                     // pages per day, oldest first; the last day is today
const ids = PCS.map((_, i) => `d${i}`);
const DAY_MS = 864e5;
const today = new Date(); today.setHours(9, 0, 0, 0);
const createdOf = (i) => today.getTime() - (PCS.length - 1 - i) * DAY_MS;
const tooEarly = new Date(createdOf(0)).getFullYear() !== today.getFullYear() ? 'needs five days of this year (runs from Jan 5)' : false;
const WAIT_MS = 15000;   // a turn, a read-ahead copy, a save: 15 s, as the other spread suites under load (guessed margin)
function seed() {
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  const rows = PCS.map((n, i) => { const id = ids[i], created = createdOf(i);
    const pages = Array.from({ length: n }, (_, j) => ({ id: `${id}p${j}`, created, updated: created, images: [],
      pageHtml: `<p>Day ${i + 1}, page ${j + 1}.</p>`,
      strokes: [0.3, 0.45].map((y, s) => ({ id: `${id}p${j}s${s}`, t: 'pen', c: '#2040c0', w: 0.01, p: [[0.1, y, 0.5], [0.5, y + 0.01, 0.5], [0.9, y, 0.5]] })) }));
    fs.writeFileSync(path.join(d, `entry-${id}.json`), JSON.stringify({ v: 2, id, created, updated: created, pages }));
    return { id, title: '', created, updated: created, preview: '', pc: n }; });
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: rows }));
}
// Every note on disk: id → [{strokes, html}] per page.
function disk() { const out = {};
  for (const f of fs.readdirSync(notesDir())) { if (!/^entry-.*\.json$/.test(f)) continue;
    try { const j = readNoteJson(path.join(notesDir(), f)); out[j.id] = (j.pages || []).map((p) => ({ strokes: (p.strokes || []).length, html: String(p.pageHtml || '') })); }
    catch { /* a half-written file: read again on the next poll */ } }
  return out; }
const gained = (a, b, pred) => { const hits = [];
  for (const id of Object.keys(b)) (b[id] || []).forEach((pg, j) => { const was = (a[id] || [])[j]; if (pred(was, pg)) hits.push(`${id}#${j + 1}`); });
  return hits.join(',') || 'none'; };

before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') }); });
after(teardown);

for (const [W, H] of [[1280, 800], [1920, 1080]]) {
  test(`${ENGINE} spread ${W}x${H}, mouse: both slots take a pen stroke, typing and a select, on every day`, { skip: skip || tooEarly, timeout: 420000 }, async () => {
    seed();
    const ctx = await newContext({ viewport: { width: W, height: H } });
    const rows = [];
    try {
      const page = await ctx.newPage();
      await page.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* the app's sandboxed frame has no storage */ } });
      const frame = await openJournal(page);
      await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) })).catch(() => { /* no tips module */ });
      await frame.waitForFunction(() => { const p = document.querySelector('.pnsp-pic'); return p && p.style.display === 'block'; }, null, { timeout: WAIT_MS });
      const fr = await page.locator('#fr').boundingBox();
      const quiet = () => frame.waitForFunction(() => !document.querySelector('.pnsp-leaf') && !document.querySelector('.pan-lock.on'), null, { timeout: WAIT_MS, polling: 50 });
      const settle = async () => { await quiet(); await page.waitForTimeout(400); };
      const flush = async () => { await frame.evaluate(() => pad.flush()); await page.waitForTimeout(300); };
      const tool = (t) => frame.evaluate((t) => document.querySelector(`.pan-tool[data-tool=${t}]`).click(), t);
      // The spread now: the open note, the live page, and each slot's screen box (page coords) and what is under its middle.
      const state = () => frame.evaluate(() => { const b = pad.inkBoxes(), pic = document.querySelector('.pnsp-pic'), ink = document.querySelector('.pan-ink');
        const st = document.querySelector('.pan-stage').getBoundingClientRect();
        const box = (el) => { const r = el.getBoundingClientRect(); const bottom = Math.min(r.bottom, st.bottom - 4); return { x: r.left, y: r.top, w: r.width, h: bottom - r.top }; };
        const ir = box(ink), pr = pic && pic.style.display === 'block' ? box(pic) : null;
        const liveSide = pr && pr.x < ir.x ? 1 : 0, slots = [null, null]; slots[liveSide] = { ...ir, live: true }; if (pr) slots[1 - liveSide] = { ...pr, live: false };
        return { id: curId, cur: b.cur, n: b.pages, liveSide, slots }; });
      const need = async (S2, side, step) => { const sl = S2.slots[side]; if (!sl) throw new Error(`no ${side ? 'right' : 'left'} slot at ${step}: ${JSON.stringify(S2)} pic=${await frame.evaluate(() => { const p = document.querySelector('.pnsp-pic'); return p ? p.style.display : 'none'; })}`); return sl; };
      const at = (s, fx, fy) => ({ x: fr.x + s.x + s.w * fx, y: fr.y + s.y + s.h * fy });
      // The element a page point lands on (frame coords), as the browser hit-tests it.
      const hit = (p) => frame.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? String(e.className || e.tagName).split(' ')[0] : ''; }, [p.x - fr.x, p.y - fr.y]);
      const under = (s) => frame.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? e.className || e.tagName : ''; }, [s.x + s.w / 2, s.y + s.h * 0.85]);
      // What a slot SHOWS: this note's page i (1-based), the next day's first page, or the empty next sheet (read from the data).
      // The notebook's pairing, from the seeded page counts (the index is exact here): day k starts after PCS[0..k) pages.
      const shows = (S, side) => { const k = ids.indexOf(S.id), off = PCS.slice(0, k).reduce((a, b) => a + b, 0) % 2, i = S.cur - ((S.cur + off) % 2) + side, n = S.n;
        if (i < 0) return { label: 'day before', page: `${ids[k - 1]}#${PCS[k - 1]}`, day: ids[k - 1], at: PCS[k - 1] - 1 };
        if (i < n) return { label: 'same note', page: `${S.id}#${i + 1}`, blank: i >= PCS[k] };   // blank: a page a sheet press added (no seeded ink)
        return k >= 0 && k < ids.length - 1 ? { label: 'next day', page: `${ids[k + 1]}#1`, day: ids[k + 1], at: 0 } : { label: 'empty sheet', page: `${S.id}#${n + 1}`, sheet: true }; };
      let tagN = 0, last = null;
      // Where an edit reached the disk: polled, as the first save after the Journal opens can trail the flush (WebKit, measured
      // on the mini: the opening day's first stroke reached the disk only seconds later, never lost).
      const SAVE_MS = 4000;   // guessed: well past the trailing first save seen; a slot that takes no edit costs this once per action
      async function landed(a, pred) { const t0 = Date.now(); let h = 'none';
        while (Date.now() - t0 < SAVE_MS) { h = gained(a, disk(), pred); if (h !== 'none') break; await page.waitForTimeout(200); }
        return h; }
      // One edit on a slot box: a pen stroke, a click + a typed word in T, or a select marquee (all mouse). waitCaret: a user
      // types once the caret shows; false types at once (on the next day's page: keys made while that day opens).
      async function act(kind, sl, tag, waitCaret) {
        if (kind === 'draw') {   // empty paper below the seeded ink and clear of the floating toolbar (bottom centre)
          const p0 = at(sl, 0.2, 0.62), p1 = at(sl, 0.7, 0.64);
          await page.mouse.move(p0.x, p0.y); await page.mouse.down();
          for (let i = 1; i <= 10; i++) await page.mouse.move(p0.x + (p1.x - p0.x) * i / 10, p0.y + (p1.y - p0.y) * i / 10);
          await page.mouse.up(); await page.waitForTimeout(200); return hit(p0); }
        if (kind === 'text') {   // a click low on the slot (a click at 88% once turned the scroll view on: the toolbar sits there)
          const t0 = at(sl, 0.3, 0.72), on = await hit(t0); await page.mouse.click(t0.x, t0.y); await page.waitForTimeout(150);
          if (waitCaret) await frame.waitForFunction(() => { const a = document.activeElement; return !!(a && a.closest && a.closest('.pan-textlayer')); }, null, { timeout: WAIT_MS, polling: 50 }).catch(() => { /* no caret: the typed word lands nowhere and the row says so */ });
          await page.keyboard.type(tag); await page.waitForTimeout(150); return on; }
        const m0 = at(sl, 0.03, 0.12), m1 = at(sl, 0.97, 0.5), on = await hit(m0);   // select: a marquee over the seeded ink (top half)
        await page.mouse.move(m0.x, m0.y); await page.mouse.down();
        for (let i = 1; i <= 8; i++) await page.mouse.move(m0.x + (m1.x - m0.x) * i / 8, m0.y + (m1.y - m0.y) * i / 8);
        await page.mouse.up(); await page.waitForTimeout(200); return on; }
      const selNow = () => frame.evaluate(() => { const b = pad.inkBoxes(); return { sel: !!b.sel, id: curId, cur: b.cur }; });
      // Where the edit went: draw / text from the disk, select from the pad (on the next day's page the box comes once open).
      async function result(kind, a, tag) {
        if (kind === 'draw') { await flush(); return landed(a, (was, pg) => !!was && pg.strokes > was.strokes || !was && pg.strokes > 0); }
        if (kind === 'text') { await frame.evaluate(() => { const t = document.querySelector('.pan-textlayer'); if (t) t.blur(); }); await flush(); return landed(a, (was, pg) => pg.html.includes(tag)); }
        let sb = await selNow(); for (const t1 = Date.now(); !sb.sel && Date.now() - t1 < SAVE_MS;) { await page.waitForTimeout(100); sb = await selNow(); }
        return sb.sel ? `${sb.id}#${sb.cur + 1}` : 'none'; }
      // The tool on screen now: what the user pressed with must still be the tool once the next day is open.
      const toolNow = () => frame.evaluate(() => document.querySelector('.pan-textlayer.pan-txted') ? 'text' : ((document.querySelector('.pan-tool.on') || {}).dataset || {}).tool || '');
      async function trySlot(S, side, how) {
        const s = S.slots[side]; if (!s) return { draw: 'no slot', text: 'no slot', select: 'no slot' };
        const w = shows(S, side), r = { side: side ? 'right' : 'left', shows: `${w.label} ${w.page}`, want: w.page, sheet: !!(w.sheet || w.blank), slotLive: s.live, under: await under(s) }; last = r;
        const nextDay = !!w.day, toolOf = { draw: 'pen', text: 'text', select: 'select' };
        // Each edit is a FIRST press on the slot as arrived at, so the spread goes back to the day and page it was arrived
        // at before each one. On a neighbour day's page the first press OPENS that day in place, the tool kept: a pen stroke
        // is kept there; a T click or a select writes and selects nothing (the word typed at once lands nowhere), and the
        // same edit is then made on that page, now live on the same side.
        const again = async () => { await frame.evaluate(async ([id, c]) => { if (curId !== id) await openEntry(id); if (pad.inkBoxes().cur !== c) await pad.goPage(c); }, [S.id, S.cur]); await settle(); };
        for (const kind of ['draw', 'text', 'select']) {
          await again(); if (kind === 'text') await textMode(frame); else { await drawMode(frame); await tool(toolOf[kind]); }
          const tag = `Qz${how}${++tagN}`; let a = disk(), S2 = await state(), sl = await need(S2, side, kind);
          r[kind + 'On'] = await act(kind, sl, tag, !nextDay);
          if (nextDay) {
            await frame.waitForFunction(([id, at]) => curId === id && pad.inkBoxes().cur === at && !document.querySelector('.pnsp-leaf') && !document.querySelector('.pan-lock.on'), [w.day, w.at], { timeout: WAIT_MS, polling: 50 });
            await page.waitForTimeout(300);
            r[kind + 'First'] = await result(kind, a, tag); r[kind + 'Tool'] = await toolNow();
            if (kind === 'draw') { r.draw = r.drawFirst; continue; }   // the stroke that opened the day is that day's
            S2 = await state(); sl = await need(S2, S2.liveSide, kind + ' again'); a = disk();
            await act(kind, sl, tag + 'b', true); }
          r[kind] = await result(kind, a, nextDay ? tag + 'b' : tag); }
        if (nextDay) r.firstOk = ['draw', 'text', 'select'].every((k) => r[k + 'First'] === (k === 'draw' ? r.want : 'none') && r[k + 'Tool'] === toolOf[k]);
        await drawMode(frame); await tool('pen'); await settle();
        return r; }
      async function spread(how) { await settle(); const S = await state();
        for (const side of [0, 1]) { const S0 = await state();   // the live side may have moved with the slot before
          let r; try { r = await trySlot(S0, side, how); } catch (err) { r = { ...last, err: String(err.message).slice(0, 300) }; rows.push({ how, day: S.id, ...r }); throw err; }
          const ok = (v) => v === r.want;   // the empty sheet (or a page it became) holds no ink to select: its select is not asked
          // firstOk (the next day's page): its first press only opened that day, wrote and selected nothing, kept the tool.
          rows.push({ how, day: S.id, pages: S.n, cur: S.cur + 1, liveSide: S.liveSide ? 'right' : 'left', ...r, ok: ok(r.draw) && ok(r.text) && (r.sheet || ok(r.select)) && r.firstOk !== false });
          // Back to the spread as it was arrived at (a slot edit may have made the other page live or opened another day).
          await frame.evaluate(async ([id, c]) => { if (curId !== id) await openEntry(id); await pad.goPage(c); }, [S.id, S.cur]); await settle(); }
        return S; }
      const prev = () => frame.evaluate(() => document.querySelector('.pan-prev').click());
      const next = () => frame.evaluate(() => document.querySelector('.pan-next').click());

      // 1) The book's end (as the owner opens it), then ‹ day by day to the first day's first page.
      let S = await spread('open');
      for (let g = 0; g < 12 && !(S.id === ids[0] && S.cur < 2); g++) { await prev(); await settle(); S = await spread('back'); }
      // The walk is bounded, so each end is asserted: a ‹ or › that did nothing left the loop early and passed (nightly review 2026-12-18).
      assert.ok(S.id === ids[0] && S.cur < 2, `‹ reached the first day's first spread (at ${S.id} #${S.cur + 1})`);
      // 2) › forward again to the end.
      for (let g = 0; g < 12 && !(S.id === ids[ids.length - 1] && S.cur >= S.n - 2); g++) { await next(); await settle(); S = await spread('fwd'); }
      assert.ok(S.id === ids[ids.length - 1] && S.cur >= S.n - 2, `› reached the last day's last spread (at ${S.id} #${S.cur + 1})`);
      const seen = (...hows) => new Set(rows.filter((r) => hows.includes(r.how)).map((r) => r.day));
      for (const id of ids) assert.ok(seen('open', 'back').has(id), `the way back visited ${id}`);
      for (const id of ids.slice(1)) assert.ok(seen('fwd').has(id), `the way forward visited ${id}`);
      // 3) Each earlier day opened from the list (openEntry: the day's first page).
      for (const id of ids.slice(0, -1)) { await frame.evaluate((id) => openEntry(id), id); await spread('list'); }
    } finally {
      if (process.env.PA_E2E_TABLE) { await new Promise((ok) => setTimeout(ok, 3000)); const D = disk();
        for (const id of Object.keys(D).sort()) console.log('FINAL ' + id + ' ' + D[id].map((p, j) => `#${j + 1}:${p.strokes}s ${(p.html.match(/Qz[a-z]+\d+/g) || []).join('/')}`).join(' | ')); }
      if (process.env.PA_E2E_TABLE) for (const r of rows) console.log('ROW ' + JSON.stringify({ engine: ENGINE, vp: `${W}x${H}`, ...r }));
      await ctx.close();
    }
    const bad = rows.filter((r) => !r.ok);
    assert.equal(bad.length, 0, `every slot takes the edit on the page it shows; failing:\n${bad.map((r) => `${r.how} ${r.day} (${r.pages} p, live ${r.liveSide} #${r.cur}) ${r.side} shows ${r.shows}: draw→${r.draw} text→${r.text} select→${r.select}${r.firstOk === false ? ` first press: draw→${r.drawFirst}/${r.drawTool} text→${r.textFirst}/${r.textTool} select→${r.selectFirst}/${r.selectTool}` : ''} [${r.under}]`).join('\n')}`);
  });
}
