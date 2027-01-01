// Shared by the cross-page move suites (note-spread-xmove-e2e, note-spread-xmove-bc-e2e): seed, open, the in-page drag
// driver, and the checks read from the node's note file. Throwaway root (helpers-note-link), generated data only.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { setup, newContext, journalContext, openJournal, notesDir, drawMode } from './helpers-note-link.mjs';
import { readNoteJson } from '../lib/page-store.mjs';
import { PROBE, densePage, solidPng } from './helpers-select-drag.mjs';

export const ENGINE = process.env.PA_E2E_ENGINE || 'chromium';
export const SIZES = [[1180, 820], [1366, 1024]];   // iPad 11-inch and 12.9-inch landscape: both show the two-page spread
export const SHOTS = process.env.PA_XMOVE_SHOTS || '';   // a folder for the mid-drag and after-drop screenshots (looked at by hand)
export const entryFile = (id) => path.join(notesDir(), `entry-${id}.json`);
export const disk = (id) => { try { return readNoteJson(entryFile(id)); } catch { return null; /* mid-write: the next poll reads it */ } };

export async function setupXmove() {
  await setup({ from: path.join('workspace', 'apps', 'notes') });
  fs.mkdirSync(notesDir(), { recursive: true });
  const up = path.join(path.dirname(path.dirname(notesDir())), 'uploads'); fs.mkdirSync(up, { recursive: true });
  fs.writeFileSync(path.join(up, 'selphoto0.png'), solidPng(zlib, 800, 600));
}
// entries: [{id, created, pages, nbId?}], the journal index lists them all (the newest opens).
// The day's file carries its NOTEBOOK id, which in real Journals is never the entry id (promoteNote mints the entry id,
// freshNotebook the notebook's; nothing copies one onto the other). Seeding them equal hid a wrong-id bug (R14, review B1).
export const nbIdOf = (e) => e.nbId || `nb-${e.id}`;
export function seed(entries) {
  for (const e of entries) fs.writeFileSync(entryFile(e.id), JSON.stringify({ v: 2, id: nbIdOf(e), created: e.created, updated: e.created, pages: e.pages }));
  fs.writeFileSync(path.join(notesDir(), 'journal.json'), JSON.stringify({ v: 1, entries: entries.map((e) => ({ id: e.id, title: '', created: e.created, updated: e.created, preview: '', pc: e.pages.length })) }));
}
// Page A: 10 strokes (x 0.30-0.44, y ~0.30) and a picture beside them; page B: 5 strokes lower down (y ~0.60).
export function pageA(id = 'pA', t = Date.now() - 60000) {
  const pg = densePage({ lines: 1, perLine: 10, y0: 0.3, now: t });
  return { ...pg, id, images: [{ id: 'img0', path: 'uploads/selphoto0.png', x: 0.45, y: 0.25, w: 0.2, h: 0.15 }] };
}
export function pageB(id = 'pB', t = Date.now() - 60000) {
  const pg = densePage({ lines: 1, perLine: 5, y0: 0.6, now: t });
  return { ...pg, id, strokes: pg.strokes.map((s) => ({ ...s, id: `b${s.id}` })) };
}
export function bboxOf(strokes, images = []) {
  let x0 = 1 / 0, y0 = 1 / 0, x1 = -1 / 0, y1 = -1 / 0;
  for (const s of strokes) for (const [x, y] of s.p) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  for (const im of images) { x0 = Math.min(x0, im.x); x1 = Math.max(x1, im.x + im.w); y0 = Math.min(y0, im.y); y1 = Math.max(y1, im.y + im.h); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
// Each of `want` (strokes, images) found ONCE in `got` moved by (dx, dy) within tol; → the matched items.
export function movedOnce(want, got, dx, dy, tol) {
  const near = (a, b) => Math.abs(a - b) <= tol, used = new Set(), out = [];
  for (const o of want) {
    const hits = got.filter((g, i) => !used.has(i) && (o.p ? g.p && g.p.length === o.p.length && o.p.every((q, j) => near(g.p[j][0], q[0] + dx) && near(g.p[j][1], q[1] + dy))
      : !g.p && near(g.x, o.x + dx) && near(g.y, o.y + dy) && near(g.w, o.w)));
    if (hits.length !== 1) return null;
    const i = got.indexOf(hits[0]); used.add(i); out.push(hits[0]);
  }
  return out;
}

// In the app frame: window.__xd, a pointer on the live ink layer as the browser's capture delivers it (touch and pen keep
// sending to the element they began on), plus the spread's geometry read from the DOM (never from the code under test).
export const XD = () => {
  const ink = () => document.querySelector('.pan-ink');
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  const pe = (t, [x, y], type) => ink().dispatchEvent(new PointerEvent(t, { pointerId: 31, pointerType: type, isPrimary: true, bubbles: true, cancelable: true,
    composed: true, clientX: x, clientY: y, buttons: t === 'pointerup' || t === 'pointercancel' ? 0 : 1, pressure: t === 'pointerup' ? 0 : 0.5, width: 20, height: 20 }));
  const at = (x, y) => { const r = ink().getBoundingClientRect(); return [r.left + x * r.width, r.top + y * r.width]; };
  const C = () => ({ ...(window.__C || {}) });
  window.__xd = {
    at,
    // The facing page's origin in live-page widths (signed): where a point of the other page is in the live page's units.
    shift: () => { const p = document.querySelector('.pnsp-pic').getBoundingClientRect(), r = ink().getBoundingClientRect(); return (p.left - r.left) / r.width; },
    // A drag from live-page point a to live-page point b (x may lie past the page: the other page), 16 moves, one a frame.
    // hold() stops with the pointer still down over b (the mid-drag checks and screenshot); release() lifts it.
    // → per-move canvas counters (the first move, which lifts the selection, excluded).
    async hold(type, a, b) {
      const A = at(...a), B = at(...b), n = 16; pe('pointerdown', A, type); let s1 = null;
      for (let i = 1; i <= n; i++) { await frame(); pe('pointermove', [A[0] + (B[0] - A[0]) * i / n, A[1] + (B[1] - A[1]) * i / n], type); if (i === 1) { await frame(); s1 = C(); } }
      await frame(); await frame(); const s2 = C(); window.__xdHeld = { type, B };
      return Object.fromEntries(Object.keys(s2).map((k) => [k, s2[k] - s1[k]]));
    },
    async release(end = 'pointerup') { const h = window.__xdHeld; window.__xdHeld = null; pe(end, h.B, h.type); await frame(); await frame(); },
    async drag(type, a, b, { end = 'pointerup' } = {}) { const during = await window.__xd.hold(type, a, b); await window.__xd.release(end); return during; },
    box: (type, r) => window.__xd.drag(type, [r.x, r.y], [r.x + r.w, r.y + r.h]),
    // Mid-drag: the ghost is on the stage, above the facing picture, and has ink where it lies over that picture.
    ghost() { const g = document.querySelector('.pnxm-ghost'), pic = document.querySelector('.pnsp-pic'); if (!g) return { ghost: false };
      const gr = g.getBoundingClientRect(), pr = pic.getBoundingClientRect(), x0 = Math.max(gr.left, pr.left), x1 = Math.min(gr.right, pr.right), y0 = Math.max(gr.top, pr.top), y1 = Math.min(gr.bottom, pr.bottom);
      if (x1 <= x0 || y1 <= y0) return { ghost: true, over: false };
      const s = g.width / gr.width, d = g.getContext('2d').getImageData(Math.floor((x0 - gr.left) * s), Math.floor((y0 - gr.top) * s), Math.max(1, Math.floor((x1 - x0) * s)), Math.max(1, Math.floor((y1 - y0) * s))).data;
      let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
      return { ghost: true, over: true, ink: n, z: +getComputedStyle(g).zIndex, picZ: +getComputedStyle(pic).zIndex, inStage: g.parentNode === document.querySelector('.pan-stage') }; },
    state: () => ({ ...pad.inkBoxes(), lbl: document.querySelector('.pan-lbl').textContent, ghosts: document.querySelectorAll('.pnxm-ghost').length,
      undo: !document.querySelector('.pan-undo').disabled, redo: !document.querySelector('.pan-redo').disabled,
      flash: (document.querySelector('.pan-flash.on') || {}).textContent || '' }),
  };
};

// The note's own writes, counted from the browser's requests (the Journal's index is another file).
// init: more init scripts (each frame, before the app): a fault injected on a path the app really uses (the next-day move's e2e).
export async function openXmove(device, id, { openId = null, book = false, tips = false, init = [] } = {}) {
  const ctx = await (book ? journalContext : newContext)(device); await ctx.addInitScript(PROBE); for (const s of init) await ctx.addInitScript(s);
  if (book) await ctx.addInitScript(() => { try { localStorage.setItem('pa_yearbook', '1'); } catch { /* the app's sandboxed frame has no storage */ } });
  const p = await ctx.newPage();
  const saves = []; p.on('request', (r) => { const body = r.method() === 'POST' && /\/api\/save-(data|pages)$/.test(r.url()) ? (r.postDataBuffer() || Buffer.alloc(0)).toString('latin1') : '';
    if (body.includes(`entry-${id}.json`)) saves.push(Date.now()); });
  const frame = await openJournal(p, { touch: true }); await drawMode(frame);
  if (!tips) await frame.evaluate(() => PAAppPrefs.patch({ tipsSeen: PATips.registered().map((t) => t.id) })).catch(() => { /* no tips module */ });
  if (openId) await frame.evaluate(async (i) => { await openEntry(i); await pad.goPage(0); }, openId);
  await frame.waitForFunction(() => document.querySelector('.pan-ink').width > 0 && document.querySelector('.pnsp-pic') && document.querySelector('.pnsp-pic').style.display === 'block', null, { timeout: 15000 });
  await frame.evaluate(XD);
  await frame.evaluate(() => document.querySelector('.pan-tool[data-tool="select"]').click());
  await p.waitForTimeout(1200);   // the picture decoded, the open's own save settled
  return { ctx, p, frame, saves };
}
export const shot = async (p, name) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: path.join(SHOTS, `${ENGINE}-${name}.png`) }); } };
