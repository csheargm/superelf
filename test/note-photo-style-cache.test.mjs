import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

test('photo filter cache keeps mono and vintage canvases for one shared image', () => {
  const html = readFileSync(new URL('../web/note-photo-style.inline.html', import.meta.url), 'utf8');
  const code = html.match(/<script>([\s\S]*)<\/script>/)[1];
  let made = 0;
  const document = {
    createElement() {
      made++;
      const ctx = {
        drawImage() {},
        getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData() {},
      };
      return { width: 0, height: 0, getContext: () => ctx };
    },
  };
  const window = {};
  vm.runInNewContext(code, { window, document, Math, Number, Object, JSON });
  const img = { naturalWidth: 4, naturalHeight: 4 };
  const drawn = [];
  const ctx = new Proxy({}, {
    get: (t, k) => k === 'drawImage' ? (i) => drawn.push(i)
      : k === 'getTransform' ? () => ({ a: 1, b: 0 }) : () => {},
    set: () => true,
  });
  const run = (filter) => window.PANotePhotoStyle.draw(ctx, img, 0, 0, 10, 10, { filter });
  run('mono'); run('vintage'); run('mono'); run('vintage');
  assert.equal(made, 2);
  assert.notEqual(drawn[0], drawn[1]);
  assert.equal(drawn[0], drawn[2]);
  assert.equal(drawn[1], drawn[3]);
});
