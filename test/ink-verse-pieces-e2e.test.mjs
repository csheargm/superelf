// 经文笔迹缺块 · Bible verse ink loses small pieces at the pen lift (owner iPad + Apple Pencil, 2026-12-13, Chinese writing),
// in a REAL browser on a throwaway root (helpers-pen-replay startBible: never the live node, empty data). Each test was red
// on main 567cce38 in WebKit (iPad Safari's engine): run with PA_E2E_ENGINE=webkit. Pen events are synthetic. [webkit-ci]
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skip } from './helpers-note-link.mjs';
import { startBible, openBible } from './helpers-pen-replay.mjs';

let bib;
before(async () => { if (skip) return; bib = await startBible(); });
after(async () => { if (bib) await bib.stop(); });

// One stroke on verse 20's Chinese line: client points `pts` (offsets from a spot on the line), read before and after the
// lift. Returns ink counts in a 16 px box around the stroke and whether `probe` (an offset) holds ink, live and after.
const strokeAt = (frame, pts, probe) => frame.evaluate(async ([P, Q]) => {
  INK.clear();
  const el = document.querySelectorAll('#verses .verse')[20].querySelector('.vzh'); el.scrollIntoView({ block: 'center' }); await __pen.sleep(100);
  const r = el.getBoundingClientRect(), c = document.getElementById('verses'), cv = INK.canvas, f = cv.width / parseFloat(cv.style.width);
  const x0 = r.left + 30.25, y0 = r.top + r.height / 2 + 0.25, id = 61;
  const dev = (x, y) => { const cr = c.getBoundingClientRect(); return [(x - cr.left - c.clientLeft + c.scrollLeft) * f, (y - cr.top - c.clientTop + c.scrollTop) * f]; };
  const [bx, by] = dev(x0, y0), box = { l: bx - 16, t: by - 16, r: bx + 16, b: by + 16 }, [qx, qy] = dev(x0 + Q[0], y0 + Q[1]);
  const read = () => ({ n: __pen.count(cv, box), probe: __pen.inked(cv, qx, qy, 0) });   // the probe: that one device pixel
  const tgt = __pen.send('pointerdown', x0 + P[0][0], y0 + P[0][1], { id, target: el });
  for (let i = 1; i < P.length; i++) { await __pen.sleep(12); __pen.send('pointermove', x0 + P[i][0], y0 + P[i][1], { id, target: tgt }); }
  await __pen.sleep(30); const live = read();
  const last = P[P.length - 1]; __pen.send('pointerup', x0 + last[0], y0 + last[1], { id, target: tgt });
  await __pen.sleep(150);
  return { live, after: read(), groups: INK.groups().length };
}, [pts, probe]);

test('a short verse stroke keeps its round ends at the lift (the repaint used butt caps)', { skip, timeout: 120000 }, async () => {
  const { ctx, frame } = await openBible(bib);
  try {
    const r = await strokeAt(frame, [[0, 0], [1, 0]], [-0.8, 0]);   // a 1 px tick; probe 0.8 px BEHIND its start: only a round cap reaches there
    assert.equal(r.groups, 1, 'precondition: the stroke is kept');
    assert.ok(r.live.n > 0 && r.live.probe, `precondition: the live stroke has round ends (${JSON.stringify(r.live)})`);
    assert.ok(r.after.probe, `after the lift the start keeps its round end: ${JSON.stringify(r)}`);
    assert.ok(r.after.n >= r.live.n, `after the lift the stroke is no smaller than it was live: ${r.after.n} vs ${r.live.n} px`);
  } finally { await ctx.close(); }
});

// A dot whose samples all coincide paints nothing in WebKit (a zero-length curve) once the lift repaints it, yet an
// invisible group is saved. Red on main in WebKit.
test('a verse dot whose samples all lie on one spot shows after the lift', { skip, timeout: 120000 }, async () => {
  const { ctx, frame } = await openBible(bib);
  try {
    const r = await strokeAt(frame, [[0, 0], [0, 0], [0, 0]], [0, 0]);
    assert.equal(r.groups, 1, 'precondition: the dot is kept');
    assert.ok(r.after.probe && r.after.n > 0, `the dot is on the canvas after the lift: ${JSON.stringify(r)}`);
  } finally { await ctx.close(); }
});

// Review of fd8e6c38 (verse ink reads coalesced samples): a dot held still ~40 ms, each move carrying 2 coalesced samples
// with +-0.2 px jitter, passed isScrub and erased itself and the stroke 6 px away (red then: groups 1 -> 0). The scrub
// is narrowed since 2026-12-19 (older ink only); this stays as a guard that a still nib is ink. getCoalescedEvents is set on each event, so both engines see the same samples.
test('a still-nib verse dot with jittered coalesced samples is ink, not a scrub that erases the stroke beside it', { skip, timeout: 120000 }, async () => {
  const { ctx, frame } = await openBible(bib);
  try {
    const r = await frame.evaluate(async () => {
      INK.clear();
      const el = document.querySelectorAll('#verses .verse')[10].querySelector('.vzh'); el.scrollIntoView({ block: 'center' }); await __pen.sleep(100);
      const b = el.getBoundingClientRect(), x0 = b.left + 40, y0 = b.top + b.height / 2, id = 31;
      const tgt = __pen.send('pointerdown', x0, y0, { id, target: el });
      for (let i = 1; i <= 6; i++) { await __pen.sleep(8); __pen.send('pointermove', x0 + i * 3, y0, { id, target: tgt }); }
      __pen.send('pointerup', x0 + 18, y0, { id, target: tgt }); await __pen.sleep(100);
      const n1 = INK.groups().length;
      let s = 7; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 0.4;   // +-0.2 px jitter
      const dx = x0 + 9, dy = y0 + 6, mk = (x, y) => new PointerEvent('pointermove', { pointerId: id, pointerType: 'pen', isPrimary: true, clientX: x, clientY: y, buttons: 1, pressure: 0.5, bubbles: true, cancelable: true, composed: true });
      const t2 = __pen.send('pointerdown', dx, dy, { id, target: el });
      for (let i = 0; i < 5; i++) { await __pen.sleep(8);
        const c1 = mk(dx + rnd(), dy + rnd()), c2 = mk(dx + rnd(), dy + rnd()), e = mk(c2.clientX, c2.clientY);
        Object.defineProperty(e, 'getCoalescedEvents', { value: () => [c1, c2] }); t2.dispatchEvent(e); }
      __pen.send('pointerup', dx, dy, { id, target: t2 }); await __pen.sleep(150);
      return { n1, after: INK.groups().length };
    });
    assert.equal(r.n1, 1, 'precondition: the stroke is kept');
    assert.equal(r.after, 2, `the dot is kept and the stroke beside it is not erased: ${JSON.stringify(r)}`);
  } finally { await ctx.close(); }
});
