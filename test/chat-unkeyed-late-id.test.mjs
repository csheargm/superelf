// 迟到的会话 ID 不得覆盖另一个聊天 · A late conversation id from an unkeyed send must not
// overwrite a different chat opened meanwhile (null key === null key matched any ordinary chat).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHAT, stripComments } from './helpers-app.mjs';

test('shownStill never matches an unkeyed turn by key', () => {
  const m = /const shownStill=\(\)=>([^;]*);/.exec(stripComments(CHAT));
  assert.ok(m, 'shownStill exists');
  assert.match(m[1], /k!=null&&key===k/, 'a null key must not equal the later chat’s null key');
  assert.doesNotMatch(m[1], /\|\|key===k\)/, 'no bare key===k fallback');
});
