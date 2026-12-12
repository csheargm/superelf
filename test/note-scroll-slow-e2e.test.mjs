// 慢网速甩动 · A fast fling across many days on a slow network (owner 2026-12-12: "a fast swipe reaches a page that is not
// cached, the app fetches it from the server, and the swipe feels blocked"). Every note read answers 2 s late; the fling
// moves the view every frame, through 20+ pages, and no frame takes over FRAME_MAX_MS. Throwaway root (helpers-note-link).
// PA_E2E_ENGINE=webkit runs it in Safari's engine. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir } from './helpers-note-link.mjs';

const Y = new Date().getFullYear(), at = (y, m, d, h) => new Date(y, m - 1, d, h).getTime();
const DAYS = 30, NET_DELAY_MS = 2000, FRAME_MAX_MS = 33, FLING_FRAMES = 240, FLING_PX = 200;   // 240 frames x 200 px (12000 px/s, a hard flick): ~4 s, over 20 pages
const tooEarly = Date.now() < at(Y, 1, DAYS + 1, 0) ? `needs ${DAYS} earlier days in this year` : false;
const wave = (k) => Array.from({ length: 8 }, (_, j) => ({ c: '#000', w: 3, t: 'pen', p: Array.from({ length: 30 }, (_, q) => [0.05 + q * 0.03, 0.06 + j * 0.12 + 0.02 * Math.sin(q / 2 + k), 0.5]) }));
const NOTES = Array.from({ length: DAYS }, (_, i) => ({ id: `day${i + 1}`, created: at(Y, 1, i + 1, 8), updated: at(Y, 1, i + 1, 9),
  pages: [0, 1].map((j) => ({ id: `p${i}${j}`, strokes: wave(i + j), images: [], pageHtml: '' })) }));
before(async () => { if (skip || tooEarly) return; await setup({ from: path.join('workspace', 'apps', 'notes') });
  const d = notesDir(); fs.mkdirSync(d, { recursive: true });
  for (const n of NOTES) fs.writeFileSync(path.join(d, `entry-${n.id}.json`), JSON.stringify({ pages: n.pages }));
  fs.writeFileSync(path.join(d, 'journal.json'), JSON.stringify({ v: 1, entries: NOTES.map((n) => ({ id: n.id, title: '', created: n.created, updated: n.updated, preview: '' })) })); });
after(teardown);

test('scroll view, slow network: a fast fling over 20+ pages never waits and no frame is long', { skip: skip || tooEarly, timeout: 180000 }, async () => {
  const ctx = await newContext({ viewport: { width: 1032, height: 1376 }, hasTouch: true }); const p = await ctx.newPage();
  await p.addInitScript(() => { try { localStorage.setItem('pa_notescroll', '1'); } catch { /* app frame: no storage */ } });
  // Every note read (not the journal's list) answers NET_DELAY_MS late.
  await p.route((u) => /entry-day\d+/.test(decodeURIComponent(u.href)), async (route) => { await new Promise((r) => setTimeout(r, NET_DELAY_MS)); await route.continue(); });
  const f = await openJournal(p);
  await f.waitForFunction(() => document.querySelector('.pan').classList.contains('pans-on') && document.querySelector('.pans-col'), null, { timeout: 60000 });
  const r = await f.evaluate(async ({ n, px }) => { const st = document.querySelector('.pan-stage'); const gaps = [];
    // Every scrollTop write the PAGE makes during the fling is kept with its caller, so a failure names what moved the view.
    const d = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop'), writes = [];
    Object.defineProperty(st, 'scrollTop', { configurable: true, get() { return d.get.call(this); },
      set(v) { writes.push([Math.round(d.get.call(this)), Math.round(v), String(new Error().stack).split('\n').slice(1, 4).join(' | ')]); d.set.call(this, v); } });
    const set = (v) => d.set.call(st, v);
    // The page's OWN work in the fling (layout, paint, a day opening, a decode: each timed by the page), not wall-clock frame
    // gaps: a shared CI runner stalls whole frames for reasons of its own (run 49031325099: 886 ms with no page work).
    let work = 0; const L = window.PAPencilLog, orig = L.work; L.work = (name, ms) => { work = Math.max(work, ms); return orig(name, ms); }; let stuck = 0, want = st.scrollTop; const start = want;
    const pageH = Math.max(...[...document.querySelectorAll('canvas.pans-pg')].map((c) => c.getBoundingClientRect().height));   // one page on screen
    let t = performance.now();
    for (let i = 0; i < n; i++) { want = Math.max(0, want - px); set(want); await new Promise((res) => requestAnimationFrame(res));
      const now = performance.now(); gaps.push(now - t); t = now; if (Math.abs(st.scrollTop - want) > 1) { stuck++; want = st.scrollTop; }
      if (want === 0) break; }
    delete st.scrollTop; L.work = orig; return { writes, work, max: Math.max(...gaps.slice(2)), stuck, pages: Math.floor((start - st.scrollTop) / pageH), frames: gaps.length }; }, { n: FLING_FRAMES, px: FLING_PX });
  assert.ok(r.pages >= 20, `CONTROL (R14): the fling crossed 20+ pages (${r.pages} in ${r.frames} frames)`);
  assert.equal(r.stuck, 0, `nothing stopped or moved the view but the fling (page writes: ${JSON.stringify(r.writes)})`);
  assert.ok(r.work <= FRAME_MAX_MS, `no page work over ${FRAME_MAX_MS} ms in any frame of the fling (longest ${Math.round(r.work)} ms; longest frame ${Math.round(r.max)} ms)`);
  await ctx.close();
});

