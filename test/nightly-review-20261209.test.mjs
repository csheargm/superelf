// 夜间审查回归 · Nightly review 2026-12-09 regressions, read from source (one per finding).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('float bar room() also clears the minimized keyboard bar (PAKeyboard.cover)', () => {
  const src = read('web/note-float.inline.html');
  assert.match(src, /Math\.max\(PAKeyboard\.inset\(\),PAKeyboard\.cover\?PAKeyboard\.cover\(\):0\)/);
});

test('an async paste is dropped when the notebook was replaced meanwhile', () => {
  const src = read('web/note-ui.inline.html');
  assert.match(src, /pg0=cur, nb0=NB;/);
  assert.match(src, /if\(NB!==nb0\|\|cur!==pg0\|\|flipping/);
});

test('print: the title names the same range the notes were picked by', () => {
  const src = read('web/print-ui.inline.html');
  assert.match(src, /f0=from\.value, t0=to\.value/);
  assert.match(src, /inRange\(c\.entries\(\),f0,t0\)/);
  assert.match(src, /title:f0===t0\?f0:f0\+' – '\+t0/);
});

test('double-tap selecting a photo re-syncs the mode controls', () => {
  const src = read('web/note-ui.inline.html');
  const body = /function selectImageAt\(e\)\{[\s\S]*?\n    \}/.exec(src)[0];
  assert.match(body, /tool='select';[^\n]*syncMode\(\)/);
});

test('note-scroll only takes prefs from the shell (e.source === parent)', () => {
  const src = read('web/note-scroll.inline.html');
  assert.match(src, /if\(e\.source!==parent\) return;[^\n]*\n\s*if\(m&&m\.pa==='prefs'/);
});
