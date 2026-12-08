// 按日期打印的源码钉子 · Source pins for the Journal date-range print fixes (nightly review 2026-12-08).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const print = fs.readFileSync(new URL('../web/print-ui.inline.html', import.meta.url), 'utf8');
const note = fs.readFileSync(new URL('../web/note-ui.inline.html', import.meta.url), 'utf8');

test('the range is read AFTER the open note is flushed (a first save still pending is included)', () => {
  const go = print.slice(print.indexOf('go.onclick=async'));
  const flush = go.indexOf('await c.flush()'), list = go.indexOf('c.entries()');
  assert.ok(flush > 0 && list > flush, 'c.entries() is read after await c.flush()');
});

test('Cancel stops a print being prepared', () => {
  assert.match(print, /paprr-cancel'\)\.onclick=\(\)=>\{ if\(dlg\._busy\) stop=true; dlg\.close\(\); \}/);
  const go = print.slice(print.indexOf('go.onclick=async'));
  assert.ok((go.match(/if\(stop\) return/g) || []).length >= 3, 'checked after each await, and before the hand-off');
  assert.ok(go.indexOf('if(stop) return;', go.indexOf('PAPrint.notes')) > go.indexOf('PAPrint.notes'), 'checked after the print is built too');
});

test('typed text of a printed note is measured with that note\'s own metrics, not the live layer\'s', () => {
  const el = note.slice(note.indexOf('function textMeasureEl'), note.indexOf('const TRANSPARENT'));
  assert.match(el, /applyMetricsTo\(measureEl\)/);
  assert.doesNotMatch(el, /textLayer\.style/, 'no copy from the open note\'s live text layer');
});
