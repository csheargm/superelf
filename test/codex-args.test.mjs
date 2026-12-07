// lib/codex.mjs argv, through a fake `codex` that records its argv and cwd: every Codex run keeps
// `--sandbox read-only` and never a sandbox bypass; a promptOnly run (the chat lane, the summary writer,
// the nightly diff review) also drops the user config (MCP servers run outside the sandbox: measured
// 2026-12-06, node_repl printed ../config.json) and turns Codex's file-reading tools off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCodex, PROMPT_ONLY_ARGS } from '../lib/codex.mjs';
import { writeFakeCli } from './helpers-platform.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-args-'));
const ws = path.join(root, 'ws'); fs.mkdirSync(ws);
const log = path.join(root, 'argv.jsonl');
const codexCmd = writeFakeCli(root, 'codex', `#!/usr/bin/env node
import fs from 'node:fs'; let s = ''; process.stdin.on('data', (d) => s += d).on('end', () => {
  const a = process.argv.slice(2);
  fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ argv: a, cwd: process.cwd() }) + '\\n');
  fs.writeFileSync(a[a.indexOf('-o') + 1], 'ok');
});
`);
async function run(opts) {
  const r = await runCodex({ codexCmd, prompt: 'p', cwd: ws, timeoutMs: 20000, ...opts });
  assert.equal(r.ok, true, r.text);
  return JSON.parse(fs.readFileSync(log, 'utf8').trim().split('\n').at(-1));
}
const BYPASS = ['danger-full-access', '--dangerously-bypass-approvals-and-sandbox', 'workspace-write', '--add-dir'];

test('every run: --sandbox read-only, no bypass, cwd as given', async () => {
  for (const promptOnly of [false, true]) {
    const s = await run({ promptOnly });
    assert.equal(s.argv[s.argv.indexOf('--sandbox') + 1], 'read-only');
    for (const b of BYPASS) assert.ok(!s.argv.includes(b), b);
    assert.equal(fs.realpathSync(s.cwd), fs.realpathSync(ws));
  }
});

test('promptOnly: no user config, file tools off, no project-doc loader; R14 control: absent otherwise', async () => {
  const on = await run({ promptOnly: true, resumeId: '11111111-2222-3333-4444-555555555555' });
  const off = await run({});
  const a = on.argv.join(' ');
  for (const f of ['--ignore-user-config', '--disable shell_tool', '--disable unified_exec', '--disable view_image', '-c project_doc_max_bytes=0']) assert.ok(a.includes(f), f);
  for (const f of PROMPT_ONLY_ARGS) assert.ok(on.argv.includes(f), f);
  assert.ok(on.argv.indexOf('--ignore-user-config') < on.argv.indexOf('resume'), 'exec options go before resume');
  for (const f of ['--ignore-user-config', 'shell_tool', 'unified_exec', 'view_image', 'project_doc_max_bytes=0']) assert.ok(!off.argv.includes(f), `${f}: a run without promptOnly keeps its own config and tools`);
});

// Every direct runCodex call in web.mjs runs prompt-only: a member can reach /api/summary-followup, and a
// Codex run with its file tools reads outside the workspace (independent review, 2026-12-06).
test('scan: each runCodex({ call in web.mjs passes promptOnly: true', () => {
  const src = fs.readFileSync(new URL('../web.mjs', import.meta.url), 'utf8');
  const calls = src.split('\n').filter((l) => l.includes('runCodex({'));
  assert.ok(calls.length >= 1, 'R14: the scan found the call');
  for (const l of calls) assert.ok(l.includes('promptOnly: true'), l.trim().slice(0, 120));
});
