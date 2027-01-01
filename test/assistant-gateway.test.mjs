import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { rmTemp } from './helpers-tmp.mjs';
import { gateway } from '../lib/assistant-gateway.mjs';
import { readBody } from '../lib/webutil.mjs';
import { assistantAccess } from '../lib/assistant-grants.mjs';
import { personalRecords } from '../lib/personal-records.mjs';

async function fixture(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'assistant-'));
  const users=['owner','member'].map(id=>{
    const workspace=path.join(root,id);
    fs.mkdirSync(workspace);
    const {version}=personalRecords(workspace,{op:'list'});
    personalRecords(workspace,{op:'save',version,record:{source:'Synthetic',type:'question',date:'2026-03-01',text:id+' example?'}});
    return {id,workspace,role:id,status:'active'};
  });
  const cfg={users,userById:new Map(users.map(u=>[u.id,u]))};
  const send=(res,status,type,data,extra)=>{res.writeHead(status,{'content-type':type,...extra});res.end(data);};
  const server=gateway({cfg,send,readBody});
  t.after(()=>{server.close();rmTemp(root);});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port;
  const request=async (key,method,params={})=>{
    const r=await fetch(base+'/mcp',{method:'POST',headers:{authorization:'Bearer '+key.token,'content-type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
    if (!r.ok) return r.status;
    assert.equal(r.headers.get('cache-control'),'no-store');
    const result=await r.json();
    return result.error?.code??result.result;
  };
  const rpc=async (key,name,args={})=>{
    const data=await request(key,'tools/call',{name,arguments:args});
    return data.content?.[0].text??data;
  };
  return {base,users,request,rpc};
}

test('dedicated assistant listener exposes only authorized excerpts and proposals',async t=>{
  const {base,users:[a,b],rpc}=await fixture(t);
  const items=assistantAccess(a,{op:'sources',source:'visit'}).items;
  const read={op:'connect',assistant:'Reader',items};
  const first=assistantAccess(a,read);
  const other=assistantAccess(b,{...read,items:assistantAccess(b,{op:'sources',source:'visit'}).items});
  const write=assistantAccess(a,{op:'connect',assistant:'Writer',items:[],write:true});
  assert.ok(first.token && other.token && write.token);
  assert.equal(assistantAccess(b,read).ok,false);
  assert.equal(assistantAccess(a,{op:'connections'}).connections.length,2);
  for(const path of ['/','/api/login','/api/build','/api/personal-assistant','/api/data','/app/owner/notes/','/oauth/../api/login']){
    const res=await fetch(base+path,{headers:{authorization:'Bearer '+first.token}});
    assert.equal(res.status,404);
  }
  const [{id,excerpt}]=JSON.parse(await rpc(first,'search_summaries'));
  assert.match(excerpt,/owner example/);
  assert.equal(await rpc(other,'open_summary',{id}),-32602);
  assert.equal(await rpc(write,'open_summary',{id}),-32602);
  assert.equal(await rpc(first,'propose_note',{text:'no'}),-32602);
  assert.equal(await rpc(write,'propose_note',{text:'one',user:b.id}),-32602);
  assert.match(await rpc(write,'propose_note',{text:'one'}),/Pending/);
  assert.deepEqual(assistantAccess(b,{op:'inbox'}).items,[]);
  assert.equal(assistantAccess(a,{op:'inbox'}).items[0].text,'one');
  assistantAccess(b,{op:'disconnect',id:first.id});
  assert.equal(await rpc(first,'open_summary',{id}),excerpt);
  assistantAccess(a,{op:'disconnect',id:first.id});
  assert.equal(await rpc(first,'open_summary',{id}),401);
  assert.match(await rpc(write,'propose_note',{text:'two'}),/Pending/);
  assert.match(await rpc(other,'search_summaries'),/member example/);
});

test('suggestions are opt-in per connection, shared notes are separate and require approval',async t=>{
  const {users:[a,b],request,rpc}=await fixture(t);
  const connect=(user,assistant,options)=>assistantAccess(user,{op:'connect',items:[],assistant,...options});
  const claude=connect(a,'Claude',{write:true,capture:true,sharedNotes:true});
  const chat=connect(a,'ChatGPT',{write:true,sharedNotes:true});
  const writer=connect(a,'Writer',{write:true,capture:'true'});
  const family=connect(b,'Claude',{sharedNotes:true});
  const instructions=async key=>(await request(key,'initialize')).instructions;
  const tools=async key=>(await request(key,'tools/list')).tools;
  assert.match(await instructions(claude),/proactively/i);
  assert.match((await tools(claude)).find(x=>x.name==='propose_note').description,/sensitive/i);
  for (const manual of [chat,writer]) {
    assert.match(await instructions(manual),/only when asked/i);
    assert.doesNotMatch((await tools(manual)).find(x=>x.name==='propose_note').description,/proactively/i);
  }
  assert.deepEqual((await tools(writer)).map(x=>x.name),['propose_note']);
  assert.deepEqual((await tools(family)).map(x=>x.name),['search_summaries','open_summary']);
  assert.equal(await rpc(family,'propose_note',{text:'not allowed'}),-32602);
  const search=async key=>JSON.parse(await rpc(key,'search_summaries'));
  assert.deepEqual(await search(chat),[]);
  const text='I will practice violin on Tuesday.';
  for (let i=0;i<2;i++) assert.match(await rpc(claude,'propose_note',{text}),/Pending/);
  const pending=assistantAccess(a,{op:'inbox'}).items;
  assert.equal(pending.length,1);
  assert.equal(pending[0].text,text);
  assert.deepEqual(await search(chat),[]);
  assert.deepEqual(assistantAccess(b,{op:'inbox'}).items,[]);
  assert.equal(assistantAccess(b,{op:'approve',id:pending[0].id,share:true}).ok,false);
  assert.ok(assistantAccess(a,{op:'approve',id:pending[0].id,share:true,today:'2026-03-02'}).ok);
  const result=await search(chat);
  assert.deepEqual(result.map(x=>x.excerpt),[text]);
  const {id}=result[0];
  assert.equal(await rpc(chat,'open_summary',{id}),text);
  assert.equal(await rpc(writer,'open_summary',{id}),-32602);
  assert.equal(await rpc(family,'open_summary',{id}),-32602);
  assert.deepEqual(await search(family),[]);
  assert.match(await rpc(chat,'propose_note',{text:'Save privately'}),/Pending/);
  const [draft]=assistantAccess(a,{op:'inbox'}).items;
  assert.ok(assistantAccess(a,{op:'approve',id:draft.id}).ok);
  assert.deepEqual((await search(claude)).map(x=>x.excerpt),[text]);
});

test('a specific older memory outranks the latest partial matches in a bounded search',async t=>{
  const {users:[user],rpc}=await fixture(t);
  const key=assistantAccess(user,{op:'connect',assistant:'Claude',items:[],write:true,sharedNotes:true});
  const first='Tuesday violin lesson at 4 pm';
  for(const text of [first,...Array.from({length:20},(_,i)=>'Tuesday lesson '+i)]) {
    assert.match(await rpc(key,'propose_note',{text}),/Pending/);
    const [{id}]=assistantAccess(user,{op:'inbox'}).items;
    assert.ok(assistantAccess(user,{op:'approve',id,share:true}).ok);
  }
  const rows=JSON.parse(await rpc(key,'search_summaries',{query:'Tuesday violin'}));
  assert.equal(rows.length,20);
  assert.equal(rows[0].excerpt,first);
});

test('a named key cannot impersonate a provider or upgrade to direct Journal access',async t=>{
  const {users:[user,other],request,rpc}=await fixture(t);
  const body={op:'connect',assistant:'ChatGPT',items:[],write:true};
  assert.equal(assistantAccess(user,{...body,journal:true}).ok,false);
  const key=assistantAccess(user,body);
  for (const scope of ['journalRead','journalAppend','bibleRead','bibleAppend']) {
    assert.equal(assistantAccess(user,{...body,[scope]:true}).ok,false);
    assert.equal(assistantAccess(user,{op:'noteAccess',id:key.id,[scope]:true}).ok,false);
  }
  for (const account of [user,other])
    assert.equal(assistantAccess(account,{op:'journal',id:key.id,journal:true}).ok,false);
  assert.deepEqual((await request(key,'tools/list')).tools.map(t=>t.name),['propose_note']);
  assert.equal(await rpc(key,'save_journal_entry',{text:'No access'}),-32602);
  assert.match(await rpc(key,'propose_note',{text:'Save this to Journal'}),/Pending/);
  assert.equal(fs.existsSync(path.join(user.workspace,'data','notes','journal.json')),false);
});
