import { DAY_MS } from './schedule.mjs';
import { randomBytes, randomUUID } from 'node:crypto';
import { sha256 } from './builtin-app-update.mjs';
import { visitSummary, recordExcerpts } from './personal-records.mjs';
import { canShare, sources, currentItems, inbox } from './assistant-sources.mjs';
import { oauthPreview, oauthApprove, oauthDeny, oauthActive, oauthRevoke } from './assistant-oauth.mjs';

// The user object is the live account identity. A restart clears every grant.
const accounts=new WeakMap();
const off={ok:true,active:false};
const invalid={ok:false,error:'Review the current selection before sharing.'};
const describe=({id,assistant,expiresAt,write,capture,sharedNotes,refs,journal})=>
  ({id,assistant,expiresAt,write,capture,sharedNotes,journal,read:refs.length>0});
const endpoint=()=>process.env.SUPERELF_MCP_ISSUER?.replace(/\/$/,'')+'/mcp';
function revoke(user,g) {
  accounts.get(user)?.delete(g.id);
  if (g.oauth) oauthRevoke(g.oauth);
}
function active(user,g) {
  if (accounts.get(user)?.get(g.id)!==g) return false;
  if (user.status==='active' && !user.demo && user.passHash===g.pin && user.workspace===g.workspace &&
      Date.now()<g.expiresAt && (!g.oauth||oauthActive(g.oauth))) return true;
  revoke(user,g);
  return false;
}

// Only ordered whole lines of the current preview can be shared. Retain line
// numbers alone, so even an expired grant holds no user text.
function selectedLines(text, selected) {
  if (typeof selected !== 'string' || !selected.trim() || selected.length > text.length) return null;
  const lines = text.split('\n'), result = [];
  for (const line of selected.split('\n')) {
    const i = lines.indexOf(line,(result.at(-1) ?? -1)+1);
    if (i < 0) return null;
    result.push(i);
  }
  return result;
}

// Revalidate against the private originals after the request body has arrived.
export function readGrant(user,g) {
  if (!active(user,g)) return null;
  if (g.lines) {
    const summary=visitSummary(user.workspace);
    if (summary && summary.revision===g.revision && sha256(summary.text)===g.hash) {
      const lines=summary.text.split('\n');
      return [{id:g.refs[0],title:'Visit summary',text:g.lines.map(i=>lines[i]).join('\n')}];
    }
  } else if (canShare(user) && (!g.items.length || currentItems(user,g.items))) {
    const result=g.items.map(({title,text},i)=>({id:g.refs[i],title,text}));
    if (g.sharedNotes) {
      for (const note of recordExcerpts(user.workspace,true)) {
        if (g.items.some(i=>i.source==='records' && i.id===note.id)) continue;
        const id=sha256(JSON.stringify([g.id,note.id,note.revision]));
        result.push({id,title:note.title,text:note.text});
      }
    }
    return result;
  }
  revoke(user,g);
  return null;
}

export function grantsFor(user) {
  return [...(accounts.get(user)?.values()??[])].filter(g=>active(user,g));
}

export function assistantAccess(user,body) {
  if (!user || user.status!=='active'||user.demo) return invalid;
  const op=body?.op;
  if (op==='preview') return oauthPreview(body.nonce);
  if (op==='deny') return oauthDeny(body.nonce);
  if (op==='sources') return sources(user,body);
  if (['inbox','approve','reject'].includes(op)) return inbox(user,body);
  const grants=grantsFor(user);
  const url=process.env.SUPERELF_MCP_ISSUER?endpoint():undefined;
  // Older visit-summary clients manage just their one line-based connection.
  const legacy=grants.find(g=>g.lines);
  if (op==='disconnect') {
    const target=body.id===undefined?legacy:grants.find(g=>g.id===body.id);
    if (target) revoke(user,target);
    return off;
  }
  if (op==='status') return legacy && readGrant(user,legacy)?{ok:true,active:true,...describe(legacy)}:off;
  if (op==='connections') return {ok:true,url,connections:grants.filter(g=>readGrant(user,g)).map(describe)};
  if (op==='journal') {
    const g=grants.find(g=>g.id===body.id);
    if (!g?.oauth || typeof body.journal!=='boolean' || !readGrant(user,g)) return invalid;
    g.journal=body.journal;
    return {ok:true};
  }
  if (op!=='connect') return invalid;
  const oauth=!!body.nonce;
  // A manually named key is not a verified OAuth client.
  if (!oauth && body.journal===true) return invalid;
  const assistant=oauth?oauthPreview(body.nonce)?.assistant:(typeof body.assistant==='string'?body.assistant.trim():'');
  if (!assistant || assistant.length>80 || /[\p{Cc}\u2028\u2029]/u.test(assistant)) return invalid;
  const g={id:randomUUID(),assistant,expiresAt:Date.now()+(oauth?30:1)*DAY_MS,
    journal:oauth?body.journal===true:undefined,workspace:user.workspace,pin:user.passHash,write:body.write===true,
    capture:body.write===true && body.capture===true,sharedNotes:body.sharedNotes===true};
  if (body.items!==undefined) {
    if (!canShare(user)) return invalid;
    if (!Array.isArray(body.items) || (body.items.length ? !currentItems(user,body.items) : !g.write && !g.sharedNotes && !g.journal)) return invalid;
    g.items=body.items;
    g.refs=g.items.map(()=>randomUUID());
  } else {
    const summary=visitSummary(user.workspace);
    const lines=summary && selectedLines(summary.text,body.summary);
    if (!lines || body.revision!==summary.revision || g.write || g.sharedNotes || oauth) return invalid;
    Object.assign(g,{lines,revision:summary.revision,hash:sha256(summary.text),refs:[randomUUID()]});
    if (legacy) revoke(user,legacy);
  }
  if (!accounts.has(user)) accounts.set(user,new Map());
  const account=accounts.get(user);
  if (account.size>=10) return {ok:false,error:'Disconnect an assistant first.'};
  let result;
  if (oauth) {
    // The OAuth session table must never keep a replaced account's excerpts alive.
    g.oauth={assistant,expiresAt:g.expiresAt};
    result=oauthApprove(body.nonce,g.oauth);
    if (!result.ok) return result;
  } else {
    const token='elf_mcp_'+randomBytes(32).toString('base64url');
    g.digest=sha256(token);
    result={ok:true,active:true,...describe(g),url,token};
  }
  account.set(g.id,g);
  return result;
}
