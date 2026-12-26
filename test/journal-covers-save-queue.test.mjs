import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('journal covers: saves are serialized so concurrent edits cannot overwrite each other', () => {
  const s = readFileSync(new URL('../web/journal-covers.inline.html', import.meta.url), 'utf8');
  assert.match(s, /let saveQueue=Promise\.resolve\(\)/);
  assert.match(s, /saveQueue\.then\(run,run\)/);
  assert.match(s, /saveQueue=job\.catch/);
  const i = s.indexOf('const run=async()=>');
  assert.ok(i > 0 && i < s.indexOf('store.write(file'), 'read-modify-write runs inside the queued job');
});
