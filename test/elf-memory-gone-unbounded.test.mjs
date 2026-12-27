import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { elfMemory, memoryAnswer } from '../lib/elf-memory.mjs';
import { rmTemp } from './helpers-tmp.mjs';

test('an answer delayed past 500 evictions cannot re-add an evicted id · 延迟超过500次淘汰的回答不会带回旧编号',t=>{
  const ws=fs.mkdtempSync(path.join(os.tmpdir(),'pa-memory-'));
  t.after(()=>rmTemp(ws));
  const file=path.join(ws,'elf-memory.json');
  let state=elfMemory(ws,{op:'list'});
  state=elfMemory(ws,{op:'history',on:true,version:state.version});
  const ask={mode:'ask',message:'q',memory:{version:state.version,ids:[],automatic:true,remember:true}};
  const group=id=>createHash('sha256').update(JSON.stringify(['@elf',id])).digest('hex');
  for (let i=0;i<100;i++) assert.equal(memoryAnswer(ws,ask,'a'+i).remembered,true);
  const oldest=JSON.parse(fs.readFileSync(file,'utf8')).turns.at(-1).id;
  for (let i=0;i<600;i++) assert.equal(memoryAnswer(ws,ask,'e'+i).remembered,true);
  assert.equal(memoryAnswer(ws,ask,'late',[group(oldest)]).remembered,true);
  const turns=JSON.parse(fs.readFileSync(file,'utf8')).turns;
  assert.ok(turns.every(x=>!x.origins.includes(group(oldest))));
});
