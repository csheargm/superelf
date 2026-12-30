// An optional shell surface, separate from an app's own chat and edit permissions.
import { demoOn } from './demo-quota.mjs';
import { approvedQuestion, runResearch, NO_EVIDENCE, REVIEW_QUERY } from './research.mjs';
import { REPLY_LANGUAGE_RULE, REPLY_STYLE } from './config.mjs';
import { visionLane, NO_VISION, VISION_RULE } from './elf-memory-vision.mjs';
import { elfMemory, memoryAnswer, memoryPrompt, MEMORY_RULE } from './elf-memory.mjs';
import { noteOcrState } from './note-ocr-queue.mjs';
import { oneShotModel, NO_TOOLS_ARGS } from './one-shot.mjs';
import { agentAllowed, lanesFor, memberLane, NO_PLAIN_LANE_TEXT, AGENT_OFF_TEXT } from './member-lanes.mjs';
import { cancelOnClose } from './turn-stop.mjs';

export { MEMORY_PATH, MEMORY_ASK } from './elf-memory-paths.mjs';
import { MEMORY_ASK } from './elf-memory-paths.mjs';

// A separate path before memoryPrompt. No current page, chat, private system instructions or files.
async function research(res,user,{message,confirmed,deep,researchModel},d) {
  const {cfg,send,streamOllama,laneServed,modelHealth}=d;
  const reply=(code,result)=>send(res,code,'application/json',JSON.stringify(result));
  if (deep!==undefined || !approvedQuestion(message,confirmed)) return reply(400,{ok:false,error:REVIEW_QUERY});
  const models=lanesFor(user,cfg.chat_models);
  const lane=models.find(m=>m.id===cfg.research.llm && m.provider==='ollama');
  if (researchModel!==(lane?.group==='Deep'?lane.id:undefined)) return reply(400,{ok:false,error:REVIEW_QUERY});
  if (!cfg.researchEnabled || !cfg.firecrawl_key || /PASTE/.test(cfg.firecrawl_key) ||
      !models.some(m=>m.provider==='research') || !lane || !laneServed(lane,modelHealth.gone()))
    return reply(503,{ok:false,error:'此节点未提供联网研究 · Research unavailable on this node'});
  const signal=AbortSignal.any([cancelOnClose(res).signal,AbortSignal.timeout(120000)]);
  const result=await runResearch(message,{
    brief:true,inline:true,research:cfg.research,keys:{tavily:cfg.tavily_key,firecrawl:cfg.firecrawl_key},
    lanes:{streamOllama:o=>streamOllama({...o,signal,requireDone:true})},ollamaUrl:cfg.ollama_url,
    model:lane.model,guide:REPLY_LANGUAGE_RULE,
  });
  return reply(200,result.ok?result:{ok:false,error:NO_EVIDENCE});
}

export async function handleMemory(res,user,route,body,d) {
  try {
    if (route===MEMORY_ASK && body?.mode==='research') return await research(res,user,body,d);
    if (route===MEMORY_ASK) return await answerMemory(res,user,body||{},d);
    const ws=user.workspace;
    const result=elfMemory(ws,body||{},(slug,index)=>noteOcrState(ws,slug,index,{cmd:d.noteOcrCmd(),onError:d.noteOcrAudit(user)}));
    if (result.sources) {
      if (d.models) result.elfModels=d.models;
      result.vision=!!visionLane(d.cfg);
      const deep=deepLane(user,d);
      const research=!demoOn(d.cfg) && !user.demo && d.cfg.researchEnabled && lanesFor(user,d.cfg.chat_models).find(m=>m.id===d.cfg.research.llm && m.group==='Deep');
      if (research) result.researchModel={id:research.id,label:research.label};
      if (deep) result.deep={id:deep.id,label:deep.label};
    }
    return d.send(res,result.ok?200:400,'application/json',JSON.stringify(result));
  } catch (err) {
    d.audit('memory-failed',{who:user.id,code:err.code||'unavailable'});
    return d.send(res,500,'application/json',JSON.stringify({error:'Memory unavailable · 记忆暂不可用'}));
  }
}

// The panel offers one named text model. Recheck that same choice on send.
function deepLane(user,{cfg,laneServed,modelHealth}) {
  if (demoOn(cfg) || user.demo) return;
  return lanesFor(user,cfg.chat_models||[]).find(m=>m.provider==='ollama' && m.group==='Deep'
    && m.id!==cfg.vision_default && laneServed(m,modelHealth.gone()));
}

// Deliberately local and conservative. No planning turn or classification API.
function needsReasoning({mode,message}) {
  return mode==='challenge'||mode==='improve'||message.trim().length>=240||
    /\b(compare|prioriti[sz]e|trade[- ]?offs?|pros and cons|weigh|evaluate|analy[sz]e|optimi[sz]e|assess|alternatives?|risks?)\b|比较|对比|权衡|评估|优化|分析|利弊|风险|替代方案/i.test(message);
}

// Private, single-answer lane. No tools, conversation history, edit actions or external search.
async function answerMemory(res,user,body,d) {
  const { send, cfg, pickChatLane, modelHealth, laneServed, streamOllama, enqueue, runClaude, agentArgs }=d;
  const reply=(ok,text,model)=>send(res,200,'application/json',JSON.stringify(ok?{...memoryAnswer(user.workspace,body,text,turn.origins,turn.elf),model}:{ok,text,model}));
  const turn=memoryPrompt(user.workspace,body);
  if (!turn) return reply(false,'Sources changed. Search again · 来源已更改，请重新查找');
  const {prompt,image}=turn;
  const instruction=REPLY_STYLE+' '+MEMORY_RULE;
  if (body.elfModel!==undefined) {
    const lane=d.models?.find(m=>m.id===body.elfModel);
    if (image || body.deep!==undefined || !lane) return reply(false,'Choose an available text model');
    try {
      const text=await d.generate(user,{model:lane.id,prompt,system:instruction,signal:d.signal});
      return reply(true,text,lane.label);
    } catch { return reply(false,'Model unavailable · 模型暂不可用'); }
  }
  let deep;
  if (body.deep!==undefined) {
    const offered=deepLane(user,d);
    if (image || !offered || offered.id!==body.deep) return reply(false,'深度模型不可用 · Deep model unavailable. Review your choice.');
    if (needsReasoning(body)) deep=offered;
  }
  // Filter before both model selection and member fallback.
  const models=deep||image?cfg.chat_models:(cfg.chat_models||[]).filter(m=>m.group!=='Deep');
  if (!deep&&!image&&cfg.chat_models?.length&&!models.length) return reply(false,NO_PLAIN_LANE_TEXT);
  const lane=deep||(image?visionLane(cfg):pickChatLane({chatModels:models,model:oneShotModel(cfg,''),hasImage:false,confined:true,gone:modelHealth.gone()}).lane);
  if (image && (!lane || !laneServed(lane,modelHealth.gone()))) return reply(false,NO_VISION);
  const ml=memberLane(user,lane,models,m=>laneServed(m,modelHealth.gone()));
  if (ml.blocked) return reply(false,NO_PLAIN_LANE_TEXT);
  const cancel=cancelOnClose(res);
  try {
    if (ml.lane?.provider==='ollama') {
      const messages=[{role:'system',content:instruction+(image?VISION_RULE:'')},{role:'user',content:prompt,...(image?{images:[image]}:{})}];
      const text=await streamOllama({url:cfg.ollama_url,model:ml.lane.model,messages,onDelta:()=>{},
        signal:AbortSignal.any([cancel.signal,AbortSignal.timeout(300000)]),requireDone:true});
      return reply(true,text,deep?.label);
    }
    if (!agentAllowed(user)) return reply(false,AGENT_OFF_TEXT);
    const r=await enqueue(()=>cancel.signal.aborted?{ok:false}:runClaude({claudeCmd:cfg.claude_cmd,
      extraArgs:agentArgs(user,[...cfg.claude_args,...NO_TOOLS_ARGS,'--no-session-persistence'],{fromApp:true}),
      cwd:user.workspace,prompt,systemPrompt:instruction,timeoutMs:300000,onChild:cancel.onChild}));
    return reply(r.ok,r.ok?r.text:'Ask Elf unavailable · 暂时无法回答');
  } catch { return reply(false,'Ask Elf unavailable · 暂时无法回答'); }
}
