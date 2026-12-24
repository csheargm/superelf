// GPT review (v5574): (3) PANoteCurl remove() cancelled the tween's frame but never settled its promise, so an
// awaited spread turn hung and `turning` stayed true (every later turn locked). (4) note-spread painted with
// getContext('2d') unchecked; iOS returns null under canvas-memory pressure and the paint threw.
// Both run the real source in a VM with a minimal DOM stub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const el = () => ({ style: {}, dataset: {}, children: [], appendChild(n) { this.children.push(n); }, append(...n) { this.children.push(...n); },
  remove() {}, getContext: () => ({ translate() {}, scale() {}, drawImage() {} }), width: 10, height: 10 });

function curl() {
  const win = {}; let frames = [];
  vm.runInNewContext(read('web/note-curl.inline.html').match(/<script id="pnc-script">([\s\S]*?)<\/script>/)[1], {
    window: win, Math, JSON, document: { createElement: el }, performance: { now: () => 0 },
    requestAnimationFrame: (f) => { frames.push(f); return frames.length; }, cancelAnimationFrame: () => { frames = []; },
  });
  const leaf = win.PANoteCurl.make({ W: 100, H: 100, dir: 1, src: el(), into: el(), front: [el()] });
  return { leaf, runFrame: (t) => { const f = frames; frames = []; for (const fn of f) fn(t); } };
}
const within = (p, ms = 200) => Promise.race([p, new Promise((r) => setTimeout(() => r('HUNG'), ms))]);

test('remove() during a tween settles the awaited promise with false', async () => {
  const { leaf } = curl();
  const p = leaf.tween(1, null, 300, 0);
  leaf.remove();
  assert.equal(await within(p), false);
});

test('a new tween or a finger pose cancels the old tween and settles it false; a finished tween settles true', async () => {
  const { leaf, runFrame } = curl();
  const a = leaf.tween(1, null, 300, 0); const b = leaf.tween(0, null, 300, 0);
  assert.equal(await within(a), false);
  leaf.pose(0.2); assert.equal(await within(b), false);
  const c = leaf.tween(1, null, 300, 0);
  runFrame(1000); // first paint after a stall still shows a partial fold
  assert.ok(leaf.state().d > 0.2 && leaf.state().d < 2);
  runFrame(1150); // half the nominal duration remains after that paint
  assert.equal(leaf.state().d, 2);
  assert.equal(await within(c), true);
});

test('note-spread paints plain white instead of throwing when getContext returns null', () => {
  const src = read('web/note-spread.inline.html');
  const i = src.indexOf('function paintInto('); const j = src.indexOf('c.printPage(i,ctx,dpr,h,null,null); }', i);
  assert.ok(i > 0 && j > i, 'paintInto found');
  const paintInto = new Function('c', 'hOf', 'CANVAS_MAX_PX', 'window', 'pic', 'out', src.slice(i, j + 37) + '\nreturn paintInto;')(
    { info: () => ({ W: 100, n: 2 }), printPage: () => { throw new Error('printPage must not run without a context'); } },
    () => 100, 1e7, { devicePixelRatio: 2 }, null, (i, I) => i < 0 || i >= I.n);   // out: off the note (the spread's own helper)   // pic: another canvas (the kind is recorded only for the facing picture)
  const cv = { style: {}, getContext: () => null };
  assert.doesNotThrow(() => paintInto(cv, 0, 1));
  assert.equal(cv.style.background, '#fff');
});
