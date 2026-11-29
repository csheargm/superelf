// /api/selfpub/<id>[/preview|/try|/publish|/discard|/update] · 改 superelf 的发布接口 (docs/adr/0043 §5). OWNER ONLY,
// checked here on the server: a member, guest or the demo gets 403 whatever the UI shows. GET = status
// (and "live" once the restarted node runs the released version). Nothing goes to GitHub except on
// POST /publish carrying the hash the owner's preview showed, after Try it opened this very tree (or a server-only
// change, which has nothing to try: docs/adr/0049 §5). The token is never in an answer.
import { publishOptions } from '../publish/run.mjs';
import { TOKEN_STEPS } from '../publish/routes.mjs';
import { previewSelf, startSelf, liveStatus, MOVED_TEXT } from './run.mjs';
import { PublishError } from '../publish/collect.mjs';
import { getChange, putChange, PENDING, startedByNightly } from './state.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { acquireLock, lockOptions } from './lock.mjs';
import { discardBranch, git, repoDir, touchesWeb, treeHash, DEFAULT_SELFPUB_ROOT, MAX_FILES, MAX_DIFF_KB } from './checkout.mjs';
import { startTry, tryMinutes, wasTried, wrapperPrefix } from './try.mjs';
import { TRY_CLOSE_MSG } from './preview-page.mjs';
import { updateChange, recoverStranded } from './lane.mjs';
import { staleness, builtOnOldShell, checkedOutBranch } from './rebase.mjs';
import { makeRenderer } from './render.mjs';
import { outstandingIssues } from './verify.mjs';

export const SELFPUB_RE = /^\/api\/selfpub\/([a-z0-9]{4,16})(?:\/(preview|publish|discard|try|update|shot\/[01]))?$/;
export const shotsDir = (sroot) => path.join(sroot, 'shots');   // lib/selfpub/render.mjs writes <id>-0.png (before), <id>-1.png (after)
// A typed 发布 / publish in the same conversation is the tap (web.mjs maps it with pendingFor).
export const TYPED_PUBLISH_RE = /^\s*(发布|publish)\s*[.!。！]?\s*$/i;

// 先试用，再发布 · Try first, then Publish (docs/adr/0049 §5): the two refusals, said plainly.
export const TRY_FIRST_TEXT = '先试用这个改动，试过才能发布 · Try this change first: Publish comes after Try it';
export const SERVER_ONLY_TEXT = '这个改动只有服务器部分，无法预览 · server-only change, can\'t preview';
// A change on an old shell (docs/adr/0050): Try it would show nothing new, so neither it nor Publish until Update (GPT review: the UI hid them, the server did not).
export const OLD_SHELL_TEXT = '这个改动基于旧版本，更新后才能试用和发布 · Built on an older version: Update it before Try it or Publish';
export const TREE_MOVED_TEXT = '这个改动刚更新过，请重新打开 · This change was just updated; open it again';
const REFUSED_409 = new Set(['IN_FLIGHT', 'TRY_FIRST', 'OLD_SHELL']);

export const selfpubRoot = (cfg) => cfg.selfpub_root || DEFAULT_SELFPUB_ROOT;
export function selfpubOptions(cfg, root) {
  return { ...publishOptions(cfg, root), maxFiles: Number(cfg.selfpub_max_files) || MAX_FILES, maxDiffKb: Number(cfg.selfpub_max_diff_kb) || MAX_DIFF_KB, lock: lockOptions(cfg) };
}

const json = (send, res, code, body) => send(res, code, 'application/json', JSON.stringify(body));
const coded = (e) => e && e.code && /^[A-Z_]+$/.test(e.code);

// ctx: { user, session, cfg, root, readBody, send, audit, demo, version }. Returns true when it answered.
export async function handleSelfpubRoute(req, res, p, ctx) {
  const m = p.match(SELFPUB_RE);
  if (!m) return false;
  const { user, cfg, send } = ctx;
  // apiKey: the request came with a Shortcut API key on an account with a PIN — never enough to publish.
  if (ctx.demo || !user || user.role !== 'owner' || ctx.apiKey) { json(send, res, 403, { error: '只有主人可以修改 superelf 本身 · Only the owner can change superelf itself' }); return true; }
  const [, id, action] = m, sroot = selfpubRoot(cfg), o = selfpubOptions(cfg, ctx.root);
  const change = getChange(sroot, id);
  if (!change || change.who !== user.id) { json(send, res, 404, { error: '没有这个改动 · No such change' }); return true; }
  if (req.method === 'GET' && !action) { json(send, res, 200, { tokenSet: !!o.token, state: change.state, verify: change.verify, try: tryOffer(sroot, change), status: liveStatus(sroot, id, typeof ctx.version === 'function' ? ctx.version() : ctx.version) }); return true; }
  if (req.method === 'GET' && action.startsWith('shot/')) return sendShot(res, send, path.join(shotsDir(sroot), `${id}-${action.slice(5)}.png`));
  if (req.method !== 'POST' || !action || action.startsWith('shot/')) { json(send, res, 405, { error: 'method' }); return true; }
  try { return await act(req, res, { ...ctx, id, action, sroot, o, change }); }
  catch (e) { if (!coded(e)) throw e; json(send, res, REFUSED_409.has(e.code) ? 409 : 422, { code: e.code, error: e.message }); return true; }
}

function sendShot(res, send, f) {
  let buf; try { buf = fs.readFileSync(f); } catch { json(send, res, 404, { error: '没有截图 · No screenshot' }); return true; /* never rendered, or cleaned */ }
  send(res, 200, 'image/png', buf); return true;
}

async function act(req, res, c) {
  const { send } = c;
  if (c.action === 'discard') {
    if (!discardPending(c.sroot, c.id, c.cfg)) { json(send, res, 409, { code: 'IN_FLIGHT', error: '这个改动不能再丢弃 · This change can no longer be discarded' }); return true; }
    c.audit('self-publish', { who: c.user.id, id: c.id, state: 'discarded' }); json(send, res, 200, { state: 'discarded' }); return true;
  }
  if (c.action === 'try') return tryIt(req, res, c);
  if (c.action === 'update') return update(res, c);
  if (!c.o.token) { json(send, res, 409, { code: 'TOKEN_MISSING', error: '需要 GitHub 令牌 · GitHub token needed', steps: TOKEN_STEPS }); return true; }
  if (c.action === 'preview') {
    recoverStranded(c.sroot, c.id, c.cfg);   // a restart mid-Update: back on the branch, so the sheet offers Update
    const pv = previewSelf({ root: c.sroot, id: c.id, options: c.o });
    json(send, res, 200, { preview: { ...pv, issues: outstandingIssues(c.change.verify), ...(pv.web ? {} : { serverOnly: SERVER_ONLY_TEXT }), stale: await staleness(repoDir(c.sroot), c.change, { timeoutMs: Number(c.cfg.selfpub_latest_ms) || undefined }) } }); return true;
  }
  const body = await c.readBody(req);
  const { status, done } = await startSelf({ root: c.sroot, id: c.id, options: c.o, expectHash: body && typeof body.hash === 'string' ? body.hash : '', fetchFn: c.fetchFn, gate: publishGate(c.sroot, c.user.id) });
  c.audit('self-publish', { who: c.user.id, id: c.id, state: status.state });
  done.then((s) => { if (s && s.state !== status.state) c.audit('self-publish', { who: c.user.id, id: c.id, state: s.state, error: s.error || '' }); },
    (e) => c.audit('self-publish', { who: c.user.id, id: c.id, state: 'failed', error: String((e && e.message) || e) }));
  json(send, res, status.state === 'failed' || status.state === 'blocked' ? 422 : 202, { status });
  return true;
}

// 丢弃 · Discard a change still waiting to publish: false when it no longer waits (state re-read under the lock). Only
// THIS change's branch is thrown away: a stale discard never wipes a newer change. Shared by the route and the nightly job (R3).
export function discardPending(sroot, id, cfg) {
  const release = acquireLock(sroot, lockOptions(cfg));
  try {
    const ch = getChange(sroot, id);
    if (!ch || !PENDING.includes(ch.state)) return false;
    const dir = repoDir(sroot);
    if (fs.existsSync(dir) && checkedOutBranch(dir) === ch.branch) discardBranch(dir);   // mid-rebase (a restart) too: discardBranch ends the rebase
    putChange(sroot, id, { state: 'discarded' });
    return true;
  } finally { release(); }
}

// The owner tried THIS tree before publishing it; a server-only change has nothing to try; an old-shell one must be
// updated first. Run by startSelf on the record it read under the lane lock (an Update finishing while the body was
// read cannot slip an untried tree past it: R13, GPT review 2026-11-28); a refusal records and sends nothing.
// The ONE exemption from Try it: a change the nightly review job started (startedByNightly, a server-side flag no
// request can set: docs/adr/0049 amendment 2026-11-29). It still needs the checkout on its branch and today's shell.
export const publishGate = (sroot, who) => (ch) => {
  const dir = repoDir(sroot);
  if (git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).trim() !== ch.branch) throw new PublishError('SNAPSHOT_CHANGED', MOVED_TEXT);   // before touchesWeb: it reads whatever is checked out
  if (builtOnOldShell(dir)) throw new PublishError('OLD_SHELL', OLD_SHELL_TEXT);
  if (touchesWeb(dir) && !startedByNightly(ch) && !wasTried({ sroot, id: ch.id, who, hash: ch.verifiedHash })) throw new PublishError('TRY_FIRST', TRY_FIRST_TEXT);
};

// What the chat row under the reply offers, derived from the change AS IT IS NOW (the stored message keeps only its
// id and the ready flag of its turn): Try it for any waiting change with a web/ side on the current shell, whatever
// its checks say (trying is how the owner checks it; Publish stays gated: TRY_FIRST, NOT_READY); oldShell → Update
// first. null: nothing to try (server-only, not waiting, the checkout on another change, or its tree no longer the
// one its checks saw: the try route would refuse it, GPT review). Cheapest test first: one git call per other row.
export function tryOffer(sroot, change) {
  if (!PENDING.includes(change.state) || !change.verifiedHash) return null;
  const dir = repoDir(sroot);
  try {
    if (!fs.existsSync(dir) || git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).trim() !== change.branch) return null;
    if (!touchesWeb(dir) || treeHash(dir) !== change.verifiedHash) return null;
    return { oldShell: builtOnOldShell(dir), issues: outstandingIssues(change.verify) };
  } catch { return null; /* a git failure: the plain status GET still answers; the row keeps its turn's control and the try route says why (R13) */ }
}

// 试用 · Try it (docs/adr/0049): a short-lived preview token for THIS change, only while it waits to publish
// and is the branch the checkout is on with the very bytes its checks saw (else it would show another change).
async function tryIt(req, res, c) {
  // The tree the sheet showed: an Update in another tab since gave the change a new one (same files, same hash), and
  // its link must never be shown under the old tree's checks (GPT review 2026-11-29). No tree: an older page, as before.
  // Read FIRST: every check below is of the record as it is after the body arrived.
  const body = await c.readBody(req), tree = body && typeof body.tree === 'string' ? body.tree : '';
  c = { ...c, change: getChange(c.sroot, c.id) || c.change };
  const dir = repoDir(c.sroot), notPending = (error) => (json(c.send, res, 409, { code: 'NOT_PENDING', error }), true);
  if (!PENDING.includes(c.change.state) || git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).trim() !== c.change.branch) return notPending('这个改动不在等待发布，不能试用 · This change is not waiting to publish, so it cannot be tried');
  if (tree && tree !== c.change.verifiedHash) { json(c.send, res, 409, { code: 'SNAPSHOT_CHANGED', error: TREE_MOVED_TEXT }); return true; }
  if (!touchesWeb(dir)) { json(c.send, res, 409, { code: 'SERVER_ONLY', error: SERVER_ONLY_TEXT }); return true; }
  if (builtOnOldShell(dir)) { json(c.send, res, 409, { code: 'OLD_SHELL', error: OLD_SHELL_TEXT }); return true; }
  const minutes = tryMinutes(c.cfg);
  let tok; try { tok = startTry({ dir, change: c.change, sroot: c.sroot, sess: c.session, cfg: c.cfg, minutes }); }
  catch (e) { if (e && e.code === 'NOT_PENDING') return notPending(e.message); throw e; }   // other codes: act's catch answers 422 with the reason
  c.audit('self-publish-try', { who: c.user.id, id: c.id, minutes });
  json(c.send, res, 200, { url: `${wrapperPrefix(tok)}/`, minutes, closeMsg: TRY_CLOSE_MSG }); return true;   // closeMsg: what the page posts on Escape
}

// 更新 · Update (docs/adr/0050): the change onto today's main, its checks and shots again. ctx.render: tests only.
async function update(res, c) {
  const render = c.render !== undefined ? c.render : makeRenderer({ shotsDir: shotsDir(c.sroot) });
  const r = await updateChange({ root: c.sroot, id: c.id, user: c.user, cfg: c.cfg, render });
  c.audit('self-publish-update', { who: c.user.id, id: c.id, updated: r.updated, conflicts: (r.conflicts || []).length });
  json(c.send, res, r.updated || r.current ? 200 : 409, { code: r.updated || r.current ? undefined : 'CONFLICT', ...r }); return true;
}
