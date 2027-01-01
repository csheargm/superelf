import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {rmTemp} from './helpers-tmp.mjs';
import {saveJournal} from '../lib/assistant-journal.mjs';
import {appendJournal, readJournal, searchJournal} from '../lib/assistant-entries.mjs';
import {readNoteJson, psIsSkeleton} from '../lib/page-store.mjs';

function create(t,text='Morning walk\nA note about gratitude'){
  const workspace=fs.mkdtempSync(path.join(os.tmpdir(),'entry-check-'));
  t.after(()=>rmTemp(workspace));
  const user={status:'active',role:'member',workspace};
  const date='2027-03-07';
  const {id}=saveJournal(user,{text,date},{includeId:true});
  assert.ok(id);
  const file=path.join(workspace,'data','notes','entry-'+id+'.json');
  return {user,id,date,file};
}
test('typed Journal search, append and retry preserve every original page and date',t=>{
  const {user,id,date,file}=create(t);
  const original=readNoteJson(file);
  original.template='plain';
  original.pages[0].strokes=[{p:[[1,2],[3,4]]}];
  original.pages[0].images=[{path:'uploads/example.jpg'}];
  original.pages[0].paper={template:'grid'};
  fs.writeFileSync(file,JSON.stringify(original));
  const [hit]=searchJournal(user,{date,query:'gratitude'});
  assert.equal(hit.id,id);
  assert.equal(hit.title,'Morning walk');
  assert.match(hit.excerpt,/gratitude/);
  assert.deepEqual(searchJournal(user,{query:'example.jpg'}),[]);
  assert.deepEqual(searchJournal(user,{date:'2027-03-08'}),[]);
  const args={id,revision:hit.revision,text:'Bible · Romans 7:15-16',requestId:'test_request_1'};
  const save=()=>appendJournal(user,args,{bible:'b44c7:v15.16'});
  const result=save();
  assert.notEqual(result.revision,hit.revision);
  assert.deepEqual(save(),result);
  assert.throws(()=>appendJournal(user,{...args,text:'something else'}));
  assert.throws(()=>appendJournal(user,{...args,requestId:'other_request'}));
  assert.ok(psIsSkeleton(JSON.parse(fs.readFileSync(file))));
  const saved=readNoteJson(file);
  assert.equal(saved.pages.length,2);
  assert.equal(saved.pages[1].bibleLink,'b44c7:v15.16');
  assert.deepEqual(saved.pages[0],original.pages[0]);
  assert.equal(saved.created,original.created);
  assert.equal(readJournal(user,{id}).date,date);
  assert.equal(readJournal(user,{id}).text,'Morning walk\nA note about gratitude\n'+args.text);
  assert.equal(searchJournal(user,{query:'Romans'})[0].revision,result.revision);
  assert.deepEqual(appendJournal(user,{id,text:'<b>New</b> & fresh',requestId:'blind_request'}),{id});
  assert.match(readJournal(user,{id}).text,/<b>New<\/b> & fresh$/);
});
test('Journal entry access is scoped to active account, listed IDs and typed data',t=>{
  const {id,user,file}=create(t);
  const other=create(t,'Other entry');
  const write=(u,id)=>appendJournal(u,{id,text:'new text',requestId:'append_123'});
  for(const u of [other.user,{...user,status:'disabled'},{...user,demo:true}]){
    assert.throws(()=>readJournal(u,{id}));
    assert.throws(()=>write(u,id));
  }
  assert.deepEqual(searchJournal(other.user,{query:'gratitude'}),[]);
  assert.throws(()=>write(user,'../other'));
  const row=readJournal(user,{id});
  for(const text of ['','  ','x'.repeat(8001),'bad\u0000code']){
    assert.throws(()=>appendJournal(user,{id,text,revision:row.revision,requestId:'append_123'}));
  }
  assert.deepEqual(readJournal(user,{id}),row);
  fs.writeFileSync(path.join(path.dirname(file),'journal.json'),'{"entries":[]}');
  assert.throws(()=>readJournal(user,{id}));
  assert.throws(()=>write(user,id));
  assert.deepEqual(searchJournal(user,{}),[]);
});
test('legacy Journal text is readable before its first app migration and retained after append',t=>{
  const {user,id,file}=create(t);
  fs.writeFileSync(file,JSON.stringify({text:'<p>First</p>',draw:null}));
  assert.equal(readJournal(user,{id}).text,'First');
  appendJournal(user,{id,text:'Next',requestId:'append_123'});
  assert.match(readJournal(user,{id}).text,/First\s+Next$/);
});

test('Journal handwriting is opt-in, per account, current, and never includes photo OCR',async t=>{
  const {ensureIndexed}=await import('../lib/note-search.mjs');
  const {startOcrWorker,workerIdle}=await import('../lib/note-ocr-queue.mjs');
  const {callNoteTool,noteTools}=await import('../lib/assistant-note-tools.mjs');
  const {user,id,file}=create(t), other=create(t);
  const book=readNoteJson(file);
  const save=n=>{
    book.pages[0].strokes=[{p:[[1,2],[3,n]]}];
    book.pages[0].images=[{path:'uploads/example.jpg'}];
    fs.writeFileSync(file,JSON.stringify(book));
    ensureIndexed(user.workspace,'notes');
  };
  const run=async text=>{
    const errors=[];
    startOcrWorker(user.workspace,'notes',{inkPaths:new Set([path.basename(file)]),ocr:{
      ocrInk:async()=>({ok:true,text,lines:[]}),ocrImage:async()=>{throw Error('unexpected photo')}
    },onError:e=>errors.push(e)});
    await workerIdle();
    assert.deepEqual(errors,[]);
  };
  const call=(name,args,journalInk=true)=>{
    const grant={oauth:true,journalRead:true,journalInk};
    return JSON.parse(callNoteTool(user,grant,noteTools(grant),name,args).result.content[0].text);
  };
  save(4);
  await run('Morning 晨光');
  assert.equal(call('search_journal',{query:'晨光'},false).length,0);
  assert.doesNotMatch(call('read_journal_entry',{id},false).text,/晨光/);
  assert.equal(call('search_journal',{query:'晨光'})[0]?.id,id);
  assert.match(call('read_journal_entry',{id}).text,/gratitude[\s\S]*Morning 晨光/);
  assert.deepEqual(searchJournal(other.user,{query:'晨光'},true),[]);
  save(12345);
  assert.doesNotMatch(call('read_journal_entry',{id}).text,/晨光/);
  await run('Evening 夜晚');
  assert.match(call('read_journal_entry',{id}).text,/夜晚/);
  assert.deepEqual(call('search_journal',{query:'晨光'}),[]);
  assert.deepEqual(readNoteJson(file),book);
});

test('late evening Journal search and read agree on the configured local day',async t=>{
  const {ensureIndexed,saveIndex}=await import('../lib/note-search.mjs');
  const {user,id,file}=create(t);
  const shelf=path.join(path.dirname(file),'journal.json');
  const data=JSON.parse(fs.readFileSync(shelf));
  data.entries[0].created=Date.parse('2027-01-01T06:00:00Z');
  fs.writeFileSync(shelf,JSON.stringify(data));
  const {index}=ensureIndexed(user.workspace,'notes');
  index.journalZone='America/Los_Angeles';
  saveIndex(user.workspace,'notes',index);
  const date='2026-12-31';
  assert.equal(searchJournal(user,{date},true)[0].id,id);
  assert.equal(readJournal(user,{id},true).date,date);
});

test('scheduled Vision bridge sends only listed owner ink and resumes after an interruption',async t=>{
  const {spawnSync}=await import('node:child_process');
  const {mkWebRoot,freePort,OWNER_TOKEN}=await import('./helpers-web.mjs');
  const root=mkWebRoot({port:await freePort(),extraConfig:{users:[
    {id:'owner',role:'owner',name:'Owner',workspace:'workspace',token:OWNER_TOKEN},
    {id:'member',role:'member',name:'Member',workspace:'family',token:'test-family-owner-scope-87654321'}
  ]}});
  t.after(()=>rmTemp(root));
  function seed(role,folder,n){
    const user={role,status:'active',workspace:path.join(root,folder)};
    fs.mkdirSync(user.workspace,{recursive:true});
    const {id}=saveJournal(user,{text:'Private typed text'},{includeId:true});
    const file=path.join(user.workspace,'data','notes','entry-'+id+'.json');
    const book=readNoteJson(file);
    const strokes=[{p:[[1,2],[3,n]]}];
    book.pages[0].strokes=strokes;
    fs.writeFileSync(file,JSON.stringify(book));
    fs.writeFileSync(path.join(path.dirname(file),'entry-orphan.json'),JSON.stringify(book));
    return {user,id,strokes};
  }
  const a=seed('owner','workspace',4), b=seed('member','family',6);
  const run=input=>spawnSync(process.execPath,['tools/journal-ink.mjs','--serve',root,'America/Los_Angeles'],
    {input,encoding:'utf8',timeout:15000});
  assert.equal(run('').status,1);
  const result=run(JSON.stringify({ok:true,text:'Word sample',lines:[]})+'\n');
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(JSON.parse(result.stdout),a.strokes);
  assert.match(readJournal(a.user,a,true).text,/Word sample/);
  assert.doesNotMatch(readJournal(b.user,b,true).text,/Word sample/);
  assert.equal(run('').stdout,'');
});
