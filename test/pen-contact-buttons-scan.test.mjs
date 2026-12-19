// A synthetic pen event in a test says whether the nib touches (buttons), as a real Pencil does.
// Verse ink (web/ink-anchor.inline.html, THE STROKE RULE 2) and the Journal pad read buttons 0 as hover: a pointermove
// built with `new PointerEvent('pointermove', {pointerType:'pen'})` and no buttons is hover in a real browser, so the
// stroke ends after two samples. v5.82.3 CI went red in 5 e2e files that drew ovals and underlines that way.
// Scope: files that drive verse ink (named ink-*, or naming PAInkAnchor / ink-anchor / pia-ink); the Journal pad and bar tests
// send their own shapes and are not scanned.
// Known limits (a regex scan, not a parser): it reads one line at a time; an event built over several lines, or with
// pointerType from a variable, is not seen.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';

const PEN_EVENT = /new PointerEvent\([^\n]*pointerType:\s*['"]pen['"]/;
const offenders = (src) => src.split('\n').filter((l) => !/^\s*\/\//.test(l) && PEN_EVENT.test(l) && !/\bbuttons\s*:/.test(l));

const VERSE_INK = (f, src) => f.startsWith('ink-') || /PAInkAnchor|ink-anchor|pia-ink/.test(src);

test('every synthetic pen PointerEvent in a verse-ink test sets buttons', () => {
  const dir = path.join(ROOT, 'test'), files = fs.readdirSync(dir).filter((f) => f.endsWith('.mjs') && f !== path.basename(import.meta.filename));
  assert.ok(files.length > 100, `scanned ${files.length} files`);
  const hits = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    if (VERSE_INK(f, src)) for (const l of offenders(src)) hits.push(`${f}: ${l.trim().slice(0, 120)}`);
  }
  assert.deepEqual(hits, []);
});
test('mutation control (R14): the scan finds the shape that went red, and passes the fixed one', () => {
  assert.equal(offenders("const ev = (t) => new PointerEvent(t, { pointerType: 'pen', pointerId: 7, pressure: 0.5 });").length, 1);
  assert.equal(offenders("const ev = (t) => new PointerEvent(t, { pointerType: 'pen', buttons: t === 'pointerup' ? 0 : 1 });").length, 0);
});
