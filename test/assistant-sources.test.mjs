import { skipIf } from './helpers-skip.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rmTemp } from './helpers-tmp.mjs';
import { elfMemory } from '../lib/elf-memory.mjs';
import { personalRecords } from '../lib/personal-records.mjs';
import { shellRecordPath } from '../lib/webutil.mjs';
import { sources, currentItems, inbox } from '../lib/assistant-sources.mjs';
import { assistantAccess, grantsFor, readGrant } from '../lib/assistant-grants.mjs';

function fixture(t,role='member') {
  const workspace=fs.mkdtempSync(path.join(os.tmpdir(),'elf-assistant-'));
  t.after(()=>rmTemp(workspace));
  const user={id:role,role,workspace,status:'active'};
  const write=(file,content)=>{
    const target=path.join(workspace,file);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.writeFileSync(target,typeof content==='string'?content:JSON.stringify(content));
    return target;
  };
  const records=()=>personalRecords(workspace,{op:'list'});
  const save=record=>personalRecords(workspace,{op:'save',version:records().version,record});
  const list=()=>inbox(user,{op:'inbox'}).items;
  const preview=(source,query)=>sources(user,{source,query}).items;
  return {user,workspace,write,records,save,list,preview};
}
const note=text=>({pages:[{pageHtml:'<p>'+text+'</p>',id:'first'}]});

test('the selected app, visible pages and reviewed text define the share, independent of automatic recall',t=>{
  const {user,workspace,write,preview}=fixture(t);
  write('data/notes/journal.json',{entries:[{id:'d',title:'Saturday',created:1000}]});
  write('data/notes/entry-d.json',note('Friday, 20 minutes of walking.'));
  write('data/notes/entry-deleted.json',note('Not on shelf'));
  write('data/bible/notes/43-1.json',{draws:{v1:note('Bible reflection')}});
  write('data/smart-notebook/nb/b.json',note('Geometry '+'.'.repeat(680)+' triangle '+'.'.repeat(550)));
  write('data/smart-notebook/notebooks.json',{notebooks:[{id:'b',title:'Calculus'}]});
  write('data/tasks/tasks.md','- [ ] Review walking log\n- [x] Read notes\n# Private heading');
  const before=elfMemory(workspace,{op:'list'});
  const journal=preview('notes');
  assert.equal(journal.length,1);
  assert.equal(journal[0].title,'Saturday · p.1');
  assert.equal(journal[0].text,'Friday, 20 minutes of walking.');
  assert.equal(preview('bible')[0].text,'Bible reflection');
  const [study]=preview('smart-notebook','triangle');
  assert.match(study.text,/triangle/);
  assert.equal(study.title,'Calculus · p.1');
  assert.equal(study.text.length,520);
  assert.deepEqual(preview('tasks','walking').map(h=>h.text),['- [ ] Review walking log']);
  assert.deepEqual(preview('tasks','private'),[]);
  assert.deepEqual(elfMemory(workspace,{op:'list'}),before);
  assert.ok(!currentItems(user,[]));
  assert.ok(!currentItems(user,Array(9).fill(study)));
  assert.ok(currentItems(user,[...journal,study,...preview('bible'),...preview('tasks')]));
  for (const key of ['id','source','text','title']) assert.ok(!currentItems(user,[{...study,[key]:'substitute'}]));
  assert.ok(!currentItems(user,[{...study,query:''}]));
  write('data/notes/entry-d.json',note('Corrected to 25 minutes.'));
  assert.equal(currentItems(user,journal),false);
  const fresh=preview('notes');
  const {version}=elfMemory(workspace,{op:'source',version:before.version,id:'notes',on:true});
  const {hits}=elfMemory(workspace,{op:'search',version});
  elfMemory(workspace,{op:'hide',version,id:hits[0].group,text:'Saturday'});
  assert.deepEqual(preview('notes'),[]);
  assert.equal(currentItems(user,fresh),false);
  write('data/smart-notebook/notebooks.json',{notebooks:[]});
  assert.equal(currentItems(user,[study]),false);
});

test('visit excludes notes and assistant suggestions, corrections and deletes invalidate approval',t=>{
  const {user,preview,records,save,workspace}=fixture(t);
  const a={date:'2026-11-01',type:'report',source:'Test lab',name:'Marker A',value:'21.5',unit:'U/L'};
  save({...a,type:'note',text:'Private note'});
  save({...a,type:'suggestion',text:'Unverified'});
  assert.deepEqual(preview('visit'),[]);
  save(a);
  save({...a,date:'2026-12-01',value:'20.0'});
  const first=preview('visit');
  assert.match(first[0].text,/Change: -1.5 U\/L/);
  assert.doesNotMatch(JSON.stringify(first),/Private note|Unverified|Test lab/);
  assert.ok(currentItems(user,first));
  const record=records().records[0];
  save({...record,value:'23.0'});
  assert.equal(currentItems(user,first),false);
  const next=preview('visit');
  assert.match(next[0].text,/Change: \+1.5 U\/L/);
  assert.ok(personalRecords(workspace,{op:'delete',id:record.id,version:records().version}).ok);
  assert.equal(currentItems(user,next),false);
});

test('cross-account selections and pending ids fail, denied sessions and unsafe paths never open records',t=>{
  const a=fixture(t,'owner'), b=fixture(t);
  a.write('data/tasks/tasks.md','- [ ] Buy tea');
  b.write('data/tasks/tasks.md','- [ ] Buy tea');
  const picks=a.preview('tasks');
  assert.ok(!currentItems(b.user,picks));
  for (const source of ['@chat','calendar','@walking','../../other','web','']) assert.ok(!sources(a.user,{source}).ok);
  assert.ok(!sources(a.user,{source:'tasks',query:'a'.repeat(161)}).ok);
  const {id}=inbox(a.user,{op:'propose',assistant:'Claude',text:'Buy tea.'});
  assert.deepEqual(b.list(),[]);
  for (const op of ['approve','reject']) assert.ok(!inbox(b.user,{op,id}).ok);
  assert.equal(a.list().length,1);
  for (const bad of [{demo:true},{role:'guest'},{status:'inactive'}]) {
    const user={...a.user,...bad};
    assert.ok(!inbox(user,{op:'approve',id}).ok);
    assert.ok(!inbox(user,{op:'inbox'}).ok);
    assert.ok(!sources(user,{source:'tasks'}).ok);
    assert.ok(!currentItems(user,picks));
  }
  assert.deepEqual(a.records().records,[]);
  assert.deepEqual(b.records().records,[]);
});

test('an assistant may only propose. Approve once, reopen the exact note, reject, and protect the inbox file',t=>{
  const {user,list,workspace,records}=fixture(t);
  const proposed={op:'propose',assistant:'Claude',text:'Exercise log\nWalked 45 minutes.'};
  const {id}=inbox(user,proposed);
  assert.equal(inbox(user,proposed).id,id);
  assert.deepEqual(inbox({...user},{op:'inbox'}).items,[{id,assistant:'Claude',text:proposed.text}]);
  const file=path.join(workspace,'elf-records.json.inbox');
  assert.ok(shellRecordPath(workspace,file));
  assert.deepEqual(records().records,[]);
  assert.ok(!inbox(user,{op:'approve',id,today:'2026-02-30'}).ok);
  assert.equal(list().length,1);
  assert.ok(inbox(user,{op:'approve',id,today:'2026-12-01',text:'replacement',type:'task'}).ok);
  assert.ok(!inbox(user,{op:'approve',id}).ok);
  const [item]=records().records;
  assert.equal(item.type,'note');
  assert.equal(item.text,proposed.text);
  assert.equal(item.date,'2026-12-01');
  assert.equal(item.source,'AI · Claude');
  assert.equal(records().summary,null);
  const rejected=inbox(user,{...proposed,text:'Another suggestion'});
  assert.ok(inbox(user,{op:'reject',id:rejected.id}).ok);
  assert.deepEqual(list(),[]);
  assert.deepEqual(records().records,[item]);
  for (const bad of [{assistant:''},{assistant:'a\nB'},{text:'  '},{text:'x'.repeat(2001)}])
    assert.ok(!inbox(user,{...proposed,...bad}).ok);
  for(let i=0;i<20;i++) assert.ok(inbox(user,{...proposed,text:'Pending '+i}).ok);
  assert.ok(!inbox(user,proposed).ok);
  fs.writeFileSync(file,'{');
  assert.throws(()=>inbox(user,proposed));
  assert.equal(fs.readFileSync(file,'utf8'),'{');
});

test('a linked inbox cannot read proposals in another account', {skip:skipIf(process.platform==='win32','posix-only','file symlinks require special privileges on Windows')},t=>{
  const a=fixture(t),b=fixture(t,'owner');
  inbox(a.user,{op:'propose',assistant:'Test',text:'Private message'});
  const f='elf-records.json.inbox';
  fs.symlinkSync(path.join(a.workspace,f),path.join(b.workspace,f));
  assert.ok(!inbox(b.user,{op:'inbox'}).ok);
  assert.ok(!inbox(b.user,{op:'propose',assistant:'Test',text:'Other message'}).ok);
  assert.equal(a.list().length,1);
});

test('review exact My records without sharing source names, stale edits or another account',t=>{
  const a=fixture(t), b=fixture(t,'owner');
  const base={date:'2026-12-03',source:'Private source'};
  const note={...base,type:'note',text:'Garden plan'};
  const [saved]=a.save(note).records;
  b.save(note);
  a.save({...base,type:'goal',minutes:150});
  a.save({...base,type:'report',name:'Test',unit:'U',value:'12',range:'10–20'});
  const picked=a.preview('records','GARDEN');
  assert.equal(picked.length,1);
  assert.equal(picked[0].title,'2026-12-03 · Note');
  assert.equal(picked[0].text,note.text);
  // Without the id: a random id can contain "150" and failed this check about once in 70 runs.
  assert.doesNotMatch(JSON.stringify(picked.map(({id,...shown})=>shown)),/Private source|Test|150/);
  assert.deepEqual(a.preview('records').map(x=>x.text),['Test: 12 U (range 10–20)','150 min','Garden plan']);
  assert.ok(!currentItems(b.user,picked));
  assert.ok(!currentItems(a.user,[{...picked[0],text:'different'}]));
  a.save({...base,type:'walk',minutes:30});
  assert.ok(currentItems(a.user,picked));
  a.save({...saved,text:'Revised plan'});
  assert.ok(!currentItems(a.user,picked));
  a.save(saved);
  assert.ok(!currentItems(a.user,picked),'restoring original text does not restore an old grant');
});

test('live shared notes require both grant and individual approval, with no workspace crossover',t=>{
  const a=fixture(t), b=fixture(t,'owner');
  const grant=(account,options={})=>{
    const {id}=assistantAccess(account.user,{op:'connect',assistant:'Reader',items:[],sharedNotes:true,...options});
    return grantsFor(account.user).find(g=>g.id===id);
  };
  const one=grant(a), two=grant(a), other=grant(b), writer=grant(a,{sharedNotes:false,write:true});
  const read=g=>readGrant(a.user,g);
  assert.deepEqual(read(one),[]);
  const today='2026-12-04';
  a.save({type:'note',source:'AI · Claude',date:today,text:'Private',shared:true});
  const propose=text=>inbox(a.user,{op:'propose',assistant:'Claude',text}).id;
  const approve=(id,share)=>assert.ok(inbox(a.user,{op:'approve',id,today,share,text:'replacement'}).ok);
  approve(propose('Save only'),false);
  const id=propose('Walk after lunch');
  assert.deepEqual(read(one),[]);
  approve(id,true);
  const [record]=a.records().records;
  assert.equal(record.shared,true);
  assert.equal(a.records().records.filter(r=>r.shared).length,1);
  assert.deepEqual(read(one).map(i=>i.text),['Walk after lunch']);
  assert.notEqual(read(one)[0].id,read(two)[0].id);
  assert.deepEqual(readGrant(b.user,other),[]);
  assert.deepEqual(read(writer),[]);
  const both=grant(a,{items:a.preview('records','lunch')});
  assert.equal(read(both).length,1);
  const remove=op=>personalRecords(a.workspace,{op,id:record.id,version:a.records().version});
  assert.ok(remove('unshare').ok);
  assert.deepEqual(read(one),[]);
  assert.equal(read(both),null);
  approve(propose('Walk after lunch'),true);
  assert.equal(read(one).length,1);
  a.save({...record,text:'Private edit'});
  assert.deepEqual(read(one),[]);
  approve(propose('Private edit'),true);
  assert.equal(read(one).length,1);
  assert.ok(remove('delete').ok);
  assert.deepEqual(read(one),[]);
  a.user.role='guest';
  assert.equal(read(one),null);
  assert.ok(!assistantAccess(a.user,{op:'connect',assistant:'Reader',items:[],sharedNotes:true}).ok);
});

test('existing notes can be shared by version and id, duplicate approval shares only an exact match',t=>{
  const a=fixture(t), b=fixture(t,'owner');
  const text='Train at 10', today='2026-12-15';
  const save=source=>a.save({type:'note',source,text,date:today}).records[0];
  const manual=save('Me'), fromAI=save('AI · Claude');
  const share=(account,id,version=account.records().version)=>personalRecords(account.workspace,{op:'share',version,id});
  assert.ok(!share(b,manual.id).ok);
  assert.ok(!share(a,manual.id,b.records().version).ok);
  assert.ok(share(a,manual.id).ok);
  assert.equal(a.records().records.find(r=>r.id===manual.id).shared,true);
  assert.ok(personalRecords(a.workspace,{op:'unshare',id:manual.id,version:a.records().version}).ok);
  const {id}=inbox(a.user,{op:'propose',assistant:'Claude',text});
  assert.ok(inbox(a.user,{op:'approve',share:true,today,id}).ok);
  const {records}=a.records();
  assert.equal(records.length,2);
  assert.deepEqual(records.filter(r=>r.shared).map(r=>r.id),[fromAI.id]);
  const [walk]=a.save({type:'walk',source:'Me',minutes:10,date:today}).records;
  assert.ok(!share(a,walk.id).ok);
});
