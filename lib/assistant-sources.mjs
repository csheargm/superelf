// Server-side previews and proposals. No external client chooses a workspace,
// app path, or what gets saved to records.
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { readJsonForUpdate } from './readjson.mjs';
import { writeJsonFile } from './atomicwrite.mjs';
import { noLinkOnTheWay } from './appdata.mjs';
import { sha256 } from './builtin-app-update.mjs';
import { previewSource } from './elf-memory.mjs';
import { personalRecords, visitSummary, recordExcerpts } from './personal-records.mjs';

export const canShare=user=>user?.status==='active' && !user.demo && ['member','owner'].includes(user.role);
const fail=error=>({ok:false,error});
const denied=fail('仅限私人账户 · Private accounts only');
const unavailable=fail('无法读取来源 · Source unavailable');
const apps=new Set(['notes','bible','smart-notebook','tasks']);

export function sources(user,{source,query=''}={}) {
  if (!canShare(user)) return denied;
  if (typeof query!=='string' || query.length>160) return unavailable;
  const ws=user.workspace;
  if (source==='records') {
    const key=query.trim().toLowerCase();
    const matches=recordExcerpts(ws).filter(r=>(r.title+' '+r.text).toLowerCase().includes(key));
    return {ok:true,items:matches.slice(0,20)};
  }
  if (source==='visit') {
    const summary=visitSummary(ws);
    if (!summary) return {ok:true,items:[]};
    const {id,title,text,revision}=summary;
    return {ok:true,items:[{source,query:'',id,title,text,revision}]};
  }
  if (!apps.has(source)) return unavailable;
  const {failed,hits}=previewSource(ws,source,query);
  if (failed.length) return unavailable;
  const items=hits.map(h=>({
    source,query,id:sha256(JSON.stringify([ws,h.id])),
    title:h.title+(h.ocrText?' (OCR)':''),text:h.excerpt,
  }));
  return {ok:true,items};
}

// Check exactly what was reviewed. Group by query to scan once for multiple
// selections from one preview, even when an assistant opens them together.
// Store only the lookup and a fingerprint of the exact reviewed content.
export function selection({source,query,id,title,text,revision}) {
  return {source,query,id,fingerprint:sha256(JSON.stringify([title,text,revision]))};
}
export function currentItems(user,items) {
  return !!resolveItems(user,items);
}
export function resolveItems(user,items,stored=false) {
  if (!canShare(user) || !Array.isArray(items) || !items.length || items.length>8) return false;
  const previews=new Map(), result=[];
  for (const item of items) {
    if (!item || typeof item.source!=='string' || typeof item.query!=='string') return false;
    const key=JSON.stringify([item.source,item.query]);
    // A selected record can move off the first page as new records arrive.
    if (!previews.has(key)) previews.set(key,item.source==='records' && item.query===''
      ? recordExcerpts(user.workspace) : sources(user,item).items);
    const match=previews.get(key)?.find(x=>x.id===item.id);
    if (!match || (stored ? selection(match).fingerprint!==item.fingerprint :
        match.title!==item.title || match.text!==item.text || match.revision!==item.revision)) return false;
    result.push(match);
  }
  return result;
}

const maxPending=20;
const validText=s=>typeof s==='string' && s.trim() && s.length<=2000;
const validAssistant=s=>typeof s==='string' && s.trim() && s.length<=80 && !/[\p{Cc}\u2028\u2029]/u.test(s);
function validQueue(items) {
  return Array.isArray(items) && items.length<=maxPending &&
    items.every(x=>typeof x?.id==='string' && validAssistant(x.assistant) && validText(x.text)) &&
    new Set(items.map(x=>x.id)).size===items.length;
}

export function inbox(user,body={}) {
  if (!canShare(user)) return denied;
  const ws=user.workspace, file=path.join(ws,'elf-records.json.inbox');
  if (!noLinkOnTheWay(ws,file)) return unavailable;
  const items=readJsonForUpdate(file,[],{expect:validQueue});
  if (body.op==='inbox') return {ok:true,items};
  if (body.op==='propose') {
    if (!validAssistant(body.assistant) || !validText(body.text))
      return fail('请检查建议 · Send 1–2000 characters.');
    const text=body.text.trim(), assistant=body.assistant.trim();
    const existing=items.find(x=>x.assistant===assistant && x.text===text);
    if (existing) return {ok:true,id:existing.id};
    if (items.length>=maxPending) return fail('请先处理待审建议 · Review pending suggestions first.');
    const id=randomUUID();
    writeJsonFile(file,[{id,assistant,text},...items]);
    return {ok:true,id};
  }
  const item=items.find(x=>x.id===body.id);
  if (!item || !['approve','reject'].includes(body.op))
    return fail('请重新打开待审列表 · Reopen pending suggestions.');
  if (body.op==='approve') {
    // Save the reviewed text, never a replacement in the approval request.
    // Write records first so a failed save leaves the proposal available.
    const {version}=personalRecords(ws,{op:'list'});
    const record={type:'note',source:'AI · '+item.assistant,text:item.text,date:body.today??new Date().toISOString().slice(0,10)};
    const saved=personalRecords(ws,{op:'save',version,record},body.share===true);
    if (!saved.ok) return saved;
  }
  writeJsonFile(file,items.filter(x=>x.id!==body.id));
  return {ok:true};
}
