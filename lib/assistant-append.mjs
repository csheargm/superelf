// Journal and Bible write fresh PANote pages. No supplied HTML, file paths or page IDs.
import { readJsonForUpdate } from './readjson.mjs';
import { isTombstone } from './appdata.mjs';
import { sha256 } from './builtin-app-update.mjs';
import { commitPages, psSkeletonText, psSplit } from './page-store.mjs';

export const JOURNAL_TEXT_MAX=8000;
export function plainBody(text){
  if(typeof text!=='string'||!text.trim()||text.length>JOURNAL_TEXT_MAX||
    /[\p{Cc}]/u.test(text.replace(/[\r\n\t]/g,''))) throw Error('Use plain text');
  return text.trim().replace(/\r\n?/g,'\n');
}
export const plainHtml=body=>body.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('\n','<br>');

// The receipt is part of the stable page ID, retained even after PANote splits
// or edits the original. Replaying a request must not append a second copy.
export function appendPage(nb,{text,requestId,mediaKey},now=Date.now()){
  if(typeof requestId!=='string'||!/^[A-Za-z0-9_-]{8,80}$/.test(requestId)) throw Error('Invalid request');
  const body=plainBody(text);
  const prefix='ap-'+sha256(requestId).slice(0,24)+'-';
  const id=prefix+sha256(mediaKey?JSON.stringify([body,mediaKey]):body).slice(0,24);
  const prior=nb.pages.find(p=>typeof p.id==='string'&&p.id.startsWith(prefix));
  if(prior){
    if(prior.id!==id&&!prior.id.startsWith(id+'-')) throw Error('Request already used');
    return null;
  }
  return {id,created:now,updated:now,strokes:[],images:[],pageHtml:plainHtml(body),assistantImport:true};
}

// The caller has just loaded and modified the current document synchronously.
// Use PANote's normal immutable page files and atomic skeleton commit, including
// for a Bible chapter with nested notebooks.
export function saveNotebook(file,doc){
  const split=psSplit(doc);
  if(!split.split||!split.pages.length) throw Error('Invalid notebook');
  const hashes=split.pages.map(p=>sha256(p.text));
  const pages=Object.fromEntries(split.pages.map((p,i)=>[hashes[i],p.text]));
  commitPages(file,{skel:psSkeletonText(split,hashes),pages});
}

// A stale whole-note write can erase a new page. The page merge protects
// Journal, but only merges Bible scopes already present in the sender's file.
export function checkAssistantSnapshot(file,incoming){
  const current=readJsonForUpdate(file,null);
  if(!current?.assistantVersion) return;
  const text=typeof incoming==='string'?incoming:JSON.stringify(incoming);
  if(isTombstone(text)) return;
  let version;
  try { version=JSON.parse(text)?.assistantVersion; } catch { /* rejected below */ }
  if(version!==current.assistantVersion)
    throw Object.assign(Error('Notes changed. Reopen before saving. · 笔记已更改，请重新打开'),{code:'bad_data'});
}
