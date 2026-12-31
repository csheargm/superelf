// The tunnel targets this separate listener. It has no route to login, shell,
// files, app tools or admin APIs, even with a valid Super Elf session.
import { createServer } from 'node:http';
import { prepareAssistants } from './assistant-grants.mjs';
import { handleMcp } from './personal-mcp.mjs';
import { handleOAuth } from './assistant-oauth.mjs';
import { bodyErrorResponse } from './webutil.mjs';

export async function assistantRequest(req,res,deps) {
  const {send}=deps;
  res.setHeader('referrer-policy','no-referrer');
  res.setHeader('cache-control','no-store');
  res.setHeader('x-content-type-options','nosniff');
  const path=req.url.split('?')[0];
  try {
    prepareAssistants(deps.cfg);
    if (path==='/mcp') return await handleMcp(req,res,deps);
    if (path.startsWith('/oauth/')||path.startsWith('/.well-known/oauth-'))
      return await handleOAuth(req,res,deps);
    return send(res,404,'text/plain','Not found');
  } catch (error) {
    if (res.headersSent) return res.end();
    const failure=bodyErrorResponse(error);
    return send(res,failure?.status||400,'application/json','{"error":"invalid_request"}');
  }
}

export function gateway(deps) {
  const server=createServer({requestTimeout:15000,headersTimeout:10000},
    (req,res)=>assistantRequest(req,res,deps));
  server.maxConnections=64;
  return server;
}
