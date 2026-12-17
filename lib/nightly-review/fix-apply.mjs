// 合并修复 · The fixes that passed alone, put together (docs/adr/0063 phase B). This stands in for the agent of ONE core-lane
// turn: instead of a model, server code applies each fix's diff (made and checked in its own checkout, phase A) to the
// lane's fresh branch, in order. Everything after the turn is the lane's own, unchanged: the jail backstop reads the
// files named here as the turn's tool calls, then the server's checks, the claims check (the reply's "Changed files:"
// list is the real diff), and, in fix.mjs, the test-edit guard, the publish gate and CI. Nothing here checks or exempts.
//   git apply is atomic: a diff that does not apply changes nothing and throws PATCH_CONFLICT (fix-words.mjs 'conflict');
//   the lane then discards the branch, so a refused combination leaves nothing behind.
import fs from 'node:fs';
import path from 'node:path';
import { git, changedPaths } from '../selfpub/checkout.mjs';
import { CHANGED_FILES_HEADER } from '../selfpub/claims.mjs';
import { PublishError } from '../publish/collect.mjs';

export const PATCH_CONFLICT = 'PATCH_CONFLICT';

// patches: the diffs, in order; tmpDir: a folder OUTSIDE the checkout for the diff files (a file inside would be part of
// the change). Returns runAgent({ cwd }) → { reply, toolCalls } as lib/selfpub/lane.mjs expects of an agent.
export function applyAgent(patches, tmpDir) {
  return async ({ cwd }) => {
    if (!Array.isArray(patches) || !patches.length) throw new PublishError(PATCH_CONFLICT, 'no fix to put together');
    fs.mkdirSync(tmpDir, { recursive: true, mode: 0o700 });
    for (const [i, p] of patches.entries()) {
      const file = path.join(tmpDir, `fix-${i + 1}.diff`);
      fs.writeFileSync(file, String(p || ''), { mode: 0o600 });
      try { git(cwd, ['apply', '--whitespace=nowarn', file]); }
      catch (e) {
        throw new PublishError(PATCH_CONFLICT, `修复 ${i + 1} 和前面的修复冲突 · fix ${i + 1} does not apply on top of the ones before it (${PATCH_CONFLICT}): ${String(e.message || e).slice(0, 200)}`);
      } finally { fs.rmSync(file, { force: true }); }
    }
    const changed = changedPaths(cwd);
    return { reply: [CHANGED_FILES_HEADER, ...changed.map((c) => `- ${c.path}`)].join('\n'),
      toolCalls: changed.map((c) => ({ name: 'Write', input: { file_path: path.join(cwd, c.path) } })) };
  };
}
