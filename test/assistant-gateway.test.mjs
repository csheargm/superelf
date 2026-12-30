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

test('dedicated assistant listener exposes only authorized excerpts and proposals',async t=>{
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
  const [a,b]=users;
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
  const rpc=async (key,name,args={})=>{
    const r=await fetch(base+'/mcp',{method:'POST',headers:{authorization:'Bearer '+key.token,'content-type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});
    if (!r.ok) return r.status;
    assert.equal(r.headers.get('cache-control'),'no-store');
    const result=await r.json();
    return result.error?.code??result.result.content[0].text;
  };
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
