// 迟到的会话 ID 不得覆盖另一个聊天 · A thread id that arrives late from an UNKEYED chat (New Chat, key null) must not be
// adopted by another chat opened meanwhile: every unkeyed chat has key null, so "the key reopened" (key===k) was true for
// any of them (nightly review 2026-12-18). The rule is run from the source, not only read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHAT, stripComments } from './helpers-app.mjs';

const m = /const shownStill=\(\)=>([^;]*);/.exec(stripComments(CHAT));
const shownStill = (v) => new Function('myLoad', '_loadSeq', 'key', 'k', 'scopeNow', 'at', `return ${m[1]};`)(v.myLoad, v.loadSeq, v.key, v.k, () => v.scope, v.at);

test('send(): the late id of an unkeyed turn is adopted only by the load it was sent in', () => {
  assert.ok(m, 'shownStill is one expression in send()');
  assert.equal(shownStill({ myLoad: 1, loadSeq: 2, key: null, k: null }), false, 'another unkeyed chat was opened: its thread is not overwritten');
  assert.equal(shownStill({ myLoad: 1, loadSeq: 2, key: '', k: '' }), false, 'an empty key is unkeyed too (setCid binds it nowhere)');
  assert.equal(shownStill({ myLoad: 1, loadSeq: 1, key: null, k: null }), true, 'CONTROL: the same unkeyed chat still adopts its id');
  assert.equal(shownStill({ myLoad: 1, loadSeq: 2, key: 'v3', k: 'v3', scope: 'c1', at: 'c1' }), true, 'CONTROL: a real key reopened in the same scope adopts');
  assert.equal(shownStill({ myLoad: 1, loadSeq: 2, key: 'v3', k: 'v3', scope: 'c2', at: 'c1' }), false, 'CONTROL: not once the host moved the scope');
  assert.equal(shownStill({ myLoad: 1, loadSeq: 2, key: 'v4', k: 'v3' }), false, 'CONTROL: nor under another key');
});
