// 合并修复 · The fixes that passed alone, put together (docs/adr/0063 phase B). This stands in for the agent of ONE core-lane
// turn: instead of a model, server code applies each fix's diff (made and checked in its own checkout, phase A) to the
// lane's fresh branch, in order. Everything after the turn is the lane's own, unchanged: the jail backstop reads the
// files named here as the turn's tool calls, then the server's checks, the claims check (the reply's "Changed files:"
// list is the real diff), and, in fix.mjs, the test-edit guard, the publish gate and CI. Nothing here checks or exempts.
//   Exact or not at all (nightly review 2026-12-17, round 2): git apply moves a hunk to another place with the same
//   context, so a diff applied to a file that is not byte for byte what it was made on can change a line no finding named.
//   So a diff is applied only when every file it touches is exactly as it was made on: no earlier diff touched it and
//   main has not changed it since the diff's base. Then git applies each hunk where it was made, or not at all.
//   PATCH_CONFLICT  a file it touches was touched by a diff before it (fix-words 'conflict': left out alone)
//   PATCH_STALE     main changed a file it touches since its base, its base is unknown, or it did not apply / did not
//                   all end up in the change even so (fix-words 'stale': nothing of the repo is published, fail closed)
//   git apply is atomic: a diff that does not apply changes nothing and throws; the lane then discards the branch.
import fs from 'node:fs';
import path from 'node:path';
import { git, changedPaths } from '../selfpub/checkout.mjs';
import { CHANGED_FILES_HEADER } from '../selfpub/claims.mjs';
import { PublishError } from '../publish/collect.mjs';

export const PATCH_CONFLICT = 'PATCH_CONFLICT';
export const PATCH_STALE = 'PATCH_STALE';

const stale = (n, why) => new PublishError(PATCH_STALE, `修复 ${n} 在今天的 main 上已经用不上 · fix ${n} no longer applies on today's main (${PATCH_STALE}): ${why}`);
// The files a diff touches (added, changed, deleted; the diffs are made with --no-renames).
const filesOf = (cwd, file) => git(cwd, ['apply', '--numstat', '-z', file]).split('\0').filter(Boolean).map((l) => l.split('\t').slice(2).join('\t'));
// Did main change any of these files between the diff's base and HEAD (today's main, the lane's fresh branch)?
// git() runs with --literal-pathspecs, so a file name is never read as a pattern.
function mainChanged(cwd, base, files) {
  if (!/^[0-9a-f]{40}$/.test(String(base || ''))) return 'its base commit is unknown';
  try { return git(cwd, ['diff', '--name-only', base, 'HEAD', '--', ...files]).trim() ? 'main changed a file it touches' : ''; }
  catch (e) { return `its base cannot be compared: ${String(e.message || e).slice(0, 120)}`; }   // a refusal is the answer (fail closed)
}

// patches: [{ diff, base }] in order (base: the commit the diff was made on, fix.mjs readyFix); tmpDir: a folder OUTSIDE
// the checkout for the diff files (a file inside would be part of the change). Returns runAgent({ cwd }) → { reply,
// toolCalls } as lib/selfpub/lane.mjs expects of an agent.
export function applyAgent(patches, tmpDir) {
  return async ({ cwd }) => {
    if (!Array.isArray(patches) || !patches.length) throw new PublishError(PATCH_CONFLICT, 'no fix to put together');
    fs.mkdirSync(tmpDir, { recursive: true, mode: 0o700 });
    const touched = new Set();
    for (const [i, p] of patches.entries()) {
      const n = i + 1, file = path.join(tmpDir, `fix-${n}.diff`);
      fs.writeFileSync(file, String((p && p.diff) || ''), { mode: 0o600 });
      try {
        let files;
        try { files = filesOf(cwd, file); } catch (e) { throw stale(n, String(e.message || e).slice(0, 200)); }
        if (!files.length) throw stale(n, 'it changes no file');
        const both = files.filter((f) => touched.has(f));
        if (both.length) throw new PublishError(PATCH_CONFLICT, `修复 ${n} 和前面的修复改了同一个文件 · fix ${n} changes a file a fix before it changed (${PATCH_CONFLICT}): ${both.join(', ').slice(0, 200)}`);
        const moved = mainChanged(cwd, p.base, files);
        if (moved) throw stale(n, moved);
        try { git(cwd, ['apply', '--whitespace=nowarn', file]); } catch (e) { throw stale(n, String(e.message || e).slice(0, 200)); }
        for (const f of files) touched.add(f);
      } finally { fs.rmSync(file, { force: true }); }
    }
    const changed = changedPaths(cwd), seen = new Set(changed.map((c) => c.path));
    const lost = [...touched].filter((f) => !seen.has(f));   // e.g. a new file main now ignores: never credited unpublished
    if (lost.length) throw new PublishError(PATCH_STALE, `修复没有全部进入改动 · not every fix ended up in the change (${PATCH_STALE}): ${lost.join(', ').slice(0, 200)}`);
    return { reply: [CHANGED_FILES_HEADER, ...changed.map((c) => `- ${c.path}`)].join('\n'),
      toolCalls: changed.map((c) => ({ name: 'Write', input: { file_path: path.join(cwd, c.path) } })) };
  };
}
