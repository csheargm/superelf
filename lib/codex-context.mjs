// The owner's workspace files for the GPT (Codex) chat lane, read by the SERVER and put in the prompt.
//
// Why (2026-12-06, owner report): on the private node Codex could not read profile.json, CLAUDE.md or
// AGENTS.md, so GPT could not answer from the owner's profile ("weather for my ZIP"). Codex reads files
// only through shell commands, and on Linux it runs every command in bubblewrap, which needs a user
// namespace; the node's container (read_only, cap_drop ALL, no-new-privileges) cannot make one:
// "bwrap: No permissions to create a new namespace" (codex-cli 0.169.0). Opening the container up to
// fix that weakens the container and the host. On macOS the opposite held: seatbelt read-only does not
// limit reads, so Codex read ../config.json (tokens) too.
//
// So Codex never reads the disk itself (lib/codex.mjs PROMPT_ONLY_ARGS turns its shell off), and the
// server hands it a fixed allow-list here. Every file must resolve inside the workspace, must not be a
// symlink, and must pass a second deny check, so a secret never gets in even if the list grows. A file
// that is absent, refused, unreadable or over a cap is left out and NAMED in the block (R5/R14).
import fs from 'node:fs';
import path from 'node:path';

export const CODEX_CONTEXT_FILES = Object.freeze(['profile.json', 'CLAUDE.md', 'AGENTS.md', 'memory/MEMORY.md']);
export const CODEX_FILE_CAP = 64 * 1024;
export const CODEX_TOTAL_CAP = 128 * 1024;
export const CODEX_NO_SHELL_READS = 'Your workspace files are below. Do not run shell commands to read files.';
// Names never sent, checked on every path segment: node config (tokens, keys, password hashes),
// env files, anything token/secret/auth/credential-shaped, key files, CLI homes, the identity denylist.
const DENY = [/^config\.json$/i, /^\.env/i, /token/i, /secret/i, /^auth/i, /credential/i, /\.(pem|key|p12)$/i,
  /^\.(codex|claude|ssh|git)$/i, /^identity-denylist\.txt$/i];
export const codexContextDenied = (rel) => String(rel).split(/[\\/]/).some((seg) => DENY.some((re) => re.test(seg)));

// 0 on Windows, where lstat below still refuses a symlink. NONBLOCK: a FIFO under an allowed name must not
// hang the server in openSync (GPT review r1); fstat then refuses it as not a file.
const OPEN_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);

// One file → { text } or { why }. Never throws: every failure is a named reason.
function readOne(wsReal, rel) {
  if (codexContextDenied(rel)) return { why: 'refused' };
  const abs = path.join(wsReal, rel);
  let st;
  try { st = fs.lstatSync(abs); } catch (e) { return { why: e.code === 'ENOENT' ? 'absent' : 'unreadable' }; }
  if (st.isSymbolicLink()) return { why: 'refused (symlink)' };
  let real;
  try { real = fs.realpathSync(abs); } catch { return { why: 'unreadable' }; }
  if (real !== path.join(wsReal, rel) || !real.startsWith(wsReal + path.sep)) return { why: 'refused (outside the workspace)' };
  let fd;
  try {
    fd = fs.openSync(real, OPEN_FLAGS);
    const fst = fs.fstatSync(fd);
    if (!fst.isFile()) return { why: 'refused (not a file)' };
    if (fst.ino !== st.ino || fst.dev !== st.dev) return { why: 'refused (changed while reading)' };   // swapped after the checks
    if (fst.size > CODEX_FILE_CAP) return { why: `over the ${CODEX_FILE_CAP / 1024} KB cap` };
    const buf = Buffer.alloc(fst.size);
    const n = fs.readSync(fd, buf, 0, fst.size, 0);
    return { text: buf.subarray(0, n).toString('utf8') };
  } catch { return { why: 'unreadable' }; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* the read already succeeded or failed by name; a close error changes nothing */ } }
}

// The block that leads a Codex chat prompt, or '' when there is no workspace. { text, included, missing }.
export function codexWorkspaceContext(ws, files = CODEX_CONTEXT_FILES) {
  let wsReal;
  try { wsReal = fs.realpathSync(ws); } catch { return { text: '', included: [], missing: files.map((f) => ({ file: f, why: 'no workspace' })) }; }
  const parts = [], included = [], missing = [];
  let total = 0;
  for (const rel of files) {
    const r = readOne(wsReal, rel);
    if (r.why) { missing.push({ file: rel, why: r.why }); continue; }
    const bytes = Buffer.byteLength(r.text);
    if (total + bytes > CODEX_TOTAL_CAP) { missing.push({ file: rel, why: `over the ${CODEX_TOTAL_CAP / 1024} KB total cap` }); continue; }
    total += bytes;
    included.push(rel);
    parts.push(`----- BEGIN ${rel} -----\n${r.text}\n----- END ${rel} -----`);
  }
  const lines = [CODEX_NO_SHELL_READS, ...parts];
  if (missing.length) lines.push(`Not included: ${missing.map((m) => `${m.file} (${m.why})`).join(', ')}.`);
  return { text: lines.join('\n\n'), included, missing };
}
