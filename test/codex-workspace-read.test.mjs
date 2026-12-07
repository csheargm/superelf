// END TO END (R6), the 2026-12-06 owner report: on the private node GPT (Codex) could not read the
// owner's profile.json (its sandbox cannot start in the container), so "weather at my ZIP" failed.
// The real web.mjs from this checkout on its own port and a throwaway root, with a FAKE `codex` that
// reads NO file itself (exactly the broken-sandbox node) and answers with the prompt it was given.
// Driven through the real /api/chat route on the GPT lane: the answer carries the profile's ZIP and
// CLAUDE.md, never a secret from config.json or the workspace; Codex ran read-only with its own
// file tools off. Honest limit: the real Codex CLI is proved by hand once (see the commit).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freePort, mkWebRoot, startWeb, stopWeb, waitReady, api, OWNER_TOKEN } from './helpers-web.mjs';
import { writeFakeCli } from './helpers-platform.mjs';

const fakeCodex = (log) => `#!/usr/bin/env node
import fs from 'node:fs'; let s = ''; process.stdin.on('data', (d) => s += d).on('end', () => {
  const a = process.argv.slice(2);
  fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ argv: a, cwd: process.cwd() }) + '\\n');
  fs.writeFileSync(a[a.indexOf('-o') + 1], 'ECHO:' + s);
  process.stdout.write('session id: 11111111-2222-3333-4444-555555555555\\n');
});
`;

let port, root, web, log;
before(async () => {
  port = await freePort();
  root = mkWebRoot({ port, extraConfig: { task_timeout_minutes: 1, probe_secret: 'FAKE_SECRET_cfg', chat_models: [
    { id: 'gpt', label: 'GPT (Codex)', group: 'Agent', provider: 'codex', model: null },
  ] } });
  const ws = path.join(root, 'workspace');
  fs.writeFileSync(path.join(ws, 'profile.json'), JSON.stringify({ name: 'Test Owner', zip: '94043' }));
  fs.writeFileSync(path.join(ws, 'CLAUDE.md'), '# Rules\nCLAUDE-RULE-MARK');
  fs.writeFileSync(path.join(ws, '.env'), 'K=FAKE_SECRET_env');
  log = path.join(root, 'spawns.jsonl');
  const bin = path.join(root, 'fakebin');
  fs.mkdirSync(bin);
  writeFakeCli(bin, 'codex', fakeCodex(log));
  process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;   // web.mjs spawns `codex` by name
  web = startWeb(root);
  await waitReady(port);
});
after(async () => { await stopWeb(web); });

test('a GPT chat turn answers from the owner\'s profile.json and never sees config.json', async () => {
  const r = await api(port, '/api/chat', { method: 'POST', body: JSON.stringify({ message: 'weather at my ZIP?', model: 'gpt' }), headers: { authorization: `Bearer ${OWNER_TOKEN}` } });
  assert.equal(r.status, 200);
  const lines = (await r.text()).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const done = lines.find((l) => l.type === 'done');
  assert.ok(done && done.ok, JSON.stringify(lines));
  assert.ok(done.text.startsWith('ECHO:'), 'R14: the fake Codex really answered');
  assert.ok(done.text.includes('94043'), 'the profile\'s ZIP reached GPT');
  assert.ok(done.text.includes('CLAUDE-RULE-MARK'), 'CLAUDE.md reached GPT');
  assert.ok(done.text.includes('weather at my ZIP?'), 'the question itself');
  assert.ok(!done.text.includes('FAKE_SECRET'), 'no secret from config.json or .env');
  assert.ok(!done.text.includes(OWNER_TOKEN), 'no token');
  const s = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).at(-1);
  assert.equal(s.argv[s.argv.indexOf('--sandbox') + 1], 'read-only');
  for (const f of ['--ignore-user-config', 'shell_tool', 'unified_exec', 'view_image']) assert.ok(s.argv.includes(f), f);
  assert.equal(fs.realpathSync(s.cwd), fs.realpathSync(path.join(root, 'workspace')));
});
