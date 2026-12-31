import { weekTotals } from './week-totals.mjs';
// The shell supplies the authenticated workspace. Neither an app nor a request
// chooses a path, another account, or a task body. Nothing is read at startup.
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { noLinkOnTheWay, saveAppData } from './appdata.mjs';
import { readJsonForUpdate } from './readjson.mjs';
import { writeJsonFile } from './atomicwrite.mjs';
import { sha256 } from './builtin-app-update.mjs';
import { prepareTaskAppend } from './connections.mjs';

const fail = error => ({ ok:false, error });
const iso = ms => new Date(ms).toISOString().slice(0,10);
const validDate = d => typeof d==='string' && /^(19\d\d|[2-9]\d{3})-\d\d-\d\d$/.test(d)
  && Number.isFinite(Date.parse(d)) && iso(Date.parse(d))===d;
const field = (s,limit) => typeof s==='string' && s.trim().length<=limit && !/[\p{Cc}\u2028\u2029]/u.test(s) ? s.trim() : '';
const maxRecords = 500;

// Whitelist the fields of each type. A report stays distinct from an interpretation.
function clean(r) {
  if (!validDate(r?.date)) return null;
  const base={ type:r.type, date:r.date, source:field(r.source,100) };
  if (!base.source) return null;
  if (r.type==='walk' || r.type==='goal') {
    const max=r.type==='walk'?1440:10080;
    return Number.isInteger(r.minutes) && r.minutes>0 && r.minutes<=max ? {...base,minutes:r.minutes} : null;
  }
  if (r.type==='report') {
    const name=field(r.name,80), unit=field(r.unit,30), range=field(r.range??'',60);
    const value=field(typeof r.value==='number'?String(r.value):r.value,18);
    if (!name || !unit || !/^-?\d+(?:\.\d+)?$/.test(value) || (r.range && !range)) return null;
    return {...base,name,value,unit,range};
  }
  if (!['note','suggestion','question'].includes(r.type)) return null;
  const text=typeof r.text==='string'?r.text.trim():'';
  return text && text.length<=(r.type==='question'?400:2000) ? {...base,text} : null;
}

function load(ws) {
  const file=path.join(ws,'elf-records.json');
  if (!noLinkOnTheWay(ws,file)) throw new Error('Unsafe records file');
  const state=readJsonForUpdate(file,{v:1,records:[],taskWeeks:[]},{expect:s=>
    s?.v===1 && Array.isArray(s.records) && s.records.length<=maxRecords &&
    s.records.every(r=>clean(r) && typeof r.id==='string' && Number.isSafeInteger(r.revision)) &&
    new Set(s.records.map(r=>r.id)).size===s.records.length &&
    Array.isArray(s.taskWeeks) && s.taskWeeks.every(validDate)});
  return {file,state};
}

function goalOf(records) {
  const current=records.find(r=>r.type==='goal');
  return current ? {date:current.date,minutes:current.minutes} : null;
}

export function walkingGoal(ws) {
  return goalOf(load(ws).state.records);
}

function activity({records,taskWeeks},today) {
  const week=weekTotals(records.filter(r=>r.type==='walk'),today,goalOf(records)?.minutes??null);
  const {start}=week;
  return {...week,taskAdded:taskWeeks.includes(start),
    suggestion:'Review my walking log for the week of '+start};
}

// Only the requested walking fields cross into Ask Elf. No notes or health records.
export function walkingWeek(ws,today=iso(Date.now())) {
  if (!validDate(today)) return null;
  return activity(load(ws).state,today);
}

// Subtract the original decimal strings without floating point rounding.
function change(a,b) {
  const places=s=>s.split('.')[1]?.length||0;
  const n=Math.max(places(a),places(b));
  const scaled=s=>BigInt(s.replace('.','')+'0'.repeat(n-places(s)));
  const delta=scaled(a)-scaled(b);
  const digits=String(delta<0n?-delta:delta).padStart(n+1,'0');
  const value=n?(digits.slice(0,-n)+'.'+digits.slice(-n)).replace(/\.?0+$/,''):digits;
  return (delta<0n?'-':delta>0n?'+':'')+value;
}

// Recompute from originals on demand. Shareable text excludes source names,
// notes and AI suggestions. The shell alone uses refs to open the records.
function summary(records) {
  const reports=new Map(), questions=[];
  for (const r of records) {
    if (r.type==='question') questions.push([r]);
    if (r.type!=='report') continue;
    if (!reports.has(r.name)) reports.set(r.name,[]);
    reports.get(r.name).push(r);
  }
  if (!reports.size && !questions.length) return null;
  const refs=[], lines=[], revisions=[];
  const groups=[...reports.values(),...questions].sort((a,b)=>b[0].date.localeCompare(a[0].date));
  for (const group of groups) {
    const pair=group.slice(0,2), [a,b]=pair;
    const block=pair.map((r,i)=>{
      const value=r.type==='question'?'Question: '+r.text.replace(/\s+/g,' '):
        r.name+': '+r.value+' '+r.unit+(r.range?' (range '+r.range+')':'');
      return '['+(refs.length+i+1)+'] '+r.date+' · '+value;
    });
    if (b) {
      if (a.date===b.date || b.date===group[2]?.date) block.push('Multiple results on one date. Check the sources.');
      else if (a.unit!==b.unit) block.push('Different units. Check the sources.');
      else block.push('Change: '+change(a.value,b.value)+' '+a.unit);
    }
    // Leave room for the omitted count. Never split a number or comparison.
    if (lines.concat(block).join('\n').length>1550) continue;
    lines.push(...block);
    for (const r of pair) { refs.push(r.id); revisions.push(r.revision); }
  }
  const omitted=groups.reduce((n,g)=>n+g.length,0)-refs.length;
  if (omitted) lines.push('Other records omitted: '+omitted);
  const text=lines.join('\n');
  return {id:'visit',title:'Visit summary',text,refs,revision:sha256(JSON.stringify([text,refs,revisions]))};
}

export function visitSummary(ws) {
  return summary(load(ws).state.records);
}

// Project only fields shown in the picker. Never export source names or file IDs.
const labels={note:'Note',suggestion:'AI suggestion',question:'Visit question',walk:'Walk',goal:'Weekly goal',report:'Lab result'};
export function recordExcerpts(ws,sharedOnly=false) {
  const {records}=load(ws).state;
  return records.filter(r=>!sharedOnly || (r.type==='note' && r.shared===true)).map(r=>{
    const data=clean(r);
    const text=data.type==='report' ? data.name+': '+data.value+' '+data.unit+(data.range?' (range '+data.range+')':'')
      : data.text??data.minutes+' min';
    return {source:'records',query:'',id:sha256(JSON.stringify([ws,r.id])),revision:r.revision,
      title:data.date+' · '+labels[data.type],text};
  });
}

function upsert(records,byContent,raw,editing,share) {
  const data=clean(raw);
  if (!data) return fail('请检查记录 · Check the record fields');
  const prior=editing?records.find(r=>r.id===raw.id):null;
  if (editing && (!prior || prior.type!==data.type)) return fail('请重新打开记录 · Reopen this record');
  const key=JSON.stringify(data), same=byContent.get(key);
  if (same) {
    if (prior && prior!==same) return fail('记录已存在 · Record already exists');
    if (share) same.shared=true;
    return {duplicate:true};
  }
  const old=prior || (data.type==='goal' && records.find(r=>r.type==='goal'));
  if (old) {
    records.splice(records.indexOf(old),1);
    byContent.delete(JSON.stringify(clean(old)));
  }
  const saved={...data,id:old?.id||randomUUID(),revision:(old?.revision||0)+1};
  // Edits discard the prior sharing decision. Imports and form fields cannot opt in.
  if (share) saved.shared=true;
  records.unshift(saved);
  byContent.set(key,saved);
  return {};
}

export function personalRecords(ws,body={},shareApprovedNote=false) {
  const {op,today=iso(Date.now()),version}=body;
  if (!validDate(today)) return fail('日期无效 · Invalid calendar date');
  const {file,state}=load(ws);
  const revision=()=>sha256(JSON.stringify([ws,state]));
  if (op!=='list' && version!==revision()) return fail('记录已更改，请重新打开 · Records changed. Reopen before saving.');
  const {records}=state;
  let duplicates=0;
  if (op==='save' || op==='import') {
    const items=op==='save'?[body.record]:body.records;
    if (!Array.isArray(items) || !items.length || items.length>50) return fail('每次最多 50 条 · Import 1 to 50 records');
    // Index only this batch. Re-serializing every long note for every imported row blocks other requests.
    const byContent=new Map(records.map(r=>[JSON.stringify(clean(r)),r]));
    for (const r of items) {
      const result=upsert(records,byContent,r,op==='save' && r?.id!=null,shareApprovedNote && r?.type==='note');
      if (result.error) return result;
      if (result.duplicate) duplicates++;
    }
    if (records.length>maxRecords) return fail('最多 500 条记录 · Limit of 500 records reached');
    records.sort((a,b)=>b.date.localeCompare(a.date));
  } else if (op==='share' || op==='unshare') {
    const note=records.find(r=>r.id===body.id && r.type==='note');
    if (!note) return fail('找不到笔记 · Note not found');
    if (op==='share') note.shared=true;
    else if (note.shared) {
      delete note.shared;
      note.revision++; // Revoke explicit selections of the same note too.
    }
  } else if (op==='delete') {
    const i=records.findIndex(r=>r.id===body.id);
    if (i<0) return fail('找不到记录 · Record not found');
    records.splice(i,1);
  } else if (op==='task') {
    const week=activity(state,today);
    if (!week.taskAdded) {
      const {file,next,undo}=prepareTaskAppend(ws,[week.suggestion]);
      if (undo.count) saveAppData(file,next);
      state.taskWeeks.push(week.start);
    }
  } else if (op!=='list') return fail('不支持的操作 · Unknown records action');
  const current=revision();
  if (op!=='list' && current!==version) writeJsonFile(file,state);
  return {ok:true,version:current,records,duplicates,week:activity(state,today),summary:summary(records)};
}
