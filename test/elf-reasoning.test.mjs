// Real trusted-shell API with a loopback model service. No live provider or account data.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {EventEmitter} from 'node:events';
import {startLaneServer} from './helpers-agent-lane.mjs';
import {api} from './helpers-web.mjs';
import {rmTemp} from './helpers-tmp.mjs';
import {handleMemory,MEMORY_ASK,MEMORY_PATH} from '../lib/elf-memory-routes.mjs';

const models=[
  {id:'quick',label:'Quick',group:'Fast',provider:'ollama',model:'quick-local'},
  {id:'eyes',label:'Eyes',group:'Deep',provider:'ollama',model:'eyes-local'},
  {id:'reason',label:'Reason',group:'Deep',provider:'ollama',model:'reason-local'}
];

test('Ask, Challenge and Improve keep private context out of chat and use one approved model call',async t=>{
  const calls=[];
  const server=http.createServer(async(req,res)=>{
    let raw='';
    for await(const chunk of req) raw+=chunk;
    calls.push(JSON.parse(raw));
    res.writeHead(200,{'content-type':'application/x-ndjson'});
    res.end(JSON.stringify({message:{role:'assistant',content:'Consider a pilot.'},done:true})+'\n');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const s=await startLaneServer({extraConfig:{chat_models:models,vision_default:'eyes',one_shot_model:'reason',
    assess_models:[],ollama_url:'http://127.0.0.1:'+server.address().port}});
  t.after(async()=>{await s.stop();rmTemp(s.root);});
  const post=async(path,body)=>(await api(s.port,path,{method:'POST',body:JSON.stringify(body)})).json();
  const {version,deep}=await post(MEMORY_PATH,{op:'list'});
  assert.deepEqual(deep,{id:'reason',label:'Reason'});
  const memory={version,ids:[],activity:'Draft idea'};
  assert.equal(calls.length,0);
  for(const [mode,message,choice,expected,rule] of [
    ['ask','Explain gravity',deep.id,'quick'],
    ['ask','Compare these two plans',deep.id,'reason'],
    ['ask','评估两个方案',deep.id,'reason'],
    ['challenge','My proposal',undefined,'quick',/counterargument/],
    ['challenge','My proposal',deep.id,'reason',/counterargument/],
    ['improve','My proposal',deep.id,'reason',/trade-off/]
  ]){
    const n=calls.length;
    const result=await post(MEMORY_ASK,{mode,message,memory,deep:choice});
    assert.equal(result.ok,true,JSON.stringify(result));
    assert.equal(result.model,expected==='reason'?deep.label:undefined);
    assert.equal(calls.length,n+1);
    assert.equal(calls[n].model,expected+'-local');
    const [system,user]=calls[n].messages;
    assert.match(system.content,/short sentences/);
    const prompt=JSON.parse(user.content);
    assert.equal(prompt.activity,memory.activity);
    assert.deepEqual(prompt.references,[]);
    if (rule) assert.match(prompt.approach,rule); else assert.equal(prompt.approach,undefined);
  }
  const manual=await post(MEMORY_ASK,{mode:'ask',message:'Outline a pilot',memory,elfModel:'reason'});
  assert.equal(manual.model,'Reason');
  assert.equal(calls.at(-1).model,'reason-local');
  const before=calls.length;
  for(const opt of [{elfModel:'codex'},{elfModel:'quick',deep:'reason'}]) {
    assert.equal((await post(MEMORY_ASK,{mode:'ask',message:'Outline a pilot',memory,...opt})).ok,false);
  }
  for (const fields of [{},{mode:'unknown'},{mode:'ask',deep:'eyes'},{mode:'challenge',deep:true},{mode:'ask',deep:'gone'}]){
    const result=await post(MEMORY_ASK,{message:'Consider this',memory,...fields});
    assert.equal(result.ok,false);
  }
  assert.equal(calls.length,before);
});

test('an unavailable named Deep choice never substitutes a different model or agent',async t=>{
  const s=await startLaneServer();
  t.after(async()=>{await s.stop();rmTemp(s.root);});
  const user={workspace:s.root,role:'member'};
  let gone={},calls=0;
  const d={cfg:{chat_models:[...models,{...models[2],id:'other',model:'alternate'}],vision_default:'eyes'},
    modelHealth:{gone:()=>gone},laneServed:(m,g)=>!g[m.model],audit:()=>{},
    send:(res,code,type,data)=>JSON.parse(data),streamOllama:()=>{calls++;},pickChatLane:()=>{calls++;}};
  const request=(path,body)=>handleMemory(new EventEmitter(),user,path,body,d);
  const {version,deep}=await request(MEMORY_PATH,{op:'list'});
  gone={'reason-local':true};
  assert.equal((await request(MEMORY_PATH,{op:'list'})).deep.id,'other');
  const answer=await request(MEMORY_ASK,{mode:'improve',message:'my plan',deep:deep.id,memory:{version,ids:[]}});
  assert.equal(answer.ok,false);
  assert.match(answer.text,/unavailable/);
  assert.equal(calls,0);
  d.cfg.researchEnabled=true;
  d.cfg.research={llm:'other'};
  assert.equal((await request(MEMORY_PATH,{op:'list'})).researchModel.id,'other');
  const refused=await request(MEMORY_ASK,{mode:'research',confirmed:true,message:'weather'});
  assert.match(refused.error,/confirm/);
  assert.equal(calls,0);
  d.cfg.demo=true;
  assert.equal((await request(MEMORY_PATH,{op:'list'})).researchModel,undefined);
  assert.equal((await request(MEMORY_PATH,{op:'list'})).deep,undefined);
});
