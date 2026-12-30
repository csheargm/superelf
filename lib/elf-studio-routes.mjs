// Trusted shell only. No agent capabilities or workspace paths are accepted from requests.
import { studio } from './studio.mjs';
import { connections } from './connections.mjs';
import { generate, elfModels } from './elf-models.mjs';
import { cancelOnClose } from './turn-stop.mjs';
import { demoOn } from './demo-quota.mjs';

export function privateElf(user,cfg) {
  return !demoOn(cfg) && !user.demo && ['member','owner'].includes(user.role);
}

export function elfTools(res,user,d) {
  if (!privateElf(user,d.cfg)) return {};
  const {signal,onChild}=cancelOnClose(res);
  return {signal, models:elfModels(user,d), generate:(account,args)=>generate(account,args,{...d,onChild})};
}

export async function handleStudio(res,user,p,body,d) {
  const reply=(status,value)=>d.send(res,status,'application/json',JSON.stringify(value));
  if (!privateElf(user,d.cfg)) return reply(403,{ok:false,error:'Private accounts only'});
  try {
    const tools=elfTools(res,user,d);
    if (p==='/api/elf-models') return reply(200,{ok:true,models:tools.models});
    const run=p==='/api/studio'?studio:connections;
    const result=await run(user,body||{},{...tools,contract:d.contract,preview:d.preview});
    return reply(result.ok?200:400,result);
  } catch {
    d.audit('studio-failed',{who:user.id,path:p});
    return reply(500,{ok:false,error:'Unable to complete this request · 操作未完成'});
  }
}
