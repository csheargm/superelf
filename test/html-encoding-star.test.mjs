import test from 'node:test';
import assert from 'node:assert/strict';
import { htmlEncoding } from '../lib/html-encoding.mjs';

test('wildcard with identity;q=0 picks a compressed coding · 通配符且拒绝 identity 时选压缩编码', () => {
  assert.equal(htmlEncoding('*;q=1, identity;q=0'), 'br');
  assert.equal(htmlEncoding('br;q=0, *;q=1, identity;q=0'), 'gzip');
});

test('explicit zero beats wildcard · 显式 q=0 优先于通配符', () => {
  assert.equal(htmlEncoding('*, br;q=0, gzip;q=0'), null);
  assert.equal(htmlEncoding('gzip;q=0.5'), 'gzip');
});
