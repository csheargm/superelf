// The pieces of bible-firstpass-harness.mjs that decide something, apart from it so they run without a browser
// (test/perf-harness-util.test.mjs). Nightly 2026-12-21: three faults in the harness's own bookkeeping.
import fs from 'node:fs';

const OFF = '.off';
// --ink off: the chapter's annotation file is moved aside for the run. → restore(): puts it back; safe to call twice,
// so the harness calls it from its finally AND from its SIGINT handler (an interrupted run left the file renamed).
// A backup already aside (an interrupted run, then new notes in place) is never overwritten: the rename would destroy it.
export function setInkAside(file) {
  if (fs.existsSync(file + OFF)) throw new Error(`--ink off: ${file + OFF} already holds the notes of an interrupted run; move it away or delete ${file}, then run again`);
  fs.renameSync(file, file + OFF);
  return () => restoreInkAside(file);
}
// Also at the start of a run on a reused root: a run killed with no chance to restore (SIGKILL) left the file aside.
export function restoreInkAside(file) {
  if (fs.existsSync(file + OFF) && !fs.existsSync(file)) fs.renameSync(file + OFF, file);
}
// Where the measurement starts. at: the chapter the Bible page REALLY shows ([book, chapter], read from the page, never
// assumed). → 'here' or 'go' (navigate first). --early measures the chapter the Bible OPENS on, while its notes are still
// out: a navigation would end that state, so another chapter there is an error, never a silent benchmark of it.
export function startChapter({ at, want, early }) {
  const here = Array.isArray(at) && at[0] === want[0] && at[1] === want[1];
  if (here) return 'here';
  if (early) throw new Error(`--early: the Bible opened on ${JSON.stringify(at)}, not ${JSON.stringify(want)}; seed the root with --ink-file so it opens there`);
  return 'go';
}
// Options that were removed, refused by name: an ignored flag would measure something else than was asked for.
export const REMOVED = { noinstr: 'the measurement reads the instrumentation (window.__perf); a run without it cannot report' };
export function refuseRemoved(argv) {
  for (const k of Object.keys(REMOVED)) if (argv.includes('--' + k)) throw new Error(`--${k} was removed: ${REMOVED[k]}`);
}
