// lib/codex.mjs argv with an injected spawn: every Codex run keeps `--sandbox read-only` and never a
// sandbox bypass; the chat lane's run (promptOnly) also drops the user config (MCP servers run outside
// the sandbox: measured 2026-12-06, node_repl printed ../config.json) and turns Codex's command tools off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { runCodex, PROMPT_ONLY_ARGS } from '../lib/codex.mjs';

function fakeSpawn(calls) {
  return (file, args, opts) => {
    calls.push({ file, args, opts });
    const c = new EventEmitter();
    c.stdout = new EventEmitter(); c.stderr = new EventEmitter();
    c.stdin = { write() {}, end() { setImmediate(() => { fs.writeFileSync(args[args.indexOf('-o') + 1], 'ok'); c.emit('close', 0, null); }); } };
    return c;
  };
}
const BYPASS = ['danger-full-access', '--dangerously-bypass-approvals-and-sandbox', 'workspace-write', '--add-dir'];

test('every run: --sandbox read-only, no bypass, cwd as given', async () => {
  for (const promptOnly of [false, true]) {
    const calls = [];
    const r = await runCodex({ prompt: 'p', cwd: '/ws/owner', promptOnly, spawnFn: fakeSpawn(calls) });
    assert.equal(r.ok, true);
    const a = calls[0].args;
    assert.equal(a[a.indexOf('--sandbox') + 1], 'read-only');
    for (const b of BYPASS) assert.ok(!a.includes(b), b);
    assert.equal(calls[0].opts.cwd, '/ws/owner');
  }
});

test('promptOnly: no user config, shell tools off, no project-doc loader; R14 control: absent otherwise', async () => {
  const on = [], off = [];
  await runCodex({ prompt: 'p', cwd: '/w', promptOnly: true, resumeId: 'abc', spawnFn: fakeSpawn(on) });
  await runCodex({ prompt: 'p', cwd: '/w', spawnFn: fakeSpawn(off) });
  const a = on[0].args.join(' ');
  for (const f of ['--ignore-user-config', '--disable shell_tool', '--disable unified_exec', '--disable view_image', '-c project_doc_max_bytes=0']) assert.ok(a.includes(f), f);
  for (const f of PROMPT_ONLY_ARGS) assert.ok(on[0].args.includes(f), f);
  assert.ok(on[0].args.indexOf('--ignore-user-config') < on[0].args.indexOf('resume'), 'exec options go before resume');
  for (const f of ['--ignore-user-config', 'shell_tool', 'unified_exec', 'view_image', 'project_doc_max_bytes=0']) assert.ok(!off[0].args.includes(f), `${f}: the nightly review keeps its own config and tools`);
});

// Every direct runCodex call in web.mjs runs prompt-only: a member can reach /api/summary-followup, and a
// Codex run with its file tools reads outside the workspace (independent review, 2026-12-06).
test('scan: each runCodex({ call in web.mjs passes promptOnly: true', () => {
  const src = fs.readFileSync(new URL('../web.mjs', import.meta.url), 'utf8');
  const calls = src.split('\n').filter((l) => l.includes('runCodex({'));
  assert.ok(calls.length >= 1, 'R14: the scan found the call');
  for (const l of calls) assert.ok(l.includes('promptOnly: true'), l.trim().slice(0, 120));
});
