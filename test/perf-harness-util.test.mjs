// 性能测量工具自己的记账 · The Bible first-pass harness's own bookkeeping (test/perf/harness-util.mjs). Nightly 2026-12-21:
// an interrupted --ink off run left the chapter's notes renamed aside; --noinstr made the run fail late; --early measured
// whatever chapter was open while reporting the expected one. Throwaway folders only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setInkAside, restoreInkAside, startChapter, refuseRemoved } from './perf/harness-util.mjs';

const HARNESS = fs.readFileSync(path.join(import.meta.dirname, 'perf', 'bible-firstpass-harness.mjs'), 'utf8');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pa-perf-util-'));

test('--ink off: the notes file is moved aside and restore() puts it back, once or twice', () => {
  const d = tmp(), f = path.join(d, '45-8.json');
  try {
    fs.writeFileSync(f, '{"ink":{"1":[1]}}');
    const restore = setInkAside(f);
    assert.equal(fs.existsSync(f), false, 'CONTROL (R14): aside during the run');
    restore(); restore();
    assert.equal(fs.readFileSync(f, 'utf8'), '{"ink":{"1":[1]}}');
    assert.deepEqual(fs.readdirSync(d), ['45-8.json'], 'nothing left aside');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('a reused root whose last run was killed outright gets its notes back; a file already in place is never overwritten', () => {
  const d = tmp(), f = path.join(d, '45-8.json');
  try {
    fs.writeFileSync(f + '.off', 'old');
    restoreInkAside(f);
    assert.equal(fs.readFileSync(f, 'utf8'), 'old');
    fs.writeFileSync(f + '.off', 'stale'); restoreInkAside(f);
    assert.equal(fs.readFileSync(f, 'utf8'), 'old', 'the file in place wins');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('the harness restores the notes from SIGINT too: cleanup() does it first, and both exits go through cleanup()', () => {
  assert.match(HARNESS, /const cleanup = async \(\) => \{ restoreInk\(\); /, 'before any await');
  assert.match(HARNESS, /process\.on\('SIGINT', async \(\) => \{ await cleanup\(\);/);
  assert.match(HARNESS, /\} finally \{\n  await cleanup\(\);/);
  assert.equal(/renameSync/.test(HARNESS), false, 'the harness renames nothing by itself (harness-util.mjs owns it)');
});

test('the start chapter is the one the page shows: --early on another chapter is an error, never a silent benchmark', () => {
  assert.equal(startChapter({ at: [44, 8], want: [44, 8], early: true }), 'here');
  assert.equal(startChapter({ at: [44, 8], want: [44, 8], early: false }), 'here');
  assert.equal(startChapter({ at: [42, 3], want: [44, 8], early: false }), 'go');
  assert.throws(() => startChapter({ at: [42, 3], want: [44, 8], early: true }), /--early: the Bible opened on \[42,3\]/);
  assert.match(HARNESS, /const at = await frame\.evaluate\(\(\) => \[bookIdx, chapter\]\);/, 'read from the page with --early too');
  assert.equal(/EARLY \? \{ at:/.test(HARNESS), false, 'no assumed place');
});

test('--noinstr is refused by name before anything starts; the measured page is always instrumented', () => {
  assert.throws(() => refuseRemoved(['node', 'h.mjs', '--noinstr']), /--noinstr was removed/);
  assert.doesNotThrow(() => refuseRemoved(['node', 'h.mjs', '--engine', 'webkit']));
  assert.ok(HARNESS.indexOf('refuseRemoved(process.argv)') > 0 && HARNESS.indexOf('refuseRemoved(process.argv)') < HARNESS.indexOf('await freePort()'), 'before the node starts');
  assert.match(HARNESS, /= await open\(\);\n/, 'the measuring context keeps the default instr: true');
});

// Nightly 2026-12-23: an interrupted --ink off run leaves <file>.off; a later run seeds new notes in place, and the next
// --ink off renamed them over that backup, destroying it.
test('--ink off never overwrites a backup an interrupted run left aside: it stops and both files stay', () => {
  const d = tmp(), f = path.join(d, '45-8.json');
  try {
    fs.writeFileSync(f + '.off', 'interrupted run'); fs.writeFileSync(f, 'new notes');
    assert.throws(() => setInkAside(f), /already holds the notes of an interrupted run/);
    assert.equal(fs.readFileSync(f + '.off', 'utf8'), 'interrupted run', 'the backup is intact');
    assert.equal(fs.readFileSync(f, 'utf8'), 'new notes');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
