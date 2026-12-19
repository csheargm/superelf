// Small joined (cursive) handwriting, as point lists · 连笔小字的笔画模型
//
// Shared by test/ink-anchor-lost-lift.test.mjs and test/ink-no-shape-erase.test.mjs (fake DOM), ink-verse-vanish-e2e and note-no-shape-erase-e2e.
// WHY: owner iPad, John 7, 2026-12-19: small fast words written beside short verse lines vanished, and a bracket drawn
// just before vanished when the next word lifted. The scrub-to-erase gesture (removed 2026-12-19) classed joined letters as a scrub (every
// up-down letter and every loop reverses x when the writing slants). These are MODELS of slanted joined writing, not
// recordings of the owner's hand (R14: what they prove is that ordinary joined shapes reach the old thresholds).
// A word is one stroke: Catmull-Rom through per-letter key points, resampled every STEP px (about a 500 px/s hand at 240 Hz).

const STEP = 2;   // px between samples; guessed from a 500 px/s hand at the iPad's 240 Hz Pencil rate
// Letter key points in x-height units: x from the letter's entry, y down from the x-height top (1 = baseline, >1 = below).
// `w`: the advance to the next letter's entry. Dots and crosses are separate strokes (`marks`), as a hand writes them.
const LETTERS = {
  i: { k: [[0, 1], [0.35, 0], [0.3, 1], [0.55, 1]], w: 0.55, marks: [[[0.4, -0.45], [0.41, -0.44]]] },
  s: { k: [[0, 1], [0.45, 0], [0.25, 0.3], [0.6, 0.65], [0.4, 1], [0.15, 0.85], [0.7, 1]], w: 0.7 },
  m: { k: [[0, 1], [0.15, 0], [0.2, 1], [0.4, 0], [0.45, 1], [0.65, 0], [0.7, 1], [0.9, 1]], w: 0.9 },
  n: { k: [[0, 1], [0.15, 0], [0.2, 1], [0.45, 0], [0.5, 1], [0.7, 1]], w: 0.7 },
  g: { k: [[0, 1], [0.5, 0.1], [0.15, 0.3], [0.2, 0.9], [0.5, 0.55], [0.55, 0.05], [0.5, 1.8], [0.2, 1.6], [0.7, 1]], w: 0.7 },
  r: { k: [[0, 1], [0.2, 0], [0.4, 0.15], [0.3, 1], [0.6, 1]], w: 0.6 },
  t: { k: [[0, 1], [0.35, -0.7], [0.3, 1], [0.55, 1]], w: 0.55, marks: [[[0.1, -0.2], [0.6, -0.2]]] },
  W: { k: [[0, -0.7], [0.25, 1], [0.5, 0], [0.75, 1], [1, -0.7]], w: 1.1 },
};
function catmull(k) {   // dense polyline through the key points
  const out = [];
  for (let i = 0; i < k.length - 1; i++) {
    const p0 = k[Math.max(0, i - 1)], p1 = k[i], p2 = k[i + 1], p3 = k[Math.min(k.length - 1, i + 2)];
    for (let s = 0; s < 16; s++) { const t = s / 16, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map((d) => 0.5 * (2 * p1[d] + (-p0[d] + p2[d]) * t + (2 * p0[d] - 5 * p1[d] + 4 * p2[d] - p3[d]) * t2 + (-p0[d] + 3 * p1[d] - 3 * p2[d] + p3[d]) * t3))); }
  }
  out.push(k[k.length - 1]); return out;
}
function resample(line, step) {   // every `step` px along the path
  const out = [line[0]]; let carry = 0;
  for (let i = 1; i < line.length; i++) { const [ax, ay] = line[i - 1], [bx, by] = line[i], d = Math.hypot(bx - ax, by - ay); let at = step - carry;
    while (at <= d) { out.push([ax + (bx - ax) * at / d, ay + (by - ay) * at / d]); at += step; } carry = (carry + d) % step; }
  out.push(line[line.length - 1]); return out;
}
// One word: {strokes:[[ [x,y]... ]...], w}. `joined`: the letters run into ONE stroke (cursive); else one stroke per letter.
// x0,y0: the x-height top-left in the caller's px; h: x-height px; slant: x shift per px up (0.18 is about 10 degrees).
export function word(text, { x0 = 0, y0 = 0, h = 14, slant = 0.18, joined = true, seed = 7 } = {}) {
  let st = seed; const jit = () => ((st = (st * 16807) % 2147483647) / 2147483647 - 0.5) * 0.6;   // +-0.3 px, a hand's tremor
  const at = (cx, [u, v]) => [x0 + (cx + u) * h + slant * (1 - v) * h, y0 + v * h];
  const bodies = [], marks = []; let cx = 0;
  for (const ch of text) { const L = LETTERS[ch]; if (!L) throw new Error('no model for ' + ch);
    bodies.push(L.k.map((p) => at(cx, p))); for (const m of L.marks || []) marks.push(m.map((p) => at(cx, p))); cx += L.w; }
  const draw = (k) => resample(catmull(k), STEP).map(([x, y]) => [x + jit(), y + jit()]);
  const body = joined ? [draw(bodies.flat())] : bodies.map(draw);
  return { strokes: body.concat(marks.map(draw)), w: cx * h + slant * h };
}
// A bracket down the margin: `rows` px tall, its foot `foot` px long. pieces 1: one stroke; 3: top tick, stem, foot.
export function bracket({ x0 = 0, y0 = 0, tall = 72, foot = 30, pieces = 1 } = {}) {
  const top = [[x0 + foot, y0], [x0, y0]], stem = [[x0, y0], [x0, y0 + tall]], ft = [[x0, y0 + tall], [x0 + foot, y0 + tall]];
  const seg = (k) => resample(k, STEP);
  return pieces === 1 ? [seg([...top, ...stem.slice(1), ...ft.slice(1)])] : [seg(top), seg(stem), seg(ft)];
}
// Marks drawn ON ink already there, each ONE fast stroke that goes back and forth: the motion the removed scrub-to-erase
// gesture read as "erase" (owner decision 2026-12-19: hatching and shading in a drawing are that same motion, so no
// threshold is safe). {x0,y0,w,h}: the box of the ink under it, caller px. Pass counts and gaps are guessed from a fast hand.
export function overInk({ x0 = 0, y0 = 0, w = 60, h = 14 } = {}) {
  const zig = (rows) => resample(rows, STEP);
  const hatch = [], shade = [], strike = [];
  for (let y = y0 + 1, k = 0; y <= y0 + h - 1; y += 2.5, k++) hatch.push(k % 2 ? [x0 - 4, y + 1] : [x0 + w + 4, y]);   // sideways lines down the box
  for (let k = 0; k < 16; k++) shade.push([k % 2 ? x0 + 2 : x0 + w - 2, y0 + 2 + (h - 4) * Math.abs(Math.sin(k * 0.4))]);   // dense, up and down again
  for (let k = 0; k < 8; k++) strike.push([k % 2 ? x0 - 2 : x0 + w + 2, y0 + h / 2 + (k % 3) - 1]);   // a back-and-forth through the middle
  const start = (pts) => [[pts[0][0] < x0 + w / 2 ? x0 + w + 4 : x0 - 4, pts[0][1]], ...pts];
  return { hatch: zig(start(hatch)), shade: zig(start(shade)), strike: zig(start(strike)) };
}
