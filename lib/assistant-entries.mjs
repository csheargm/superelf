// Private Journal actions. MCP checks the caller's live grants. The shelf is
// authoritative, even when an old entry file still exists after a deletion.
import { journalMedia, withMedia } from './assistant-media.mjs';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { appDataFile } from './appdata.mjs';
import { appendPage, saveNotebook } from './assistant-append.mjs';
import { canShare } from './assistant-sources.mjs';
import { sha256 } from './builtin-app-update.mjs';
import { htmlToText, inkHash, isNotebook, legacyNotebook, pageHtmlOf } from './note-index.mjs';
import { ensureIndexed } from './note-search.mjs';
import { readNoteJson } from './page-store.mjs';
import { readJsonForUpdate } from './readjson.mjs';
import { localDateStr } from './schedule.mjs';

const unavailable=()=>{ throw Error('Journal entry unavailable'); };
const validId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(id);
const fileFor=(user,id)=>appDataFile(user.workspace,'data/notes/entry-'+id+'.json')||unavailable();
const revision=file=>sha256(fs.readFileSync(file));
function shelf(user){
  if(!canShare(user)) unavailable();
  const file=appDataFile(user.workspace,'data/notes/journal.json')||unavailable();
  return readJsonForUpdate(file,{entries:[]},{expect:x=>Array.isArray(x?.entries)}).entries;
}
function calendar(index){
  if(!index?.journalZone) return localDateStr;
  const formatter=new Intl.DateTimeFormat('en-CA',{timeZone:index.journalZone});
  return day=>formatter.format(day);
}
function info(row,format){
  const title=[row.title,row.derived].find(s=>typeof s==='string'&&s.trim())||'Journal';
  return {id:row.id,title:title.slice(0,120),date:row.created?format(new Date(row.created)):null};
}

export function journalPaths(user){
  return new Set(shelf(user).filter(r=>validId(r?.id)).map(r=>'entry-'+r.id+'.json'));
}

// Only completed ink for this page version. Photos and chat stay private.
function transcript(record){
  return record?.need.ink && record.done.ink===record.need.ink ? record.src.ink : '';
}

export function searchJournal(user,{query='',date}={},includeInk=false){
  if(typeof query!=='string'||query.length>160||date!==undefined&&
      (typeof date!=='string'||!/^\d{4}-\d\d-\d\d$/.test(date))) unavailable();
  const rows=shelf(user).filter(row=>validId(row?.id)).sort((a,b)=>b.created-a.created);
  if(!rows.length) return [];
  const key=query.trim().toLowerCase(), found=new Map();
  const {index}=ensureIndexed(user.workspace,'notes');
  const format=calendar(includeInk && index);
  for(const r of index.records){
    if(r.scope||found.has(r.path)) continue;
    const text=[r.src.typed,includeInk&&transcript(r)].filter(Boolean).join('\n'), at=text.toLowerCase().indexOf(key);
    if(at>=0&&text) found.set(r.path,text.slice(Math.max(0,at-60),at+180));
  }
  const results=[];
  for(const row of rows){
    const item=info(row,format);
    if(date&&item.date!==date) continue;
    const excerpt=found.get('entry-'+row.id+'.json')||'';
    if(key&&!excerpt&&!item.title.toLowerCase().includes(key)) continue;
    const file=fileFor(user,row.id);
    if(!fs.existsSync(file)) continue;
    results.push({...item,excerpt,revision:revision(file)});
    if(results.length===20) break;
  }
  return results;
}

function entry(user,id){
  if(!validId(id)) unavailable();
  const row=shelf(user).find(r=>r?.id===id)||unavailable();
  const file=fileFor(user,id), raw=readNoteJson(file);
  if(raw?.deleted) unavailable();
  const nb=isNotebook(raw)?raw:legacyNotebook(raw)||unavailable();
  return {row,file,nb};
}

export function readJournal(user,{id},includeInk=false){
  const {row,file,nb}=entry(user,id);
  const ink=new Map();
  const index=includeInk?ensureIndexed(user.workspace,'notes').index:null;
  if(index){
    for(const r of index.records){
      if(!r.scope && r.path==='entry-'+id+'.json' && transcript(r) &&
          nb.pages[r.page] && inkHash(nb.pages[r.page])===r.need.ink) ink.set(r.page,transcript(r));
    }
  }
  const text=nb.pages.map((p,i)=>htmlToText(pageHtmlOf(p))+
    (ink.has(i)?'\n[Handwriting OCR · page '+(i+1)+']\n'+ink.get(i):'')).join('\n').trim();
  return {...info(row,calendar(index)),revision:revision(file),text};
}

export function appendJournal(user,{id,text,revision:expected,requestId,photoBase64,links,photoCaption},{bible}={}){
  if(bible!==undefined&&(typeof bible!=='string'||!/^b\d{1,2}c\d{1,3}:(?:general|v\d{1,3}(?:\.\d{1,3})*)$/.test(bible))) unavailable();
  const {row,file,nb}=entry(user,id);
  const media=journalMedia({photoBase64,links,photoCaption,text});
  const page=appendPage(nb,{text,requestId,mediaKey:media?.key});
  if(page){
    if(expected!==undefined&&expected!==revision(file)) throw Error('Journal entry changed. Read again.');
    if(bible) page.bibleLink=bible;
    // An unvisited, imported first sheet may itself need splitting. Mark
    // only the original sheet, never move ink or reflow an edited notebook.
    if(row.assistantKey&&!nb.template&&nb.pages.length===1) nb.pages[0].assistantImport=true;
    for(const p of nb.pages) if(!p.id) p.id=randomBytes(12).toString('hex');
    withMedia(user,page,media,pages=>{
      nb.pages.push(...pages);
      nb.updated=page.updated;
      nb.assistantVersion=page.id;
      saveNotebook(file,nb);
    });
  }
  return expected===undefined?{id}:{id,revision:revision(file)};
}
