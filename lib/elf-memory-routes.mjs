// An optional shell surface, separate from an app's own chat and edit permissions.
import { REPLY_STYLE } from './config.mjs';
import { visionLane, NO_VISION, VISION_RULE } from './elf-memory-vision.mjs';
import { elfMemory, memoryPrompt, MEMORY_RULE } from './elf-memory.mjs';
import { noteOcrState } from './note-ocr-queue.mjs';
import { oneShotModel, NO_TOOLS_ARGS } from './one-shot.mjs';
import { agentAllowed, memberLane, NO_PLAIN_LANE_TEXT, AGENT_OFF_TEXT } from './member-lanes.mjs';
import { cancelOnClose } from './turn-stop.mjs';

export { MEMORY_PATH, MEMORY_ASK } from './elf-memory-paths.mjs';
import { MEMORY_ASK } from './elf-memory-paths.mjs';

export async function handleMemory(res,user,route,body,d) {
  try {
    if (route===MEMORY_ASK) return await answerMemory(res,user,body||{},d);
    const ws=user.workspace;
    const result=elfMemory(ws,body||{},(slug,index)=>noteOcrState(ws,slug,index,{cmd:d.noteOcrCmd(),onError:d.noteOcrAudit(user)}));
    if (result.sources) result.vision=!!visionLane(d.cfg);
    return d.send(res,result.ok?200:400,'application/json',JSON.stringify(result));
  } catch (err) {
    d.audit('memory-failed',{who:user.id,code:err.code||'unavailable'});
    return d.send(res,500,'application/json',JSON.stringify({error:'Memory unavailable · 记忆暂不可用'}));
  }
}

// Private, single-answer lane. No tools, conversation history, edit actions or external search.
async function answerMemory(res,user,body,d) {
  const { send, cfg, pickChatLane, modelHealth, laneServed, streamOllama, enqueue, runClaude, agentArgs }=d;
  const reply=(ok,text)=>send(res,200,'application/json',JSON.stringify({ok,text}));
  const turn=memoryPrompt(user.workspace,body);
  if (!turn) return reply(false,'Sources changed. Search again · 来源已更改，请重新查找');
  const {prompt,image}=turn;
  const instruction=REPLY_STYLE+' '+MEMORY_RULE;
  const lane=image?visionLane(cfg):pickChatLane({chatModels:cfg.chat_models,model:oneShotModel(cfg,''),hasImage:false,confined:true,gone:modelHealth.gone()}).lane;
  if (image && (!lane || !laneServed(lane,modelHealth.gone()))) return reply(false,NO_VISION);
  const ml=memberLane(user,lane,cfg.chat_models,m=>laneServed(m,modelHealth.gone()));
  if (ml.blocked) return reply(false,NO_PLAIN_LANE_TEXT);
  const cancel=cancelOnClose(res);
  try {
    if (ml.lane?.provider==='ollama') {
      const messages=[{role:'system',content:instruction+(image?VISION_RULE:'')},{role:'user',content:prompt,...(image?{images:[image]}:{})}];
      const text=await streamOllama({url:cfg.ollama_url,model:ml.lane.model,messages,onDelta:()=>{},
        signal:AbortSignal.any([cancel.signal,AbortSignal.timeout(300000)]),requireDone:true});
      return reply(true,text);
    }
    if (!agentAllowed(user)) return reply(false,AGENT_OFF_TEXT);
    const r=await enqueue(()=>cancel.signal.aborted?{ok:false}:runClaude({claudeCmd:cfg.claude_cmd,
      extraArgs:agentArgs(user,[...cfg.claude_args,...NO_TOOLS_ARGS,'--no-session-persistence'],{fromApp:true}),
      cwd:user.workspace,prompt,systemPrompt:instruction,timeoutMs:300000,onChild:cancel.onChild}));
    return reply(r.ok,r.ok?r.text:'Ask Elf unavailable · 暂时无法回答');
  } catch { return reply(false,'Ask Elf unavailable · 暂时无法回答'); }
}
