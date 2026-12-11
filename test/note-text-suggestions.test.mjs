// 键盘建议 · The note's text layer is prose: in edit mode it keeps spellcheck on, so the iPad keyboard offers
// QuickType predictions and autocorrect (owner 2026-12-11). A source pin: the line that enters text mode.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const src = fs.readFileSync(new URL('../web/note-ui.inline.html', import.meta.url), 'utf8');
test('the text layer in edit mode has spellcheck, autocorrect and sentence capitals on', () => {
  const line = src.split('\n').find((l) => l.includes("textLayer.contentEditable='true'"));
  assert.ok(line, 'the edit-mode line exists');
  assert.match(line, /textLayer\.spellcheck=true/);
  assert.match(line, /'autocorrect','on'/);
  assert.match(line, /'autocapitalize','sentences'/);
  assert.doesNotMatch(src, /textLayer\.spellcheck\s*=\s*false/);
});
