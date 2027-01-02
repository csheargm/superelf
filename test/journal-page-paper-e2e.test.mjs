// [webkit-ci] Page paper in a legacy multi-page Journal. Inspect real rendered pages, including the facing page and print.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {skip,setup,teardown,newContext,openJournal,notesDir,pageCmd} from './helpers-note-link.mjs';
import {readNoteJson} from '../lib/page-store.mjs';

const blue='#eaf2fb',white='#fdfdfb';
const waitPage=(f,n)=>f.waitForFunction(i=>pad.scroll.info().cur===i&&!pad.turning(),n);
async function templates(f){
  await f.locator('.panf-more').tap();
  await f.locator('.panf-menu [data-panf=paper]').tap();
  await f.locator('.pan-paperpop.on').waitFor();
}
async function surface(f){
  return f.evaluate(()=>{
    const ink=document.querySelector('.pan-ink'),box=ink.getBoundingClientRect();
    const r=document.createRange();
    r.selectNodeContents(document.querySelector('.pan-textlayer'));
    const text=r.getBoundingClientRect();
    const pixel=(c,x,y)=>[...c.getContext('2d').getImageData(c.width*x,c.width*y,1,1).data];
    return {left:text.left-box.left,top:text.top-box.top,words:r.toString(),
      mark:pixel(ink,.4,.5),paper:pixel(document.querySelector('.pan-bg'),.16,.16)};
  });
}

test('[webkit-ci] Journal changes just the chosen pages across save, rotation and print',{skip,timeout:90000},async t=>{
  await setup({from:'workspace/apps/notes'});t.after(teardown);
  const dir=notesDir(),file=dir+'/entry-paper.json',now=Date.now();
  fs.mkdirSync(dir,{recursive:true});
  const pages=[0,1,2].map(i=>({id:'p'+i,created:now,updated:now,images:[],pageHtml:'<div>Walk '+i+'</div>',
    strokes:[{id:'ink'+i,c:'#172d4f',w:.006,p:[[.3,.5,.5],[.5,.5,.5]]}]}));
  fs.writeFileSync(file,JSON.stringify({id:'paper',v:2,created:now,updated:now,template:'plain',bgColor:white,pages}));
  fs.writeFileSync(dir+'/journal.json',JSON.stringify({v:1,entries:[{id:'paper',title:'Trip',created:now,updated:now,pc:3}]}));
  const ctx=await newContext({viewport:{width:834,height:1194},hasTouch:true,locale:'en-US'});
  try{
    const page=await ctx.newPage();
    page.setDefaultTimeout(10000);
    const open=async()=>{
      const f=await openJournal(page,{touch:true});
      await f.evaluate(()=>{window.PATips?.dismiss();pad.goPage(0);});
      await waitPage(f,0);
      return f;
    };
    const f=await open(),before=await surface(f);
    assert.match(before.words,/Walk 0/);
    assert.ok(before.mark[3]>128);
    assert.deepEqual(before.paper,[253,253,251,255]);
    await pageCmd(f,'next');await waitPage(f,1);
    await templates(f);
    await f.locator('.pan-tpl[data-tpl=grid]').tap();
    await f.locator('.pan-bgsw[data-bg="'+blue+'"]').tap();
    await page.keyboard.press('Escape');
    assert.deepEqual((await surface(f)).paper,[234,242,251,255],'blue grid page visible');
    await pageCmd(f,'next');await waitPage(f,2);
    assert.ok(await f.locator('.pan-tpl[data-tpl=plain].on').count(),'the next page still uses its original template');
    assert.deepEqual((await surface(f)).paper,before.paper);
    await templates(f);
    await f.locator('.pst-th[data-id="cream-letter"]').tap();
    await page.keyboard.press('Escape');
    await f.evaluate(()=>flushAll());
    await page.evaluate(()=>PALocalSave.syncNow());
    const saved=readNoteJson(file);
    assert.equal(saved.template,'plain');
    assert.equal(saved.bgColor,white);
    assert.equal(saved.stationery,undefined);
    assert.equal(saved.pages[0].paper,undefined);
    assert.equal(saved.pages[1].paper.template,'grid');
    assert.equal(saved.pages[1].paper.bgColor,blue);
    assert.equal(saved.pages[2].paper.stationery.id,'cream-letter');
    for(const [i,pg] of saved.pages.entries()){
      assert.equal(pg.pageHtml,pages[i].pageHtml);
      assert.deepEqual(pg.strokes[0].p,pages[i].strokes[0].p);
    }
    const again=await open();
    assert.deepEqual(await surface(again),before,'first page text, ink and background unchanged');
    const colors=await again.evaluate(async()=>{
      await pad.printPrime();
      const {width,sheetH}=pad.printInfo();
      const cv=document.createElement('canvas');
      cv.width=width;cv.height=sheetH;
      const g=cv.getContext('2d');
      return [0,1,2].map(i=>{
        pad.printPage(i,g,1,sheetH,undefined,{k:1});
        return [...g.getImageData(100,120,1,1).data];
      });
    });
    assert.deepEqual(colors[0],[253,253,251,255]);
    assert.deepEqual(colors[1],[234,242,251,255]);
    assert.ok(colors[2][0]-colors[2][2]>10,'printed Cream Letter retains its warm paper');
    for(const id of ['guided-morning','guided-evening','guided-night']){
      await templates(again);
      const button=again.locator('.pst-th[data-id="'+id+'"]');
      await button.tap();
      await page.keyboard.press('Escape');
      await again.waitForFunction(key=>{
        const c=document.querySelector('.pan-bg'),g=c.getContext('2d');
        const d=g.getImageData(0,0,c.width,c.height*.17).data;
        let count=0;
        for(let i=0;i<d.length;i+=4) if(d[i+3]>128&&d[i]<155)count++;
        return count>100&&document.querySelector('.pst-th.on[data-id="'+key+'"]');
      },id);
      if(process.env.COVER_SHOTS) await again.locator('.pan-bg').first().screenshot({path:process.env.COVER_SHOTS+'/'+id+'-'+process.env.PA_E2E_ENGINE+'.png'});
    }
    await again.evaluate(()=>flushAll());
    await page.evaluate(()=>PALocalSave.syncNow());
    const changed=readNoteJson(file);
    assert.equal(changed.pages[0].paper.stationery.id,'guided-night');
    assert.deepEqual(changed.pages[0].strokes[0].p,pages[0].strokes[0].p);
    assert.equal(changed.pages[2].paper.stationery.id,'cream-letter');
    const back=await open();
    await templates(back);
    await back.locator('.pst-th.on[data-id="guided-night"]').waitFor();
    await page.keyboard.press('Escape');
    assert.ok((await surface(back)).mark[3]>128);
    await page.setViewportSize({width:1194,height:834});
    await back.waitForFunction(()=>{
      const c=document.querySelector('.pnsp-pic');
      if(!c?.width||!c.getBoundingClientRect().width) return false;
      const [r,g,b]=c.getContext('2d').getImageData(5,5,1,1).data;
      return r===234&&g===242&&b===251;
    });
  }finally{await ctx.close();}
});
