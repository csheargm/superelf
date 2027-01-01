// Public PKCE clients with pinned callbacks. Never fetch a client-supplied URL.
// https://developers.openai.com/plugins/build/auth (stable callback requires RFC 9207)
// https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { readBody, BODY_LIMITS, bodyErrorResponse, tokenOk } from './webutil.mjs';

const clients = new Map([
  // Muse can omit the resource indicator. Its only target is this gateway's MCP endpoint.
  ['superelf-muse', {name:'Meta Muse', redirect:'https://agent.meta.ai/api/hatch/oauth/callback', implicitResource:true}],
  ['superelf-claude', {name:'Claude', redirect:'https://claude.ai/api/mcp/auth_callback'}],
  ['superelf-chatgpt', {name:'ChatGPT', redirect:'https://chatgpt.com/connector_platform_oauth_redirect'}],
]);
const scopes = ['mcp', 'offline_access'];
const grantTypes = ['authorization_code','refresh_token'];
const random = () => randomBytes(32).toString('base64url');
const digest = text => createHash('sha256').update(text).digest('base64url');
// One-use consent links. No account or private data before approval. The link itself carries the request, sealed
// with a key only this process holds, so /oauth/authorize (which anyone can call) stores nothing: a pool of pending
// links could be filled by one caller, refusing everyone else (nightly review 2026-12-31). A restart ends open links.
const sealKey = randomBytes(32);
const used = new Map(); // link id -> expiry, written only when a signed-in member approves or denies
// Guessed, not measured: far more approvals than members make inside the 5-minute link life.
const USED_MAX = 4096;
// The sealed link is the authorize URL (at most BODY_LIMITS.auth) plus fixed fields, in base64.
const LINK_MAX = 2 * BODY_LIMITS.auth;
const sessions = new Map(); // grant reference -> code, then access and rotating refresh digests
const expired = {ok:false,error:'Connection expired. Start again. · 连接已过期，请重试'};
const stale = new Set(); // grants whose saved file could not be removed yet. Every cleanup tries again.

function origin(value) {
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  return url.protocol==='https:' && (value===url.origin || value===url.origin+'/') ? url.origin : null;
}
function config() {
  const issuer=origin(process.env.SUPERELF_MCP_ISSUER), shell=origin(process.env.SUPERELF_MCP_SHELL);
  if (!issuer || !shell || issuer===shell) return null;
  return {issuer,shell,resource:issuer+'/mcp'};
}
function metadata({issuer,resource},path) {
  if (path==='/.well-known/oauth-protected-resource/mcp' || path==='/.well-known/oauth-protected-resource')
    return {resource,authorization_servers:[issuer],bearer_methods_supported:['header'],scopes_supported:scopes};
  if (path==='/.well-known/oauth-authorization-server') return {
    issuer,authorization_endpoint:issuer+'/oauth/authorize',token_endpoint:issuer+'/oauth/token',
    registration_endpoint:issuer+'/oauth/register',revocation_endpoint:issuer+'/oauth/revoke',
    authorization_response_iss_parameter_supported:true,token_endpoint_auth_methods_supported:['none'],
    revocation_endpoint_auth_methods_supported:['none'],response_types_supported:['code'],
    grant_types_supported:grantTypes,code_challenge_methods_supported:['S256'],scopes_supported:scopes,
  };
}

// RFC 7591 §3.2.1 allows several instances of the same registered public client
// to share a client ID. No dynamic names, credentials or callbacks are persisted.
function register(body,reply) {
  const {redirect_uris:uris,grant_types:types=grantTypes,response_types:responses=['code']}=body||{};
  if (!Array.isArray(uris) || uris.length!==1) return reply(400,{error:'invalid_redirect_uri'});
  const pair=[...clients].find(([,c])=>uris[0]===c.redirect);
  if (!pair) return reply(400,{error:'invalid_redirect_uri'});
  if ((body.token_endpoint_auth_method??'none')!=='none' || !Array.isArray(types) ||
      !types.includes('authorization_code') || types.some(t=>!grantTypes.includes(t)) ||
      !Array.isArray(responses) || responses.length!==1 || responses[0]!=='code')
    return reply(400,{error:'invalid_client_metadata'});
  return reply(201,{client_id:pair[0],client_name:pair[1].name,redirect_uris:uris,
    grant_types:types,response_types:responses,token_endpoint_auth_method:'none',scope:scopes.join(' ')});
}

function valid(flow,cfg) {
  return !!cfg && flow.issuer===cfg.issuer && flow.shell===cfg.shell && flow.expiresAt>Date.now();
}
// A session that ended for good (expired, or its account was deactivated, replaced or changed) must lose its saved
// file too. Dropping it from memory alone let the grant come back at the next restart once the account was active
// again (nightly review 2026-12-31). A configuration change is different: the file stays and oauthRestore rejects it.
function forget(grant) {
  try { grant.persist?.(null); stale.delete(grant); }
  // The removal failed (for example an unusable path). Access is already cut because the session left memory;
  // the grant stays in `stale` so the next cleanup removes the file. Throwing here would fail every request.
  catch { stale.add(grant); }
}
function ended(grant,s) {
  return !(s.expiresAt>Date.now()) || !(grant.expiresAt>Date.now()) || grant.current?.()===false;
}
// The saved file goes only when nothing may restore it: the session or grant expired, or the account is gone.
// A grant object that merely went out of date (its account record was replaced by an equal one) keeps the file,
// because the grant restored for the new record lives in that same file.
function drop(grant,s) {
  sessions.delete(grant);
  if (!s.access) return;
  const expired=!(s.expiresAt>Date.now()) || !(grant.expiresAt>Date.now());
  if (expired || (grant.current?.()===false && (grant.gone?.() ?? true))) forget(grant);
}
// TODO(R3 seam): lib/app-share-mail.mjs seals its email prefill the same way (AES-GCM, iv + tag + body) under a
// config secret. One shared seal/open helper is a refactor of its own.
function seal(flow) {
  const iv=randomBytes(12), cipher=createCipheriv('aes-256-gcm',sealKey,iv);
  const body=Buffer.concat([cipher.update(JSON.stringify(flow)),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),body]).toString('base64url');
}
// Returns the request inside a current, unused link, with the id that marks it used. Else null.
function unseal(nonce) {
  if (typeof nonce!=='string' || nonce.length>LINK_MAX || !/^[A-Za-z0-9_-]+$/.test(nonce)) return null;
  const raw=Buffer.from(nonce,'base64url');
  if (raw.length<29) return null;
  // The id comes from the decoded bytes, so two spellings of one link cannot be used twice.
  const link=raw.subarray(0,12).toString('hex');
  try {
    const open=createDecipheriv('aes-256-gcm',sealKey,raw.subarray(0,12),{authTagLength:16});
    open.setAuthTag(raw.subarray(12,28));
    const flow=JSON.parse(Buffer.concat([open.update(raw.subarray(28)),open.final()]).toString());
    return valid(flow,config()) && !used.has(link) ? {...flow,link} : null;
  } catch { return null; } // a forged, damaged or earlier-process link is not a link: the caller answers "expired"
}
function cleanup(cfg) {
  for (const [link,until] of used) if (!(until>Date.now())) used.delete(link);
  for (const grant of stale) forget(grant);
  for (const [grant,s] of sessions) if (!valid(s,cfg) || ended(grant,s)) drop(grant,s);
}
function begin(cfg,params,reply) {
  const {client_id:id,redirect_uri:redirect,code_challenge:challenge,state,scope='mcp'}=params;
  const client=clients.get(id);
  if (!client || client.redirect!==redirect || params.response_type!=='code' ||
      !state || state.length>2048 || params.code_challenge_method!=='S256' ||
      !/^[A-Za-z0-9_-]{43}$/.test(challenge||'')) return reply(400,{error:'invalid_request'});
  if (params.resource!==cfg.resource && !(client.implicitResource && params.resource===undefined)) return reply(400,{error:'invalid_target'});
  const requested=scope.split(' ');
  if (!requested.includes('mcp') || requested.some(s=>!scopes.includes(s))) return reply(400,{error:'invalid_scope'});
  const nonce=seal({...cfg,id,state,scope,challenge,expiresAt:Date.now()+300000});
  if (nonce.length>LINK_MAX) return reply(400,{error:'invalid_request'}); // never hand out a link unseal would refuse
  return reply(302,null,{location:cfg.shell+'/?assistant='+nonce});
}

export function renewable(nonce) {
  return unseal(nonce)?.scope.split(' ').includes('offline_access')===true;
}
export function oauthPreview(nonce) {
  const flow=unseal(nonce);
  return flow ? {ok:true,assistant:clients.get(flow.id).name} : expired;
}
function finish(nonce,grant) {
  cleanup(config());
  const flow=unseal(nonce);
  if (!flow || used.size>=USED_MAX) return expired;
  const {issuer,shell,id,state,scope,challenge,link}=flow;
  used.set(link,flow.expiresAt);
  const callback=new URL(clients.get(id).redirect);
  const params=callback.searchParams;
  params.set('iss',issuer);
  params.set('state',state);
  if (grant) {
    if (!(grant.expiresAt>Date.now()) || grant.assistant!==clients.get(id).name || sessions.has(grant)) return expired;
    const code=random();
    sessions.set(grant,{issuer,shell,id,scope,challenge,code:digest(code),expiresAt:Date.now()+60000});
    params.set('code',code);
  } else params.set('error','access_denied');
  return {ok:true,redirect:callback.href};
}
export const oauthApprove = (nonce,grant) => grant ? finish(nonce,grant) : expired;
export const oauthDeny = nonce => finish(nonce,null);
// Checks this one grant only. A full cleanup here made resolving one bearer token cost (grants x sessions), because
// the MCP gateway asks this once per grant (nightly review 2026-12-31). The gateway's cleanup still sweeps the rest.
export function oauthActive(grant) {
  const s=sessions.get(grant);
  if (!s) return false;
  if (valid(s,config()) && !ended(grant,s)) return true;
  drop(grant,s);
  return false;
}
export function oauthRestore(grant,s) {
  const hash=v=>typeof v==='string' && /^[a-zA-Z0-9_-]{43}$/.test(v);
  if (!s || !valid(s,config()) || !clients.has(s.id) || clients.get(s.id).name!==grant.assistant ||
      typeof s.scope!=='string' || !s.scope.split(' ').includes('mcp') || s.scope.split(' ').some(x=>!scopes.includes(x)) ||
      !Number.isSafeInteger(s.accessUntil) || !Number.isSafeInteger(s.expiresAt) ||
      ![s.access,s.code,s.challenge].every(hash) ||
      (s.scope.split(' ').includes('offline_access') ? !hash(s.refresh)||!hash(s.family) : s.refresh || s.family || s.expiresAt!==s.accessUntil)) return false;
  sessions.set(grant,s);
  return true;
}
export function oauthUpdate(grant) {
  const s=sessions.get(grant);
  if (s?.access) grant.persist?.(s);
}
// Access ends first. A removal that fails must not leave the session usable; forget() retries the file.
export function oauthRevoke(grant) {
  const saved=sessions.get(grant)?.access;
  sessions.delete(grant);
  if (saved) forget(grant);
}
export function oauthGrant(token) {
  if (typeof token!=='string' || !/^elf_oauth_[a-zA-Z0-9_-]{43}$/.test(token)) return null;
  cleanup(config());
  const hash=digest(token);
  for (const [grant,s] of sessions) if (tokenOk(hash,s.access) && s.accessUntil>Date.now()) return grant;
  return null;
}

function issue(grant,previous,reply,family=random()) {
  const s={...previous};
  const expires_in=Math.min(900,Math.floor((grant.expiresAt-Date.now())/1000));
  if (expires_in<=0) return reply(400,{error:'invalid_grant'});
  const access_token='elf_oauth_'+random();
  s.access=digest(access_token);
  s.expiresAt=s.accessUntil=Date.now()+1000*expires_in;
  const result={access_token,token_type:'Bearer',scope:s.scope,expires_in};
  if (s.scope.split(' ').includes('offline_access')) {
    // A secret family prefix lets us reject replay even after thousands of
    // rotations, without retaining a growing list of previous refresh tokens.
    result.refresh_token=family+'.'+random();
    s.family=digest(family);
    s.refresh=digest(result.refresh_token);
    s.expiresAt=grant.expiresAt;
  }
  // Publish only after the durable write. A failed rotation leaves the old token usable.
  grant.persist?.(s);
  stale.delete(grant); // the file is live again: a retry of an earlier failed removal must not delete it
  sessions.set(grant,s);
  return reply(200,result);
}

function exchange(cfg,p,revoke,reply) {
  const client=clients.get(p.client_id);
  if (!client || p.client_secret || p.client_assertion) return reply(400,{error:'invalid_client'});
  if (revoke) {
    if (!p.token) return reply(400,{error:'invalid_request'});
    const hash=digest(p.token);
    for (const [grant,s] of sessions)
      if (s.id===p.client_id && (tokenOk(hash,s.access)||tokenOk(hash,s.refresh))) oauthRevoke(grant);
    return reply(200,{});
  }
  if (!grantTypes.includes(p.grant_type)) return reply(400,{error:'unsupported_grant_type'});
  const refresh=p.grant_type==='refresh_token';
  if (((!refresh && !client.implicitResource) || p.resource!==undefined) && p.resource!==cfg.resource) return reply(400,{error:'invalid_target'});
  const hash=digest((refresh?p.refresh_token:p.code)||'');
  for (const [grant,s] of sessions) {
    if (s.id!==p.client_id) continue;
    if (refresh) {
      const family=/^([a-zA-Z0-9_-]{43})\.[a-zA-Z0-9_-]{43}$/.exec(p.refresh_token)?.[1];
      if (!family || !tokenOk(digest(family),s.family)) continue;
      if (!tokenOk(hash,s.refresh)) { oauthRevoke(grant); break; }
      if (p.scope!==undefined && p.scope!==s.scope) return reply(400,{error:'invalid_scope'});
      return issue(grant,s,reply,family);
    } else {
      if (!tokenOk(hash,s.code)) continue;
      if (client.redirect!==p.redirect_uri || !/^[a-zA-Z0-9._~-]{43,128}$/.test(p.code_verifier||'') ||
          !tokenOk(digest(p.code_verifier),s.challenge)) break;
      if (s.access) { oauthRevoke(grant); break; }
    }
    return issue(grant,s,reply);
  }
  return reply(400,{error:'invalid_grant'});
}

// Reject ambiguous parameters before converting to ordinary objects.
function unique(params) {
  const p=Object.fromEntries(params);
  return Object.keys(p).length===params.size ? p : null;
}
export async function handleOAuth(req,res,{send}) {
  const reply=(status,data,headers)=>send(res,status,'application/json',JSON.stringify(data),headers);
  const cfg=config();
  if (!cfg) return reply(404,{error:'not_found'});
  const url=new URL(req.url,cfg.issuer), path=url.pathname;
  if (url.origin!==cfg.issuer || req.url!==path+url.search || req.url.length>BODY_LIMITS.auth)
    return reply(400,{error:'invalid_request'});
  cleanup(cfg);
  if (req.method==='GET') {
    const meta=metadata(cfg,path);
    if (meta) return reply(200,meta);
    const params=unique(url.searchParams);
    if (path==='/oauth/authorize' && params) return begin(cfg,params,reply);
    return reply(400,{error:'invalid_request'});
  }
  if (req.method!=='POST' || url.search || req.headers.authorization ||
      !['/oauth/register','/oauth/token','/oauth/revoke'].includes(path)) return reply(400,{error:'invalid_request'});
  const json=path==='/oauth/register';
  const type=json?'application/json':'application/x-www-form-urlencoded';
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase()!==type) return reply(415,{error:'invalid_request'});
  let body;
  try {
    body=await readBody(req,BODY_LIMITS.auth,undefined,json?JSON.parse:buf=>unique(new URLSearchParams(buf.toString())));
  } catch (e) { return reply(bodyErrorResponse(e).status,{error:'invalid_request'}); }
  if (!body) return reply(400,{error:'invalid_request'});
  cleanup(cfg);
  return json ? register(body,reply) : exchange(cfg,body,path==='/oauth/revoke',reply);
}
