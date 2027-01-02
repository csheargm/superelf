// The caller checks the live OAuth permission. Create a new PANote entry only,
// never edit an existing page, share an excerpt, or take a path from the caller.
import { journalMedia, withMedia, mediaFields } from './assistant-media.mjs';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { APP_DATA_MAX_BYTES, appDataFile, saveAppData } from './appdata.mjs';
import { canShare } from './assistant-sources.mjs';
import { sha256 } from './builtin-app-update.mjs';
import { readNoteJson } from './page-store.mjs';
import { readJsonForUpdate } from './readjson.mjs';
import { localDateStr } from './schedule.mjs';

import { plainBody, plainHtml } from './assistant-append.mjs';
export { JOURNAL_TEXT_MAX } from './assistant-append.mjs';
const freshId=()=>randomBytes(12).toString('hex');
const unavailable={ok:false,error:'Could not save. Open Journal in Super Elf and check the entry list.'};
const invalid={ok:false,error:'Use plain text and an optional YYYY-MM-DD date.'};

export function saveJournal(user,args,{includeId=false}={}) {
  if (!canShare(user)) return unavailable;
  if (!args || Object.keys(args).some(k=>k!=='text' && k!=='date'&&!Object.hasOwn(mediaFields,k))) return invalid;
  const {text,date}=args;
  let body;
  try { body=plainBody(text); } catch { return invalid; }
  let media;
  try { media=journalMedia(args); } catch { return {ok:false,error:'Use a JPEG or PNG up to 4 MiB and up to three HTTPS links.'}; }
  const now=Date.now(), today=localDateStr(new Date(now));
  if (date!==undefined && (typeof date!=='string' || !/^(19\d\d|[2-9]\d{3})-\d\d-\d\d$/.test(date)
      || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date)) return invalid;
  // Noon on this node's own clock, the clock that also decides "today" above. Noon UTC fell on the next calendar
  // day east of UTC+11 (New Zealand), so the entry showed under the wrong date (nightly review 2026-12-31).
  // Known limit: a browser more than 11 hours away from the node's time zone still sees a neighbouring day.
  const [year,month,day]=(date??'').split('-').map(Number);
  const created=date ? new Date(year,month-1,day,12).getTime() : now;
  if (date && localDateStr(new Date(created))!==date) return invalid; // a day this node's zone skipped (Samoa, 2011-12-30)
  const pageHtml=plainHtml(body);
  const file=name=>appDataFile(user.workspace,'data/notes/'+name+'.json');
  try {
    const index=file('journal');
    if (!index) return unavailable;
    let list=readJsonForUpdate(index,null,{expect:x=>Array.isArray(x?.entries)});
    if (!list) {
      // Journal must migrate pre-index handwriting before we create its first list.
      const legacy=file('notebook');
      if (!legacy || fs.existsSync(legacy)) return unavailable;
      list={v:1,entries:[]};
    }
    // A retry after a lost response must not create a second entry. Keep the
    // receipt on the row so deleting the note also removes its receipt.
    const assistantKey=sha256(JSON.stringify([date??today,body,...(media?[media.key]:[])]));
    const result=id=>({ok:true,date:date??today,...(includeId?{id}:{})});
    const retry=list.entries.find(e=>e.assistantKey===assistantKey && now-e.assistantAt<5*60_000);
    if (retry) {
      const prior=/^[a-f0-9]{24}$/.test(retry.id) && file('entry-'+retry.id);
      return prior && readNoteJson(prior)?.pages?.length ? result(retry.id) : unavailable;
    }
    const id=freshId(), entry=file('entry-'+id);
    if (!entry || fs.existsSync(entry)) return unavailable;
    list.entries.unshift({id,title:'',derived:body.split('\n')[0].slice(0,40),created,updated:now,
      preview:body.replace(/\s+/g,' ').slice(0,2000),assistantKey,assistantAt:now});
    const snapshot=JSON.stringify(list);
    if (Buffer.byteLength(snapshot)>APP_DATA_MAX_BYTES) return unavailable;
    const page={id:freshId(),created,updated:now,strokes:[],images:[],pageHtml};
    // Keep the MCP text lossless for readers. Journal measures and styles the original on open.
    return withMedia(user,page,media,pages=>{
      saveAppData(entry,{v:2,id,created,updated:now,journalDesign:1,...(date?{journalDate:date}:{}),pages});
      try { saveAppData(index,snapshot); }
      catch(e){ fs.unlinkSync(entry); throw e; }
      return result(id);
    });
  } catch { return unavailable; }
}

// A Journal tab may have opened before the assistant appended a row. An
// omitted row is not a deletion. Only deleteById sends the explicit intent.
export function journalSnapshot(file,data) {
  const current=readJsonForUpdate(file,{entries:[]},{expect:x=>Array.isArray(x?.entries)});
  const saved=new Map(current.entries.filter(e=>e?.assistantKey).map(e=>[e.id,e]));
  let draft;
  try { draft=typeof data==='string'?JSON.parse(data):data; }
  catch { return data; } // saveAppData rejects malformed JSON
  if (!Array.isArray(draft?.entries)) {
    if (!saved.size) return data;
    throw Object.assign(new Error('Invalid Journal list'),{code:'bad_data'});
  }
  const ids=new Set(draft.entries.map(e=>e?.id));
  const missing=[...saved.values()].filter(e=>!ids.has(e.id) && e.id!==draft.removeAssistant);
  // A second tab must not re-list an assistant entry deleted elsewhere.
  const kept=draft.entries.filter(e=>!e?.assistantKey || saved.has(e.id));
  if (!missing.length && kept.length===draft.entries.length && !Object.hasOwn(draft,'removeAssistant')) return data;
  const {removeAssistant,...list}=draft;
  return {...list,entries:[...missing,...kept]};
}
