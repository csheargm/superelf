#!/usr/bin/env node
// Regenerate .github/ci-times.json from CI logs · 从 CI 日志重算分片用的文件耗时
//
//   gh run view <run id> --log -R csheargm/superelf > /tmp/run.log    (a green run, all Chromium shards)
//   node tools/gen-ci-times.mjs chromium /tmp/run.log [more logs...]
//
// Each Chromium shard prints one "ci-file-ms <ms> test/<file>" line per test file it ran (.github/ci-file-clock.mjs).
// A file measured in several logs takes the median. A file not in these logs keeps its old time; a file that no
// longer exists is dropped. The Chromium shards (.github/ci-shard.mjs) read the result on the next push, so
// rebalancing is: run this, commit the JSON. Run it when a shard's "tests" time drifts more than ~2 min from the others.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TIMES_FILE, testFiles } from '../.github/ci-shard.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// Anywhere in a line: gh prefixes each log line with the job, the step and a timestamp.
const LINE = /\bci-file-ms (\d+) (\S*?)(test\/[^/\s]+\.test\.mjs)\s*$/;

// parseTimes(text) → { 'test/x.test.mjs': [ms, ...] } from one or more logs' text.
export function parseTimes(text) {
  const out = {};
  for (const line of String(text).split(/\r?\n/)) {
    const m = LINE.exec(line);
    if (m) (out[m[3]] ||= []).push(Number(m[1]));
  }
  return out;
}

const median = (v) => { const s = [...v].sort((a, b) => a - b); return s[Math.floor((s.length - 1) / 2)]; };

// merge(old, measured, existing) → the new { file: ms } map: measured files take their median, the rest keep the old
// value, and only files in `existing` stay. Keys sorted, so a regeneration diffs cleanly.
export function merge(old, measured, existing) {
  const keep = new Set(existing);
  const next = {};
  for (const [f, ms] of Object.entries(old || {})) if (keep.has(f) && Number.isFinite(ms)) next[f] = ms;
  for (const [f, list] of Object.entries(measured)) if (keep.has(f) && list.length) next[f] = median(list);
  return Object.fromEntries(Object.keys(next).sort().map((f) => [f, next[f]]));
}

export function run(root, engine, logs) {
  if (!/^[a-z]+$/.test(engine || '') || !logs.length) throw new Error('usage: node tools/gen-ci-times.mjs <engine> <log file>...');
  const measured = parseTimes(logs.map((f) => fs.readFileSync(f, 'utf8')).join('\n'));
  const n = Object.keys(measured).length;
  // R14: logs with no timing lines are no measurement; refuse rather than write an unchanged file as if refreshed.
  if (!n) throw new Error(`no "ci-file-ms" lines in ${logs.join(', ')}: not a CI log of a run with the file clock`);
  const file = path.join(root, TIMES_FILE);
  const all = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  all[engine] = merge(all[engine], measured, testFiles(root));
  fs.writeFileSync(file, JSON.stringify(all, null, 1) + '\n');
  return `${n} files measured, ${Object.keys(all[engine]).length} ${engine} times in ${TIMES_FILE}`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(run(ROOT, process.argv[2], process.argv.slice(3))); }
  catch (e) { console.error(`gen-ci-times: ${e.message}`); process.exit(1); }
}
