// 连续书开关 · Toggling the Continuous book on the open day re-counts its side (no notebook change needed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SIDE = fs.readFileSync(new URL('../web/note-spread-side.inline.html', import.meta.url), 'utf8');
const win = {}; vm.runInNewContext(SIDE.match(/<script id="pnss-script">([\s\S]*?)<\/script>/)[1], { window: win });

test('the book turned on or off while a day stays open changes its offset; the index moving with the book on does not', () => {
  let book = null;
  const t = win.PANoteSpreadSide.track({ info: () => ({ id: 'd', n: 2 }), place: () => book });
  assert.equal(t.off(), 0, 'book off: the old pairing');
  book = { id: 'd', before: 3 };
  assert.equal(t.off(), 1, 'book turned on: counted from the index');
  book = { id: 'd', before: 4 };
  assert.equal(t.off(), 1, 'fixed while the book stays on');
  book = null;
  assert.equal(t.off(), 0, 'book turned off: back to 1+2, 3+4');
});
