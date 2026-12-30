import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {elfMemory, memoryPrompt, memoryAnswer} from '../lib/elf-memory.mjs';
import {personalRecords} from '../lib/personal-records.mjs';
import {rmTemp} from './helpers-tmp.mjs';

test('walking goal recall requires opt-in, follows corrections and never brings in other private records',t=>{
  const ws=fs.mkdtempSync(path.join(os.tmpdir(),'pa-walk-'));
  t.after(()=>rmTemp(ws));
  function save(record) {
    const version=personalRecords(ws,{op:'list'}).version;
    const result=personalRecords(ws,{op:'save',version,record:{source:'Private sample',date:'2026-12-01',...record}});
    assert.ok(result.ok);
  }
  save({type:'goal',minutes:150});
  save({type:'question',text:'Private question about walking'});
  let prefs=elfMemory(ws,{op:'list'});
  const preference=b=>{prefs=elfMemory(ws,{...b,version:prefs.version});assert.ok(prefs.ok);};
  const recall=()=>elfMemory(ws,{op:'search',version:prefs.version,query:'walking',automatic:true}).hits;
  preference({op:'history',on:true});
  assert.deepEqual(recall(),[]);
  preference({op:'source',id:'@walking',on:true});
  const [goal]=recall();
  assert.match(goal.excerpt,/150/);
  const b={message:'My walking goal?',memory:{query:'walking',ids:[goal.id],version:prefs.version,automatic:true,remember:true}};
  const turn=memoryPrompt(ws,b);
  assert.doesNotMatch(JSON.stringify(turn),/Private/);
  assert.equal(memoryAnswer(ws,b,'150',turn.origins).remembered,false);
  save({type:'goal',minutes:120});
  assert.equal(memoryPrompt(ws,b),null);
  assert.equal(recall().length,1);
  assert.match(recall()[0].excerpt,/120/);
  preference({op:'source',id:'@walking',on:false});
  assert.deepEqual(recall(),[]);
});
