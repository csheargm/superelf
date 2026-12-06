// The reply must match the diff (owner 2026-11-26: a card that shows one file while the reply names three).
// claimedNotChanged(reply, changed) → the repo paths the reply CLAIMS it changed that are NOT in the real diff vs
// origin/main. Moved out of lane.mjs (R4) when the nightly auto-fix of 2026-12-02/03 was blocked on every attempt
// by mentions that were no claims: "package.json" (context), an existing test it read, and bare "check-guard.mjs"
// / "prompt.mjs" while the change held lib/nightly-review/check-guard.mjs and lib/nightly-review/prompt.mjs.
//   1. A name or partial path is present when it equals a changed path or ends one at a "/" (pathInChange).
//   2. The reply's closing "Changed files:" list (CORE_PROMPT asks for it) is its statement of what it changed:
//      every path in that list is a claim. With the list, a prose mention is a claim only when a change verb is
//      bound to it ("added test/x.mjs"); without it, every prose mention is a claim (fail closed) unless excused.
//   3. Excused: a negation bound to the path (the 2026-11-28 skins redo said "没碰 `lib/shellhtml.mjs`" as
//      CORE_PROMPT tells it and was blocked), or a context verb (read, ran, per, existing, 参考, 按照, 现有 …) with no
//      change verb before it in the clause. So "Added b, following a" claims a too (errs on the safe side).
// Known limits: a regex over prose. Only a negation BOUND to the path excuses it: a not-verb right before it
// (没碰/没改/未改/不在/而不是, didn't touch/change, instead of, a bare "not"), "unchanged"/"没改" right after it, or a
// list continuing an excused path ("没碰 a、b"). A negation elsewhere in the sentence ("未读数", "no flicker",
// "No tests ran and I edited x") excuses nothing (R13, GPT review). An unnamed file is not seen. A bare name matches
// any changed file of that name ("package.json" ~ web/apps/x/package.json). A last name with no extension
// ("ops/Dockerfile"), an absolute path and a bare name that is not *.mjs / *.json are not read. Two dotted words
// joined by "/" ("Node.js/Express.js", "host.app/x.html") ARE read as a path and block when a change verb binds them.
export const CHANGED_FILES_HEADER = 'Changed files:';
// A path with a folder in ANY place ("nightly-review/prompt.mjs", ".github/workflows/ci.yml": nightly 2026-12-05, a
// fixed list of top folders dropped the rest unchecked), or a bare *.mjs / *.json name (root files: web.mjs, package.json).
const CLAIM_RE = /(?<![\w./@:+-])((?:[\w.@+-]+\/)+[\w.+-]*\w\.[a-z][a-z0-9]*|[\w+-]+\.(?:mjs|json))(?![\w/+-])/gi;
const plain = (p) => p.replace(/^(?:\.\/)+/, '');   // "./lib/x.mjs" is lib/x.mjs
const OPEN_Q = /[\s`'"“‘「『（(*]*$/, CLOSE_Q = /^[ \t`'"”’」』）)\]*]*/;   // * : markdown bold
const EN_VERB = '(?:touch(?:ed|ing)?|chang(?:e|ed|ing)|edit(?:ed|ing)?|modif(?:y|ied|ying))(?:\\s+the(?:\\s+file)?)?';
const NEG_BEFORE = new RegExp(`(?:\\b(?:not|nor|instead of|rather than)|\\b(?:didn['’]t|did not|don['’]t|do not|doesn['’]t|does not|won['’]t|will not|never|not|without|no need to)\\s+${EN_VERB}`
  + '|(?:没有?|未|不|无需|不用|不必|不需要?)(?:碰|改|动|修改|改动|涉及|编辑)(?:过|了)?|而不是|而非|并非|不是|不在)$', 'i');
const NEG_AFTER = /^[ \t]*[(（]?[ \t]*(?:(?:is|was|stays|remains)[ \t]+)?(?:untouched|unchanged|not changed|没改|没动|没碰|未改|未动|不变|保持不变|原样)/i;
const LIST_SEP = /^[ \t]*(?:、|,|，|\band\b|\bor\b|\bnor\b|和|或|及|与)$/i;
const NEG_WINDOW = 40, AFTER_WINDOW = 20, VERB_WINDOW = 60;
// One verb for a list of paths ("a, b, and c were updated", "Updated a, b and c") binds every path in the list.
const VERB_LIST_SEP = /^[ \t]*(?:[、,，][ \t]*)?(?:(?:and|or|as well as)\b|和|或|及|与|以及)?[ \t]*$/i;
const LIST_LOOK = 300, MAX_LIST_ITEMS = 50;   // the gap to the next list item, and items walked for one verb; both guessed, both cap the work on a huge reply
const NEXT_CLAIM = new RegExp(CLAIM_RE.source, 'gi');   // its own lastIndex: set before each exec
const CHANGE_VERB = /\b(?:chang(?:e|ed|ing)|edit(?:ed|ing)?|modif(?:y|ied|ying)|add(?:ed|ing|s)?|updat(?:e|ed|ing)|wr(?:ote|ite|iting)|(?:re)?creat(?:e|ed|ing)|rewr(?:ote|ite)|fix(?:ed|ing)?|mov(?:e|ed)|renam(?:e|ed)|delet(?:e|ed)|remov(?:e|ed)|extend(?:ed|ing)?|bump(?:ed)?|register(?:ed)?|patch(?:ed)?)\b|改|新增|增加|加了|加入|写了|写入|更新|删除|删了|新建|创建|修复|注册/gi;
const CONTEXT_VERB = /\b(?:read(?:ing)?|reviewed|looked at|ran|run(?:ning|s)?|per|existing|see|according to|based on|following|mirror(?:s|ing)?|modell?ed on|as in)\b|读了|读过|阅读|参考|参照|按照|依照|照着|仿照|现有|已有|原有|运行|跑了|跑过/gi;
const CLAUSE_END = /[。；;！？!?\n]|\.\s/g;
const PASSIVE_AFTER = /^[ \t`'"”’）)*]*(?:(?:is|was|are|were|(?:has|have)(?:\s+(?:also|now|both|all|each))?\s+been|got|gets)\s+(?:(?:also|now|too|then|both|all|each)\s+)?(?:chang|edit|modifi|add|updat|writ|rewrit|creat|fix|mov|renam|delet|remov|extend|bump|regist|patch)\w*|(?:也|已经?|都)?(?:改了|改好了|更新了|修改了|新增了|加了|删了))/i;
const HEADER_RE = /^[ \t>#*_-]*(?:changed files|files changed)[ \t*_]*[:：]/gim;
const LIST_ITEM = /^[ \t]*(?:[-*•]|\d+[.)])[ \t]+/, ITEM_HEAD = /(?:^|\n)[ \t]*(?:[-*•]|\d+[.)])[ \t]+[`'"*]*$/;

// A name or partial path is in the change when it is a changed path or ends one at a path-segment boundary.
export const pathInChange = (p, changed) => changed.some((c) => c.path === p || c.path.endsWith(`/${p}`));

// prev: the mention just before this one, with its verdict — a list continues its negation ("没碰 a、b").
export function negatedMention(text, m, prev = null) {
  const before = text.slice(Math.max(0, m.index - NEG_WINDOW), m.index).replace(OPEN_Q, '');
  if (NEG_BEFORE.test(before)) return true;
  if (prev && prev.negated) {
    const gap = text.slice(prev.m.index + prev.m[0].length, m.index);
    if (LIST_SEP.test(gap.replace(CLOSE_Q, '').replace(OPEN_Q, ''))) return true;
  }
  const end = m.index + m[0].length, after = text.slice(end, end + AFTER_WINDOW);
  return NEG_AFTER.test(after.slice(after.match(CLOSE_Q)[0].length));
}

const last = (re, s) => { let hit = null; for (const x of s.matchAll(re)) hit = x; return hit; };
const lastAt = (re, s) => { const hit = last(re, s); return hit ? hit.index : -1; };
// The verb bound to the mention: a passive change verb right after it in its clause, any change verb before it in
// its clause, or the path leading a list item makes it a claim ("updated the existing handler in lib/x.mjs"); else a context verb excuses it; else null.
function listGap(gap) {
  if (gap.length > LIST_LOOK || gap.includes('\n')) return false;
  const sep = gap.replace(CLOSE_Q, '').replace(OPEN_Q, '');
  return !!sep.trim() && VERB_LIST_SEP.test(sep);
}
// "lib/x.mjs was updated", "lib/x.mjs 也改了" → 'direct'; in "a, b and c were updated" the verb after c binds a and b
// too → 'list' (nightly 2026-12-05: a and b went unchecked); else null.
function passiveAfter(text, m) {
  let end = m.index + m[0].length;
  for (let hop = 0; hop <= MAX_LIST_ITEMS; hop++) {
    NEXT_CLAIM.lastIndex = end;
    const next = NEXT_CLAIM.exec(text), raw = text.slice(end, Math.min(next ? next.index : text.length, end + LIST_LOOK)), gap = raw.split(CLAUSE_END)[0];
    if (PASSIVE_AFTER.test(gap.slice(0, VERB_WINDOW))) return hop ? 'list' : 'direct';
    if (!next || gap.length < next.index - end || !listGap(gap)) return null;
    end = next.index + next[0].length;
  }
  return null;
}
// prev: the mention just before this one with its verb. "Updated a, b, c and d": the verb before a binds d too,
// however far back it stands. A context verb right before the path ("I read a, and b was updated") outranks a list
// verb; one cut off from it by a colon or comma ("I reviewed the patch: a and b were updated") does not.
function boundVerb(text, m, prev = null) {
  const passive = passiveAfter(text, m);
  if (passive === 'direct') return 'change';
  let before = text.slice(Math.max(0, m.index - VERB_WINDOW), m.index);
  const cut = lastAt(CLAUSE_END, before);
  if (cut >= 0) before = before.slice(cut + 1);
  const ctx = last(CONTEXT_VERB, before), chg = lastAt(CHANGE_VERB, before);
  // "updated a and ran b": a context verb that opens a new action after a conjunction is its own clause
  const newAction = ctx && chg >= 0 && ctx.index > chg && /(?:\b(?:and|then)|并|然后|再)\s*$/i.test(before.slice(0, ctx.index));
  if (!newAction && (chg >= 0 || ITEM_HEAD.test(before))) return 'change';   // "- lib/x.mjs: new helper" leads its item
  const afterCtx = ctx ? before.slice(ctx.index + ctx[0].length) : '';
  if (ctx && !(passive === 'list' && (/[:：,，]/.test(afterCtx) || /\b(?:both|all|each)\s*$/i.test(afterCtx)))) return 'context';
  const carried = prev && prev.verb === 'change' && listGap(text.slice(prev.m.index + prev.m[0].length, m.index));
  return passive === 'list' || carried ? 'change' : null;
}

// The reply's LAST "Changed files:" block (header line, then its list lines; blank lines before the first item are
// skipped) → { paths, start, end }, or null when there is none or it names no path (then every prose mention counts).
function listBlock(text) {
  const h = [...text.matchAll(HEADER_RE)].pop();
  if (!h) return null;
  const lines = text.slice(h.index + h[0].length).split('\n');
  let len = lines[0].length, items = 0;
  for (const l of lines.slice(1)) {
    if (LIST_ITEM.test(l)) items += 1; else if (!(items === 0 && !l.trim())) break;
    len += 1 + l.length;
  }
  const end = h.index + h[0].length + len, paths = [...text.slice(h.index, end).matchAll(CLAIM_RE)].map((x) => plain(x[1]));
  return paths.length ? { paths, start: h.index, end } : null;
}
export const changedFilesList = (reply) => { const b = listBlock(String(reply || '')); return b ? b.paths : null; };

export function claimedNotChanged(reply, changed) {
  const text = String(reply || ''), list = listBlock(text);
  const prose = list ? `${text.slice(0, list.start)}\n${text.slice(list.end)}` : text;   // prose after the list is read too
  let prev = null; const named = [...(list ? list.paths : [])];
  for (const m of prose.matchAll(CLAIM_RE)) {
    const negated = negatedMention(prose, m, prev), verb = negated ? null : boundVerb(prose, m, prev);
    prev = { m, negated, verb };
    if (!negated && (list ? verb === 'change' : verb !== 'context')) named.push(plain(m[1]));   // no list: any one plain mention is a claim
  }
  return [...new Set(named)].filter((p) => !pathInChange(p, changed)).sort();
}
export const claimsNote = (missing) => `回复说改了 ${missing.join('、')}，但改动里没有，不能发布 · The reply names ${missing.join(', ')}, which the change does not contain: cannot publish`;
