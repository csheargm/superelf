import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {waitFor} from './helpers-web.mjs';
import {skip,setup,teardown,newContext,openJournal,notesDir,showTopBar} from './helpers-note-link.mjs';

const year=new Date().getFullYear();
const file=id=>path.join(notesDir(),id?'entry-'+id+'.json':'journal.json');
const index=()=>JSON.parse(fs.readFileSync(file(),'utf8'));
before(async()=>{
  if(skip) return;
  await setup({from:path.join('workspace','apps','notes')});
  fs.mkdirSync(notesDir(),{recursive:true});
  const entries=[year-1,year].map(y=>{
    const id='entry'+y, created=new Date(y,0,1).getTime();
    fs.writeFileSync(file(id),JSON.stringify({pages:[1,2].map(i=>({id:'p'+i,strokes:[],images:[],pageHtml:'<div>Original '+y+' page '+i+'</div>'}))}));
    return {id,created,updated:created,title:'Year '+y};
  });
  fs.writeFileSync(file(),JSON.stringify({v:1,entries}));
});
after(teardown);
test('Journal shelf preserves annual entries and keeps new writing in its own custom journal', {skip,timeout:90000}, async()=>{
  const ctx=await newContext({viewport:{width:820,height:1180},hasTouch:true});
  try{
    const page=await ctx.newPage();
    const originals=index().entries.map(e=>[e,fs.readFileSync(file(e.id),'utf8')]);
    let f=await openJournal(page,{touch:true});
    const shelf=async()=>{
      await showTopBar(f);
      await f.locator('.pj-books').click({timeout:5000});
      await f.locator('.pj-library[open]').waitFor({timeout:5000});
    };
    const pick=async id=>{
      await f.locator('.pj-library [data-open="'+id+'"]').click({timeout:5000});
      await f.locator('.pj-library[open]').waitFor({state:'detached',timeout:5000});
    };
    await shelf();
    if(process.env.SHOT) await page.screenshot({path:path.join(process.env.SHOT,'shelf.jpg')});
    await f.evaluate(()=>{
      const patch=PAAppPrefs.patch;
      PAAppPrefs.patch=p=>p.journalPlaces?Promise.resolve({ok:false,error:'offline'}):patch(p);
    });
    await pick(year-1);
    await f.waitForFunction(()=>/阅读位置保存失败|Reading position not saved/.test(document.body.innerText));
    assert.match(await f.locator('.pan-textlayer:not([aria-hidden="true"])').innerText(),new RegExp('Original '+(year-1)));
    if(await f.evaluate(()=>typeof book!=='undefined'&&!!book)){
      assert.equal(await f.evaluate(()=>{
        const open=PAPrintRange.open;
        PAPrintRange.open=opts=>opts.entries().length;
        try{return openPrintRange();}finally{PAPrintRange.open=open;}
      }),2);
      await f.evaluate(()=>book.today());
      assert.equal(await f.evaluate(()=>pad.scroll.info().cur),1);
      assert.match(await f.locator('.pan-textlayer:not([aria-hidden="true"])').innerText(),new RegExp('Original '+year));
      await f.evaluate(()=>{ pad.goPage(0); PANoteDevice.noteScroll.set(true); });
      await f.locator('.pans-col .pans-pg[data-i="1"][data-d="0"]').first().waitFor();
      await f.evaluate(()=>{ const s=document.querySelector('.pan-stage'); s.scrollTop=s.scrollHeight; });
      const onSecond=()=>f.waitForFunction(()=>pad.scroll.position()?.i===1,null,{timeout:5000});
      await onSecond();
      assert.equal(await f.evaluate(()=>pad.scroll.info().cur),0);
      await shelf(); await pick(year-1);
      await shelf(); await pick(year);
      await onSecond();
      await f.evaluate(()=>PANoteDevice.noteScroll.set(false));
    }
    await shelf();
    await f.locator('.pj-library [data-new]').click();
    await f.locator('.pj-library input').fill('Ideas & plans');
    await f.locator('.pj-library form button').click();
    await f.locator('.pj-library[open]').waitFor({state:'detached',timeout:5000});
    // PANote can confirm the local save before the node has received the index.
    await waitFor(()=>index().journals?.length,'empty journal synced');
    assert.deepEqual(index().journals,['Ideas & plans']);
    assert.equal(index().entries.length,2);
    await f.locator('.pan-mtext').first().evaluate(b=>b.click());
    await f.locator('.pan-textlayer:not([aria-hidden="true"])').click({timeout:5000});
    await page.keyboard.type('An idea for tomorrow');
    await shelf(); await pick(year);
    assert.match(await f.locator('.pan-textlayer:not([aria-hidden="true"])').innerText(),new RegExp('Original '+year));
    await waitFor(()=>index().entries.some(e=>e.journal),'custom entry synced');
    assert.equal(index().entries.find(e=>e.journal)?.journal,'Ideas & plans');
    for(const [row,body] of originals){
      // The existing read path can backfill missing page counts and bookmarks.
      const kept=index().entries.find(e=>e.id===row.id);
      for(const [key,value] of Object.entries(row)) assert.deepEqual(kept[key],value);
      assert.equal(kept.journal,undefined);
      assert.equal(fs.readFileSync(file(row.id),'utf8'),body);
    }
    await page.reload(); f=await openJournal(page,{touch:true});
    assert.match(await f.locator('.pan-textlayer:not([aria-hidden="true"])').innerText(),/An idea for tomorrow/);
    await shelf(); await pick('j:Ideas & plans');
    assert.match(await f.locator('.pan-textlayer:not([aria-hidden="true"])').innerText(),/An idea for tomorrow/);
    assert.equal(await f.evaluate(()=>journalRows().length),1);
    // Delete from the drawer after a reload. The new blank belongs to the deleted note's book.
    assert.ok((await f.evaluate(()=>deleteById(curId))).ok);
    assert.equal(await f.evaluate(()=>S.shelf.active()),'j:Ideas & plans');
    await f.locator('.pan-mtext').first().evaluate(b=>b.click());
    await f.locator('.pan-textlayer:not([aria-hidden="true"])').click({timeout:5000});
    await page.keyboard.type('Another idea');
    await shelf(); await pick(year);
    await waitFor(()=>index().entries.some(e=>e.preview?.includes('Another idea')),'replacement entry');
    assert.equal(index().entries.find(e=>e.preview?.includes('Another idea')).journal,'Ideas & plans');
    if(await f.evaluate(()=>typeof SUMMARY_HOOKS!=='undefined')){
      const scopes=await f.evaluate(async()=>{
        const save=source=>SUMMARY_HOOKS.saveNote({title:'Summary',period:'2026-01',html:'<div>Ideas only</div>',quiet:true},source);
        const custom='j:Ideas & plans';
        await save(custom);
        const own=await SUMMARY_HOOKS.monthSummary('2026-01','Summary',custom);
        const mixed=await SUMMARY_HOOKS.monthSummary('2026-01','Summary','all');
        const result=await save('all');
        const row=entryById(result.id);
        return [own.text,mixed,!!row.journal,row.allJournals];
      });
      assert.deepEqual(scopes,['Ideas only',null,false,true]);
    }
    // Simulate a blank page left open on December 31 before this year's first writing.
    await f.evaluate(async()=>{
      await newEntry(null);
      blankAt=new Date(new Date().getFullYear()-1,11,31,23,59).getTime();
    });
    await f.locator('.pan-mtext').first().evaluate(b=>b.click());
    await f.locator('.pan-textlayer:not([aria-hidden="true"])').click({timeout:5000});
    await page.keyboard.type('First reflection');
    await f.evaluate(()=>pad.flush());
    const first=()=>index().entries.find(e=>e.preview?.includes('First reflection'));
    await waitFor(first,'first annual entry synced');
    assert.equal(first().journal,undefined);
    assert.equal(new Date(first().created).getFullYear(),year);
    assert.equal(await f.evaluate(()=>S.shelf.active()),String(year));
  }finally{await ctx.close();}
});
