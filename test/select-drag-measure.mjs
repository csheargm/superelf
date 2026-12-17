// 选区拖动测速 · Measures a selection drag in the Journal (not a test: it reports numbers, it asserts nothing).
// Run on the quiet Mac mini, one engine at a time:
//   PA_E2E_ENGINE=webkit node test/select-drag-measure.mjs   (and chromium)
// On a throwaway root (helpers-note-link: never a live node) with GENERATED pages only. Conditions, printed with every
// number (R17): iPad 12.9" landscape 1366x1024 CSS px at device scale 2, touch; a finger drags the selection along a
// 600 px path in 60 moves that arrive every 8 ms (the iPad's 120 Hz touch input) whatever the main thread is doing.
//   heavy: 350 strokes (7 lines x 50, 12 points each) + 2 camera-sized photos (4032x3024); 150 strokes selected
//   light: 20 strokes, all selected
// Reported per case, over DRAGS drags: per-move handler ms (median, p95, max), frame gaps ms (median, p95, worst),
// the drop's handler and its next frame, strokes and papers drawn per move (canvas call counts), and growth after the
// drags: canvas px, Chromium JS heap (WebKit has no performance.memory), and the browser processes' RSS.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { skip, setup, teardown, newContext, openJournal, notesDir, drawMode } from './helpers-note-link.mjs';
import { PROBE, DRAG, densePage, solidPng, pinchOut } from './helpers-select-drag.mjs';

const SIZE = { width: 1366, height: 1024 }, DPR = 2, MOVES = 60, PATH_PX = 600, GAP_MS = 8, DRAGS = 3;
const ENGINE = process.env.PA_E2E_ENGINE || 'chromium';
const CASES = [
  { name: 'heavy', page: () => densePage({ lines: 7, photos: 2 }), box: [0.28, 0.05 + 1.5 * 0.02, 0.96, 0.05 + 4.5 * 0.02], grab: [0.6, 0.05 + 3 * 0.02] },
  // The landscape one-page view: the spread pinched out to one page at full width (zoom ~1.67), 250 strokes + photo 0.
  { name: 'onepage', page: () => densePage({ lines: 7, photos: 2 }), second: true, pinch: true, box: [0.01, 0.01, 0.97, 0.145], grab: [0.5, 0.07] },
  { name: 'light', page: () => densePage({ lines: 1, perLine: 20, y0: 0.1 }), box: [0.28, 0.08, 0.6, 0.12], grab: [0.42, 0.1] },
];
// RSS (KB) of every process under this one: the test web node and the browser with its content processes.
function treeRss() {
  const rows = execFileSync('ps', ['-Ao', 'pid=,ppid=,rss='], { encoding: 'utf8' }).trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number));
  const kids = new Map(); for (const [p, pp] of rows) { if (!kids.has(pp)) kids.set(pp, []); kids.get(pp).push(p); }
  const rss = new Map(rows.map(([p, , r]) => [p, r])); let n = 0; const st = [...(kids.get(process.pid) || [])];
  while (st.length) { const p = st.pop(); n += rss.get(p) || 0; st.push(...(kids.get(p) || [])); }
  return n;
}
const q = (a, f) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(f * s.length))] : NaN; };
const r1 = (x) => Math.round(x * 10) / 10;

async function measure(c) {
  const id = `m-${c.name}`, pg = c.page(), now = Date.now();
  const p2 = densePage({ lines: 1 }), pages = c.second ? [pg, { ...p2, id: 'pg2', strokes: p2.strokes.map((s) => ({ ...s, id: `b${s.id}` })) }] : [pg];
  fs.writeFileSync(path.join(notesDir(), `entry-${id}.json`), JSON.stringify({ pages }));
  fs.writeFileSync(path.join(notesDir(), 'journal.json'), JSON.stringify({ v: 1, entries: [{ id, title: '', created: now, updated: now, preview: '' }] }));
  const ctx = await newContext({ viewport: SIZE, deviceScaleFactor: DPR, hasTouch: true }); await ctx.addInitScript(PROBE);
  try {
    const p = await ctx.newPage(); const frame = await openJournal(p); await drawMode(frame);
    await frame.waitForFunction(() => document.querySelector('.pan-ink').width > 0);
    await frame.evaluate(DRAG);
    await frame.evaluate(() => document.querySelector('.pan-tool[data-tool="select"]').click());
    await p.waitForTimeout(1500);   // the photos decoded, neighbours drawn ahead: nothing left to draw at idle
    if (c.pinch) { await pinchOut(frame); await frame.waitForFunction(() => document.querySelector('.pnsp-pill.on'), null, { timeout: 5000 }); await p.waitForTimeout(1500); }
    const [x0, y0, x1, y1] = c.box;
    await frame.evaluate(([a, b, cc, d]) => __drag.run([__drag.at(a, b), __drag.at((a + cc) / 2, (b + d) / 2), __drag.at(cc, d)]), [x0, y0, x1, y1]);
    // Strokes inside the selection's box: what the box gesture selected (pad: the Journal's own pad).
    const selected = await frame.evaluate(() => { const b = pad.inkBoxes(), s = b.sel; if (!s) return 0;   // eslint-disable-line no-undef
      return b.strokes.filter((r) => r.x >= s.x - 1e-6 && r.y >= s.y - 1e-6 && r.x + r.w <= s.x + s.w + 1e-6 && r.y + r.h <= s.y + s.h + 1e-6).length; });
    const spread = await frame.evaluate(() => document.querySelectorAll('.pan-ink').length);
    const heap0 = await frame.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize : null));
    const cpx0 = await frame.evaluate(() => window.__canvasPx()), rss0 = treeRss();
    const runs = []; let gx = c.grab[0], gy = c.grab[1];
    for (let k = 0; k < DRAGS; k++) {
      const dir = k % 2 ? -1 : 1;   // down-left, back up-right, down-left: the selection stays on the page
      const pts = await frame.evaluate(([gx, gy, n, len, dir]) => { const [ax, ay] = __drag.at(gx, gy);
        return Array.from({ length: n + 1 }, (_, i) => [ax - dir * 0.4 * len * i / n, ay + dir * 0.9165 * len * i / n]); }, [gx, gy, MOVES, PATH_PX, dir]);
      runs.push(await frame.evaluate(([pts, gap]) => __drag.timed(pts, gap), [pts, GAP_MS]));
      const w = await frame.evaluate(() => document.querySelector('.pan-ink').getBoundingClientRect().width);
      gx += (pts[MOVES][0] - pts[0][0]) / w; gy += (pts[MOVES][1] - pts[0][1]) / w;
    }
    await p.waitForTimeout(1500);   // the save after the last drop
    const heap1 = await frame.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize : null));
    const cpx1 = await frame.evaluate(() => window.__canvasPx()), rss1 = treeRss();
    const errs = await frame.evaluate(() => window.__errs);
    const hand = runs.flatMap((r) => r.handler.slice(1)), first = runs.map((r) => r.handler[0]), gaps = runs.flatMap((r) => r.gaps);
    const moves = runs.reduce((n, r) => n + r.moves, 0), quad = runs.reduce((n, r) => n + r.during.quad, 0), bg = runs.reduce((n, r) => n + r.during.bgFill, 0), photo = runs.reduce((n, r) => n + r.during.photo, 0);
    return { case: c.name, engine: ENGINE, strokes: pg.strokes.length, photos: pg.images.length, inkCanvases: spread, selected,
      moveMs: { median: r1(q(hand, 0.5)), p95: r1(q(hand, 0.95)), max: r1(Math.max(...hand)) }, firstMoveMs: first.map(r1),
      frameMs: { median: r1(q(gaps, 0.5)), p95: r1(q(gaps, 0.95)), worst: r1(Math.max(...gaps)) },
      jsPerDragMs: runs.map((r) => ({ handlers: r1(r.handler.reduce((a, b) => a + b, 0)), frames: r1(r.rafMs) })),
      dropMs: runs.map((r) => r1(r.up)), dropToFrameMs: runs.map((r) => r1(r.upFrame)),
      perMove: { strokeSegments: Math.round(quad / moves), paperDraws: r1(bg / moves), photoDraws: r1(photo / moves) },
      growth: { canvasPx: cpx1 - cpx0, jsHeapMB: heap0 == null ? 'n/a (WebKit)' : r1((heap1 - heap0) / 1048576), rssMB: r1((rss1 - rss0) / 1024) },
      errors: errs };
  } finally { await ctx.close(); }
}

if (skip) { console.error(`select-drag-measure: no browser (${skip})`); process.exit(1); }
await setup({ from: path.join('workspace', 'apps', 'notes') });
try {
  fs.mkdirSync(notesDir(), { recursive: true });
  const up = path.join(path.dirname(path.dirname(notesDir())), 'uploads'); fs.mkdirSync(up, { recursive: true });
  for (let i = 0; i < 2; i++) fs.writeFileSync(path.join(up, `selphoto${i}.png`), solidPng(zlib, 4032, 3024));
  console.log(`conditions: ${ENGINE}, ${SIZE.width}x${SIZE.height} CSS px at scale ${DPR}, touch, ${MOVES} moves along ${PATH_PX} px every ${GAP_MS} ms, ${DRAGS} drags a case`);
  for (const c of CASES) console.log(JSON.stringify(await measure(c)));
} finally { await teardown(); }
