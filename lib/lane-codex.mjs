// The GPT (Codex) chat lane, in ONE place (R3): the chooser's Codex lane and the fallback a
// Claude turn takes when the node's Claude sign-in has expired (docs/adr/0024) run through the
// same function, so session resume, the retry on a dead session and the status line match.
// runCodex itself (lib/codex.mjs) is the spawn; this is the conversation's use of it.
import { CLAUDE_SIGNIN_EXPIRED, CODEX_FALLBACK_PREFIX } from './claude-auth.mjs';
import crypto from 'node:crypto';
import { codexWorkspaceContext } from './codex-context.mjs';

export const CODEX_WORKING_STATUS = 'GPT (Codex) is working…';
export const CODEX_ALSO_FAILED = 'Codex failed too · Codex 也失败了';

// One Codex turn on `convo`: resumes convo.codexSessionId when there is one, starts fresh when that
// session is gone, and stores the session id for the next turn. Non-streaming: a status line while
// it works, then the final text. `images` are the attachment paths (-i); `prompt` is the text.
// `langRule`: the turn's reply-language line (lib/ui-lang.mjs replyLanguageRule). Codex has no system channel,
// so it leads the prompt, on every turn (a resumed session may predate a switch).
export const withLangRule = (langRule, prompt) => (langRule ? `${langRule}\n\n${prompt}` : prompt);
// Codex reads no file itself (promptOnly, lib/codex.mjs): the owner's profile.json, CLAUDE.md, AGENTS.md and
// memory index lead the prompt instead (lib/codex-context.mjs), read fresh each turn. A resumed session that
// already holds the same block is not sent it again (convo.codexCtxHash): a block repeated on every turn
// grows the session the way web.mjs's history block once did (25k → 313k tokens, 2026-10-13).
const ctxHash = (t) => crypto.createHash('sha256').update(t).digest('hex').slice(0, 16);
export async function runCodexLane({ convo, prompt, images = [], cwd, model, timeoutMs, runCodex, enqueue, onStatus, langRule = '' }) {
  onStatus?.(CODEX_WORKING_STATUS);
  const ctx = cwd ? codexWorkspaceContext(cwd).text : '';
  const hash = ctx ? ctxHash(ctx) : null;
  const withCtx = withLangRule(langRule, ctx ? `${ctx}\n\n${prompt}` : prompt);
  const bare = withLangRule(langRule, prompt);
  const runIt = (rid) => runCodex({ prompt: rid && hash && convo.codexCtxHash === hash ? bare : withCtx,
    images, cwd, model: model || undefined, resumeId: rid, timeoutMs, promptOnly: true });
  const r = await enqueue(async () => {
    let x = await runIt(convo.codexSessionId || null);
    if (!x.ok && convo.codexSessionId) x = await runIt(null);   // session gone → fresh, with the block
    return x;
  });
  if (r.sessionId) convo.codexSessionId = r.sessionId;
  // A failed or crashed run's session may not hold the block (GPT review r2, r3: a killed run can leave a file).
  const clean = r.ok && !r.signal && (r.code === undefined || r.code === null || r.code === 0);
  convo.codexCtxHash = clean ? hash : null;
  return r;
}

// The fallback for a Claude turn that failed to authenticate: the SAME prompt through the
// configured Codex lane, the reply prefixed so the user knows who answered and why. No Codex lane
// in chat_models → the sign-in line alone. Codex failing too → both errors. The result carries NO
// sessionId: the caller stores a Claude session id from its lane's result, and Codex's belongs in
// convo.codexSessionId, which runCodexLane already set.
export async function codexFallback({ chatModels, claudeError, ...lane }) {
  const codex = (chatModels || []).find((m) => m && m.provider === 'codex');
  if (!codex) return { ok: false, text: `${CLAUDE_SIGNIN_EXPIRED}\n\n${claudeError || ''}`.trim() };
  const r = await runCodexLane({ ...lane, model: codex.model });
  if (!r.ok) return { ok: false, text: `${CLAUDE_SIGNIN_EXPIRED}\n\n${CODEX_ALSO_FAILED}: ${r.text || ''}\n\nClaude: ${claudeError || ''}`.trim() };
  return { ok: true, text: `${CODEX_FALLBACK_PREFIX}\n\n${r.text}` };
}
