// Typed Bible notes only. Resolve references against the same bundled corpus as the reader.
// The authenticated caller supplies the workspace. No model-provided path or HTML is used.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { BIBLE_DATA_DIR, BOOK_IDS, TRANSLATIONS, getChapter } from './bible.mjs';
import { appDataFile } from './appdata.mjs';
import { appendPage, saveNotebook } from './assistant-append.mjs';
import { canShare } from './assistant-sources.mjs';
import { sha256 } from './builtin-app-update.mjs';
import { htmlToText, pageHtmlOf } from './note-index.mjs';
import { assembleValue } from './page-store.mjs';
import { readJsonForUpdate } from './readjson.mjs';

const corpus=path.join(path.dirname(fileURLToPath(import.meta.url)),'..',BIBLE_DATA_DIR);
const bad=()=>{ throw Error('Invalid Bible reference or note'); };
const record=x=>x&&typeof x==='object'&&!Array.isArray(x);
const normalize=s=>s.toLowerCase().replace(/\s+/g,'');
// Journal backlinks kept per passage. Chosen, not measured: the reader lists them all in one short row.
const LINK_MAX=10;
export const LINKS_FULL='bible_links_full';
let books;
function catalog(){
  // On the first Bible request only, derive both names from the corpus, not another list of books.
  return books??=BOOK_IDS.map(code=>{
    const name=lang=>JSON.parse(fs.readFileSync(path.join(corpus,TRANSLATIONS[lang],code,'1.json'),'utf8')).verses[0].book_name;
    const english=name('en');
    return {english,aliases:[english,name('zh'),code].map(normalize)};
  });
}
function target(bookIdx,chapter,verses){
  const scope=verses.length?'v'+verses.join('.'):'general';
  const range=verses.length>1&&verses.at(-1)-verses[0]===verses.length-1
    ? verses[0]+'-'+verses.at(-1) : verses.join(',');
  const reference=catalog()[bookIdx].english+' '+chapter+(range?':'+range:'');
  return {bookIdx,chapter,scope,reference};
}
export function parseReference(reference){
  if(typeof reference!=='string'||reference.length>720) bad();
  const m=/^(.+?)\s*([1-9]\d{0,2})(?:[:：]([\d,–-]+))?$/.exec(reference.trim());
  if(!m) bad();
  const name=normalize(m[1]), chapter=Number(m[2]);
  const bookIdx=catalog().findIndex(b=>b.aliases.includes(name==='psalm'?'psalms':name));
  if(bookIdx<0) bad();
  const valid=new Set(getChapter(corpus,bookIdx+1,chapter).verses.map(v=>v.n));
  const verses=[];
  if(m[3]) for(const part of m[3].split(',')){
    if(!/^[1-9]\d{0,2}(?:[–-][1-9]\d{0,2})?$/.test(part)) bad();
    const [start,end=start]=part.split(/[–-]/).map(Number);
    if(end<start||start<=(verses.at(-1)||0)) bad();
    for(let v=start;v<=end;v++){ if(!valid.has(v)) bad(); verses.push(v); }
  }
  return target(bookIdx,chapter,verses);
}
function fileOf(user,{bookIdx,chapter}){
  if(!canShare(user)) bad();
  return appDataFile(user.workspace,'data/bible/notes/'+(bookIdx+1)+'-'+chapter+'.json')||bad();
}
function load(file,searching){
  const data=assembleValue(file,readJsonForUpdate(file,{}));
  // A deleted chapter has no notes to find. It must not fail a search across every other chapter.
  if(searching&&record(data)&&data.deleted) return null;
  if(!record(data)||data.deleted) bad();
  for(const field of ['draws','notes','assistantLinks']){
    if(field in data&&!record(data[field])) bad();
  }
  return data;
}
// Older clients used '15' for 'v15'. Never overwrite an ambiguous migration.
function key(map,scope){
  if(/^v\d+$/.test(scope)&&Object.hasOwn(map,scope.slice(1))){
    if(Object.hasOwn(map,scope)) bad();
    return scope.slice(1);
  }
  return scope;
}
function note(data,ref){
  const {scope,reference}=ref;
  const nb=data.draws?.[key(data.draws,scope)], legacy=data.notes?.[key(data.notes,scope)]??'';
  if(typeof legacy!=='string'||(nb!==undefined&&(!record(nb)||!Array.isArray(nb.pages)))) bad();
  const lines=(nb?.pages??[]).map(p=>htmlToText(pageHtmlOf(p)).trim());
  if(legacy) lines.splice(1,0,legacy);
  const text=lines.filter(Boolean).join('\n');
  const stored=data.titles?.[scope];
  const title=typeof stored==='string'&&stored.trim()?stored.slice(0,100):text.split('\n')[0].slice(0,60)||reference;
  return {...ref,title,text,revision:sha256(JSON.stringify([reference,legacy,nb])),updated:Number(nb?.updated)||0};
}

export function readBible(user,{reference}){
  const ref=parseReference(reference);
  return note(load(fileOf(user,ref)),ref);
}

export function searchBible(user,{query='',reference}={}){
  if(!canShare(user)||typeof query!=='string'||query.length>160) bad();
  const filter=reference===undefined?null:parseReference(reference);
  const selected=filter&&filter.scope!=='general'?new Set(filter.scope.slice(1).split('.')):null;
  const dir=path.dirname(fileOf(user,{bookIdx:0,chapter:1}));
  let files;
  try{ files=fs.readdirSync(dir); } catch(e){ if(e.code==='ENOENT') return []; throw e; }
  const matches=[], term=query.trim().toLowerCase();
  for(const file of files){
    const m=/^([1-9]\d?)-([1-9]\d{0,2})\.json$/.exec(file);
    if(!m||+m[1]>BOOK_IDS.length) continue;
    const bookIdx=+m[1]-1,chapter=+m[2];
    if(filter&&(filter.bookIdx!==bookIdx||filter.chapter!==chapter)) continue;
    const data=load(fileOf(user,{bookIdx,chapter}),true);
    if(!data) continue;
    const scopes=new Set([...Object.keys(data.notes||{}),...Object.keys(data.draws||{})].map(k=>/^\d+$/.test(k)?'v'+k:k));
    for(const scope of scopes){
      if(scope!=='general'&&!/^v\d+(?:\.\d+)*$/.test(scope)) continue;
      if(selected&&!scope.slice(1).split('.').some(v=>selected.has(v))) continue;
      const ref=target(bookIdx,chapter,scope==='general'?[]:scope.slice(1).split('.').map(Number));
      const {text,...row}=note(data,ref);
      const at=text.toLowerCase().indexOf(term);
      if(!text||at<0&&!(row.title+' '+row.reference).toLowerCase().includes(term)) continue;
      const start=Math.max(0,at-60);
      matches.push({...row,excerpt:text.slice(start,start+240)});
    }
  }
  return matches.sort((a,b)=>b.updated-a.updated).slice(0,20);
}

// `reserve` names a Journal entry the caller will link after both notes are saved.
export function appendBible(user,args,{journalId,reserve}={}){
  const ref=parseReference(args.reference), {scope}=ref;
  const file=fileOf(user,ref), data=load(file), prior=note(data,ref);
  const draws=data.draws??={}, now=Date.now(), k=key(draws,scope);
  const nb=draws[k]??{v:2,id:randomUUID(),created:now,pages:[]};
  const page=appendPage(nb,args,now);
  const links=data.assistantLinks?.[scope]??[];
  if(!Array.isArray(links)) bad();
  // A full list refuses the new link before anything is saved. Dropping the oldest removed a link the user kept.
  const wanted=journalId??reserve;
  if(wanted&&!links.includes(wanted)&&links.length>=LINK_MAX)
    throw Object.assign(Error('Bible passage has '+LINK_MAX+' Journal links'),{code:LINKS_FULL});
  if(page&&args.revision!==undefined&&args.revision!==prior.revision) throw Error('Bible note changed. Reopen it before appending.');
  if(page){
    // The reader merges old notes[scope] onto the first page. Reserve that page
    // when necessary, so the old text always comes before the assistant addition.
    if(!nb.pages.length&&prior.text) nb.pages.push({id:randomUUID(),created:now,updated:now,strokes:[],images:[],pageHtml:''});
    for(const p of nb.pages) if(!p.id) p.id=randomUUID();
    nb.pages.push(page); nb.updated=now;
    if(k!==scope) delete draws[k];
    draws[scope]=nb;
  }
  const link=journalId&&!links.includes(journalId);
  if(link) (data.assistantLinks??={})[scope]=[journalId,...links];
  if(page||link){
    data.assistantVersion=randomUUID();
    saveNotebook(file,data);
  }
  if(args.revision===undefined) return ref;
  const {revision,updated}=note(load(file),ref);
  return {...ref,revision,updated};
}
