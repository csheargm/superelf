// A new note continues the paper before it · 新笔记沿用上一篇的纸 (owner iPad 2026-12-09). Pins the engine hook and that all
// three Journal copies wire it the same way; the behaviour itself runs in journal-paper-inherit-e2e.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ENGINE, stripComments } from './helpers-app.mjs';

const E = stripComments(ENGINE);
const COPIES = ['shared-apps/notes/index.html', 'workspace/apps/notes/index.html', 'workspace.example/apps/notes/index.html'];

test('the engine applies opts.paperFrom to a note that has nothing on disk', () => {
  const fn = /async function inheritPaper\(seq\)\{[\s\S]*?\n    \}/.exec(E);
  assert.ok(fn, 'inheritPaper is findable');
  for (const v of ['validTemplate(src)', 'validBg(src)', 'validStationery(src)']) assert.ok(fn[0].includes(v), `${v}: the same schema gates as a load`);
  assert.match(fn[0], /seq!==pullSeq\) return false/, 'a newer pull wins');
  assert.match(fn[0], /guard\.state\(\)\.unsaved/, 'never repaints work the user already started');
  assert.doesNotMatch(fn[0], /guard\.touch|scheduleSave/, 'display only: an untouched blank note is not written');
  assert.match(E, /if\(!clean&&!guard\.state\(\)\.unsaved&&await inheritPaper\(seq\)===false\) return out;/, 'pull calls it only when nothing loaded');
});

test('every Journal copy hands the engine the newest earlier note', () => {
  const hooks = COPIES.map((f) => { const m = /  paperFrom:async\(\)=>\{[\s\S]*?r\.data:null; \},/.exec(fs.readFileSync(f, 'utf8')); assert.ok(m, `${f} wires paperFrom`); return m[0]; });
  assert.equal(new Set(hooks).size, 1, 'the three copies are identical');
  assert.match(hooks[0], /filter\(e=>!e\.summary\)/, 'a period summary (plain paper by design) is not the note before');
});
