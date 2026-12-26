import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { elfMemory, memoryAnswer } from '../lib/elf-memory.mjs';
import { rmTemp } from './helpers-tmp.mjs';

test('a concurrent answer cannot re-add an evicted turn id · 并发回答不会重新带回已淘汰的回答编号',t=>{
  const ws=fs.mkdtempSync(path.join(os.tmpdir(),'pa-memory-'));
  t.after(()=>rmTemp(ws));
  const file=path.join(ws,'elf-memory.json');
  let state=elfMemory(ws,{op:'list'});
  state=elfMemory(ws,{op:'history',on:true,version:state.version});
  const ask={mode:'ask',message:'q',memory:{version:state.version,ids:[],automatic:true,remember:true}};
  const group=id=>createHash('sha256').update(JSON.stringify(['@elf',id])).digest('hex');
  for (let i=0;i<100;i++) assert.equal(memoryAnswer(ws,ask,'a'+i).remembered,true);
  const oldest=JSON.parse(fs.readFileSync(file,'utf8')).turns.at(-1).id;
  assert.equal(memoryAnswer(ws,ask,'evict').remembered,true);
  // A second answer started before the eviction still cites the evicted turn.
  assert.equal(memoryAnswer(ws,ask,'late',[group(oldest)]).remembered,true);
  const turns=JSON.parse(fs.readFileSync(file,'utf8')).turns;
  assert.ok(turns.every(x=>!x.origins.includes(group(oldest))));
});
