// 选区放下时留在页面上 · clampDrop, the one rule that keeps a dropped selection on its page (owner iPad 2026-12-16:
// writing dragged past the spine of the spread was stored off the page, invisible, back only by undo). The user flow is
// pinned by note-select-drop-clamp-e2e.test.mjs; this pins the helper itself and where it runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENGINE, SELECT_SRC, stripComments } from './helpers-app.mjs';

const E = stripComments(ENGINE + SELECT_SRC);   // the Box-select code lives in web/note-select.inline.html (PANoteSelect)
const src = /const clampDrop=\(b,ph\)=>\{[^\n]*\};/.exec(E);
const clampDrop = new Function(`${src && src[0]} return clampDrop;`)();
const fnOf = (name) => new RegExp(`function ${name}\\([^)]*\\)\\{[\\s\\S]*?\\n    (?=function|const|//|let)`).exec(E)[0];

test('clampDrop is one pure helper in PANote, shared by the Journal and the Bible note', () => {
  assert.ok(src, 'clampDrop must be findable');
  assert.equal((E.match(/const clampDrop=/g) || []).length, 1, 'defined once (R3)');
});

test('a box inside the page does not move, to the last digit', () => {
  for (const b of [{ x: 0.3, y: 0.25, w: 0.35, h: 0.15 }, { x: 0, y: 0, w: 1, h: 1.2941 }, { x: 0.65, y: 1.1441, w: 0.35, h: 0.15 }]) {
    assert.deepEqual(clampDrop(b, 1.2941), { dx: 0, dy: 0 }, JSON.stringify(b));
  }
});

test('a box past an edge is pushed back against that edge', () => {
  const ph = 1.2941, w = 0.35, h = 0.15;
  const put = (b) => { const c = clampDrop({ ...b, w, h }, ph); return { x: b.x + c.dx, y: b.y + c.dy }; };
  const close = (a, b) => Math.abs(a - b) < 1e-12;
  const cases = [
    ['past the right (the spine)', { x: 1.6, y: 0.25 }, { x: 1 - w, y: 0.25 }],
    ['past the left', { x: -1, y: 0.25 }, { x: 0, y: 0.25 }],
    ['above the top', { x: 0.3, y: -1.25 }, { x: 0.3, y: 0 }],
    ['below the bottom', { x: 0.3, y: 6.25 }, { x: 0.3, y: ph - h }],
    ['past a corner', { x: 1.6, y: -0.4 }, { x: 1 - w, y: 0 }],
    ['partly over the right edge', { x: 0.7, y: 0.25 }, { x: 1 - w, y: 0.25 }],
  ];
  for (const [what, b, want] of cases) { const got = put(b); assert.ok(close(got.x, want.x) && close(got.y, want.y), `${what}: ${JSON.stringify(got)}`); }
});

test('a selection wider or taller than the page is aligned to the left and top edges', () => {
  assert.deepEqual(clampDrop({ x: 0.4, y: 0.2, w: 1.3, h: 0.1 }, 1.29), { dx: -0.4, dy: 0 });
  assert.deepEqual(clampDrop({ x: -0.5, y: 0.3, w: 0.2, h: 2 }, 1.29), { dx: 0.5, dy: -0.3 });
});

test('the clamp runs at the drop only: both drop paths use it with the live page height, a move never does', () => {
  assert.match(fnOf('landLayer'), /clampDrop\(\{\.\.\.L\.b,x:L\.b\.x\+L\.dx,y:L\.b\.y\+L\.dy\},N\.H\/N\.W\); moveItems\(L\.items,L\.dx\+c\.dx,L\.dy\+c\.dy\)/,
    'the layer lands by its whole offset plus the clamp (O(1): the box was measured at the lift)');
  assert.match(fnOf('dropSel'), /if\(!landLayer\(\)\)\{ const b=selBBox\(\), c=b&&clampDrop\(b,N\.H\/N\.W\);/, 'the no-layer path is clamped at the drop too');
  assert.doesNotMatch(fnOf('selMove'), /clampDrop/, 'a move only adds to the offset (the v5.74.7 fast path stays O(1) per move)');
});
