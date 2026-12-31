import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash,randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { api,freePort,mkWebRoot,OWNER_TOKEN,startWeb,stopWeb,waitReady } from './helpers-web.mjs';
import { hashPassword } from '../lib/auth.mjs';
import { rmTemp } from './helpers-tmp.mjs';

const issuer='https://gateway.example', resource=issuer+'/mcp';
const redirect={claude:'https://claude.ai/api/mcp/auth_callback',chatgpt:'https://chatgpt.com/connector_platform_oauth_redirect'};

test('both OAuth clients survive fresh server processes, rotating tokens and independent revocation',async t=>{
  const port=await freePort(),root=mkWebRoot({port,extraConfig:{users:[
    {id:'owner',role:'owner',name:'Owner',workspace:'workspace',token:OWNER_TOKEN},
    {id:'member',role:'member',name:'Member',workspace:'workspace-member',
      token:'test-member-key-0123456789abcdef',passHash:hashPassword('synthetic-password')}
  ]}});
  const folder=path.join(root,'assistant-sessions');
  const tasks=path.join(root,'workspace','data','tasks');
  fs.mkdirSync(tasks,{recursive:true});
  fs.writeFileSync(path.join(tasks,'tasks.md'),'- [ ] Review walking log');
  const base='http://127.0.0.1:'+port;
  const boot=()=>{
    const env={...process.env};
    process.env.SUPERELF_MCP_ISSUER=issuer;
    process.env.SUPERELF_MCP_SHELL='https://shell.example';
    try {return startWeb(root);} finally {
      for(const k of ['SUPERELF_MCP_ISSUER','SUPERELF_MCP_SHELL'])
        if (env[k]===undefined) delete process.env[k]; else process.env[k]=env[k];
    }
  };
  let web=boot();
  t.after(async()=>{await stopWeb(web);rmTemp(root);});
  await waitReady(port);
  const restart=async()=>{await stopWeb(web);web=boot();await waitReady(port);};
  const login=await (await api(port,'/api/login',{method:'POST',body:JSON.stringify({token:OWNER_TOKEN})})).json();
  const manage=async body=>(await api(port,'/api/personal-assistant',{method:'POST',
    headers:{authorization:'Bearer '+login.token},body:JSON.stringify(body)})).json();
  const exchange=async (params,status=200)=>{
    const r=await fetch(base+'/oauth/token',{method:'POST',body:new URLSearchParams(params)});
    assert.equal(r.status,status);
    return r.json();
  };
  async function connect(name,permissions) {
    const code_verifier=randomBytes(36).toString('base64url');
    const client={client_id:'superelf-'+name,redirect_uri:redirect[name],resource};
    const q=new URLSearchParams({...client,scope:'mcp offline_access',state:'opaque',response_type:'code',
      code_challenge_method:'S256',code_challenge:createHash('sha256').update(code_verifier).digest('base64url')});
    const r=await fetch(base+'/oauth/authorize?'+q,{redirect:'manual'});
    const nonce=new URL(r.headers.get('location')).searchParams.get('assistant');
    const consent=await manage({op:'connect',nonce,items:[],...permissions});
    assert.ok(consent.ok);
    const code=new URL(consent.redirect).searchParams.get('code');
    return exchange({...client,code,code_verifier,grant_type:'authorization_code'});
  }
  const rpc=async (key,method='tools/list',params={},status=200)=>{
    const r=await api(port,'/mcp',{method:'POST',headers:{authorization:'Bearer '+key.access_token},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
    assert.equal(r.status,status);
    return (await r.json()).result;
  };
  const tools=async key=>(await rpc(key)).tools.map(x=>x.name);
  const claude=await connect('claude',{journal:true,write:true,capture:true});
  const {items}=await manage({op:'sources',source:'tasks'});
  assert.equal(items.length,1);
  const chat=await connect('chatgpt',{sharedNotes:true,items});
  const stored=fs.readdirSync(folder).map(f=>fs.readFileSync(path.join(folder,f),'utf8')).join('');
  for(const secret of [OWNER_TOKEN,chat.access_token,chat.refresh_token,claude.access_token,claude.refresh_token,'Review walking log'])
    assert.equal(stored.includes(secret),false);
  const refresh={grant_type:'refresh_token',client_id:'superelf-chatgpt',refresh_token:chat.refresh_token};
  const list=async()=> (await manage({op:'connections'})).connections;
  const before=await list();
  assert.equal(before.length,2);
  assert.ok(before.every(g=>g.expiresAt===null));
  const id=before.find(x=>x.assistant==='Claude').id;
  await restart();
  assert.deepEqual(await tools(claude),['save_journal_entry','propose_note']);
  fs.renameSync(folder,folder+'.bak');
  fs.writeFileSync(folder,'blocked');
  try {
    await exchange(refresh,500);
    assert.equal((await manage({op:'journal',id,journal:false})).ok,false);
  } finally {
    fs.unlinkSync(folder);
    fs.renameSync(folder+'.bak',folder);
  }
  const rotated=await exchange(refresh);
  const member=await (await api(port,'/api/login',{method:'POST',body:JSON.stringify({username:'member',password:'synthetic-password'})})).json();
  const other=await api(port,'/api/personal-assistant',{method:'POST',headers:{authorization:'Bearer '+member.token},
    body:JSON.stringify({op:'connections'})});
  assert.deepEqual((await other.json()).connections,[]);
  const result=await rpc(rotated,'tools/call',{name:'search_summaries',arguments:{query:'walking'}});
  assert.match(result.content[0].text,/Review walking log/);
  assert.deepEqual(await tools(claude),['save_journal_entry','propose_note']);
  assert.deepEqual(await tools(rotated),['search_summaries','open_summary']);
  assert.deepEqual((await list()).sort(byName),before.sort(byName));
  function byName(a,b){return a.assistant.localeCompare(b.assistant);}
  const text='Walked by a lake.';
  const save={name:'save_journal_entry',arguments:{text}};
  assert.match((await rpc(claude,'tools/call',save)).content[0].text,/Saved privately/);
  assert.ok((await manage({op:'journal',id,journal:false})).ok);
  await restart();
  assert.deepEqual(await tools(claude),['propose_note']);
  assert.equal(await rpc(claude,'tools/call',save),undefined);
  assert.deepEqual(await tools(rotated),['search_summaries','open_summary']);
  await exchange(refresh,400); // replay before restart must still revoke the rotated token
  assert.ok((await manage({op:'disconnect',id})).ok);
  await restart();
  for (const key of [claude,rotated]) await rpc(key,'tools/list',{},401);
  assert.deepEqual(await list(),[]);
  assert.deepEqual(fs.readdirSync(folder),[]);
  const replacement=await connect('claude',{journal:true});
  const file=path.join(root,'config.json'),cfg=JSON.parse(fs.readFileSync(file));
  cfg.users[0].passHash=hashPassword('replacement-password');
  fs.writeFileSync(file,JSON.stringify(cfg));
  await restart();
  await rpc(replacement,'tools/list',{},401);
  assert.deepEqual(fs.readdirSync(folder),[]);
  const dir=path.join(root,'workspace','data','notes');
  const rows=JSON.parse(fs.readFileSync(path.join(dir,'journal.json'))).entries;
  assert.deepEqual(rows.map(r=>r.preview),[text]);
});
