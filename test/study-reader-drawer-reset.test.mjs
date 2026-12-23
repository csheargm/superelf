// 看过参考 PDF 后从抽屉打开对话，面板回到对话自己的菜单 · After a reference PDF, a chat opened from the shared drawer
// gets the chat's own menu back (nightly 2026-12-23). web/study-reader.inline.html onShow left #sn-source filled with PDF
// titles (its onchange still readSlides) and the Prev / slide / Next controls in #sn-options. onShow is run as shipped
// against stand-in elements; the tablet flow itself is test/smart-notebook-study-e2e.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const S = fs.readFileSync(new URL('../web/study-reader.inline.html', import.meta.url), 'utf8');
const at = S.indexOf('onClose:close,onShow:()=>{'), end = S.indexOf("show('✦ Ask Elf');", at);
const BODY = S.slice(S.indexOf('{', S.indexOf('onShow', at)) + 1, end);

function run({ slidesShown, padOpen }) {
  const el = (id) => ({ id, hidden: false, value: 'pdf-book-1', kids: ['x'], replaceChildren(...k) { this.kids = k; } });
  const els = { '#sn-slip': el('slip'), '#sn-options': el('options'), '#sn-source': el('source') };
  els['#sn-slip'].hidden = !slidesShown;
  const menus = [];
  // eslint-disable-next-line no-new-func
  new Function('$', 'pad', 'curId', 'current', 'sourceMenu', 'serial', 'source', BODY)(
    (q) => els[q], { isOpen: () => padOpen }, 'nb1', () => 4, (...a) => { menus.push(a); els['#sn-source'].kids = ['general', 'books']; }, 0, {});
  return { els, menus };
}

test('the shipped onShow body is found', () => { assert.ok(at > 0 && end > at); assert.match(BODY, /sourceMenu\(/); });

test('after a reference PDF: the slide controls and the slide go, the context menu is rebuilt for the chat', () => {
  const open = run({ slidesShown: true, padOpen: true });
  assert.deepEqual(open.els['#sn-options'].kids, [], 'Prev / slide / Next removed');
  assert.deepEqual(open.els['#sn-slip'].kids, []);
  assert.deepEqual(open.menus, [['nb1', 4, '']], 'the open notebook and its page are offered again');
  assert.equal(open.els['#sn-source'].value, 'general');
  assert.deepEqual(run({ slidesShown: true, padOpen: false }).menus, [[null, null, '']], 'no notebook open: the general menu');
});

test('CONTROL (R14): from the chat itself nothing is rebuilt, the chat\'s own buttons stay', () => {
  const r = run({ slidesShown: false, padOpen: true });
  assert.deepEqual(r.menus, []); assert.deepEqual(r.els['#sn-options'].kids, ['x']);
  assert.equal(r.els['#sn-source'].value, 'general');
});
