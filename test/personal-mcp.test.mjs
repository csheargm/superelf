// Real shell routes on a throwaway node. No live account, assistant or medical data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import {request} from 'node:http';
import {once} from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { api, freePort, mkWebRoot, OWNER_TOKEN, startWeb, stopWeb, waitReady } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { assistantAccess, handleMcp } from '../lib/personal-mcp.mjs';
import { personalRecords } from '../lib/personal-records.mjs';
import { hashPassword } from '../lib/auth.mjs';
import { demoRouteAllowed } from '../lib/demo.mjs';

const access = '/api/personal-assistant', records = '/api/personal-records';
const example = {type:'report',source:'Synthetic lab',name:'Marker A',value:'52.5',unit:'unit/mL',date:'2026-12-12'};
const connect = s => ({op:'connect',assistant:'Test reader',summary:s.text,revision:s.revision});
const call = (name,args) => ({jsonrpc:'2.0',id:7,method:'tools/call',params:{name,arguments:args}});
const search = query => call('search_summaries',{query});
const output = rpc => rpc.result.content[0].text;

test('private assistant: connect, search, open only selected lines, isolate accounts, correct and revoke', async t => {
  const port = await freePort(), memberKey = 'test-member-key-0123456789abcdef';
  const root = mkWebRoot({port,extraConfig:{users:[
    {id:'owner',name:'Owner',role:'owner',token:OWNER_TOKEN,workspace:'workspace'},
    {id:'member',name:'Member',role:'member',token:memberKey,workspace:'workspace-member',passHash:hashPassword('synthetic-password')}
  ]}});
  const web = startWeb(root);
  t.after(async()=>{await stopWeb(web);rmTemp(root);});
  await waitReady(port);
  const post = (token,p,body,headers={}) => api(port,p,{method:'POST',headers:{authorization:'Bearer '+token,...headers},body:JSON.stringify(body)});
  const json = async (...a) => (await post(...a)).json();
  const owner = (await json('', '/api/login',{token:OWNER_TOKEN})).token;
  const member = (await json('', '/api/login',{username:'member',password:'synthetic-password'})).token;
  assert.ok(member && owner);
  for (const route of [access,'/mcp']) assert.equal(demoRouteAllowed('POST',route),false);
  assert.equal((await post(owner,access,{op:'status'},{'x-superelf-origin':'app'})).status,403);
  assert.equal((await post(memberKey,access,{op:'status'})).status,403);
  const manage = (user,body) => json(user,access,body);
  const denied = async key => assert.equal((await post(key,'/mcp',search(''))).status,401);
  await denied(owner);
  assert.equal((await manage(owner,{op:'status'})).active,false);
  async function seed(user,value) {
    const {version} = await json(user,records,{op:'list'});
    const state = await json(user,records,{op:'import',version,records:[
      {...example,value},{type:'question',date:example.date,source:'Prompt',text:'Unshared question'},
    ]});
    assert.ok(state.summary?.text.includes(value));
    return state;
  }
  const a = await seed(owner,'52.5'), b = await seed(member,'22.0');
  const selection = a.summary.text.split('\n').find(s=>s.includes('Marker A'));
  const grant = {...connect(a.summary),summary:selection};
  for (const summary of ['',selection.slice(1),selection+'\n'+selection,b.summary.text])
    assert.equal((await manage(owner,{...grant,summary})).ok,false);
  const {token} = await manage(owner,grant);
  assert.ok(token);
  assert.equal((await manage(owner,{op:'status'})).token,undefined);
  assert.equal((await manage(member,{op:'status'})).active,false);
  assert.equal((await post(token,records,{op:'list'})).status,401);
  assert.equal((await post(token,access,{op:'connect'})).status,401);
  assert.equal((await post(token,'/mcp',search(''),{origin:'https://foreign.invalid'})).status,403);
  assert.equal((await post(token,'/mcp',search(''),{'mcp-protocol-version':'bad'})).status,400);
  const rpc = body => json(token,'/mcp',body);
  const hello = await rpc({jsonrpc:'2.0',id:0,method:'initialize',params:{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'Test',version:'1'}}});
  assert.deepEqual(hello.result.capabilities,{tools:{}});
  const ready = await post(token,'/mcp',{jsonrpc:'2.0',method:'notifications/initialized'});
  assert.equal(ready.status,202);
  assert.equal(await ready.text(),'');
  const tools = await rpc({jsonrpc:'2.0',id:2,method:'tools/list'});
  assert.deepEqual(tools.result.tools.map(t=>t.name),['search_summaries','open_summary']);
  assert.equal((await rpc(call('write',{}))).error.code,-32602);
  assert.equal((await rpc(call('search_summaries',{user:'member'}))).error.code,-32602);
  assert.equal(output(await rpc(search('Unshared'))),'[]');
  for (const query of ['Super Elf','visit summary','marker results Super Elf']) {
    assert.equal(JSON.parse(output(await rpc(search(query)))).length,1);
  }
  const [{id,excerpt}] = JSON.parse(output(await rpc(search('marker'))));
  assert.equal(excerpt,selection);
  const open = call('open_summary',{id});
  const read = await post(token,'/mcp',open);
  assert.equal(read.headers.get('cache-control'),'no-store');
  assert.equal(output(await read.json()),selection);
  const other = (await manage(member,connect(b.summary))).token;
  assert.equal((await json(other,'/mcp',open)).error.code,-32602);
  const [{id:otherId}] = JSON.parse(output(await json(other,'/mcp',search(''))));
  assert.equal(output(await json(other,'/mcp',call('open_summary',{id:otherId}))),b.summary.text);
  await manage(member,{op:'disconnect'});
  await denied(other);
  assert.equal(output(await rpc(open)),selection);
  const replacement = (await manage(owner,grant)).token;
  await denied(token);
  assert.equal((await json(replacement,'/mcp',open)).error.code,-32602);
  const record = a.records.find(r => r.type === 'report');
  const edit = await json(owner,records,{op:'save',version:a.version,record:{...record,value:'53.0'}});
  assert.ok(edit.summary.text.includes('53.0'));
  await denied(replacement);
  assert.equal((await manage(owner,grant)).ok,false);
  assert.equal((await manage(owner,{op:'status'})).active,false);
  assert.ok(!web.log().includes(token) && !fs.readFileSync(path.join(root,'audit.log'),'utf8').includes(token));
});

test('signing out while a sharing request is pending prevents a new grant',async t => {
  const port = await freePort(), root = mkWebRoot({port}), web = startWeb(root);
  t.after(async()=>{await stopWeb(web);rmTemp(root);});
  await waitReady(port);
  const post = async (url,body,token) => {
    const response = await api(port,url,{method:'POST',body:JSON.stringify(body),headers:{authorization:'Bearer '+token}});
    assert.equal(response.status,200);
    return response.json();
  };
  const {token} = await post('/api/login',{token:OWNER_TOKEN},OWNER_TOKEN);
  const {version} = await post(records,{op:'list'},token);
  const {summary} = await post(records,{op:'save',record:example,version},token);
  // Wait for the server to acknowledge the headers without completing the body.
  const body = JSON.stringify(connect(summary));
  const pending = request({host:'127.0.0.1',port,method:'POST',path:access,headers:{
    authorization:'Bearer '+token,expect:'100-continue','content-type':'application/json','content-length':Buffer.byteLength(body),
  }});
  try {
    await once(pending,'continue',{signal:AbortSignal.timeout(5000)});
    await post('/api/logout',{},token);
    const response = once(pending,'response');
    pending.end(body);
    const [r] = await response;
    r.resume();
    assert.equal(r.statusCode,403);
    const fresh = await post('/api/login',{token:OWNER_TOKEN},OWNER_TOKEN);
    assert.equal((await post(access,{op:'status'},fresh.token)).active,false);
  } finally {pending.destroy();}
});

test('a grant expires and a pending assistant read cannot outlive its permission',async t => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(),'elf-mcp-'));
  t.after(()=>rmTemp(workspace));
  const user = {workspace,status:'active',id:'owner'};
  const cfg = {users:[user],userById:new Map([[user.id,user]])};
  const {version} = personalRecords(workspace,{op:'list'});
  const {summary} = personalRecords(workspace,{op:'save',record:example,version});
  const grant = () => assistantAccess(user,connect(summary));
  const {expiresAt} = grant();
  t.mock.method(Date,'now',()=>expiresAt);
  assert.equal(assistantAccess(user,{op:'status'}).active,false);
  t.mock.restoreAll();
  for (const revoke of [
    () => assistantAccess(user,{op:'disconnect'}),
    () => grant(),
    () => {user.passHash='changed';},
    () => {cfg.userById.delete(user.id);},
  ]) {
    const {token} = grant();
    const req = {method:'POST',url:'/mcp',headers:{authorization:'Bearer '+token,'content-type':'application/json'}};
    const status = await handleMcp(req,{}, {cfg,send:(_,code)=>code,readBody:async()=>{revoke();return search('');}});
    assert.equal(status,401);
  }
});
