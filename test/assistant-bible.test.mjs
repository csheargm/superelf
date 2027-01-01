import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {rmTemp} from './helpers-tmp.mjs';
import {readNoteJson} from '../lib/page-store.mjs';
import {checkAssistantSnapshot} from '../lib/assistant-append.mjs';
import {appendBible,readBible,searchBible,parseReference,LINKS_FULL} from '../lib/assistant-bible.mjs';

function fixture(t){
  const workspace=fs.mkdtempSync(path.join(os.tmpdir(),'pa-verse-'));
  t.after(()=>rmTemp(workspace));
  const dir=path.join(workspace,'data','bible','notes');
  fs.mkdirSync(dir,{recursive:true});
  return {user:{role:'member',status:'active',workspace},file:path.join(dir,'45-7.json')};
}
const reference='Romans 7:15-20', scope='v15.16.17.18.19.20';
const args={reference,text:'Practice patience.\nhttps://example.org/source',requestId:'first-request'};
test('Bible passage references use real verse numbers and both corpus languages',()=>{
  const expected={reference,scope,bookIdx:44,chapter:7};
  for(const ref of [reference,'ROM 7:15–20','罗马书7：15-20']) assert.deepEqual(parseReference(ref),expected);
  assert.equal(parseReference('1 John 2:1,4-6').scope,'v1.4.5.6');
  assert.equal(parseReference('John 3').scope,'general');
  for(const ref of ['Romans 99','Romans 7:26','Romans 7:0','Romans 7:11-9','Romans 7:1,1','../Romans 7','Romans 7:1.2']) assert.throws(()=>parseReference(ref));
});

test('Bible writes are scoped, additive and idempotent. Stale whole-chapter edits fail safely',t=>{
  const {user,file}=fixture(t), other=fixture(t).user;
  const verse={id:'original',strokes:[{p:[[0.2,0.3,0.5]]}],images:[{path:'existing.jpg'}],pageHtml:'<strong>Personal reflection</strong>'};
  const old={notes:{'8':'Earlier thought'},draws:{[scope]:{v:2,id:'test',pages:[verse]}},marks:{v1:[{quote:'marked'}]},
    pins:{[scope]:true},ink:{v5:[{id:'blue'}]},titles:{[scope]:'Custom title'}};
  fs.writeFileSync(file,JSON.stringify(old));
  const prior=readBible(user,{reference});
  assert.equal(prior.text,'Personal reflection');
  const request={...args,revision:prior.revision};
  const write=()=>appendBible(user,request,{journalId:'synthetic-entry'});
  const reply=write();
  assert.ok(!('text' in reply));
  assert.deepEqual(write(),reply);
  const saved=readNoteJson(file);
  for(const field of ['ink','pins','marks','titles','notes']) assert.deepEqual(saved[field],old[field]);
  assert.deepEqual(saved.assistantLinks[scope],['synthetic-entry']);
  assert.equal(saved.draws[scope].pages.length,2);
  assert.deepEqual(saved.draws[scope].pages[0],verse);
  assert.equal(readBible(user,{reference}).text,prior.text+'\n'+args.text);
  assert.throws(()=>checkAssistantSnapshot(file,old),{code:'bad_data'});
  checkAssistantSnapshot(file,JSON.stringify(saved));
  assert.throws(()=>appendBible(user,{...request,requestId:'stale-change'}));
  assert.throws(()=>appendBible(user,{...request,text:'other body'}));
  assert.equal(readBible(other,{reference}).text,'');
  assert.deepEqual(searchBible(other,{query:'patience'}),[]);
  assert.deepEqual(searchBible(user,{reference:'Romans 7',query:'patience'}).map(n=>n.reference),[reference]);
  assert.equal(readBible(user,{reference:'Romans 7:8'}).text,'Earlier thought');
  assert.deepEqual(searchBible(user,{reference:'Romans 6'}),[]);
  assert.deepEqual(searchBible(user,{reference:'Romans 7:18'}).map(n=>n.reference),[reference]);
  assert.equal(readBible(user,{reference}).revision,reply.revision);
});

test('Append safely over legacy chapter text, keep markup literal, and refuse unreadable or deleted chapters',t=>{
  const {user,file}=fixture(t);
  fs.writeFileSync(file,JSON.stringify({notes:{general:'Legacy'}}));
  const req={...args,reference:'Romans 7',text:'<script>alert()</script> & text'};
  assert.deepEqual(appendBible(user,req),parseReference(req.reference),'An append-only connection receives no private metadata');
  assert.equal(readBible(user,req).text,'Legacy\n'+req.text);
  assert.doesNotMatch(readNoteJson(file).draws.general.pages.at(-1).pageHtml,/<script>/);
  for(const body of ['{','null','{"deleted":true}','{"draws":{"general":"bad"}}']){
    fs.writeFileSync(file,body);
    assert.throws(()=>appendBible(user,req));
    assert.equal(fs.readFileSync(file,'utf8'),body);
  }
  for(const change of [{status:'disabled'},{demo:true},{role:'guest'}]){
    const denied={...user,...change};
    assert.throws(()=>readBible(denied,args));
    assert.throws(()=>appendBible(denied,args));
    assert.throws(()=>searchBible(denied));
  }
});

test('a deleted chapter is skipped by a search across all Bible notes',t=>{
  const {user,file}=fixture(t);
  fs.writeFileSync(file,JSON.stringify({notes:{general:'Patience in Romans'}}));
  fs.writeFileSync(path.join(path.dirname(file),'45-8.json'),'{"deleted":true}');
  assert.deepEqual(searchBible(user,{query:'patience'}).map(n=>n.reference),['Romans 7']);
  assert.deepEqual(searchBible(user,{reference:'Romans 8'}),[]);
  assert.throws(()=>readBible(user,{reference:'Romans 8'}),'reading the deleted chapter itself is still refused');
  // A damaged chapter is not a deleted one: the search still fails closed on it.
  fs.writeFileSync(path.join(path.dirname(file),'45-9.json'),'{"draws":"bad"}');
  assert.throws(()=>searchBible(user,{query:'patience'}));
});

test('an eleventh Journal link is refused, never traded for an older one',t=>{
  const {user,file}=fixture(t);
  const links=Array.from({length:10},(_,i)=>'entry-'+i);
  fs.writeFileSync(file,JSON.stringify({assistantLinks:{[scope]:links}}));
  for(const opts of [{reserve:'entry-new'},{journalId:'entry-new'}]) assert.throws(()=>appendBible(user,args,opts),{code:LINKS_FULL});
  assert.deepEqual(readNoteJson(file),{assistantLinks:{[scope]:links}});
  appendBible(user,args,{journalId:'entry-3'});
  assert.deepEqual(readNoteJson(file).assistantLinks[scope],links);
});
