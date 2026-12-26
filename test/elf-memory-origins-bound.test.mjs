import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { elfMemory, memoryAnswer, ORIGIN_CAP } from '../lib/elf-memory.mjs';
import { rmTemp } from './helpers-tmp.mjs';

test('derived answers do not accumulate evicted ancestors\' origins · 派生回答不累积已淘汰的来源',t=>{
  const ws=fs.mkdtempSync(path.join(os.tmpdir(),'pa-memory-'));
  t.after(()=>rmTemp(ws));
  const file=path.join(ws,'elf-memory.json');
  let state=elfMemory(ws,{op:'list'});
  state=elfMemory(ws,{op:'history',on:true,version:state.version});
  const ask={mode:'ask',message:'q',memory:{version:state.version,ids:[],automatic:true,remember:true}};
  const group=id=>createHash('sha256').update(JSON.stringify(['@elf',id])).digest('hex');
  let origins=[];
  for (let i=0;i<130;i++) {
    assert.equal(memoryAnswer(ws,ask,'a'+i,origins).remembered,true);
    const turns=JSON.parse(fs.readFileSync(file,'utf8')).turns;
    origins=[...turns[0].origins,group(turns[0].id)];
  }
  const turns=JSON.parse(fs.readFileSync(file,'utf8')).turns;
  assert.equal(turns.length,100);
  assert.ok(turns.every(x=>x.origins.length<=100));
});

test('an answer over the origin cap is not remembered · 来源超过上限的回答不记忆',t=>{
  const ws=fs.mkdtempSync(path.join(os.tmpdir(),'pa-memory-'));
  t.after(()=>rmTemp(ws));
  let state=elfMemory(ws,{op:'list'});
  state=elfMemory(ws,{op:'history',on:true,version:state.version});
  const ask={mode:'ask',message:'q',memory:{version:state.version,ids:[],automatic:true,remember:true}};
  const keys=n=>Array.from({length:n},(_,i)=>'source-'+i);
  assert.equal(memoryAnswer(ws,ask,'over',keys(ORIGIN_CAP+1)).remembered,false);
  assert.equal(memoryAnswer(ws,ask,'at',keys(ORIGIN_CAP)).remembered,true);
  const turns=JSON.parse(fs.readFileSync(path.join(ws,'elf-memory.json'),'utf8')).turns;
  assert.deepEqual(turns.map(x=>x.origins.length),[ORIGIN_CAP]);
});

test('revoking a source still drops descendants of an evicted answer · 撤销来源仍会删除已淘汰回答的派生回答',t=>{
  const ws=fs.mkdtempSync(path.join(os.tmpdir(),'pa-memory-'));
  t.after(()=>rmTemp(ws));
  const file=path.join(ws,'elf-memory.json');
  let state=elfMemory(ws,{op:'list'});
  state=elfMemory(ws,{op:'history',on:true,version:state.version});
  const ask={mode:'ask',message:'q',memory:{version:state.version,ids:[],automatic:true,remember:true}};
  const group=id=>createHash('sha256').update(JSON.stringify(['@elf',id])).digest('hex');
  const source='a'.repeat(64);
  let origins=[source];
  for (let i=0;i<101;i++) {
    assert.equal(memoryAnswer(ws,ask,'a'+i,origins).remembered,true);
    const first=JSON.parse(fs.readFileSync(file,'utf8')).turns[0];
    origins=[...first.origins,group(first.id)];
  }
  assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).turns.length,100);
  elfMemory(ws,{op:'hide',id:source,text:'x',version:elfMemory(ws,{op:'list'}).version});
  assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')).turns,[]);
});

test('the origin cap counts what the save keeps, after its own eviction · 来源上限按本次淘汰后的数量计算',t=>{
  const ws=fs.mkdtempSync(path.join(os.tmpdir(),'pa-memory-'));
  t.after(()=>rmTemp(ws));
  const file=path.join(ws,'elf-memory.json');
  let state=elfMemory(ws,{op:'list'});
  state=elfMemory(ws,{op:'history',on:true,version:state.version});
  const ask={mode:'ask',message:'q',memory:{version:state.version,ids:[],automatic:true,remember:true}};
  const group=id=>createHash('sha256').update(JSON.stringify(['@elf',id])).digest('hex');
  const keys=n=>Array.from({length:n},(_,i)=>'source-'+i);
  for (let i=0;i<100;i++) assert.equal(memoryAnswer(ws,ask,'a'+i).remembered,true);
  const turns=()=>JSON.parse(fs.readFileSync(file,'utf8')).turns;
  const oldest=group(turns().at(-1).id), kept=group(turns()[0].id);
  // This save evicts the oldest turn, so its id is dropped and ORIGIN_CAP ids remain.
  assert.equal(memoryAnswer(ws,ask,'evicts',[...keys(ORIGIN_CAP),oldest]).remembered,true);
  assert.equal(turns()[0].origins.length,ORIGIN_CAP);
  assert.ok(!turns()[0].origins.includes(oldest));
  // Control: an id that stays listed still counts, so the same size is refused.
  assert.equal(memoryAnswer(ws,ask,'over',[...keys(ORIGIN_CAP),kept]).remembered,false);
});
