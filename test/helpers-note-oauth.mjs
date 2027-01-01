import assert from 'node:assert/strict';
import { createHash,randomBytes } from 'node:crypto';
import { api } from './helpers-web.mjs';

export const issuer='https://gateway.example', resource=issuer+'/mcp';
const redirect={muse:'https://agent.meta.ai/api/hatch/oauth/callback',claude:'https://claude.ai/api/mcp/auth_callback',chatgpt:'https://chatgpt.com/connector_platform_oauth_redirect'};

export function noteClients(port,manage){
  const base='http://127.0.0.1:'+port;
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
  return {exchange,connect,rpc};
}
