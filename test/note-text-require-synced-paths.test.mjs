import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('note-text requireSynced peeks every requested path, not only the first', () => {
  const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  const i = html.indexOf("m.kind==='note-text'");
  assert.ok(i > 0);
  const block = html.slice(i, html.indexOf("m.kind==='note-page-image'", i));
  assert.ok(!block.includes('m.paths?.[0]'));
  assert.match(block, /m\.paths\.slice\(0,50\)\.map\(p=>PALocalSave\.peek\(appSlug,p\)\)/);
  assert.match(block, /ntRows\.some\(r=>r\?\.dirty\)/);
});
