// A stored photo is actually LOADED, not left a placeholder (road test 2026-12-09).
//
// The spread fix (1546d00c) appended a comment to the onload line of ensureImage, and the statement
// after it — `rec.img.src=url;` — ended up inside that comment. No picture ever got a src: every photo
// in the Journal stayed a grey placeholder box, on the live page and in the spread. This runs the real
// ensureImage (trailing comments still comment, as in the browser) with a stub Image and checks the URL lands.
// R11 — searched: "ensureImage", "img.src=url" — no duplicates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENGINE, stripComments } from './helpers-app.mjs';

const E = stripComments(ENGINE);
const fn = /function ensureImage\(path\)\{[\s\S]*?\n    \}\n/.exec(E);
// imgHold: the photo paths a strict launch copy holds back (ADR 0060 P4), null when nothing is held.
const make = (...a) => new Function('Image', 'opts', 'imgCache', 'rebuildCommitted', 'redrawPage', 'spreadView', 'imgHold', `${fn[0]}\nreturn ensureImage;`)(...a);

test('ensureImage sets the picture source from opts.imageUrl', async () => {
  assert.ok(fn, 'ensureImage is found in the engine');
  class Img { constructor() { this.src = ''; } }
  const ensureImage = make(Img, { imageUrl: async (p) => `data:image/jpeg;base64,${p}` }, {}, () => {}, () => {}, null, null);
  const rec = ensureImage('uploads/a.jpg');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(rec.img.src, 'data:image/jpeg;base64,uploads/a.jpg', 'the photo was given its URL (else it stays a placeholder)');
  assert.equal(typeof rec.img.onload, 'function', 'and repaints when it loads');
});

test('a strict launch copy (imgHold) asks for no photo: the path is held, a placeholder answers, nothing is cached', async () => {
  class Img { constructor() { this.src = ''; } }
  const asked = [], cache = {}, hold = new Set();
  const ensureImage = make(Img, { imageUrl: async (p) => { asked.push(p); return 'data:,x'; } }, cache, () => {}, () => {}, null, hold);
  const rec = ensureImage('uploads/b.jpg');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(rec.ready, false); assert.deepEqual(asked, [], 'the node is not asked'); assert.deepEqual([...hold], ['uploads/b.jpg'], 'the path waits');
  assert.equal(cache['uploads/b.jpg'], undefined, 'and is asked for later, not stuck as a placeholder');
});
