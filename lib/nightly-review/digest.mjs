// 早晨邮件 · The nightly review's morning email (docs/adr/0046, amended 2026-11-26): the answer first, for an
// owner who does not code. digestView builds it ONCE; digestText (the briefing and the email's text part) and
// lib/nightly-review/digest-html.mjs (the HTML part, ADR 0020 style) only draw it. Order: subject = the answer,
// one-line verdict, 需要你 · Needs you, 发现的问题 · What was found, 没能审查 · Could not review, then the
// technical details below a divider. No file names, lines or commit ranges above the divider. No emojis.
import { technicalDetails } from './email.mjs';
import { renderHtml } from './digest-html.mjs';
import { fixStatusWords, fixTally, HANDED_OFF } from './fix-words.mjs';

export const TOP_MAX = 5;   // needs-you items shown; the rest are counted. Every medium+ finding is always shown; only low ones are counted
export const H = { needs: '需要你 · Needs you', found: '发现的问题 · What was found', failed: '没能审查 · Could not review',
  details: '技术细节 · Technical details' };
export const DIVIDER = `---------- ${H.details} ----------`;
// A failed auto-fix is the developers' to finish, not the owner's (amendment 2026-12-01): said under the findings, never in Needs you.
export const HANDOFF = '自动修复未完成，已转交开发会话 · Auto-fix didn\'t finish; handed to the dev session.';
const SEV = { high: 0, medium: 1, low: 2 };
// The plain-words pass may RAISE a finding's severity, never lower it: a verified high called "minor (low risk)" under a
// "none serious" verdict is a false all-clear (2026-12-02 briefing). The more severe of the two wins; unknown words are ignored.
const worse = (a, b) => [a, b].filter((x) => x in SEV).sort((x, y) => SEV[x] - SEV[y])[0] || 'medium';
// The nightly fix publishes itself (amendment 2026-11-29): no state here asks the owner to open a chat or tap Publish.
const STATUS = { released: 'fixed and released', 'in-ci': 'fix sent, waiting for GitHub CI', failed: 'could not be fixed automatically',
  'not-started': 'not fixed yet', report: 'reported only (no automatic fix for this project)' };
const HANDLED = ['released', 'in-ci', ...HANDED_OFF];   // a fix is on its way, or handed to the dev session: no action from the owner
const s = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Why a project could not be reviewed, in plain words. stuck: it will fail again until someone changes a setting.
export function failureWords(why) {
  const w = String(why || '');
  const branch = /Remote branch (\S+) not found/i.exec(w);
  if (branch) return { text: `the branch "${branch[1]}" does not exist in that repository`, stuck: 'correct the branch name for it in the nightly review settings' };
  if (/EACCES|permission denied/i.test(w)) return { text: 'the server could not write its work folder', stuck: "fix the nightly review's work folder on the server" };
  if (/clone|fetch|could not read|repository not found/i.test(w)) return { text: 'the server could not download the code', stuck: false };
  if (/deadline|timed out|timeout/i.test(w)) return { text: 'it ran out of time', stuck: false };
  if (/codex/i.test(w)) return { text: 'the reviewer gave no usable answer', stuck: false };
  return { text: 'an unexpected error (see the technical details)', stuck: false };
}

// Every confirmed finding, flat in project order (the order the plain-words pass numbered them).
function findingsOf(projects, plain) {
  const items = plain && plain.items;
  let i = 0;
  return projects.filter((p) => p.status === 'reviewed').flatMap((p) => p.confirmed.map((f, j) => {
    const w = items ? items[i] : null; i++;
    const own = p.fixes ? p.fixes[j] : null;   // one change per finding (docs/adr/0062): its own outcome and reason
    const left = Number.isInteger(p.fixCount) && j >= p.fixCount;   // the fix request had no room for it: never called fixed
    const fixState = own ? own.state : left ? 'not-started' : p.fixState || null;
    return { project: p.name, impact: w ? w.impact : f.claim, severity: worse(f.severity, w && w.severity), rank: w ? w.rank : i,
      fixState, status: own ? fixStatusWords(own) : STATUS[fixState || (p.fix ? 'not-started' : 'report')] || STATUS['not-started'] };
  }));
}
const byImportance = (a, b) => (SEV[a.severity] - SEV[b.severity]) || (a.rank - b.rank);

function needsOf(projects, found, link) {
  const out = [];
  for (const p of projects.filter((x) => x.status === 'failed')) {
    const f = failureWords(p.why);
    if (f.stuck) out.push({ text: `${p.name} is not being reviewed: ${f.text}. It will keep failing until this is fixed.`,
      action: `Ask superelf to ${f.stuck}.` });
  }
  for (const x of found.filter((y) => y.severity === 'high' && !HANDLED.includes(y.fixState)))
    out.push({ text: `${x.project}: ${x.impact}`, action: 'Ask superelf (or whoever maintains it) to fix this today.' });
  for (const p of projects.filter((x) => x.status === 'reviewed' && x.confirmed.length)) {
    const blocked = p.fixes ? fixTally(p.fixes).blocked : null;   // per finding: only the ones the lane kept out
    const n = s(blocked ? blocked.length : p.confirmed.length, 'problem');
    if (blocked ? blocked.length : p.fixState === 'not-started') {
      const busy = blocked ? blocked.some((x) => x.busy) : !!p.fixBusy;   // the earlier fix still holds the lane (fix.mjs)
      const own = blocked ? blocked.some((x) => x.reason === 'owner') : /own superelf change|in progress/i.test(p.fix);
      out.push({ text: `${n} in ${p.name} were not fixed: ${busy ? 'the earlier automatic fix was still in GitHub CI' : own ? 'your own superelf change was still open' : 'the automatic fix could not start'}.`,
        action: `These will not come back by themselves. ${busy ? 'Once the earlier fix is live, ask' : 'Publish or discard the open superelf change, then ask'} superelf to "fix last night's review findings".`, link });
    }
  }
  // An earlier fix said "in CI" that then failed: its problems are still there and nothing retries them by itself.
  for (const p of projects.filter((x) => x.prevFixFailed))
    out.push({ text: `The earlier automatic fix for ${p.name} failed after that review's email went out: ${p.prevFix}.`,
      action: `That fix is not live. Ask superelf to "fix the earlier nightly review findings"${/\/pull\//.test(p.prevFix) ? ' (its PR is in the line above)' : ''}.`, link });
  return out;
}

// R14: unverified is not clean. A project whose candidates ALL went unverified is never called
// problem-free nor "all clear"; one with confirmed findings already reports them (plus the unchecked line).
// The failed auto-fixes, in plain words: said under the findings with HANDOFF, never as an owner action.
// One change per finding (docs/adr/0062): one line per project; each finding's own reason is beside it.
const handoffsOf = (projects) => projects.filter((p) => p.status === 'reviewed' && p.confirmed.length && (p.fixes ? fixTally(p.fixes).handedOff.length : p.fixState === 'failed'))
  .map((p) => { const n = p.fixTries || 1;
    if (p.fixes) { const k = fixTally(p.fixes).handedOff.length;
      return `${p.name}：${p.fixes.length} 个问题中 ${k} 个没有自动修好，原因写在每条旁边（小问题见技术细节） · ${k} of ${p.fixes.length} problems in ${p.name} were not fixed automatically; the reason is beside each (minor ones in the technical details).`; }
    return `The automatic fix for ${p.name} did not work after ${n} ${n === 1 ? 'try' : 'tries'}: ${p.fixWhy || 'see the technical details'}.${p.fixDiscarded ? ' The change was discarded.' : ''}`; });

const incompleteOf = (projects) => projects.filter((p) => p.status === 'reviewed' && !p.confirmed.length && (p.unverified || []).length);

function verdictOf(projects, found, needs) {
  const failed = projects.filter((p) => p.status === 'failed').map((p) => p.name);
  const incomplete = incompleteOf(projects);
  const reviewed = projects.filter((p) => p.status === 'reviewed' && !incomplete.includes(p));
  const parts = [];
  if (found.length) {
    const high = found.filter((x) => x.severity === 'high').length;
    parts.push(`found ${s(found.length, 'problem')} in ${[...new Set(found.map((x) => x.project))].join(' and ')} (${high ? `${high} serious` : 'none serious'})`);
  } else if (reviewed.length) parts.push(`no problems in the new code of ${reviewed.map((p) => p.name).join(' and ')}`);
  for (const p of projects.filter((x) => x.fixState === 'released')) parts.push(`fixed in ${p.name} (${p.fixVersion || 'new release'}, live after the next deploy)`);
  for (const p of projects.filter((x) => x.fixState === 'in-ci')) parts.push(`the fix for ${p.name} is in GitHub CI`);
  for (const p of projects.filter((x) => x.fixes)) {
    const t = fixTally(p.fixes);
    if (t.released.length) parts.push(`fixed ${t.released.length} of ${p.fixes.length} in ${p.name} (${[...new Set(t.released.map((f) => f.version || 'new release'))].join(', ')}, live after the next deploy)`);
    if (t.inCi.length) parts.push(`a fix for ${p.name} is in GitHub CI`);
  }
  const live = projects.filter((p) => p.prevFixLive).map((p) => p.name);
  if (live.length) parts.push(`the earlier fix for ${live.join(' and ')} is live`);
  if (failed.length) parts.push(`${failed.join(' and ')} could not be reviewed`);
  for (const p of incomplete) parts.push(`review incomplete for ${p.name}: ${s(p.unverified.length, 'finding')} could not be verified`);
  if (!parts.length) return 'All clear: no new code changes to review last night.';
  const head = needs.length ? `${s(needs.length, 'thing')} need${needs.length === 1 ? 's' : ''} you` : 'Nothing needs you';
  return `${head}: ${parts.join('; ')}.`;
}

function subjectOf(projects, found, needs) {
  const failed = projects.filter((p) => p.status === 'failed').map((p) => p.name);
  if (failed.length && failed.length === projects.length) return `Nightly review FAILED for ${failed.join(', ')}`;
  const has = (st) => projects.some((p) => (p.fixes ? p.fixes.some((f) => st.includes(f.state)) : st.includes(p.fixState)));
  const parts = [needs.length && `${needs.length} need${needs.length === 1 ? 's' : ''} you`, found.length && `${found.length} found`,
    has(['released']) && 'fixed', has(['in-ci']) && 'fix in CI', has(HANDED_OFF) && 'fix failed', projects.some((p) => p.prevFixLive) && 'fix live', ...failed.map((n) => `${n} failed`),
    ...incompleteOf(projects).map((p) => `${p.name} review incomplete`)].filter(Boolean);
  return `Nightly review: ${parts.length ? parts.join(', ') : 'all clear'}`;
}

export function digestView(projects, { date, plain = null, baseUrl = '' } = {}) {
  const all = findingsOf(projects, plain).sort(byImportance);
  const notLow = all.filter((x) => x.severity !== 'low');
  const needs = needsOf(projects, all, baseUrl ? `${baseUrl}/` : '');
  return { date, subject: subjectOf(projects, all, needs), verdict: verdictOf(projects, all, needs),
    needs: needs.slice(0, TOP_MAX), needsMore: Math.max(0, needs.length - TOP_MAX),
    found: notLow, handoffs: handoffsOf(projects), lowCount: all.length - notLow.length, total: all.length,
    unchecked: projects.filter((p) => p.status === 'reviewed')
      .reduce((n, p) => n + (p.unverified || []).filter((x) => /max_verify/.test(x.reason || '')).length, 0),
    verifyFailed: projects.filter((p) => p.status === 'reviewed')   // R14: a verifier that failed is not a clean check either
      .reduce((n, p) => n + (p.unverified || []).filter((x) => !/max_verify/.test(x.reason || '')).length, 0),
    failures: projects.filter((p) => p.status === 'failed').map((p) => { const w = failureWords(p.why);
      return `${p.name}: ${w.text}. It tries again tonight${w.stuck ? ', but fails until that is fixed' : ''}.`; }),
    details: technicalDetails(projects, { plainError: plain && plain.error }) };
}

export function digestText(v) {
  const out = [v.verdict, ''];
  if (v.needs.length) {
    out.push(H.needs, ...v.needs.flatMap((x, i) => [`${i + 1}. ${x.text}`, `   Action: ${x.action}${x.link ? ` ${x.link}` : ''}`]));
    if (v.needsMore) out.push(`(${v.needsMore} more in the technical details)`);
    out.push('');
  }
  if (v.total) {
    out.push(`${H.found} (${v.total})`, ...v.found.map((x) => `- ${x.impact} → ${x.status}.`));
    if (v.lowCount) out.push(`- And ${v.lowCount} minor (low risk): see the technical details.`);
  }
  for (const x of v.handoffs) out.push(`- ${x} ${HANDOFF}`);
  if (v.unchecked) out.push(`- ${v.unchecked} not checked (verify limit).`);
  if (v.verifyFailed) out.push(`- ${v.verifyFailed} not checked (the check failed).`);
  if (v.total || v.unchecked || v.verifyFailed || v.handoffs.length) out.push('');
  if (v.failures.length) out.push(H.failed, ...v.failures.map((x) => `- ${x}`), '');
  out.push(DIVIDER, `Nightly review ${v.date}`, '', v.details);
  return out.join('\n').trim();
}

export function renderEmail(projects, opts) {
  const v = digestView(projects, opts);
  return { subject: v.subject, body: digestText(v), html: renderHtml(v, H, HANDOFF) };
}
