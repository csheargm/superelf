// Pen replay for the ink e2e suites · 笔迹回放（真实浏览器）
//
// Shared by test/ink-fidelity-e2e.test.mjs, test/note-ink-pieces-e2e.test.mjs and test/ink-verse-pieces-e2e.test.mjs
// (R3: one driver, not three). It sends PointerEvents (pointerType 'pen') into the app frame the way the probes of the
// 2026-12-13 ink-loss investigation did, and reads the canvas back. What it CANNOT stand in for (R14, said plainly):
// real Apple Pencil timing, iPadOS's own hover / pressure / coalesced samples and Scribble. The event SHAPES are the
// ones the investigation suspected on the device; whether iPadOS sends them is not proven here.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { notesDir, chromium } from './helpers-note-link.mjs';
import { readNoteJson } from '../lib/page-store.mjs';
import { ROOT } from './helpers-app.mjs';
import { freePort, mkWebRoot, startWeb, waitReady, stopWeb, OWNER_TOKEN } from './helpers-web.mjs';

// ── The Bible (verse ink) on a throwaway web root: the real web.mjs, the shipped Bible, empty data, never the live node.
// TODO(R3): test/ink-paint-e2e.test.mjs carries its own copy of this boot (it came first); move it here in a
// refactor-only session (R8), recorded in docs/TODO.md.
export async function startBible() {
  const port = await freePort(), root = mkWebRoot({ port });
  fs.symlinkSync(path.join(ROOT, 'bible-data'), path.join(root, 'bible-data'));
  const d = path.join(root, 'workspace', 'apps', 'bible'); fs.mkdirSync(d, { recursive: true });
  for (const f of ['index.html', 'meta.json']) { const s = path.join(ROOT, 'shared-apps', 'bible', f); if (fs.existsSync(s)) fs.copyFileSync(s, path.join(d, f)); }
  const web = startWeb(root); await waitReady(port);
  const browser = await chromium.launch();
  return { port, root, browser, stop: async () => { await browser.close(); await stopWeb(web); } };
}
// The Bible open at John 3 (its first chapter) in an iPad-sized page, tips dismissed, the pen driver installed.
export async function openBible(bib, ctxIn) {
  const ctx = ctxIn || await bib.browser.newContext({ viewport: { width: 1024, height: 1366 }, deviceScaleFactor: 2 });
  await ctx.addInitScript((t) => { try { localStorage.setItem('pa_session', t); } catch { /* the sandboxed app frame has no storage */ } }, OWNER_TOKEN);
  const page = await ctx.newPage();
  await page.goto(`http://127.0.0.1:${bib.port}/`);
  await page.waitForFunction(() => typeof openApp === 'function' && document.querySelector('#dot.ok'));
  await page.evaluate(() => openApp(UID, 'bible', 'bible'));
  let frame = null;
  for (let i = 0; i < 200 && !frame; i++) { frame = page.frames().find((f) => f.url().includes('/app/owner/bible/')) || null; if (!frame) await page.waitForTimeout(50); }
  assert.ok(frame, 'bible frame loaded');
  await frame.waitForFunction(() => typeof INK === 'object' && document.querySelectorAll('.verse').length > 30 && !ANN_LOADING, null, { timeout: 90000 });
  await frame.evaluate(() => PATips.dismiss());
  await installPen(frame);
  return { ctx, page, frame };
}

// Installs window.__pen in the frame: send(type, x, y, o) dispatches one PointerEvent at client (x, y); stroke(s, toLocal)
// plays one stroke and returns its sent points in the surface's own units (toLocal: client x, y -> [u, v]); inked(canvas,
// dx, dy, b) says whether the canvas holds ink within b (default PIX_BOX) device px of (dx, dy); count(canvas, box) counts inked pixels.
export const PIX_BOX = 3;   // device px around a sent point (1.5 CSS px at dpr 2); guessed: the thinnest pen line is ~2 CSS px wide
export const HOVER_ID = 1;  // the pointerId of a stray hover sample inside a contact (the probe's case a: another id)
export async function installPen(frame) {
  await frame.evaluate((BOX) => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const send = (type, x, y, o = {}) => {
      const tgt = o.target || document.elementFromPoint(x, y) || document.body;
      tgt.dispatchEvent(new PointerEvent(type, { pointerId: o.id ?? 7, pointerType: o.pt || 'pen', isPrimary: o.primary ?? true, clientX: x, clientY: y,
        buttons: o.buttons ?? (type === 'pointerup' ? 0 : 1), button: type === 'pointermove' ? -1 : 0, pressure: o.pressure ?? (type === 'pointerup' ? 0 : 0.5),
        width: o.w || 1, height: o.h || 1, bubbles: true, cancelable: true, composed: true }));
      return tgt;
    };
    // s: {pts:[[x,y]...] client px, up:[x,y]|null (the lift's own position), id, dt, hoverAt (a move index), hoverId}
    async function stroke(s, toLocal) {
      const sent = [], at = (x, y) => sent.push(toLocal(x, y));
      const tgt = send('pointerdown', s.pts[0][0], s.pts[0][1], { id: s.id }); at(...s.pts[0]);
      for (let i = 1; i < s.pts.length; i++) {
        // The stray sample comes right after the contact sample before it, not after the gap: the pad lets the pen go on a
        // buttons-0 sample HOVER_END_MS (30 ms) past the last contact, so a timer late by 20 ms on a loaded runner made it a
        // real lift and split the stroke (CI webkit 3/3, run 49324148314: the first stroke stored as a dot plus the rest).
        if (s.hoverAt === i) send('pointermove', (s.pts[i - 1][0] + s.pts[i][0]) / 2, (s.pts[i - 1][1] + s.pts[i][1]) / 2, { id: s.hoverId, buttons: 0, pressure: 0, target: tgt });
        await sleep(s.dt);
        send('pointermove', s.pts[i][0], s.pts[i][1], { id: s.id, target: tgt }); at(...s.pts[i]);
      }
      const up = s.up || s.pts[s.pts.length - 1];
      send('pointerup', up[0], up[1], { id: s.id, target: tgt }); if (s.up) at(...s.up);
      return sent;
    }
    const pixels = (canvas, l, t, w, h) => canvas.getContext('2d').getImageData(Math.max(0, Math.round(l)), Math.max(0, Math.round(t)), Math.max(1, Math.round(w)), Math.max(1, Math.round(h))).data;
    const inked = (canvas, dx, dy, b = BOX) => { const d = pixels(canvas, dx - b, dy - b, 2 * b + 1, 2 * b + 1); for (let i = 3; i < d.length; i += 4) if (d[i] > 40) return true; return false; };
    const count = (canvas, b) => { const d = pixels(canvas, b.l, b.t, b.r - b.l, b.b - b.t); let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) n++; return n; };
    window.__pen = { send, stroke, sleep, inked, count };
  }, PIX_BOX);
}

// ~300 quick short strokes shaped like Chinese handwriting, 6 to a character, deterministic (a seeded LCG): dots (one
// sample, or two at the same spot), 2-point ticks, short strokes of 3-7 samples, and flicks whose LIFT lies 8-14 px past
// the last move. One stroke in five of 3+ samples carries a stray hover sample (buttons 0, another pointerId) inside the
// contact. Directions never reverse, so no stroke is a scrub (the verse ink's eraser gesture). Offsets are CSS px from
// the character's origin; dt is the sample gap (8-16 ms: 120 / 60 Hz), gap the pause before the next stroke (20-80 ms).
export function chineseScript({ n = 300, seed = 20261213, scale = 1 } = {}) {
  let st = seed; const rnd = () => (st = (st * 16807) % 2147483647) / 2147483647;
  const DIRS = [[1, 0], [0, 1], [0.7, 0.7], [-0.7, 0.7], [1, -0.35]];   // 横 竖 点/捺 撇 提
  const out = [];
  for (let k = 0; k < n; k++) {
    const r = rnd(), d = DIRS[Math.floor(rnd() * DIRS.length)], x0 = rnd() * 40 * scale, y0 = rnd() * 40 * scale;
    const step = (2 + rnd() * 4) * scale, line = (m) => Array.from({ length: m }, (_, i) => [x0 + d[0] * step * i, y0 + d[1] * step * i]);
    let rel, up = null, kind;
    if (r < 0.1) { kind = 'dot'; rel = [[x0, y0]]; }
    else if (r < 0.18) { kind = 'dot2'; rel = [[x0, y0], [x0, y0]]; }
    else if (r < 0.38) { kind = 'tick'; rel = line(2); }
    else if (r < 0.8) { kind = 'short'; rel = line(3 + Math.floor(rnd() * 5)); }
    else { kind = 'flick'; rel = line(3 + Math.floor(rnd() * 3)); const last = rel[rel.length - 1], far = (8 + rnd() * 6) * scale; up = [last[0] + d[0] * far, last[1] + d[1] * far]; }
    const hover = rel.length >= 3 && rnd() < 0.2;
    out.push({ char: Math.floor(k / 6), kind, rel, up, hoverAt: hover ? 2 : 0, dt: 8 + Math.floor(rnd() * 9), gap: 20 + Math.floor(rnd() * 61) });
  }
  return out;
}

// Every stroke the Journal stored on this root's disk, page by page, in order: [[x,y,p]...] per stroke (page fractions).
export function journalStored(slug = 'notes') {
  const out = [], dir = notesDir(slug);
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) { const f = path.join(d, e.name);
    if (e.isDirectory()) { if (!e.name.startsWith('.')) walk(f); continue; }
    if (!e.name.endsWith('.json') || e.name === 'journal.json') continue;
    let j; try { j = readNoteJson(f); } catch { continue; /* not a note file (an index or a half-written file): the caller asserts on what it finds */ }
    for (const pg of (j.pages || [])) for (const s of (pg.strokes || [])) out.push(s.p); } };
  if (fs.existsSync(dir)) walk(dir);
  return out;
}

// The Journal's strokes once its save has landed: polled until the count has held for STEADY_MS (the first save of a new
// day creates the note, then its index; a read in between sees none). Fails loudly when nothing ever lands (R14).
const STEADY_MS = 1200, SETTLE_MAX_MS = 15000;   // guessed: the save debounce plus a write, with room for a slow CI disk
export async function journalSettled(frame, slug = 'notes') {
  await frame.evaluate(() => pad.flush());
  const t0 = Date.now(); let last = -1, since = Date.now(), got = [];
  while (Date.now() - t0 < SETTLE_MAX_MS) {
    got = journalStored(slug);
    if (got.length !== last) { last = got.length; since = Date.now(); } else if (got.length > 0 && Date.now() - since >= STEADY_MS) return got;
    await new Promise((r) => setTimeout(r, 150));
  }
  return got;
}

// Each sent stroke's stored stroke, found by where it starts (never by index: a split stroke or a reload's own order would
// shift every later pair): of the unused stored strokes whose first point is `near` the sent one, the one whose points
// lie closest to the sent points (two strokes of one character can start a pixel apart), else [] (lost).
// sentAt/storedAt are the points used to pair (the same unit); storedOut what is returned for each pair.
export function pairByFirst(sentAt, storedAt, near, storedOut = storedAt) {
  const used = new Set();
  const gap = (s, q) => { const n = Math.min(s.length, q.length); let d = 0; for (let i = 0; i < n; i++) d += Math.hypot(s[i][0] - q[i][0], s[i][1] - q[i][1]); return d / n; };
  return sentAt.map((s) => { let j = -1, best = Infinity;
    storedAt.forEach((q, k) => { if (used.has(k) || !q.length || !near(q[0], s[0])) return; const d = gap(s, q); if (d < best) { best = d; j = k; } });
    if (j < 0) return []; used.add(j); return storedOut[j]; });
}

// Sent vs stored, stroke by stroke in order: how many strokes and points went missing. near(a, b) compares one point.
export function compareStrokes(sent, stored, near) {
  const res = { sent: sent.length, stored: stored.length, short: 0, missingPoints: 0, firstBad: null };
  sent.forEach((s, i) => {
    const q = stored[i] || [];
    const miss = s.filter((pt, j) => !q[j] || !near(pt, q[j])).length + Math.max(0, q.length - s.length);
    if (miss) { res.short++; res.missingPoints += miss; if (!res.firstBad) res.firstBad = { i, sent: s, stored: q }; }
  });
  return res;
}
