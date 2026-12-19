// No pointer press is COUNTED up and down (owner iPad 2026-12-18: Bible Next / Previous and verse taps dead "sometimes").
// iPadOS drops some Pencil lifts; a count raised on pointerdown and lowered on pointerup then stays above zero for good.
// The Bible's palm guard (_penDown++) and the Journal's scroll view (pointerDown++) both had it; each now keeps one flag or
// the presses by pointer id, ended by the next contact. This scan pins the pattern out of every page script.
// Known limits (a regex scan, not a parser): it finds `name++` / `name=Math.max(0,name-1)` where the name ends in down or press;
// a counter under another name is not seen.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';

const files = [
  ...fs.readdirSync(path.join(ROOT, 'web')).filter((f) => /\.(html|js)$/.test(f)).map((f) => path.join('web', f)),
  ...fs.readdirSync(path.join(ROOT, 'shared-apps')).map((d) => path.join('shared-apps', d, 'index.html')).filter((f) => fs.existsSync(path.join(ROOT, f))),
];
const COUNTER = /\b(\w*(?:[Dd]own|[Pp]ress))\+\+|\b(\w*(?:[Dd]own|[Pp]ress))=Math\.max\(0,\s*\2-1\)/g;

test('no page script counts pointer presses up and down', () => {
  assert.ok(files.length > 50, `scanned ${files.length} files`);
  const hits = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const m of src.matchAll(COUNTER)) hits.push(`${f}: ${m[0]}`);
  }
  assert.deepEqual(hits, []);
});
test('mutation control (R14): the scan finds both shapes the two fixes removed', () => {
  assert.equal([...'_penDown++; x'.matchAll(COUNTER)].length, 1);
  assert.equal([...'pointerDown++; if(e)'.matchAll(COUNTER)].length, 1);
  assert.equal([...'pointerDown=Math.max(0,pointerDown-1);'.matchAll(COUNTER)].length, 1);
  assert.equal([...'_penDown=Math.max(0,_penDown-1);'.matchAll(COUNTER)].length, 1);
});
