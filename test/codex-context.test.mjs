// lib/codex-context.mjs: the owner's workspace files the server puts in a Codex chat prompt (Codex reads
// no file itself; 2026-12-06 owner report: GPT could not read profile.json on the private node). Pinned on
// a throwaway workspace: the allowed files are in, secrets beside and above the workspace never are, a
// symlink (even to an allowed name) is refused, and every left-out file is NAMED with its reason (R5/R14).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { skipIf } from './helpers-skip.mjs';
import { codexWorkspaceContext, codexContextDenied, CODEX_NO_SHELL_READS, CODEX_FILE_CAP, CODEX_TOTAL_CAP } from '../lib/codex-context.mjs';

function mkWs() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-ctx-'));
  const ws = path.join(root, 'workspace');
  fs.mkdirSync(path.join(ws, 'memory'), { recursive: true });
  fs.writeFileSync(path.join(root, 'config.json'), '{"web_token":"FAKE_SECRET_cfg"}');
  fs.writeFileSync(path.join(ws, 'config.json'), '{"x":"FAKE_SECRET_ws"}');
  fs.writeFileSync(path.join(ws, '.env'), 'KEY=FAKE_SECRET_env');
  fs.writeFileSync(path.join(ws, 'token.txt'), 'FAKE_SECRET_tok');
  fs.writeFileSync(path.join(ws, 'CLAUDE.md'), '# Rules\nreply short');
  fs.writeFileSync(path.join(ws, 'memory', 'MEMORY.md'), '- likes tea');
  return { root, ws };
}

test('the allowed files are in the block, the instruction leads it, secrets never are', () => {
  const { ws } = mkWs();
  fs.writeFileSync(path.join(ws, 'profile.json'), '{"name":"Test","zip":"94043"}');
  fs.writeFileSync(path.join(ws, 'AGENTS.md'), 'agents rules');
  const r = codexWorkspaceContext(ws);
  assert.ok(r.text.startsWith(CODEX_NO_SHELL_READS));
  for (const s of ['94043', 'reply short', 'agents rules', 'likes tea']) assert.ok(r.text.includes(s), s);
  assert.deepEqual(r.included, ['profile.json', 'CLAUDE.md', 'AGENTS.md', 'memory/MEMORY.md']);
  assert.ok(!r.text.includes('FAKE_SECRET'), 'no secret from the workspace or its parent');
  assert.deepEqual(r.missing, []);
});

test('a symlink is refused, even one named profile.json pointing at config.json', () => {
  const { root, ws } = mkWs();
  fs.symlinkSync(path.join(root, 'config.json'), path.join(ws, 'profile.json'));
  const r = codexWorkspaceContext(ws);
  assert.ok(!r.text.includes('FAKE_SECRET'));
  assert.deepEqual(r.missing.find((m) => m.file === 'profile.json'), { file: 'profile.json', why: 'refused (symlink)' });
  assert.match(r.text, /Not included: profile\.json \(refused \(symlink\)\)/);
});

test('a symlinked folder that leads outside the workspace is refused', () => {
  const { root, ws } = mkWs();
  const out = path.join(root, 'outside'); fs.mkdirSync(out);
  fs.writeFileSync(path.join(out, 'MEMORY.md'), 'FAKE_SECRET_out');
  fs.rmSync(path.join(ws, 'memory'), { recursive: true });
  fs.symlinkSync(out, path.join(ws, 'memory'));
  const r = codexWorkspaceContext(ws);
  assert.ok(!r.text.includes('FAKE_SECRET'));
  assert.equal(r.missing.find((m) => m.file === 'memory/MEMORY.md').why, 'refused (outside the workspace)');
});

test('over-cap, absent, unreadable and denied files are named, never silently dropped', () => {
  const { ws } = mkWs();
  fs.writeFileSync(path.join(ws, 'profile.json'), 'x'.repeat(CODEX_FILE_CAP + 1));
  fs.mkdirSync(path.join(ws, 'AGENTS.md'));   // a folder where a file should be
  const r = codexWorkspaceContext(ws, [...['profile.json', 'AGENTS.md', 'nope.md', 'config.json', '.env', 'token.txt'], 'CLAUDE.md']);
  const why = Object.fromEntries(r.missing.map((m) => [m.file, m.why]));
  assert.equal(why['profile.json'], `over the ${CODEX_FILE_CAP / 1024} KB cap`);
  assert.equal(why['AGENTS.md'], 'refused (not a file)');
  assert.equal(why['nope.md'], 'absent');
  for (const f of ['config.json', '.env', 'token.txt']) assert.equal(why[f], 'refused', `${f}: the deny check holds even if the allow-list grows`);
  assert.deepEqual(r.included, ['CLAUDE.md'], 'R14 control: a good file still goes in');
  assert.ok(!r.text.includes('FAKE_SECRET'));
  for (const f of Object.keys(why)) assert.ok(r.text.includes(f), `${f} is named in the block`);
});

test('the total cap leaves later files out by name', () => {
  const { ws } = mkWs();
  const big = 'y'.repeat(CODEX_FILE_CAP - 10);
  fs.writeFileSync(path.join(ws, 'profile.json'), big);
  fs.writeFileSync(path.join(ws, 'CLAUDE.md'), big);
  fs.writeFileSync(path.join(ws, 'AGENTS.md'), big);
  const r = codexWorkspaceContext(ws);
  assert.deepEqual(r.included, ['profile.json', 'CLAUDE.md', 'memory/MEMORY.md'], 'a small later file still fits');
  assert.equal(r.missing.find((m) => m.file === 'AGENTS.md').why, `over the ${CODEX_TOTAL_CAP / 1024} KB total cap`);
});

test('unreadable file (no permission) is named; no workspace gives an empty block', { skip: skipIf(process.platform === 'win32' || process.getuid?.() === 0, 'posix-only', 'needs a POSIX mode the (non-root) user cannot read') }, () => {
  const { ws } = mkWs();
  const p = path.join(ws, 'profile.json');
  fs.writeFileSync(p, 'FAKE_SECRET_p'); fs.chmodSync(p, 0o000);
  const r = codexWorkspaceContext(ws);
  assert.equal(r.missing.find((m) => m.file === 'profile.json').why, 'unreadable');
  assert.equal(codexWorkspaceContext(path.join(ws, 'gone')).text, '');
});

test('the deny check covers every path segment and the secret-shaped names', () => {
  for (const f of ['config.json', '.env', '.env.local', 'my-token.json', 'auth.json', 'secrets.md', 'id.pem', '.codex/x', '.claude/settings.json', 'a/.ssh/id', 'identity-denylist.txt'])
    assert.equal(codexContextDenied(f), true, f);
  for (const f of ['profile.json', 'CLAUDE.md', 'AGENTS.md', 'memory/MEMORY.md']) assert.equal(codexContextDenied(f), false, f);
});

test('a FIFO under an allowed name is refused without hanging the server', { skip: skipIf(process.platform === 'win32', 'posix-only', 'mkfifo is POSIX') }, async () => {
  const { ws } = mkWs();
  const { execFileSync } = await import('node:child_process');
  execFileSync('mkfifo', [path.join(ws, 'profile.json')]);
  const r = codexWorkspaceContext(ws);
  assert.equal(r.missing.find((m) => m.file === 'profile.json').why, 'refused (not a file)');
  assert.deepEqual(r.included, ['CLAUDE.md', 'memory/MEMORY.md']);
});
