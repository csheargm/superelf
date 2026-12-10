// iOS must not resize the typed text · 禁止 iOS 自动放大文字
//
// SCAR. A note written on a 12.9" iPad opened on an 11" with its handwriting sitting on top of
// its own last typed line. The fixed Letter page was supposed to have made that impossible: both
// devices lay the text out at 816px, so it must wrap identically.
//
// It is not a layout-width problem. iOS Safari INFLATES text on its own — "text autosizing" — by
// a factor derived from the text block's width against the viewport's. Those viewports differ, so
// the factor differs, so the same paragraph renders at a different SIZE, wraps into a different
// number of lines, and grows downwards into space the handwriting already occupies. Handwriting
// is a canvas and is never inflated, which is exactly why only one of the two layers moved.
//
// The lesson worth keeping: making the page the same size everywhere is not sufficient for
// identical layout. The text must also be rendered at the size it was asked for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENGINE, stripComments } from './helpers-app.mjs';

const E = stripComments(ENGINE);
const rule = (sel) => {
  const i = E.indexOf(`\n${sel}{`);
  assert.ok(i >= 0, `${sel} is gone`);
  return E.slice(i, E.indexOf('}', i) + 1);
};

// v5.58.2 (ZOOM_TSA_NONE): 100% was NOT enough on the CSS-zoomed page. Measured in the iPad Pro 11" Simulator (iOS 27.2):
// 18px text under zoom .72 computed to 25px with 100%, and stayed 18px with none. The zoomed layers pin none; the html
// root keeps 100% (theme-tokens.css), so the user's own zoom is untouched (test/text-size-adjust.test.mjs).
test('the text layer pins its own rendered size', () => {
  const r = rule('.pan-textlayer');
  assert.match(r, /-webkit-text-size-adjust:none/, 'the prefixed property is what iOS actually reads');
  assert.match(r, /[^-]text-size-adjust:none/, 'and the standard one for everything else');
});

test('none on the zoomed page layers, never on the html root', () => {
  assert.match(rule('.pan-pageInner,.pan-flip'), /-webkit-text-size-adjust:none/);
  assert.doesNotMatch(E, /\nhtml\{[^}]*text-size-adjust:none/, 'the root keeps the user zoom');
});
