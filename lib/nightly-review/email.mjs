// 技术细节 · The morning email's technical details (docs/adr/0046): below the divider, for whoever fixes the code.
// Plain text, no emojis. One section per reviewed project; projects with no new commits share one line.
import { fixStatusWords } from './fix-words.mjs';

const short = (sha) => String(sha || '').slice(0, 7);
const where = (f) => `${f.file}${f.line ? `:${f.line}` : ''}`;

export const FAILED_PREFIX = 'REVIEW FAILED: ';

function section(p) {
  const out = [p.name, p.tip ? `Range: ${short(p.base)}..${short(p.tip)} (${p.commits.length} commit${p.commits.length === 1 ? '' : 's'})` : 'Range: not read (failed before it)'];
  if (p.note) out.push(`Note: ${p.note}`);
  if (p.cut && p.cut.length) out.push(`Cut at the size cap (only the first part reviewed): ${p.cut.join(', ')}`);
  if (p.status === 'failed') { out.push(`${FAILED_PREFIX}${p.why}`, 'Nothing marked reviewed; this range is tried again next night.'); return out; }
  out.push(`Confirmed (${p.confirmed.length}):`, ...(p.confirmed.length ? p.confirmed.map((f) => `- ${where(f)} [${f.severity}] ${f.claim}`) : ['- none']));
  if (p.rejected.length) out.push(`Rejected (${p.rejected.length}):`, ...p.rejected.map((f) => `- ${where(f)} ${f.claim} - ${f.reason || 'no reason given'}`));
  if (p.unverified.length) out.push(`Unverified (${p.unverified.length}):`, ...p.unverified.map((f) => `- ${where(f)} [${f.severity}] ${f.claim} - ${f.reason}`));
  out.push(`Fix: ${p.fix || 'none (findings only)'}`);
  // The fix job's own record (no chat holds it): each agent turn's headline and each publish, in order.
  if (p.fixLog && p.fixLog.length) out.push('Fix attempts:', ...p.fixLog.map((l) => `- ${l.turn}. ${l.head}${l.id ? ` [change ${l.id}]` : ''}`));
  if (p.fixTestEdits && p.fixTestEdits.length) out.push(...testEditLines(p.fixTestEdits));
  if (p.fixes) out.push(...fixLines(p.fixes));
  if (p.prevFix) out.push(`Previous fix: ${p.prevFix}`);
  return out;
}

// docs/adr/0058: every existing test line the fix changed, under its own heading, old (-) then new (+).
export const TEST_EDITS_HEADING = 'Test lines changed:';
const EDIT_LINES_MAX = 40;   // guessed: a test fix is a few lines; past this the PR diff has the rest
function testEditLines(edits) {
  const out = [TEST_EDITS_HEADING];
  for (const e of edits) {
    const lines = [...e.removed.map((l) => `  - ${l}`), ...e.added.map((l) => `  + ${l}`)];
    out.push(`- ${e.path} (${e.removed.length} old, ${e.added.length} new)`, ...lines.slice(0, EDIT_LINES_MAX));
    if (lines.length > EDIT_LINES_MAX) out.push(`  (${lines.length - EDIT_LINES_MAX} more in the PR)`);
  }
  return out;
}

// docs/adr/0062: one change per finding, each with its outcome, its reason in plain words, its attempts and test edits.
function fixLines(fixes) {
  const out = ['Fix per finding:'];
  for (const f of fixes) {
    out.push(`- ${f.n}. ${f.where}: ${fixStatusWords(f)}${f.text ? ` [${f.text.split('\n')[0]}]` : ''}`);
    if (f.log && f.log.length) out.push(`Fix attempts${fixes.length > 1 ? ` (finding ${f.n})` : ''}:`, ...f.log.map((l) => `- ${l.turn}. ${l.head}${l.id ? ` [change ${l.id}]` : ''}`));
    if (f.testEdits && f.testEdits.length) out.push(...testEditLines(f.testEdits));
  }
  return out;
}

export function technicalDetails(projects, { plainError } = {}) {
  const shown = projects.filter((p) => p.status !== 'skipped');
  const skipped = projects.filter((p) => p.status === 'skipped');
  const lines = plainError ? [`Plain-words pass failed (findings above use the technical text): ${plainError}`, ''] : [];
  for (const p of shown) lines.push(...section(p), '');
  if (skipped.length) lines.push(`No new commits: ${skipped.map((p) => p.name + (p.prevFix ? ` (previous fix: ${p.prevFix})` : '')).join(', ')}`);
  return lines.join('\n').trim();
}
