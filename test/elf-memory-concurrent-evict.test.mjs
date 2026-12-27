import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { elfMemory, memoryAnswer, memoryPrompt } from '../lib/elf-memory.mjs';
import { rmTemp } from './helpers-tmp.mjs';

const group=id=>createHash('sha256').update(JSON.stringify(['@elf',id])).digest('hex');

test('a concurrent answer cannot re-add an evicted turn id · 并发回答不会重新带回已淘汰的回答编号',t=>{
  const ws=fs.mkdtempSync(path.join(os.tmpdir(),'pa-memory-'));
  t.after(()=>rmTemp(ws));
  const file=path.join(ws,'elf-memory.json');
  let state=elfMemory(ws,{op:'list'});
  state=elfMemory(ws,{op:'history',on:true,version:state.version});
  const ask={mode:'ask',message:'q',memory:{version:state.version,ids:[],automatic:true,remember:true}};
  for (let i=0;i<100;i++) assert.equal(memoryAnswer(ws,ask,'a'+i).remembered,true);
  const oldest=JSON.parse(fs.readFileSync(file,'utf8')).turns.at(-1).id;
  assert.equal(memoryAnswer(ws,ask,'evict').remembered,true);
  // A second answer started before the eviction still cites the evicted turn.
  assert.equal(memoryAnswer(ws,ask,'late',[group(oldest)],[group(oldest)]).remembered,true);
  const turns=JSON.parse(fs.readFileSync(file,'utf8')).turns;
  assert.ok(turns.every(x=>!x.origins.includes(group(oldest))));
});

// Nightly 2026-12-27: the old bounded list of evicted ids (500) forgot an eviction once 500 more followed.
test('an answer delayed past any number of evictions cannot re-add an evicted turn id · 延迟再久的回答也不会带回已淘汰的编号',t=>{
  const ws=fs.mkdtempSync(path.join(os.tmpdir(),'pa-memory-'));
  t.after(()=>rmTemp(ws));
  const file=path.join(ws,'elf-memory.json');
  let state=elfMemory(ws,{op:'list'});
  state=elfMemory(ws,{op:'history',on:true,version:state.version});
  state=elfMemory(ws,{op:'source',id:'@chat',on:true,version:state.version});
  const memory={version:state.version,ids:[],automatic:true,remember:true};
  const ask={mode:'ask',message:'q',memory};
  assert.equal(memoryAnswer(ws,ask,'zircon').remembered,true);
  // The delayed answer is built now, citing the zircon turn, and saved only after 700 more answers.
  const id=elfMemory(ws,{op:'search',query:'zircon',automatic:true,version:state.version}).hits[0].id;
  const body={mode:'ask',message:'zircon',memory:{...memory,query:'zircon',ids:[id]}};
  const turn=memoryPrompt(ws,body);
  const cited=JSON.parse(fs.readFileSync(file,'utf8')).turns[0].id;
  assert.deepEqual(turn.elf,[group(cited)],'the prompt names the Ask Elf turn it cited');
  assert.ok(turn.origins.includes(group(cited)));
  for (let i=0;i<700;i++) assert.equal(memoryAnswer(ws,ask,'e'+i).remembered,true);
  assert.equal(memoryAnswer(ws,body,'late',turn.origins,turn.elf).remembered,true);
  const saved=JSON.parse(fs.readFileSync(file,'utf8'));
  assert.equal(saved.turns.length,100);
  assert.ok(saved.turns.every(x=>!x.origins.includes(group(cited))));
  assert.equal(saved.gone,undefined,'no list of past evictions is kept');
});
