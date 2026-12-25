// web/note-curl.inline.html — the paper fold's pure geometry and its wiring, read from source.
// The real flow (WebKit: phone, iPad portrait, iPad landscape spread) is test/note-curl-e2e.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const SRC = read('web/note-curl.inline.html'), UI = read('web/note-ui.inline.html'), WEB = read('web.mjs');
const BOOK = read('web/note-book.inline.html'), SPREAD = read('web/note-spread.inline.html');
const win = {}; vm.runInNewContext(SRC.match(/<script id="pnc-script">([\s\S]*?)<\/script>/)[1], { window: win, Math, JSON });
const C = win.PANoteCurl;
const W = 800, H = 1000;
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const reflectPt = (m, [x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

test('flat at rest: no fold inside the page, the whole page is front', () => {
  const f = C.foldOf(1, 0, 500, 500, W, H);
  assert.ok(f.mx >= W && near(f.nx, 1), JSON.stringify(f));
  assert.equal(C.clipRect(W, H, f, 1).length < 3 || C.clipRect(W, H, f, 1).every(([x]) => near(x, W)), true, 'nothing lifted');
});

test('a level drag: the fold is upright, halfway between the grabbed edge and the finger', () => {
  for (const p of [0.1, 0.5, 1, 1.5]) {
    const f = C.foldOf(1, p, 500, 500, W, H), finger = W - W * p;
    assert.ok(near(f.mx, (W + finger) / 2) && near(f.nx, 1) && near(f.ny, 0), `p ${p}: ${JSON.stringify(f)}`);
  }
  assert.ok(near(C.foldOf(1, 2, 500, 500, W, H).mx, 0), 'fully turned: the fold sits on the spine');
  assert.ok(near(C.foldOf(1, 5, 500, 500, W, H).mx, 0), 'past it: clamped on the spine');
});

test('the reflection carries the OUTER edge at the touch height onto the fingertip (Apple Books), wherever the finger landed', () => {
  for (const gx of [W, 0.6 * W, 0.2 * W]) for (const d of [0.05, 0.3, 0.9]) {   // grabbed at the edge or mid-page; at the touch, mid-drag
    const y0 = 600, y = 560, f = C.foldOf(1, d, y0, y, W, H, gx);   // a height inside the tilt limit (no clamp)
    const q = reflectPt(C.reflect(f), [W, y0]);
    assert.ok(near(q[0], gx - W * d, 1e-6) && near(q[1], y, 1e-6), `gx ${gx} d ${d}: the edge maps onto the finger: ${q}`);
  }
  const flat = C.foldOf(1, (0.6 * W - W) / W, 600, 600, W, H, 0.6 * W);
  assert.ok(flat.mx >= W, 'the finger back on the edge point: flat');
  assert.ok(near(C.foldOf(1, 1.6, 600, 600, W, H, 0.6 * W).mx, 0), 'turned over: the edge reaches -W, the fold sits on the spine');
});

test('dragging up or down tilts the fold the other way; backward mirrors it', () => {
  const up = C.foldOf(1, 0.3, 600, 450, W, H), down = C.foldOf(1, 0.3, 600, 750, W, H);
  assert.ok(up.ny > 0 && down.ny < 0, `tilts follow the finger (${up.ny}, ${down.ny})`);
  const back = C.foldOf(-1, 0.3, 600, 450, W, H);
  assert.ok(near(back.mx, W - up.mx) && near(back.nx, -up.nx) && near(back.ny, up.ny), 'dir -1 is the mirror image');
});

test('the fold never crosses the spine and never tilts past the limit, wherever the finger goes', () => {
  for (const dir of [1, -1]) for (const p of [0.02, 0.2, 0.5, 1, 1.6, 2, 3]) for (const y of [-2000, 0, 300, 999, 3000]) {
    const f = C.foldOf(dir, p, 900, y, W, H), xAt = (yy) => f.mx - (yy - f.my) * f.ny / f.nx;
    assert.ok(Math.abs(f.nx) >= C.MIN_NX - 1e-6, `tilt ${dir} ${p} ${y}`);
    for (const yy of [0, H]) { const x = xAt(yy); assert.ok(dir > 0 ? x >= -0.5 : x <= W + 0.5, `spine ${dir} ${p} ${y} ${x}`); }
  }
});

test('front and lifted parts tile the page; the stops of a gradient sit on the fold', () => {
  const f = C.foldOf(1, 0.4, 700, 500, W, H);
  const area = (pts) => Math.abs(pts.reduce((s, [x, y], i) => { const [u, v] = pts[(i + 1) % pts.length]; return s + x * v - u * y; }, 0)) / 2;
  assert.ok(near(area(C.clipRect(W, H, f, -1)) + area(C.clipRect(W, H, f, 1)), W * H, 1e-3));
  const g = C.gradient(W, H, { mx: W / 2, my: H / 2, nx: 1, ny: 0 }, [[0, 'red'], [10, 'blue']]);
  assert.equal(g, 'linear-gradient(90.00deg,red 400.0px,blue 410.0px)', 'an upright fold at the middle: stops from x=400');
});

test('wired: registered last, the book and the spread draw through it, no flat rotateY card left', () => {
  assert.match(WEB, /\{ marker: '<!--PA_NOTE_CURL_UI-->', file: 'note-curl\.inline\.html' \},\n  \/\/[^\n]*\n  \{ marker: '<!--PA_NOTE_VISITS_UI-->', file: 'note-visits\.inline\.html' \},\n  \/\/[^\n]*\n  \{ marker: '<!--PA_NOTE_PHONETYPE_UI-->', file: 'note-phonetype\.inline\.html' \},\n/);   // PANoteVisits appended after it
  assert.ok(UI.trimEnd().endsWith('<!--PA_NOTE_CURL_UI-->\n<!--PA_NOTE_VISITS_UI-->\n<!--PA_NOTE_LAUNCH_UI-->\n<!--PA_NOTE_SELECT_UI-->\n<!--PA_NOTE_PASTE_UI-->\n<!--PA_NOTE_XMOVE_UI-->\n<!--PA_NOTE_COPYPAGE_UI-->\n<!--PA_NOTE_PHOTO_STYLE_UI-->'));   // PANoteLaunch (ADR 0060 P4) appended since
  assert.match(BOOK, /window\.PANoteCurl\.make\(\{[^}]*seeThrough:true/, 'one page: its own ink mirrored, see-through');
  assert.match(SPREAD, /window\.PANoteCurl\.make\(\{[^}]*src:front,mirrorSrc:false,seeThrough:true/, 'spread: the leaf back is its own page, mirrored and faint (never the next page)');
  assert.doesNotMatch(SPREAD.slice(SPREAD.indexOf('function prepare('), SPREAD.indexOf('function cleanup(')), /goPage/, 'the live page stays put mid-turn (the counter moves on commit)');
  for (const s of [BOOK, SPREAD]) assert.doesNotMatch(s, /rotateY|PERSPECTIVE_PX/);
  assert.match(UI, /updateFlipDrag\(\(-flipTouch\.dir\*dx\)\/swipeW\(\),fingerAt\(flipTouch,e\)\)/, 'the finger height reaches the fold');
  assert.doesNotMatch(SRC.match(/<script id="pnc-script">([\s\S]*?)<\/script>/)[1], /getBoundingClientRect|offsetWidth|\.transition/, 'no layout read and no CSS transition per frame');
});

test('a delayed first frame still shows the start of the curl and finishes on time', async () => {
  let tick;
  const el = () => ({ style: {}, dataset: {}, append() {}, appendChild() {}, remove() {} });
  const window = {};
  vm.runInNewContext(SRC.match(/<script id="pnc-script">([\s\S]*?)<\/script>/)[1], {
    window, document: { createElement: el }, performance: { now: () => 0 },
    requestAnimationFrame(fn) { tick = fn; return 1; }, cancelAnimationFrame() {},
  });
  const leaf = window.PANoteCurl.make({ into: el(), front: [el()], W, H, dir: 1, y0: H });
  const done = leaf.tween(1, null, 280, W / 4);
  tick(80);
  assert.ok(leaf.state().d > 0 && leaf.state().d < 0.5); // full range is 0..2
  tick(280);
  assert.equal(leaf.state().d, 2);
  assert.equal(await done, true);
  leaf.pose(0.2, H);
  const release = leaf.tween(1, null, 200);
  tick(350); // the release would previously have finished before this first frame
  const first = leaf.state().d;
  assert.ok(first > 0.2 && first < 2);
  tick(400);
  assert.ok(leaf.state().d > first && leaf.state().d < 2);
  tick(450);
  assert.equal(await release, true);
  assert.equal(leaf.state().d, 2);
  leaf.remove();
});
