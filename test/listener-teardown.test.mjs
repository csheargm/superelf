// Invariant: window/document listeners added for a note's lifetime are removed with it (review 2026-12-10).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const ui = readFileSync(new URL('../web/note-ui.inline.html', import.meta.url), 'utf8');
const fl = readFileSync(new URL('../web/note-float.inline.html', import.meta.url), 'utf8');
test('note-ui adds no anonymous window resize listener', () => {
  assert.doesNotMatch(ui, /window\.addEventListener\('resize',\s*\(/);
});
test('the keyboard resize handler is removed on teardown', () => {
  assert.match(ui, /window\.addEventListener\('resize',onKbResize\)/);
  assert.match(ui, /window\.removeEventListener\('resize',onKbResize\)/);
});
test('overlayTop click listener can remove itself', () => {
  assert.doesNotMatch(fl, /document\.addEventListener\('click',\s*\(/);
  assert.match(fl, /document\.removeEventListener\('click',onHandleClick\)/);
});
