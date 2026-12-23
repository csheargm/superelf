import {test} from 'node:test';
import assert from 'node:assert/strict';
import {loadShellBroker} from './helpers-shell-broker.mjs';
import {searchHits} from '../lib/note-match.mjs';
import {buildFileRecords} from '../lib/note-index.mjs';
import {noteTextRecords} from '../lib/note-text.mjs';
import {rec} from './helpers-note.mjs';

test('a scoped page search ranks within the visible course and retains multiple pages',()=>{
  const records=Array.from({length:51},(_,i)=>rec('other'+i,'',0,100,'energy'));
  for(const i of [0,1]) records.push(rec('physics','',i,1,'energy'));
  const drawer=searchHits({records},'energy');
  assert.equal(drawer.hits.length,50);
  assert.ok(drawer.truncated);
  const course=searchHits({records},'energy',{pagePaths:new Set(['physics'])});
  assert.deepEqual(course.hits.map(h=>h.page),[0,1]);
  assert.equal(course.truncated,false);
});

test('Ask Elf receives no stale page transcript after a failed sync or another pending edit',async()=>{
  const b=loadShellBroker('http://127.0.0.1:1',{app:'smart-notebook'});
  let id=0;
  for(const state of ['timeout','failed','unreachable','ok']){
    b.localSave.flushSlug=async()=>state;
    b.localSave.peek=async()=>({dirty:true});
    const r=await new Promise(done=>b.route({id:++id,kind:'note-text',paths:['nb/math.json'],requireSynced:true},done));
    assert.equal(r.ok,false);
    assert.equal(r.code,'not_synced');
    assert.equal(r.pages,undefined);
    const result=await new Promise(done=>b.route({id:++id,kind:'note-search',pagePaths:['nb/math.json'],q:'physics'},done));
    assert.equal(result.code,'not_synced');
    assert.equal(result.hits,undefined);
  }
});

import {saveAppData} from '../lib/appdata.mjs';
import {rmTemp} from './helpers-tmp.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('a stale deck cannot overwrite a newer edit or resurrect a deleted notebook',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'study-')),file=path.join(root,'deck.json');
  try{
    const write=(revision,ifRevision)=>saveAppData(file,{cards:[revision],revision},{ifRevision});
    write('first',null);
    assert.throws(()=>write('other',null),/Changed elsewhere/);
    write('edited','first');
    assert.throws(()=>write('stale','first'),/Changed elsewhere/);
    assert.equal(JSON.parse(fs.readFileSync(file)).revision,'edited');
    saveAppData(file,{deleted:true});
    assert.throws(()=>write('stale','edited'),/Changed elsewhere/);
    assert.throws(()=>write('fresh',null),/Changed elsewhere/);
  }finally{rmTemp(root);}
});

test('the transcript carries the identity of its own page after reordering',()=>{
  const pages=['B','A'].map(id=>({id,strokes:[],images:[],pageHtml:'Text '+id}));
  const records=buildFileRecords('nb/a.json',{pages},1);
  const r=noteTextRecords({records},{fields:['src','pageId']});
  assert.deepEqual(r.pages.map(p=>[p.page,p.pageId,p.src.typed]),[[0,'B','Text B'],[1,'A','Text A']]);
});
