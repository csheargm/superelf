// [webkit-ci] Duplicate an entry from the Journal list, independent of the current page.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {readNoteJson} from '../lib/page-store.mjs';
import {skip,setup,teardown,newContext,openJournal,notesDir,textMode} from './helpers-note-link.mjs';

test('[webkit-ci] Journal row Duplicate opens an independent copy with every page and no linked chat',{skip,timeout:60000},async t=>{
  await setup({from:'workspace/apps/notes'}); t.after(teardown);
  fs.mkdirSync(notesDir(),{recursive:true});
  const file=id=>notesDir()+'/entry-'+id+'.json';
  const now=Date.now(),index=notesDir()+'/journal.json';
  const stationery={source:'bundled',id:'floral',fade:0.2};
  const pages=[1,2].map(i=>({id:'old'+i,strokes:[],images:[],pageHtml:'<div><b>Reflection '+i+'</b></div>'}));
  pages[1].strokes.push({id:'ink',p:[[0.1,0.2],[0.3,0.4]],w:0.002,c:'#000000'});
  fs.writeFileSync(file('source'),JSON.stringify({pages,stationery}));
  fs.writeFileSync(index,JSON.stringify({v:1,entries:[{id:'source',created:now,updated:now,title:'Walk',chat:'original',pin:true}]}));
  const ctx=await newContext({viewport:{width:834,height:1194},hasTouch:true,locale:'en-US'});
  try{
    const page=await ctx.newPage();
    const f=await openJournal(page);
    await f.evaluate(()=>drawer.open());
    await f.locator('.pac-lmenu[data-menu="source"]').tap();
    await f.locator('.pac-mopt').filter({hasText:/Duplicate|创建副本/}).tap();
    await f.waitForFunction(()=>curId&&curId!=='source'&&!document.querySelector('.pan-lock.on'));
    const id=await f.evaluate(()=>curId);
    await page.evaluate(()=>PALocalSave.syncNow());
    const rows=JSON.parse(fs.readFileSync(index)).entries;
    const row=rows.find(e=>e.id===id);
    assert.equal(rows.length,2);
    assert.match(row.title,/Walk/);
    assert.ok(!row.chat&&!row.pin);
    const copy=readNoteJson(file(id));
    assert.deepEqual(copy.stationery,stationery);
    assert.deepEqual(copy.pages.map(p=>p.pageHtml),pages.map(p=>p.pageHtml));
    assert.notEqual(copy.pages[1].id,pages[1].id);
    assert.notEqual(copy.pages[1].strokes[0].id,'ink');
    assert.equal(await f.locator('.pan-textlayer b').innerText(),'Reflection 1');
    await f.evaluate(()=>pad.goPage(1));
    await textMode(f);
    await f.locator('.pac-drawerhost.on').waitFor({state:'hidden'});
    await f.locator('.pan-textlayer.pan-txted').fill('Changed copy');
    await f.evaluate(()=>flushAll());
    await page.evaluate(()=>PALocalSave.syncNow());
    assert.match(readNoteJson(file(id)).pages[1].pageHtml,/Changed copy/);
    assert.deepEqual(readNoteJson(file('source')).pages,pages);
  }finally{await ctx.close();}
});
