// 回归：作用域草稿（宿主私有文本）在 beforeSend 期间被编辑后，不得留在输入框。
// Regression: editing a scoped private draft during beforeSend must not keep the host's text as the next draft.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const CHAT = fs.readFileSync(new URL('../web/chat-ui.inline.html', import.meta.url), 'utf8');

test('send(): "later" is dropped while a scoped draft is held', () => {
  const m = CHAT.match(/const later=\(([^;]*?)\)\?el\.inp\.value:'';/);
  assert.ok(m, 'later assignment found');
  assert.match(m[1], /originalDraft===null/);
  assert.ok(CHAT.indexOf(m[0]) < CHAT.indexOf('originalDraft=null; el.inp.value='), 'checked before originalDraft is cleared');
});
