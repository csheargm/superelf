// Exercise the gateway over HTTP on loopback. Public origins and account grants are synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash,randomBytes,randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rmTemp } from './helpers-tmp.mjs';
import { grantStore,storedGrants } from '../lib/assistant-store.mjs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { handleOAuth,oauthPreview,oauthDeny,oauthApprove,oauthRevoke,oauthGrant,oauthActive } from '../lib/assistant-oauth.mjs';

const issuer='https://gateway.example', shell='https://shell.example', resource=issuer+'/mcp';
const claude={client_id:'superelf-claude',redirect_uri:'https://claude.ai/api/mcp/auth_callback'};
const muse={client_id:'superelf-muse',redirect_uri:'https://agent.meta.ai/api/hatch/oauth/callback'};
const chat={client_id:'superelf-chatgpt',redirect_uri:'https://chatgpt.com/connector_platform_oauth_redirect'};
const state='opaque=% &state', scope='mcp offline_access', code_verifier=randomBytes(42).toString('base64url');
const base={...claude,resource,state,scope,response_type:'code',code_challenge_method:'S256',
  code_challenge:createHash('sha256').update(code_verifier).digest('base64url')};
const authorize=p=>'/oauth/authorize?'+new URLSearchParams({...base,...p});
const form=data=>({method:'POST',body:new URLSearchParams(data)});
const register=(uri,fields={})=>({method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({redirect_uris:[uri],token_endpoint_auth_method:'none',...fields})});
const grant=(assistant='Claude')=>({assistant,expiresAt:Date.now()+10000000});
async function node(t) {
  const previous={...process.env};
  process.env.SUPERELF_MCP_ISSUER=issuer;
  process.env.SUPERELF_MCP_SHELL=shell;
  const send=(res,code,type,body,headers)=>{res.writeHead(code,{'content-type':type,...headers});res.end(body);};
  const server=createServer((req,res)=>handleOAuth(req,res,{send}));
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{
    await new Promise(resolve=>server.close(resolve));
    for(const key of ['SUPERELF_MCP_ISSUER','SUPERELF_MCP_SHELL']){
      if (previous[key]===undefined) delete process.env[key];
      else process.env[key]=previous[key];
    }
  });
  const request=(path,options)=>fetch('http://127.0.0.1:'+server.address().port+path,{redirect:'manual',...options});
  const begin=async p=>{
    const r=await request(authorize(p));
    assert.equal(r.status,302);
    const target=new URL(r.headers.get('location'));
    assert.equal(target.origin,shell);
    assert.deepEqual([...target.searchParams.keys()],['assistant']);
    return target.searchParams.get('assistant');
  };
  const allow=async (client,g,opts={})=>{
    const nonce=await begin({...client,...opts});
    assert.deepEqual(oauthPreview(nonce),{ok:true,assistant:g.assistant});
    const target=new URL(oauthApprove(nonce,g).redirect);
    assert.equal(target.origin+target.pathname,client.redirect_uri);
    assert.equal(target.searchParams.get('state'),state);
    assert.equal(target.searchParams.get('iss'),issuer);
    assert.equal(oauthApprove(nonce,g).ok,false);
    return {...client,code_verifier,resource,grant_type:'authorization_code',code:target.searchParams.get('code')};
  };
  const token=async(p,status=200)=>{
    const r=await request('/oauth/token',form(p));
    assert.equal(r.status,status);
    return r.json();
  };
  return {request,begin,allow,token};
}

test('MCP discovery and registration allow only pinned public clients and configured origins',async t=>{
  const {request}=await node(t);
  for(const path of ['/.well-known/oauth-protected-resource/mcp','/.well-known/oauth-protected-resource']) {
    const data=await (await request(path)).json();
    assert.equal(data.resource,resource);
    assert.deepEqual(data.authorization_servers,[issuer]);
  }
  const meta=await (await request('/.well-known/oauth-authorization-server')).json();
  assert.equal(meta.issuer,issuer);
  assert.equal(meta.authorization_response_iss_parameter_supported,true);
  assert.deepEqual(meta.code_challenge_methods_supported,['S256']);
  assert.deepEqual(meta.token_endpoint_auth_methods_supported,['none']);
  for (const client of [claude,chat,muse]) {
    const r=await request('/oauth/register',register(client.redirect_uri,{client_name:'Untrusted name'}));
    assert.equal(r.status,201);
    const data=await r.json();
    assert.equal(data.client_id,client.client_id);
    assert.deepEqual(data.redirect_uris,[client.redirect_uri]);
    assert.equal(data.client_secret,undefined);
    assert.notEqual(data.client_name,'Untrusted name');
  }
  for(const body of [register('https://elsewhere.example/'),register(claude.redirect_uri,{redirect_uris:[claude.redirect_uri,chat.redirect_uri]}),
    register(chat.redirect_uri,{token_endpoint_auth_method:'client_secret_post'})])
    assert.equal((await request('/oauth/register',body)).status,400);
  for(const origin of ['','http://public.example','https://evil@public.example','https://public.example/path',shell]) {
    process.env.SUPERELF_MCP_ISSUER=origin;
    assert.equal((await request(authorize())).status,404);
  }
});

test('deny, expiration, invalid audience, missing PKCE and ambiguous authorization never disclose a code',async t=>{
  const {request,begin,allow,token}=await node(t);
  for(const p of [{redirect_uri:chat.redirect_uri},{redirect_uri:claude.redirect_uri+'#fragment'},{state:''},
    {code_challenge_method:'plain'},{code_challenge:''},{resource:issuer},{scope:'mcp admin'},{client_id:'unknown'}]) {
    const r=await request(authorize(p));
    assert.equal(r.status,400);
    assert.equal(r.headers.get('location'),null);
  }
  assert.equal((await request(authorize()+'&state=other')).status,400);
  const nonce=await begin();
  const denial=new URL(oauthDeny(nonce).redirect);
  assert.equal(denial.searchParams.get('error'),'access_denied');
  assert.equal(denial.searchParams.get('code'),null);
  assert.equal(denial.searchParams.get('iss'),issuer);
  assert.equal(oauthApprove(nonce,grant()).ok,false);
  assert.equal(oauthApprove(await begin(chat),grant()).ok,false);
  const pending=await begin(),g=grant(),code=await allow(claude,g);
  const now=Date.now();
  t.mock.method(Date,'now',()=>now+300001);
  assert.equal(oauthPreview(pending).ok,false);
  assert.equal(oauthActive(g),false);
  assert.equal((await token(code,400)).error,'invalid_grant');
});

test('PKCE binds authorization code to one client, callback and resource. Replay closes just that grant',async t=>{
  const {allow,token,request}=await node(t);
  const a=grant(),b=grant('ChatGPT'),other=grant();
  const code=await allow(claude,a);
  assert.equal(oauthGrant(code.code),null);
  for(const change of [chat,{code_verifier:'X'.repeat(43)},{code_verifier:''},{client_secret:'hidden'},
    {redirect_uri:chat.redirect_uri},{resource:issuer+'/other'}]) await token({...code,...change},400);
  const repeated=form(code);
  repeated.body.append('code_verifier',code_verifier);
  assert.equal((await request('/oauth/token',repeated)).status,400);
  assert.equal((await request('/oauth/token',form({...code,x:'x'.repeat(10000)}))).status,413);
  assert.equal((await request('/oauth/token',{method:'POST',body:JSON.stringify(code)})).status,415);
  const x=await token(code),y=await token(await allow(chat,b)),z=await token(await allow(claude,other));
  assert.equal(oauthGrant(x.access_token),a);
  assert.equal(oauthGrant(y.access_token),b);
  assert.equal(oauthGrant(z.access_token),other);
  assert.equal(oauthGrant(x.refresh_token),null);
  assert.equal((await token(code,400)).error,'invalid_grant');
  assert.equal(oauthGrant(x.access_token),null);
  assert.equal(oauthGrant(y.access_token),b);
  assert.equal(oauthGrant(z.access_token),other);
  oauthRevoke(b);
  assert.equal(oauthGrant(y.access_token),null);
  oauthRevoke(other);
});

test('access expiry, rotating refresh, replay revocation, scope checks, revocation and account expiry',async t=>{
  const {request,allow,token}=await node(t);
  const g=grant(), a=await token(await allow(claude,g));
  const refresh={client_id:claude.client_id,grant_type:'refresh_token',refresh_token:a.refresh_token,resource};
  assert.equal(a.expires_in,900);
  assert.equal(a.scope,scope);
  const now=Date.now();
  t.mock.method(Date,'now',()=>now+901000);
  assert.equal(oauthGrant(a.access_token),null);
  assert.equal(oauthActive(g),true);
  for(const change of [{client_id:chat.client_id},{resource:shell},{scope:'mcp admin'}]) await token({...refresh,...change},400);
  const b=await token(refresh);
  assert.notEqual(a.refresh_token,b.refresh_token);
  assert.equal(oauthGrant(b.access_token),g);
  await token(refresh,400);
  assert.equal(oauthGrant(b.access_token),null);
  assert.equal(oauthActive(g),false);
  const other=grant(), c=await token(await allow(claude,other,{scope:'mcp'}));
  assert.equal(c.refresh_token,undefined);
  const revoke=id=>request('/oauth/revoke',form({token:c.access_token,client_id:id}));
  await revoke(chat.client_id);
  assert.equal(oauthGrant(c.access_token),other);
  assert.equal((await revoke(claude.client_id)).status,200);
  assert.equal(oauthGrant(c.access_token),null);
  const last=grant('ChatGPT'),d=await token(await allow(chat,last));
  last.expiresAt=Date.now()-1;
  assert.equal(oauthGrant(d.access_token),null);
});

test('renewable access survives a long absence while bearer tokens expire',async t=>{
  const {allow,token}=await node(t);
  const g={...grant(),expiresAt:Number.MAX_SAFE_INTEGER};
  const first=await token(await allow(claude,g));
  assert.equal(first.expires_in,900);
  const later=Date.now()+365*86400000;
  t.mock.method(Date,'now',()=>later);
  assert.equal(oauthGrant(first.access_token),null);
  const next=await token({client_id:claude.client_id,grant_type:'refresh_token',refresh_token:first.refresh_token});
  assert.equal(oauthGrant(next.access_token),g);
  oauthRevoke(g);
});

// Nightly review 2026-12-31, three faults in this module.
test('a grant that ended for good loses its saved file, so a restart cannot bring it back',async t=>{
  const {allow,token}=await node(t);
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'elf-oauth-'));
  t.after(()=>rmTemp(root));
  const user={id:'member',status:'active',role:'member',token:'k',passHash:'h',workspace:path.join(root,'ws')};
  const cfg={userById:new Map([[user.id,user]])};
  const connect=async()=>{
    const g={id:randomUUID(),assistant:'Claude',write:false,capture:false,sharedNotes:false,journal:true,items:[],refs:[]};
    g.oauth={assistant:g.assistant,expiresAt:Number.MAX_SAFE_INTEGER,...grantStore(root,cfg,user,g)};
    const key=await token(await allow(claude,g.oauth));
    assert.equal(storedGrants(root,cfg.userById).length,1,'a completed grant is saved for the next start');
    return {g,key};
  };
  // The account is deactivated, one request notices, then the account is active again before the restart.
  const a=await connect();
  user.status='disabled';
  assert.equal(oauthActive(a.g.oauth),false);
  user.status='active';
  assert.deepEqual(storedGrants(root,cfg.userById),[],'nothing is left to restore');
  // An account record replaced by an equal one (a rename, a config reload) is not an ended account: the grant
  // restored for the new record lives in the same file, so sweeping the old grant object must leave the file.
  const c=await connect();
  const renamed={...user,name:'Renamed'};
  cfg.userById.set(user.id,renamed);
  assert.equal(oauthActive(c.g.oauth),false,'the out-of-date grant object stops working');
  assert.equal(oauthGrant(c.key.access_token),null);
  assert.equal(storedGrants(root,cfg.userById).length,1,'its file stays for the new record');
  cfg.userById.set(user.id,user);
  fs.rmSync(path.join(root,'assistant-sessions'),{recursive:true});
  // The same through the bearer-token path, which sweeps every session.
  const b=await connect();
  user.status='disabled';
  assert.equal(oauthGrant(b.key.access_token),null);
  user.status='active';
  assert.deepEqual(storedGrants(root,cfg.userById),[]);
});

test('a failed file removal still cuts access and is tried again by the next sweep',async t=>{
  const {allow,token}=await node(t);
  const saved=[]; let live=true, broken=true;
  const g={...grant(),current:()=>live,persist:s=>{ if(!s && broken) throw new Error('disk'); saved.push(s); }};
  const key=await token(await allow(claude,g));
  live=false;
  assert.equal(oauthGrant(key.access_token),null);
  assert.equal(oauthActive(g),false);
  assert.notEqual(saved.at(-1),null);
  broken=false;
  assert.equal(oauthGrant(key.access_token),null);
  assert.equal(saved.at(-1),null,'the removal happened on the next sweep');
});

test('a revoke whose file removal fails still ends access at once, and a new token keeps its file',async t=>{
  const {allow,token}=await node(t);
  const saved=[]; let broken=true;
  const g={...grant(),persist:s=>{ if(!s && broken) throw new Error('disk'); saved.push(s); }};
  const key=await token(await allow(claude,g));
  oauthRevoke(g);
  assert.equal(oauthGrant(key.access_token),null);
  // The same grant connects again before the removal could be retried: the retry must not delete the new file.
  const next=await token(await allow(claude,g));
  broken=false;
  assert.equal(oauthGrant(next.access_token),g);
  assert.notEqual(saved.at(-1),null);
  oauthRevoke(g);
});

test('anonymous authorize requests cannot use up consent links for everyone else',async t=>{
  const {request,begin,allow,token}=await node(t);
  // More than any pool the server could hold per caller: nothing is stored before a member decides.
  for(let i=0;i<40;i++) {
    const answers=await Promise.all(Array.from({length:25},()=>request(authorize({state:'flood'+i}))));
    assert.ok(answers.every(r=>r.status===302));
  }
  const g=grant(), key=await token(await allow(claude,g));
  assert.equal(oauthGrant(key.access_token),g);
  oauthRevoke(g);
  // A link is still one-use under another spelling, and an edited or invented link is no link.
  const nonce=await begin();
  const last='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const same=n=>n!==nonce && Buffer.from(n,'base64url').equals(Buffer.from(nonce,'base64url'));
  const twin=[...last].map(c=>nonce.slice(0,-1)+c).find(same) ?? nonce+'=';
  assert.equal(oauthDeny(nonce).ok,true);
  // A state that would make a link too long to read back is refused, never answered with a dead link.
  assert.equal((await request(authorize({state:'\u0001'.repeat(2048)}))).status,400);
  for(const link of [nonce,twin,nonce.slice(0,-4)+'AAAA','A'.repeat(43),'',null,{},'x'.repeat(100000)]) {
    assert.equal(oauthPreview(link).ok,false);
    assert.equal(oauthApprove(link,grant()).ok,false);
    assert.equal(oauthDeny(link).ok,false);
  }
});

test('checking one grant costs the same however many assistants are connected',async t=>{
  const {allow,token}=await node(t);
  let checks=0;
  const grants=[];
  for(let i=0;i<24;i++) {
    const g={...grant(i%2?'ChatGPT':'Claude'),current:()=>{checks++;return true;}};
    await token(await allow(i%2?chat:claude,g));
    grants.push(g);
  }
  checks=0;
  for(const g of grants) assert.equal(oauthActive(g),true);
  assert.ok(checks<=2*grants.length,'account checks grow with the grants, not with grants x sessions: '+checks);
  for(const g of grants) oauthRevoke(g);
});

test('Muse can omit the single MCP resource but cannot substitute another target or callback',async t=>{
  const {request,token}=await node(t);
  const url=authorize(muse).replace('&resource='+encodeURIComponent(resource),'');
  assert.ok(!url.includes('resource='));
  for(const p of [{...muse,resource:shell},{...muse,redirect_uri:muse.redirect_uri+'/'},{...muse,code_challenge_method:'plain'}])
    assert.equal((await request(authorize(p))).status,400);
  const res=await request(url);
  assert.equal(res.status,302);
  const nonce=new URL(res.headers.get('location')).searchParams.get('assistant');
  const g=grant('Meta Muse');
  const target=new URL(oauthApprove(nonce,g).redirect);
  assert.equal(target.origin+target.pathname,muse.redirect_uri);
  const params={...muse,grant_type:'authorization_code',code:target.searchParams.get('code'),code_verifier};
  await token({...params,resource:shell},400);
  const result=await token(params);
  assert.equal(oauthGrant(result.access_token),g);
  oauthRevoke(g);
  assert.equal(oauthGrant(result.access_token),null);
});
