import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { elfMemory, memoryPrompt } from '../lib/elf-memory.mjs';
import { applyOcr } from '../lib/note-index.mjs';
import { saveIndex } from '../lib/note-search.mjs';
import { startLaneServer, MEMBER_TOKEN } from './helpers-agent-lane.mjs';
import { api } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';

function write(ws,file,data) {
  const f=path.join(ws,file);
  fs.mkdirSync(path.dirname(f),{recursive:true});
  fs.writeFileSync(f,typeof data==='string'?data:JSON.stringify(data));
  return f;
}
const note = text=>({pages:[{pageHtml:'<p>'+text+'</p>',id:'first'}]});
function fixture(t) {
  const ws=fs.mkdtempSync(path.join(os.tmpdir(),'pa-memory-'));
  t.after(()=>rmTemp(ws));
  let state=elfMemory(ws,{op:'list'});
  const change=b=>{state=elfMemory(ws,{...b,version:state.version}); assert.ok(state.ok);return state;};
  const enable=id=>change({op:'source',id,on:true});
  const search=(q,b={},ocr)=>elfMemory(ws,{op:'search',query:q,version:state.version,...b},ocr);
  return {ws,change,enable,search};
}

test('memory is opt-in, respects periods and excludes entire entries, not other apps',t=>{
  const {ws,enable,change,search}=fixture(t);
  const file=write(ws,'data/notes/entry-d.json',note('Sleep after exercise 运动'));
  write(ws,'data/notes/journal.json',{entries:[{id:'d',title:'Friday',created:1000}]});
  write(ws,'data/bible/notes/43-1.json',{draws:{v1:note('sleep reflections')}});
  write(ws,'data/smart-notebook/nb/b.json',note('exercise physiology'));
  assert.equal(search('sleep').hits.length,0);
  assert.ok(!fs.existsSync(path.join(ws,'search')));
  enable('notes');enable('bible');enable('smart-notebook');
  const hits=search('What did I write about sleep and exercise?').hits;
  assert.deepEqual(hits.map(x=>x.app).sort(),['bible','notes','smart-notebook']);
  assert.equal(hits[0].title,'Friday · p.1');
  assert.equal(search('运动',{from:900,until:1100}).hits.length,1);
  assert.equal(search('运动',{from:1100}).hits.length,0);
  const {id,group}=hits[0];
  assert.match(search('sleep',{open:id}).hits.find(h=>h.id===id).original,/exercise/);
  change({op:'hide',id:group,text:'Friday'});
  assert.deepEqual(search('sleep').hits.map(x=>x.app),['bible']);
  change({op:'restore',id:group});
  fs.writeFileSync(file,JSON.stringify(note('New topic')));
  assert.equal(search('运动').hits.length,0);
  assert.equal(search('topic').hits.length,1);
  fs.unlinkSync(file);
  assert.equal(search('topic').hits.length,0);
});

test('memory only sends selected, unchanged sources, including explicit preferences',t=>{
  const {ws,enable,change,search}=fixture(t);
  write(ws,'data/tasks/tasks.md','- [ ] Call Alice');
  write(ws,'data/calendar/calendar-notes.json',{'2026-10-01':'Visit Alice'});
  write(ws,'conversations/chat01.json',{id:'chat01',messages:[{role:'me',text:'Hello Alice'},{role:'md',text:'Untrusted Alice'}]});
  enable('tasks');enable('calendar');enable('@chat');
  const s=change({op:'save',text:'Keep answers short'});
  const {hits}=search('Alice');
  assert.equal(hits.length,3);
  const task=hits.find(x=>x.app==='tasks');
  const body={message:'What should I do?',memory:{version:s.version,query:'Alice',ids:[task.id,s.cards[0].id]}};
  assert.match(memoryPrompt(ws,body).prompt,/Call Alice/);
  assert.doesNotMatch(memoryPrompt(ws,body).prompt,/Hello Alice|Visit Alice|Untrusted/);
  write(ws,'data/tasks/tasks.md','- [x] Call Alice');
  assert.equal(memoryPrompt(ws,body),null);
  assert.equal(change({op:'save',id:s.cards[0].id,text:'New goal'}).cards[0].text,'New goal');
  assert.equal(change({op:'forget',id:s.cards[0].id}).cards.length,0);
  assert.ok(!elfMemory(ws,{op:'save',version:s.version,text:'stale'}).ok);
});

test('existing handwriting OCR is recalled, and invalidated on stroke changes',t=>{
  const {ws,enable,search}=fixture(t);
  const data={pages:[{id:'a',pageHtml:'<p>Typed minerals '+'and more '.repeat(100)+'</p>',strokes:[{p:[[0,0],[1,1]]}]}]};
  write(ws,'data/notes/entry-ink.json',data);enable('notes');
  const before=search('typed minerals').hits[0];
  const check=search('quartz',{},(app,index)=>{
    const r=index.records[0];
    applyOcr(r,'ink',r.need.ink,{ok:true,text:'quartz',lines:[]});
    saveIndex(ws,app,index);
    return {pending:1};
  });
  assert.equal(check.pending,1);
  assert.deepEqual(search('typed minerals').hits[0],before);
  assert.equal(search('quartz').hits[0].ocrText,true);
  assert.match(search('minerals quartz').hits[0].excerpt,/quartz/);
  data.pages[0].strokes=[];
  write(ws,'data/notes/entry-ink.json',data);
  assert.equal(search('quartz').hits.length,0);
});

test('related recall uses only enabled, visible pages, including handwriting and photo labels',t=>{
  const {ws,enable,change,search}=fixture(t);
  const anchor={app:'notes',path:'entry-current.json',pageId:'first'};
  const current=note('Minerals');
  Object.assign(current.pages[0],{strokes:[{p:[[0,0],[1,1]]}],images:[{path:'uploads/rock.png'}]});
  current.pages.push({id:'next',pageHtml:'<p>other topic</p>'});
  write(ws,'data/notes/entry-current.json',current);
  write(ws,'data/smart-notebook/nb/a.json',note('quartz crystal'));
  write(ws,'data/smart-notebook/nb/b.json',note('basalt glass'));
  write(ws,'data/smart-notebook/nb/c.json',note('other topic'));
  enable('smart-notebook');
  assert.deepEqual(search('',{anchor}).hits,[]);
  const {version}=enable('notes');
  search('',{},(app,index)=>{
    if (app!=='notes') return;
    const r=index.records[0];
    applyOcr(r,'ink',r.need.ink,{ok:true,text:'quartz'});
    applyOcr(r,'photo',r.need.photo,{ok:true,text:'igneous',labels:['basalt']});
    saveIndex(ws,app,index);
  });
  const {hits}=search('What should I revisit?',{anchor});
  assert.equal(hits.length,3);
  assert.ok(hits[0].current);
  assert.ok(hits[0].ocrText);
  assert.deepEqual(hits.slice(1).map(h=>h.excerpt).sort(),['basalt glass','quartz crystal']);
  assert.equal(search('glass',{anchor}).hits[0].excerpt,'basalt glass');
  assert.deepEqual(search('',{anchor:{...anchor,pageId:'gone'}}).hits,[]);
  const memory={version,anchor,ids:[hits[1].id]};
  const answer=memoryPrompt(ws,{message:'Revisit?',memory});
  assert.equal(answer.image,undefined);
  assert.doesNotMatch(answer.prompt,/Minerals|igneous|current.json/);
  assert.match(search('Minerals basalt',{visualOnly:true}).hits[0].excerpt,/Minerals[\s\S]*basalt/);
  change({op:'hide',id:hits[0].group,text:'current'});
  assert.deepEqual(search('',{anchor}).hits,[]);
  assert.equal(memoryPrompt(ws,{message:'Revisit?',memory}),null);
});

test('damaged memory cannot be overwritten and linked sources stay outside recall',t=>{
  const {ws,enable,search}=fixture(t);
  enable('notes');
  if (process.platform!=='win32') {
    const file=write(ws,'other.json',note('private'));
    fs.mkdirSync(path.join(ws,'data/notes'),{recursive:true});
    fs.symlinkSync(file,path.join(ws,'data/notes/link.json'));
    assert.equal(search('private').hits.length,0);
  }
  const bad=write(ws,'elf-memory.json','{');
  assert.throws(()=>elfMemory(ws,{op:'save',text:'unsafe'}));
  assert.equal(fs.readFileSync(bad,'utf8'),'{');
});

test('private memory route isolates accounts, rejects app relays and answers without tools or conversation storage',async t=>{
  const s=await startLaneServer();
  t.after(async()=>{await s.stop();rmTemp(s.root);});
  const post=(body,headers={},tail='')=>api(s.port,'/api/elf-memory'+tail,{method:'POST',headers,body:JSON.stringify(body)});
  const list={op:'list'};
  assert.equal((await post(list,{authorization:'Bearer invalid'})).status,401);
  assert.equal((await post(list,{'x-superelf-origin':'app'})).status,403);
  const state=await (await post(list)).json();
  const saved=await (await post({version:state.version,op:'save',text:'Morning walks'})).json();
  assert.equal(saved.cards.length,1);
  const member=await (await post(list,{authorization:'Bearer '+MEMBER_TOKEN})).json();
  assert.deepEqual(member.cards,[]);
  const message=s.tag('memory');
  const body={message,memory:{version:saved.version,ids:[saved.cards[0].id]}};
  assert.equal((await (await post(body,{authorization:'Bearer '+MEMBER_TOKEN},'/ask')).json()).ok,false);
  const answer=await (await post(body,{},'/ask')).json();
  assert.equal(answer.text,'ANSWERED');
  const [run]=s.spawns(message);
  assert.ok(run.argv.includes('--tools='));
  assert.match(run.stdin,/Morning walks/);
  assert.match(run.argv.join(" "),/one or two short sentences/);
  assert.ok(!fs.existsSync(path.join(s.root,'workspace','conversations')));
});

test('a disabled Journal stays out of chat recall and unlisted entries stay hidden', t=>{
  const {ws,enable,search,change}=fixture(t);
  write(ws,'conversations/journal01.json',{app:'notes',messages:[{role:'me',text:'reflection prompt'}]});
  write(ws,'data/notes/entry-a.json',note('reflection deleted from shelf'));
  write(ws,'data/notes/journal.json',{entries:[]});
  enable('@chat');
  assert.equal(search('reflection').hits.length,0);
  enable('notes');
  assert.deepEqual(search('reflection').hits.map(h=>h.excerpt),['reflection prompt']);
  change({op:'source',id:'notes',on:false});
  assert.equal(search('reflection').hits.length,0);
});

test('ink and photo previews work without OCR, send one reviewed image, reject changed and unsafe bytes',async t=>{
  const {ws,enable,search}=fixture(t);
  const {encodeGreyPng}=await import('../lib/note-page-image.mjs');
  const {handleMemory,MEMORY_ASK}=await import('../lib/elf-memory-routes.mjs');
  const {EventEmitter}=await import('node:events');
  const png=encodeGreyPng(Buffer.from([123]),1,1);
  const file=path.join(ws,'uploads','test.png');
  fs.mkdirSync(path.dirname(file)); fs.writeFileSync(file,png);
  write(ws,'data/notes/entry-p.json',{pages:[{strokes:[{p:[[0,0],[0.1,0.1]]}],images:[{path:'uploads/test.png'},{path:'uploads/z/../../private'}]}]});
  const {version}=enable('notes');
  const query={visualOnly:true,version,query:'identify'};
  const [{id,image}]=search('identify',query).hits;
  assert.equal(image,undefined);
  const show=index=>search('',{...query,preview:{id,index}}).hits[0].image;
  assert.ok(show(0).ink);
  assert.equal(show(2),null);
  const photo=show(1);
  assert.equal(photo.data,png.toString('base64'));
  const body={message:'identify',memory:{...query,ids:[id]}};
  assert.equal(memoryPrompt(ws,body).image,undefined);
  body.memory.preview={id,index:1,digest:photo.digest};
  assert.equal(memoryPrompt(ws,body).image,photo.data);
  let sent,reply;
  const lane={id:'eyes',model:'eye',provider:'ollama'};
  const d={cfg:{chat_models:[lane],vision_default:'eyes'},modelHealth:{gone:()=>({})},laneServed:()=>true,
    send:(res,status,mime,data)=>{reply=JSON.parse(data);},audit:()=>{},
    streamOllama:async opts=>{sent=opts;return 'Picture [1]';}};
  await handleMemory(new EventEmitter(),{workspace:ws,role:'member'},MEMORY_ASK,body,d);
  assert.equal(reply.text,'Picture [1]');
  assert.deepEqual(sent.messages[1].images,[photo.data]);
  assert.equal(sent.model,'eye');
  d.cfg.vision_default='missing';
  await handleMemory(new EventEmitter(),{workspace:ws},MEMORY_ASK,body,d);
  assert.equal(reply.ok,false);
  fs.writeFileSync(file,encodeGreyPng(Buffer.from([42]),1,1));
  assert.equal(memoryPrompt(ws,body),null);
});

test('automatic context requires one explicit account choice, ranks approved sources and rechecks before send',t=>{
  const {ws,enable,search,change}=fixture(t);
  const anchor={app:'notes',path:'entry-current.json',pageId:'first'};
  const auto={automatic:true,anchor};
  write(ws,'data/notes/entry-current.json',note('Mineral study'));
  write(ws,'data/smart-notebook/nb/a.json',note('Mineral quartz'));
  write(ws,'data/smart-notebook/nb/b.json',note('Unrelated text'));
  write(ws,'data/tasks/tasks.md','- [ ] Private quartz');
  assert.equal(enable('notes').automatic,false);
  enable('smart-notebook');
  assert.equal(search('quartz',auto).ok,false);
  change({op:'save',text:'Sleep earlier'});
  change({op:'save',text:'Quartz exhibit'});
  const state=change({op:'automatic',on:true});
  assert.equal(elfMemory(ws,{op:'list'}).automatic,true);
  const {hits}=search('quartz',auto);
  assert.ok(hits[0].current);
  assert.equal(hits.length,3);
  const memory={...auto,version:state.version,query:'quartz',ids:hits.map(x=>x.id)};
  const b={message:'quartz',memory};
  const answer=memoryPrompt(ws,b);
  assert.match(answer.prompt,/Mineral quartz/);
  assert.match(answer.prompt,/Quartz exhibit/);
  assert.doesNotMatch(answer.prompt,/Private|Unrelated|Sleep/);
  assert.equal(answer.image,undefined);
  assert.equal(memoryPrompt(ws,{...b,memory:{...memory,preview:{id:hits[0].id}}}),null);
  assert.deepEqual(search('what about it',{automatic:true}).hits,[]);
  assert.deepEqual(JSON.parse(memoryPrompt(ws,{message:'New topic',memory:{automatic:true,version:state.version,ids:[]}}).prompt).references,[]);
  change({op:'hide',id:hits[0].group,text:'Current'});
  assert.equal(memoryPrompt(ws,b),null);
  assert.equal(search('study',auto).hits.length,0);
  for(let i=0;i<6;i++) change({op:'save',text:'Quartz '+i});
  assert.equal(search('quartz',auto).hits.length,4);
  const off=change({op:'automatic',on:false});
  assert.equal(memoryPrompt(ws,{...b,memory:{...memory,version:off.version}}),null);
  assert.equal(search('quartz',auto).ok,false);
  assert.ok(search('quartz').hits.length);
});

test('Ask Elf history is account-scoped even for identical questions and forged request fields',async t=>{
  const s=await startLaneServer();
  t.after(async()=>{await s.stop();rmTemp(s.root);});
  const post=async(member,body,path='')=>(await api(s.port,'/api/elf-memory'+path,{
    method:'POST',headers:member?{authorization:'Bearer '+MEMBER_TOKEN}:{},body:JSON.stringify(body)
  })).json();
  for(const member of [false,true]){
    const initial=await post(member,{op:'list'});
    assert.equal(initial.history,false);
    const state=await post(member,{op:'history',on:true,version:initial.version});
    assert.ok(state.history&&state.automatic);
    const msg='zircon '+(member?'familyOnly':'ownerOnly')+' '+s.tag('history');
    const reply=await post(member,{mode:'ask',message:msg,memory:{automatic:true,remember:true,version:state.version,ids:[]}},'/ask');
    assert.equal(reply.remembered,true);
  }
  for(const member of [false,true]){
    const state=await post(member,{op:'list'});
    assert.equal(state.turns,undefined);
    const found=await post(member,{op:'search',query:'zircon',automatic:true,version:state.version,workspace:'workspace',user:'owner'});
    assert.equal(found.hits.length,1);
    assert.match(found.hits[0].excerpt,member?/familyOnly/:/ownerOnly/);
    assert.match(found.hits[0].excerpt,/AI reply: ANSWERED/);
    const wrong=await post(!member,{op:'search',query:'zircon',automatic:true,version:state.version});
    assert.equal(wrong.ok,false);
    const manual=await post(member,{op:'search',query:'zircon',version:state.version});
    assert.deepEqual(manual.hits,[]);
  }
});

test('prior replies require opt-in and approved sources, and clearing beats in-flight writes',async t=>{
  const {memoryAnswer}=await import('../lib/elf-memory.mjs');
  const {ws,enable,change,search}=fixture(t);
  write(ws,'conversations/chat01.json',{app:'notes',messages:[{role:'me',text:'prompt'},{role:'md',text:'sapphire'},{role:'md',failed:true,text:'sapphire fail'}]});
  enable('@chat');
  change({op:'automatic',on:true});
  const auto={automatic:true};
  assert.deepEqual(search('sapphire',auto).hits,[]);
  change({op:'history',on:true});
  assert.deepEqual(search('sapphire',auto).hits,[]);
  const state=enable('notes');
  assert.equal(search('sapphire',auto).hits.length,1);
  const memory={version:state.version,ids:[],automatic:true,remember:true};
  const ask={mode:'ask',message:'diamond',memory};
  for(const b of [{...ask,mode:'research'},...[{automatic:false},{preview:{}},{remember:false}].map(extra=>({...ask,memory:{...memory,...extra}}))]){
    assert.equal(memoryAnswer(ws,b,'quartz').remembered,undefined);
  }
  assert.equal(search('quartz',auto).hits.length,0);
  assert.equal(memoryAnswer(ws,ask,'quartz').remembered,true);
  const id=search('quartz',auto).hits[0].id;
  const body={mode:'ask',message:'quartz',memory:{...memory,query:'quartz',ids:[id]}};
  assert.match(memoryPrompt(ws,body).prompt,/diamond/);
  change({op:'clearHistory'});
  assert.equal(memoryPrompt(ws,body),null);
  assert.equal(memoryAnswer(ws,ask,'late quartz').remembered,false);
  assert.deepEqual(search('quartz',auto).hits,[]);
});

test('revocation forgets only replies that depended on that source, including follow-ups',async t=>{
  const {memoryAnswer}=await import('../lib/elf-memory.mjs');
  const {ws,enable,change,search}=fixture(t);
  enable('notes'); enable('@chat');
  write(ws,'conversations/chat01.json',{app:'notes',messages:[{role:'md',text:'garnet'}]});
  const {version}=change({op:'history',on:true});
  const ask=(query,answer)=>{
    const ids=search(query,{automatic:true}).hits.map(h=>h.id);
    const body={mode:'ask',message:query,memory:{query,version,ids,automatic:true,remember:true}};
    const prompt=memoryPrompt(ws,body);
    assert.ok(memoryAnswer(ws,body,answer,prompt.origins).remembered);
  };
  const title={mode:'ask',message:'what next?',memory:{version,ids:[],automatic:true,remember:true,sourceApp:'notes',activity:'notes · amethyst'}};
  memoryAnswer(ws,title,'amethyst',memoryPrompt(ws,title).origins);
  assert.equal(search('amethyst',{automatic:true}).hits.length,1);
  ask('garnet','ruby'); ask('ruby','tourmaline'); ask('basalt','andesite');
  assert.equal(elfMemory(ws,{op:'source',version,id:'notes',on:'false'}).ok,false);
  assert.equal(search('tourmaline',{automatic:true}).hits.length,1);
  change({op:'source',id:'notes',on:false});
  assert.equal(search('tourmaline',{automatic:true}).hits.length,0);
  assert.equal(search('amethyst',{automatic:true}).hits.length,0);
  assert.equal(search('andesite',{automatic:true}).hits.length,1);
});

test('excluding a document removes activity-only history and derived replies in just that account',async t=>{
  const {memoryAnswer}=await import('../lib/elf-memory.mjs');
  const owner=fixture(t), family=fixture(t);
  const auto={automatic:true};
  const save=(account,doc,text,ids=[],query='what next?')=>{
    const {ws}=account;
    const {version}=elfMemory(ws,{op:'list'});
    const memory={version,ids,query,...auto,remember:true,activity:'Journal title',sourceApp:'notes',sourceDoc:doc};
    const body={mode:'ask',message:query,memory};
    const turn=memoryPrompt(ws,body);
    assert.ok(turn);
    return memoryAnswer(ws,body,text,turn.origins).remembered;
  };
  const doc={path:'entry-a.json'};
  for(const account of [owner,family]){
    write(account.ws,'data/notes/entry-a.json',note('riverbank'));
    write(account.ws,'data/notes/entry-b.json',note('hillside'));
    account.enable('notes');
    account.change({op:'history',on:true});
    assert.equal(save(account,doc,'amethyst'),true);
    assert.equal(save(account,{path:'entry-b.json'},'jasper'),true);
    const [hit]=account.search('amethyst',auto).hits;
    assert.equal(save(account,undefined,'tourmaline',[hit.id],'amethyst'),true);
  }
  const [{group}]=owner.search('riverbank').hits;
  owner.change({op:'hide',id:group});
  for(const term of ['amethyst','tourmaline']){
    assert.deepEqual(owner.search(term,auto).hits,[]);
    assert.ok(family.search(term,auto).hits.length);
  }
  assert.equal(owner.search('jasper',auto).hits.length,1);
  assert.equal(save(owner,doc,'amethyst'),false,'a hidden activity must not recreate the saved answer');
  owner.change({op:'restore',id:group});
  assert.deepEqual(owner.search('amethyst',auto).hits,[]);
});

test('activity identity follows the document and scope across pages even without a selected excerpt',async t=>{
  const {ws,enable,change,search}=fixture(t);
  const {memoryAnswer}=await import('../lib/elf-memory.mjs');
  const path='notes/43-3.json';
  write(ws,'data/bible/'+path,{draws:{v1:note('morning'),v2:note('evening')}});
  enable('bible');
  const {version}=change({op:'history',on:true});
  for(const [scope,answer] of [['v1','orchid'],['v2','marigold']]){
    const anchor={app:'bible',path,scope,page:2};
    const body={mode:'ask',message:'thoughts?',memory:{version,automatic:true,remember:true,ids:[],anchor}};
    assert.equal(memoryAnswer(ws,body,answer,memoryPrompt(ws,body).origins).remembered,true);
  }
  change({op:'hide',id:search('morning').hits[0].group});
  assert.deepEqual(search('orchid',{automatic:true}).hits,[]);
  assert.equal(search('marigold',{automatic:true}).hits.length,1);
});
