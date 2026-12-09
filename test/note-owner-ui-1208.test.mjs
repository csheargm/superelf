// 主人 2026-12-08 的四个界面改动 · The owner's four Journal UI changes (v5.52.x), pinned in the source:
// ⚙ is its own ⋯ row; page settings has no Transcript row; no Marker tool (saved marker ink still draws);
// the Journal opens on the page, not the list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const ui = fs.readFileSync(new URL('../web/note-ui.inline.html', import.meta.url), 'utf8');
const fl = fs.readFileSync(new URL('../web/note-float.inline.html', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../workspace/apps/notes/index.html', import.meta.url), 'utf8');

test('the ⋯ menu has its own Settings row that presses the app\'s ⚙, and a Transcript row through the pad API', () => {
  assert.match(fl, /\{k:'settings',[^\n]*run:press\('\.pag-gear'\)/);
  assert.match(fl, /\{k:'transcript',[^\n]*run:\(\)=>pad\.transcript\(\)/);
  assert.match(ui, /transcript:\(\)=>textPanel\?textPanel\.open\(\)/, 'CONTROL: the pad still exposes transcript()');
});

test('page settings has no Transcript row', () => {
  const pop = ui.slice(ui.indexOf("'<div class=\"pan-pop pan-paperpop\">'"), ui.indexOf("'<div class=\"pan-customlbl\">模板 · Template</div>'"));
  assert.ok(pop.length > 0, 'CONTROL: found the page-settings markup');
  assert.doesNotMatch(pop, /pan-pgtext/);
});

test('no Marker tool in the row or the menu; saved marker strokes still draw thicker', () => {
  const tools = /const TOOLS=\[([^;]*)\];/.exec(ui)[1];
  assert.match(tools, /\['pen'/, 'CONTROL: the tool list was read');
  assert.doesNotMatch(tools, /'marker'/);
  assert.doesNotMatch(fl, /k:'marker'/);
  assert.match(ui, /t==='marker'\?penSize\*MARKER_MULT/, 'old marker ink keeps its width');
});

test('the Journal opens on the page: boot never opens the list', () => {
  const boot = app.slice(app.indexOf('async function boot('), app.indexOf('(async()=>{ try{ await boot(); }'));
  assert.ok(boot.includes('await pad.open()'), 'CONTROL: the boot body was read');
  assert.doesNotMatch(boot, /drawer\.open\(\)/);
});
