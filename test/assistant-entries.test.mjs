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
