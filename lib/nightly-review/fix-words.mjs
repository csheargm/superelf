// 逐个修复的说明 · What happened to each finding's fix, in plain words, 中文 first (docs/adr/0062, 0063). Every reason a
// per-finding fix can end with lives here once (R3); lib/nightly-review/digest.mjs and email.mjs only draw them.

// reason code → [中文, English]. The code is set by fix-each.mjs / fix-together.mjs from the fix's result, never from model prose alone.
export const REASONS = Object.freeze({
  jail: ['改动碰了代码副本以外的文件，已撤销', 'the change touched files outside its checkout, so it was undone'],
  guard: ['改动会削弱审批它的测试（测试只能新增）', 'the change would weaken the tests that approve it (tests may only be added)'],
  notReady: ['改动没通过发布前的检查', 'the change did not pass the checks before publishing'],
  checks: ['改动没通过测试', 'the change failed its tests'],
  tooBig: ['改动太大，不能自动发布', 'the change was too large to publish automatically'],
  refused: ['改动含有永远不会自动发布的文件', 'the change has files that are never published'],
  ciRed: ['GitHub CI 没通过', 'GitHub CI failed on it'],
  noChange: ['没有改动任何文件', 'no file was changed'],
  deadline: ['时间用完了：夜间审查连同修复都要在规定时间内结束，这个交给开发会话', 'ran out of time: the nightly run, fixes included, ends within its time limit, so this one goes to the dev session'],
  max: ['超过了每晚自动修复的数量', "it was over the night's number of automatic fixes"],
  test: ['这是测试本身的问题，不自动修，直接交给开发会话', 'it is about a test itself, so it goes to the dev session without an automatic try'],
  deploy: ['今晚已发布了一个修复，节点要重启来部署它，所以这个交给开发会话', 'a fix was already released tonight and the node restarts to deploy it, so this one goes to the dev session'],
  merged: ['已合并但没有发布新版本，交给开发会话发布', 'merged but no release was cut; the dev session releases it'],
  afterMerge: ['今晚有一个修复已合并但没有发布新版本，为免它跟着这个修复一起发布，这个交给开发会话', 'a fix tonight was merged but not released, so this one goes to the dev session rather than ship that code with it'],
  owner: ['你自己的 superelf 改动还没发布或丢弃', 'your own superelf change was still open'],
  busy: ['上一个自动修复还在 GitHub CI 里', 'the earlier automatic fix was still in GitHub CI'],
  error: ['自动修复没能开始', 'the automatic fix could not start'],
  empty: ['自动修复没有给出结果', 'the automatic fix gave no result'],
  // docs/adr/0063: the fixes that passed alone are put together into one change per repo.
  conflict: ['和今晚另一个已通过的修复冲突，没放进合并的改动', 'it conflicted with another fix that passed tonight, so it was left out of the combined change'],
  clash: ['单独通过了检查，但和今晚其他修复放在一起时没通过，没放进合并的改动', "it passed its checks alone but not together with tonight's other fixes, so it was left out of the combined change"],
  // fix-together.mjs: the combined fix request (prompt.mjs fixPlan, capped) could not hold this finding too.
  noRoom: ['合并改动的修复请求放不下这一条，没放进合并的改动', 'the combined fix request had no room for it, so it was left out of the combined change'],
  // The one change of the repo (one fix or several) was refused at the publish (docs/adr/0063 point 4).
  combined: ['今晚这个仓库的那一个改动被拒绝，这个仓库今晚什么都没发布', "this repo's one change tonight was refused, so nothing was published for this repo tonight"],
  // fix-apply.mjs PATCH_STALE: main moved while tonight's fixes were made; true for every fix of the repo, so none goes out.
  stale: ['今晚修复期间 main 变了，修复没法合在一起，这个仓库今晚什么都没发布', "main changed while tonight's fixes were made, so they could not be put together and nothing was published for this repo tonight"],
  other: ['自动修复没成功（见技术细节）', 'the automatic fix did not succeed (see the technical details)'],
});

// The failed fix's own reason line (fix.mjs `why`, or its text) → a code. Order matters: the most specific first.
export const NO_ROOM = 'NO_ROOM: the fix request had no room for this finding';   // fix-together.mjs's own reason line (R3)
const FAILED_BY = [
  [/^NO_ROOM:/, 'noRoom'],
  [/PATCH_STALE/, 'stale'],         // fix-apply.mjs: main changed a file the diff touches since its base
  [/PATCH_CONFLICT/, 'conflict'],   // fix-apply.mjs: the diff touches a file an earlier diff touched
  [/outside the checkout|JAIL_BREACH/, 'jail'],
  [/weakens the checks that approve it/, 'guard'],
  [/PATH_REFUSED/, 'refused'],   // the deny list (lib/selfpub/run.mjs refuseStart), not a size cap
  [/TOO_MANY_FILES|DIFF_TOO_BIG/, 'tooBig'],
  [/CI_RED/, 'ciRed'],
  [/deadline/i, 'deadline'],
  [/Not ready to publish/, 'notReady'],
  [/Checks failed/, 'checks'],
  [/No file was changed/, 'noChange'],
];
export function failedReason(why) {
  const w = String(why || '');
  if (!w.trim()) return 'empty';
  const hit = FAILED_BY.find(([re]) => re.test(w));
  return hit ? hit[1] : 'other';
}

// A fix that did not start (runSelfpubFix 'not-started', or a throw before it could) → a code.
export function notStartedReason(text) {
  const t = String(text || '');
  if (/own (open )?superelf change/.test(t)) return 'owner';
  if (/still being published|still in GitHub CI/.test(t)) return 'busy';
  return 'error';
}

export const reasonWords = (code) => { const [zh, en] = REASONS[code] || REASONS.other; return `${zh} · ${en}`; };

// The status beside one finding in the morning email: fixed (and what was published), or not, and why.
export function fixStatusWords(f) {
  if (f.state === 'released') return `已修复并发布 ${f.version || '新版本'}，下次部署后上线 · fixed and released ${f.version || 'a new version'}, live after the next deploy`;
  if (f.state === 'in-ci') return `修复已发到 GitHub，等 CI · fix sent, waiting for GitHub CI${f.pr ? ` (${f.pr})` : ''}`;
  let [zh, en] = REASONS[f.reason] || REASONS.other;
  // The combined change's own reason beside it (docs/adr/0063), e.g. "GitHub CI failed on it".
  if (f.reason === 'combined' && REASONS[f.inner]) { zh = `${zh}（${REASONS[f.inner][0]}）`; en = `${en} (${REASONS[f.inner][1]})`; }
  if (f.state === 'not-started') return `还没修：${zh} · not fixed yet: ${en}`;
  return `没有自动修好：${zh} · not fixed automatically: ${en}`;
}

// The per-finding states a project's fixes fall into (states only fix-each.mjs sets).
export const HANDED_OFF = ['failed', 'handoff'];   // the dev session's to finish (amendment 2026-12-01): never a Needs-you item
export function fixTally(fixes) {
  const of = (...st) => fixes.filter((f) => st.includes(f.state));
  return { released: of('released'), inCi: of('in-ci'), handedOff: of(...HANDED_OFF), blocked: of('not-started') };
}
