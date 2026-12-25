import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { elfMemory, memoryAnswer } from '../lib/elf-memory.mjs';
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
