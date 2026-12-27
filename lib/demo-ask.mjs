// An app's one-shot AI question on the demo · 演示中应用的一次性 AI 提问
// The shell broker's 'ask' kind posts /api/ask; on an owner node that runs the agent (web.mjs). A
// demo has no agent, so the same request is answered by the demo's Ollama lane, under the same
// sign-in gate, per-visitor lock and daily AI caps as a chat turn. Only reviewed Research questions search
// (lib/demo-search-turn.mjs). Nothing is saved: an ask has no conversation (ADR 0019).
// Answers 200 {ok, text} like web.mjs, so apps read it the same on both.
import { visionLane, NO_VISION, VISION_RULE } from './elf-memory-vision.mjs';
import { memoryAnswer, memoryPrompt, MEMORY_RULE } from './elf-memory.mjs';
import { approvedQuestion, researchSnippets, NO_EVIDENCE, REVIEW_QUERY } from './research.mjs';
import { consumeAiCall, demoLimit } from './demo-quota.mjs';
import { REPLY_LANGUAGE_RULE } from './config.mjs';
import { turnErrorText } from './chat-outcome.mjs';
import { ollamaWebSearch, SEARCH_RULE } from './demo-search.mjs';
import { searchTurn, searchUrlOf } from './demo-search-turn.mjs';

export const DEMO_ASK_PATH = '/api/ask';

// x: { d, json, ipOf, pickLane, disk, callModel, noLane } from lib/demo-routes.mjs (its lock wraps this).
export function makeDemoAsk(x, memory = false) {
  return async function ask(req, res, user) {
    const b = (await x.d.readBody(req, x.d.BODY_LIMITS.chat)) || {};
    if (typeof b.message !== 'string' || !b.message.trim()) return x.json(res, 400, { error: 'empty message' });
    const research=memory && b.mode==='research';
    if (memory && (b.deep!==undefined || b.researchModel!==undefined)) return x.json(res,400,{ok:false,error:'此节点不支持深度模型 · Deep model unavailable'});
    if (research && !approvedQuestion(b.message,b.confirmed)) return x.json(res,400,{ok:false,error:REVIEW_QUERY});
    if (research && !process.env.OLLAMA_API_KEY) return x.json(res,503,{ok:false,error:'此节点未提供联网研究 · Research unavailable on this node'});
    const vision=memory && !research && b.memory?.preview;
    const lane = vision ? visionLane(x.d.cfg) : x.pickLane(memory);
    if (vision && !lane) return x.json(res,503,{ok:false,error:NO_VISION});
    if (!lane) return x.json(res, 503, { ok: false, code: 'demo_no_lane', error: x.noLane });
    const full = x.disk(user);
    if (!full.ok) return x.json(res, full.status, full);
    const turn=memory&&!research?memoryPrompt(user.workspace,b):{prompt:b.message};
    if (!turn) return x.json(res,409,{ok:false,error:'Sources changed. Search again · 来源已更改，请重新查找'});
    const q = consumeAiCall({ cfg: x.d.cfg, store: x.d.store, userId: user.id, ip: x.ipOf(req), webSearch: research });
    if (!q.ok) return x.json(res, q.status, q);
    if (x.d.usage) x.d.usage.track(user.id, { kind: 'ai', ip: x.ipOf(req) });   // an app's ask names no app: the visitor's AI total only
    const kb = demoLimit(x.d.cfg, 'reply_max_kb');
    const history = [REPLY_LANGUAGE_RULE, memory?MEMORY_RULE+(turn.image?VISION_RULE:''):SEARCH_RULE].map((c) => ({ role: 'system', content: c })).concat([{ role: 'user', content: turn.prompt,...(turn.image?{images:[turn.image]}:{}) }]);
    const ac = new AbortController(); res.on('close', () => ac.abort());
    try {
      if (research) {
        const hits=await ollamaWebSearch({query:b.message,url:searchUrlOf(x.d.cfg),signal:ac.signal});
        const answer=prompt=>x.callModel(res,lane,[{role:'user',content:prompt}],null,kb);
        return x.json(res,200,await researchSnippets(b.message,hits,answer,REPLY_LANGUAGE_RULE));
      }
      const first = await x.callModel(res, lane, history, null, kb);
      const text=searchTurn(first);
      x.json(res, 200, memory?memoryAnswer(user.workspace,b,text,turn.origins,turn.elf):{ok:true,text});
    } catch (e) {
      if (research) return x.json(res,200,{ok:false,error:NO_EVIDENCE});
      x.json(res, 200, { ok: false, text: `⚠ ${turnErrorText(lane, e).slice(0, 300)}` });   // web.mjs answers a failed ask the same way
    }
  };
}
