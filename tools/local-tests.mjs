// Development checks only. The main push hook and GitHub CI have independent gates.
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { testFiles } from '../.github/ci-shard.mjs';
import { changedFiles, related } from './pre-push-tests.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

// Keep both names of a rename. Include work in progress even on a clean branch tip.
export function changes(base, root = ROOT) {
  const paths = new Set(changedFiles(base, root));
  for (const args of [
    ['diff', '--name-only', '--no-renames', '-z', '--cached', 'HEAD'],
    ['diff', '--name-only', '--no-renames', '-z'],
    ['ls-files', '--others', '--exclude-standard', '-z'],
  ]) {
    const output = execFileSync('git', args, { cwd: root, encoding: 'utf8' });
    for (const file of output.split('\0')) if (file) paths.add(file);
  }
  return [...paths].sort();
}

// Inline HTML is assembled at runtime. A direct import search misses its consumers.
const JOURNAL = /^(journal-|note-(book|yearbook|visits|readahead|image|photo|page|launch)|offline-|app-(idle|load|scripts))/;
const PANOTE = /^(note-|journal-|bible-|smart-notebook-|study-|ink-|print-|stationery-|offline-|phone-chat-notes|app-(idle|load|scripts))/;

// Studio can create a standalone tracker. Personal records also feed Ask Elf,
// demo memory and Tasks. Keep shared routing and access controls on the full path.
const RECORD_MODULES = /^(lib\/(connections|assistant-(grants|sources|gateway|oauth|journal|store)|personal-(records|mcp|routes)|week-totals|studio(-walking|-page|-plan)?)\.mjs|web\/(assistant-panel|personal-records|studio|studio-checks)\.js)$/;
const RECORD_CONSUMERS = /^(assistant-|personal-|connections[.-]|studio[.-]|elf-|demo-|schedule\.|task[s.-]|app-edit|app-history)/;

function consumers(file) {
  if (RECORD_MODULES.test(file)) return RECORD_CONSUMERS;
  const app = file.match(/^(?:workspace(?:\.example)?\/apps|shared-apps)\/([^/]+)\//)?.[1];
  if (file.startsWith('web/journal-')) return JOURNAL;
  if (file.startsWith('web/note-') || app === 'notes') return PANOTE;
  if (file.startsWith('web/bible-') || app === 'bible') return /^bible-/;
  if (file.startsWith('web/study') || app === 'smart-notebook') return /^(smart-notebook-|study-)/;
}

export function select(paths, root = ROOT) {
  const all = testFiles(root);
  const groups = new Set();
  for (const file of paths) {
    if (file === 'tools/local-tests.mjs' || /^(docs\/|[^/]+\.md$)/.test(file) || all.includes(file)) continue;
    const group = consumers(file);
    if (!group) return { files: all, reason: 'full suite for ' + file };
    groups.add(group);
  }
  const files = new Set(related(paths, root));
  for (const file of all) {
    for (const group of groups) if (group.test(path.basename(file))) files.add(file);
  }
  return { files: [...files].sort(), reason: paths.length ? 'affected tests and guards' : 'no changes, guards only' };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: {
    base: { type: 'string', default: 'origin/main' }, list: { type: 'boolean' }, full: { type: 'boolean' },
  } });
  const { files, reason } = values.full ? { files: testFiles(), reason: 'full suite requested' } : select(changes(values.base));
  if (!files.length) throw new Error('Empty local test plan');
  console.log(`Local checks: ${reason} (${files.length} files)`);
  if (values.list) console.log(files.join('\n'));
  else {
    const result = spawnSync(process.execPath, ['--test', '--test-concurrency=4', '--test-timeout=900000', ...files],
      { cwd: ROOT, stdio: 'inherit' });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  }
}
