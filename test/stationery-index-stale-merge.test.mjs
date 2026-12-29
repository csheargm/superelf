// setIndex(refresh) must not write a merge built from an index another device changed meanwhile.
// 另一台设备在读取后改了索引时，不能写入过期的合并结果。
import test from 'node:test';
import assert from 'node:assert/strict';
import { STN_HTML } from './helpers-stationery.mjs';

test('setIndex re-reads the index before writing and merges again when it changed', () => {
  const start = STN_HTML.indexOf('const setIndex=');
  const end = STN_HTML.indexOf('async function setIndexNow');
  const body = STN_HTML.slice(start, end);
  const reads = body.split('io.read(INDEX)').length - 1;
  assert.ok(reads >= 3, 'read, re-read before the write, read back after it');
  const guard = body.indexOf('JSON.stringify(r2.data?.ids)!==JSON.stringify(r.data?.ids)');
  assert.ok(guard > 0 && guard < body.indexOf('await setIndexNow(next)'), 'stale check comes before the write');
  assert.match(body.slice(guard, body.indexOf('await setIndexNow(next)')), /continue;/, 'a changed index loops to merge again');
});
