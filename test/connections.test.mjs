import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { connections, onIndexedNote } from '../lib/connections.mjs';
import { ensureIndexed, scheduleReindex } from '../lib/note-search.mjs';

const enable = {action:'enable',source:'notes',tag:'task'};
function fixture(t) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(),'elf-connect-'));
  t.after(()=>rmTemp(ws));
  for (const slug of ['notes','tasks','smart-notebook','bible']) {
    const folder = path.join(ws,'apps',slug);
    fs.mkdirSync(folder,{recursive:true});
    fs.copyFileSync(path.join(ROOT,'workspace','apps',slug,'index.html'),path.join(folder,'index.html'));
  }
  const user = {id:'test', workspace:ws, role:'member'};
  const file = path.join(ws,'data','tasks','tasks.md');
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const call = (action, source='notes') => connections(user,{action,source,tag:'task'});
  function write(text, rel='data/notes/entry-abc.json') {
    const f = path.join(ws, rel);
    fs.mkdirSync(path.dirname(f),{recursive:true});
    fs.writeFileSync(f, JSON.stringify({pages:[{strokes:[],pageHtml:text}]}));
    return rel;
  }
  function save(text, rel) {
    const target = write(text, rel);
    let timer;
    return new Promise((resolve,reject)=>{
      timer = setTimeout(()=>reject(new Error("save never indexed")),3000);
      scheduleReindex(ws,target,{
        delayMs:1, onError:reject,
        after:(slug,index)=>{onIndexedNote(user,slug,target,index); resolve();},
      });
    }).finally(()=>clearTimeout(timer));
  }
  const read = ()=>fs.readFileSync(file,'utf8');
  return {ws,user,call,file,write,save,read};
}

test('AI proposes only user-reviewed fields, with no account content or write access', async t => {
  const {user,ws} = fixture(t);
  const body = {action:'plan',request:'Send journal tasks to Tasks'};
  const plan = answer => connections(user,body,{generate: (u,b)=>{
    assert.equal(u,user); assert.equal(b.prompt,body.request); return JSON.stringify(answer);
  }});
  assert.deepEqual(await plan({source:'notes',tag:'todo'}), {ok:true,source:'notes',tag:'todo'});
  for (const p of [{source:'notes',tag:'todo',command:'run'},{source:'__proto__',tag:'ok'},{source:'notes',tag:'../x'}]) {
    assert.equal((await plan(p)).ok,false);
  }
  assert.equal(fs.existsSync(path.join(ws,'elf-connections.json')),false);
});

test('actual save debounce copies new typed markers only, preserves Tasks and never recreates deletions', async t => {
  const {ws,call,file,write,save,read} = fixture(t);
  const prior = '## Before\r\n- [x] Done';
  fs.writeFileSync(file,prior);
  await save('#task[Old]');
  assert.equal(read(), prior);
  assert.equal((await call('enable')).ok,true);
  write('#task[background]');
  ensureIndexed(ws,'notes');
  assert.equal(read(),prior);
  await save('#task[Old] #task[Done] #task[Buy milk] #task[buy milk] #task[incomplete');
  assert.equal(read(),prior+'\n- [ ] Buy milk\n');
  assert.equal((await call('undo')).ok,true);
  assert.equal(read(),prior);
  await save('#task[Buy milk] #task[Study]');
  assert.equal(read(),prior+'\n- [ ] Study\n');
  fs.writeFileSync(file,'My new list');
  assert.equal((await call('undo')).ok,false);
  await save('#task[Buy milk] #task[Study]');
  assert.equal(read(),'My new list');
  await call('disable');
  await save('#task[Disabled]');
  assert.equal(read(),'My new list');
  assert.equal((await call('enable')).ok,true);
  await save('#task[Study] #task[Disabled]');
  assert.equal(read(),'My new list');
});

test('only own built-in source paths are eligible, never other accounts or public app injections', async t => {
  const {user,ws,call,file,save} = fixture(t);
  const other = fixture(t);
  assert.equal((await connections(user,{...enable,workspace:'/other'})).ok,false);
  for (const u of [{...user,id:''},{...user,role:'visitor'},{...user,demo:true}]) assert.equal((await connections(u,enable)).ok,false);
  assert.equal((await call('enable','__proto__')).ok,false);
  assert.equal((await call('enable','public')).ok,false);
  assert.equal((await call('enable')).ok,true);
  await save('#task[Injected]','data/public/entry-abc.json');
  await save('#task[Injected]','data/notes/settings.json');
  await other.save('#task[Family]');
  assert.equal(fs.existsSync(file),false);
  assert.equal(fs.existsSync(other.file),false);
  fs.appendFileSync(path.join(ws,'apps','notes','index.html'),'<!-- changed -->');
  await assert.rejects(save('#task[Untrusted]'), /original/);
  assert.equal(fs.existsSync(file),false);
  assert.ok((await call('list')).rules[0].error);
  assert.deepEqual((await other.call('list')).rules,[]);
});

test('Smart Notebook and Bible markers append to the same private task list', async t=>{
  const {call,read,save} = fixture(t);
  assert.equal((await call('enable','smart-notebook')).ok,true);
  assert.equal((await call('enable','bible')).ok,true);
  await save('#task[Review math]','data/smart-notebook/nb/a.json');
  await save('#task[Read John]','data/bible/notes/1-2.json');
  assert.equal(read(),'- [ ] Review math\n- [ ] Read John\n');
});

test('unreadable Tasks or damaged settings cannot be replaced by a save', async t=>{
  const {ws,call,file,save} = fixture(t);
  await call('enable');
  const bad = Buffer.from([0xff,0xfe]);
  fs.writeFileSync(file,bad);
  await assert.rejects(save('#task[New]'));
  assert.deepEqual(fs.readFileSync(file),bad);
  fs.writeFileSync(file,'');
  await save('#task[New]');
  assert.equal(fs.readFileSync(file,'utf8'),'- [ ] New\n');
  const prefs = path.join(ws,'elf-connections.json');
  fs.writeFileSync(prefs,'{');
  await assert.rejects(call('disable'));
  assert.equal(fs.readFileSync(prefs,'utf8'),'{');
});

// Nightly review 2026-12-30: `seen` holds text hashes only, so hashes kept from the earlier marker hid a new task.
test('a changed marker takes a new task whose wording appeared under the earlier marker', async t => {
  const {user,call,file,save,read} = fixture(t);
  assert.equal((await call('enable')).ok,true);
  await save('#task[Buy milk]');
  assert.equal(read(),'- [ ] Buy milk\n');
  fs.writeFileSync(file,'');   // done and removed from Tasks
  await call('disable');
  assert.equal((await connections(user,{action:'enable',source:'notes',tag:'todo'})).ok,true);
  await save('#task[Buy milk]');
  assert.equal(read(),'', 'the earlier marker no longer makes tasks');
  await save('#todo[Buy milk] #todo[Call home]','data/notes/entry-def.json');
  assert.equal(read(),'- [ ] Buy milk\n- [ ] Call home\n');
  fs.writeFileSync(file,'');
  await call('disable');
  assert.equal((await connections(user,{action:'enable',source:'notes',tag:'todo'})).ok,true);
  await save('#todo[Buy milk] #todo[Call home] ','data/notes/entry-def.json');
  assert.equal(read(),'', 'the same marker enabled again still never replays a removed task');
});
