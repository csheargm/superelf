// 宿主放进输入框的私有文字不留到别的对话 · A host's private composer text never outlives its thread (nightly 2026-12-23).
// web/chat-ui.inline.html send(): text edited while a host's beforeSend ran is kept as the next draft ("later"). With a
// scoped draft (scopeDraft: Edit on a message, the Journal design chat) that kept text was the host's private text, and
// send() cleared originalDraft, so releaseDraft() on the next thread switch had nothing to restore over it.
// The send line is run as shipped against a stand-in composer (the repo's chat tests read the source: no DOM harness).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const S = fs.readFileSync(new URL('../web/chat-ui.inline.html', import.meta.url), 'utf8');
const LATER = /const later=\(([^;]*?)\)\?el\.inp\.value:'';/.exec(S);
const CLEAR = "originalDraft=null; el.inp.value=''; el.inp.value=later;";

// The two shipped statements, run in order: → what the composer holds after send() cleared it.
function composerAfterSend({ typed, now, originalDraft }) {
  // eslint-disable-next-line no-new-func
  return new Function('typed', 'el', 'originalDraft', `${LATER[0]} ${CLEAR} return { text: el.inp.value, originalDraft };`)(typed, { inp: { value: now } }, originalDraft);
}

test('the shipped lines are found, in order', () => {
  assert.ok(LATER, 'the "later" assignment');
  assert.ok(S.includes(CLEAR), 'the clear that follows it');
  assert.ok(S.indexOf(LATER[0]) < S.indexOf(CLEAR), '"later" is decided before originalDraft is cleared');
});

test('a scoped draft edited while beforeSend ran is not kept in the composer', () => {
  const r = composerAfterSend({ typed: 'private host text', now: 'private host text, edited', originalDraft: 'my own draft' });
  assert.equal(r.text, '');
  assert.equal(r.originalDraft, null);
});

test('CONTROL (R14): with no scoped draft, words typed while beforeSend ran stay as the next draft', () => {
  assert.equal(composerAfterSend({ typed: 'first', now: 'first and more', originalDraft: null }).text, 'first and more');
  assert.equal(composerAfterSend({ typed: 'same', now: 'same', originalDraft: null }).text, '');
  assert.equal(composerAfterSend({ typed: null, now: 'left as is', originalDraft: null }).text, '', 'no beforeSend wait: nothing is kept');
});
