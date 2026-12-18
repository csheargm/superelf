// 引号内含逗号和星号的标签不是通配符 · a quoted tag holding ",*," is not the wildcard
import test from 'node:test';
import assert from 'node:assert/strict';
import { noneMatchHas } from '../lib/data-etag.mjs';

test('quoted tag with comma and asterisk is not a wildcard', () => {
  assert.equal(noneMatchHas('"abc,*,def"', '"zzz"'), false);
  assert.equal(noneMatchHas('"abc,*,def"', '"abc,*,def"'), true);
});

test('real wildcard and lists still match', () => {
  assert.equal(noneMatchHas('*', '"zzz"'), true);
  assert.equal(noneMatchHas('"a", *', '"zzz"'), true);
  assert.equal(noneMatchHas('"a", W/"zzz"', '"zzz"'), true);
  assert.equal(noneMatchHas('"a,b", "c"', '"zzz"'), false);
});
