// Selection-drag driver, canvas-call counters and seed pages, shared by the measuring script (select-drag-measure.mjs)
// and the e2e (note-select-drag-e2e.test.mjs). The e2e asserts COUNTS (work per move), never wall-clock times; the
// measuring script reports times, and only with their conditions next to them (R17).

// Init script (every frame): counters of canvas calls by what they draw on, every canvas made, uncaught errors.
//   quad     quadraticCurveTo calls: strokes drawn (each stroke segment is one)
//   bgFill   full-size fillRect on the paper canvas: the paper drawn again
//   photo    drawImage of a picture (not of a canvas): a photo drawn again
export const PROBE = () => {
  const C = window.__C = { quad: 0, bgFill: 0, photo: 0 };
  const P = CanvasRenderingContext2D.prototype;
  const has = (cx, k) => !!(cx.canvas.classList && cx.canvas.classList.contains(k));
  const full = (cx, w, h) => { const t = cx.getTransform(); return Math.abs(w * t.a) >= cx.canvas.width * 0.9 && Math.abs(h * t.d) >= cx.canvas.height * 0.9; };
  const wrap = (name, f) => { const o = P[name]; P[name] = function (...a) { f(this, a); return o.apply(this, a); }; };
  wrap('quadraticCurveTo', () => { C.quad++; });
  wrap('fillRect', (cx, a) => { if (has(cx, 'pan-bg') && full(cx, a[2], a[3])) C.bgFill++; });
  wrap('drawImage', (cx, a) => { if (!(a[0] instanceof HTMLCanvasElement)) C.photo++; });
  const all = [], ce = Document.prototype.createElement;
  Document.prototype.createElement = function (t, o) { const e = ce.call(this, t, o); if (String(t).toLowerCase() === 'canvas') all.push(new WeakRef(e)); return e; };
  window.__canvasPx = () => { const s = new Set(document.querySelectorAll('canvas')); for (const r of all) { const c = r.deref(); if (c) s.add(c); }
    let px = 0; for (const c of s) px += c.width * c.height; return px; };
  window.__errs = []; addEventListener('error', (e) => window.__errs.push(String(e.message)));
};

// Installed in the app frame after it loads: window.__drag. A finger on the live ink layer, as iPad Safari sends it
// (pointerType touch, aimed at the element it began on).
export const DRAG = () => {
  const ink = () => document.querySelector('.pan-ink');
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  const pe = (t, [x, y], type = 'touch') => ink().dispatchEvent(new PointerEvent(t, { pointerId: 31, pointerType: type, isPrimary: true, bubbles: true, cancelable: true,
    composed: true, clientX: x, clientY: y, buttons: t === 'pointerup' || t === 'pointercancel' ? 0 : 1, pressure: t === 'pointerup' ? 0 : 0.5, width: 20, height: 20 }));
  const snap = () => ({ ...window.__C });
  const sub = (a, b) => Object.fromEntries(Object.keys(a).map((k) => [k, b[k] - a[k]]));
  window.__drag = {
    at: (x, y) => { const r = ink().getBoundingClientRect(); return [r.left + x * r.width, r.top + y * r.width]; },   // page point (normalised by WIDTH) → client px
    // pts: client points, the first is the touch down. One move per frame. end: 'pointerup' or 'pointercancel'.
    // type: the pointerType ('touch', 'pen' or 'mouse'), each aimed at the ink layer as the browser's capture sends it.
    // → counters for the first move, the rest of the moves, and the drop; the drag in page units (dx, dy).
    async run(pts, { end = 'pointerup', type = 'touch' } = {}) {
      const s0 = snap(); pe('pointerdown', pts[0], type); let s1 = null, frames = 0;
      for (let i = 1; i < pts.length; i++) { await frame(); if (s1) frames++; pe('pointermove', pts[i], type); if (i === 1) { await frame(); s1 = snap(); } }
      await frame(); frames++;
      const s2 = snap(); pe(end, pts[pts.length - 1], type); const s3 = snap(); await frame();
      const w = ink().getBoundingClientRect().width, n = pts.length - 1;
      return { first: sub(s0, s1 || s2), during: sub(s1 || s2, s2), drop: sub(s2, s3), frames, moves: n,
        dx: (pts[n][0] - pts[0][0]) / w, dy: (pts[n][1] - pts[0][1]) / w };
    },
    // TIMED, for the measuring script only: moves arrive every `gapMs` (8 ms = the iPad's 120 Hz touch input) whatever
    // the main thread is doing, as a real finger's do; a rAF loop records every frame meanwhile.
    // → per-move handler ms, frame gaps ms, the drop's handler ms and the time to the next frame after it.
    async timed(pts, gapMs) {
      const handler = [], gaps = []; let last = 0, on = true, rafMs = 0;
      const raf0 = window.requestAnimationFrame;   // the app's frame callbacks timed too: a move's work may sit there (paintFrame)
      window.requestAnimationFrame = (cb) => raf0((t) => { const a = performance.now(); try { cb(t); } finally { rafMs += performance.now() - a; } });
      const loop = (t) => { if (last) gaps.push(t - last); last = t; if (on) requestAnimationFrame(loop); };
      requestAnimationFrame(loop); await frame(); await frame();
      pe('pointerdown', pts[0]);
      let t0 = performance.now(), sA = null;
      for (let i = 1; i < pts.length; i++) {
        const due = t0 + i * gapMs; while (performance.now() < due) await new Promise((r) => setTimeout(r, 0));
        const a = performance.now(); pe('pointermove', pts[i]); handler.push(performance.now() - a);
        if (i === 1) { await frame(); sA = snap(); t0 = performance.now() - gapMs; }   // the first move sets the drag up; the rest are what a drag costs
      }
      await frame(); await frame(); const sB = snap();
      const a = performance.now(); pe('pointerup', pts[pts.length - 1]); const up = performance.now() - a;
      await frame(); const upFrame = performance.now() - a; on = false; await frame(); window.requestAnimationFrame = raf0;
      return { handler, gaps, up, upFrame, rafMs, during: sub(sA, sB), moves: pts.length - 2 };
    },
    // Ink on the ink canvas within 4 device px of a page point.
    inkAt(x, y) { const c = ink(), cx = Math.round(x * c.width), cy = Math.round(y * c.width);   // y is normalised by the width too
      const d = c.getContext('2d').getImageData(cx - 4, cy - 4, 9, 9).data; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) return true; return false; },
  };
};

// Two fingers spread apart on the stage, as a pinch out reaches the spread's own listener (web/note-spread.inline.html).
export const pinchOut = (f) => f.evaluate(async () => {
  const st = document.querySelector('.pan-stage'), r = document.querySelector('.pan-ink').getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + 300;
  const pe = (t, id, x, primary) => st.dispatchEvent(new PointerEvent(t, { pointerId: id, pointerType: 'touch', isPrimary: primary, bubbles: true, cancelable: true, composed: true, clientX: x, clientY: cy, buttons: t === 'pointerup' ? 0 : 1 }));
  pe('pointerdown', 41, cx - 40, true); pe('pointerdown', 42, cx + 40, false);
  for (let i = 1; i <= 6; i++) { await new Promise((q) => requestAnimationFrame(q)); pe('pointermove', 41, cx - 40 - 20 * i, true); pe('pointermove', 42, cx + 40 + 20 * i, false); }
  pe('pointerup', 42, cx + 160, false); pe('pointerup', 41, cx - 160, true);
});

// A dense page: `lines` rows of 50 handwriting strokes (12 points each) from y0, `gap` apart, plus `photos` pictures
// at the top. Generated data only, never a real note.
export function densePage({ lines, perLine = 50, y0 = 0.05, gap = 0.02, photos = 0, now = Date.now() }) {
  const P = 12, strokes = [];
  for (let L = 0; L < lines; L++) for (let s = 0; s < perLine; s++) {
    const x0 = 0.3 + s * 0.0128, y = y0 + L * gap;
    strokes.push({ id: `s${L}_${s}`, t: 'pen', c: '#222222', w: 0.0025,
      p: Array.from({ length: P }, (_, i) => { const t = i / (P - 1); return [+(x0 + t * 0.011).toFixed(4), +(y + 0.007 * Math.sin(t * 7 + s + L)).toFixed(4), 0.5]; }) });
  }
  const images = Array.from({ length: photos }, (_, i) => ({ id: `img${i}`, path: `uploads/selphoto${i}.png`, x: 0.02, y: 0.02 + i * 0.2, w: 0.25, h: 0.18 }));
  return { id: 'pg1', created: now, updated: now, strokes, images, pageHtml: '' };
}

// A w x h PNG, grey with darker bands: a stand-in for a camera photo. zlib passed in (node side).
export function solidPng(zlib, w, h) {
  const row = Buffer.alloc(1 + w * 3, 0xb0); row[0] = 0;
  const band = Buffer.alloc(1 + w * 3, 0x40); band[0] = 0;
  const raw = Buffer.concat(Array.from({ length: h }, (_, y) => (y % 400 < 40 ? band : row)));
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
}
