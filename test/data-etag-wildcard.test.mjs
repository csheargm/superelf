// If-None-Match: * matches any tag / 通配符匹配任何标签
import test from 'node:test';
import assert from 'node:assert/strict';
import { noneMatchHas } from '../lib/data-etag.mjs';

test('If-None-Match wildcard matches any tag · 通配符匹配', () => {
  assert.equal(noneMatchHas('*', '"abc"'), true);
  assert.equal(noneMatchHas(' * ', '"abc"'), true);
  assert.equal(noneMatchHas('"x", *', '"abc"'), true);
  assert.equal(noneMatchHas('"x"', '"abc"'), false);
  assert.equal(noneMatchHas('', '"abc"'), false);
});
