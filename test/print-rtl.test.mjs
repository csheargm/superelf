// The print renderer's lineRuns (web/note-ui.inline.html) on wrapped right-to-left text, on a fake Range: the unit
// side of test/print-rtl-e2e.test.mjs (which runs the same function on a real browser's layout).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENGINE, stripComments } from './helpers-app.mjs';

const E = stripComments(ENGINE);
// Nightly review 2026-12-16: a wrapped piece grew its box only to the RIGHT, so a right-to-left line (Hebrew, Arabic),
// whose later characters sit further LEFT, kept its first character's box and fillToWidth squeezed the line into it.
// lineRuns runs here on a fake Range whose boxes are laid out the way a browser lays out wrapped RTL text.
function runLineRuns(word, perLine, dir) {
  const src = /function lineRuns\(n,at,word\)\{[\s\S]*?return out; \}/.exec(E)[0];
  const W = 10, H = 20, X0 = 200;   // character width, line height, the line's start edge (right for rtl, left for ltr)
  const box = (i) => { const line = Math.floor(i / perLine), k = i % perLine;
    const left = dir === 'rtl' ? X0 - W * (k + 1) : X0 + W * k;
    return { left, right: left + W, top: line * H, bottom: line * H + H, width: W, height: H }; };
  const document = { createRange: () => { let a = 0, b = 0; return { setStart: (_n, x) => { a = x; }, setEnd: (_n, x) => { b = x; },
    getClientRects: () => { const lines = new Map(); for (let i = a; i < b; i++) { const r = box(i), l = lines.get(r.top);
      if (!l) lines.set(r.top, { ...r }); else { l.left = Math.min(l.left, r.left); l.right = Math.max(l.right, r.right); l.width = l.right - l.left; } }
      return [...lines.values()]; } }; } };
  return new Function('document', `${src}; return lineRuns;`)(document)(null, 0, word);
}
test('a wrapped right-to-left run (Hebrew, Arabic) gets a box spanning every character of its line', () => {
  for (const word of ['שלוםעולםשלוםעולם', 'مرحبابالعالمهنا']) {
    const out = runLineRuns(word, 6, 'rtl');
    assert.ok(out.length >= 2, `${word}: split per line (${out.length})`);
    for (const [txt, b] of out) {
      assert.equal(b.width, txt.length * 10, `${txt}: the box spans all ${txt.length} characters, not the first one's 10 px`);
      assert.equal(b.right, 200, `${txt}: the line starts at the right edge`);
      assert.equal(b.left, 200 - txt.length * 10, `${txt}: and ends at its last character, further left`);
    }
  }
  // CONTROL: left-to-right text keeps the same boxes as before.
  for (const [txt, b] of runLineRuns('wrappedlatintextrun', 6, 'ltr')) assert.deepEqual([b.left, b.width], [200, txt.length * 10], txt);
});
