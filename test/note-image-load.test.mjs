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

// Owner iPad 2026-12-16: a photo whose read failed (offline, not on this device) stayed a placeholder for good with the
// network back. A failed read is marked, and imgRetry (run on PANet.onBack) drops it so the next draw asks again.
// The browser flow is test/note-photo-back-e2e.test.mjs; this pins the mark and the drop in Node.
test('a photo that could not be read is marked failed, and imgRetry drops it and repaints so it is asked for again', async () => {
  class Img { constructor() { this.src = ''; } }
  const retry = /function imgRetry\(\)\{[^\n]*\}\n/.exec(E);
  assert.ok(retry, 'imgRetry is found in the engine');
  let shown = 0; const cache = {};
  const ensureImage = make(Img, { imageUrl: async () => null }, cache, () => {}, () => {}, null, null);
  const rec = ensureImage('uploads/c.jpg');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(rec.failed, true, 'the failed read is marked');
  assert.equal(ensureImage('uploads/c.jpg'), rec, 'and is not asked again on every draw while offline');
  const imgRetry = new Function('imgCache', 'imgShown', `${retry[0]}\nreturn imgRetry;`)(cache, () => { shown++; });
  imgRetry();
  assert.equal(cache['uploads/c.jpg'], undefined, 'the network is back: the failed photo is dropped, the next draw asks again');
  assert.equal(shown, 1, 'and the page is drawn again at once');
  imgRetry();
  assert.equal(shown, 1, 'nothing failed: no repaint');
});

test('photos decoded together refresh previews once and leave unrelated ink alone', () => {
  const batch = E.slice(E.indexOf('let decoded=null;'), E.indexOf('function imgRetry()'));
  const jobs = [], events = [];
  let main = 0, facing = 0, scroll = 0;
  const cache = { first: { ready: false }, second: { ready: false }, visible: { ready: false } };
  const photoLoaded = new Function('imgCache', 'setTimeout', 'destroyed', 'host', 'cur', 'pageHasPhoto', 'rebuildCommitted',
    'redrawPage', 'spreadView', 'scrollView', 'warmSoon', batch + '\nreturn photoLoaded;')(
    cache, fn => jobs.push(fn), false, { dispatchEvent: e => events.push(e.detail) }, 0,
    (_, paths) => paths.has('visible'), () => main++, () => {}, { repaint: () => facing++ }, { repaint: () => scroll++ }, () => {});
  photoLoaded('first');
  photoLoaded('second');
  assert.equal(jobs.length, 1);
  assert.equal(cache.first.ready, false, 'a turn still sees a placeholder until the repaint');
  jobs.shift()();
  assert.ok(cache.first.ready && cache.second.ready);
  assert.deepEqual(events, [new Set(['first', 'second'])]);
  assert.deepEqual([main, facing, scroll], [0, 1, 1]);
  photoLoaded('visible');
  jobs.shift()();
  assert.deepEqual([main, facing, scroll], [1, 2, 2]);
});
