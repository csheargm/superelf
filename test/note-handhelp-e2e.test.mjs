// [webkit-ci] The real Journal toolbar, emulated pen events, disk and canvas on reopen.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {skip,setup,teardown,newContext,openJournal,indexed} from './helpers-note-link.mjs';
import {installPen,journalStored} from './helpers-pen-replay.mjs';

test('[webkit-ci] handwriting help guides only new pen strokes and respects undo, redo and reload',{skip,timeout:60000},async t=>{
  await setup({from:'workspace/apps/notes'});t.after(teardown);
  const ctx=await newContext({viewport:{width:834,height:1112},hasTouch:true,isMobile:true,locale:'en-US'});
  try{
    const page=await ctx.newPage();
    page.setDefaultTimeout(7000);
    const f=await openJournal(page,{touch:true});
    await f.evaluate(()=>window.PATips?.dismiss());
    await f.locator('.panf [data-tool=pen]').tap();
    await installPen(f);
    // The same pen path, written by hand first and then repeated with a slight baseline drift.
    const write=xs=>f.evaluate(offsets=>{
      const r=document.querySelector('.pan-ink').getBoundingClientRect();
      return offsets.map(([x,y])=>{
        const target=__pen.send('pointerdown',x,y);
        const guide=document.querySelector('.pan-guide')?.getBoundingClientRect().top;
        __pen.send('pointermove',x+2,y+10,{target});
        __pen.send('pointermove',x,y+20,{target});
        __pen.send('pointerup',x,y+20,{target});
        return {guide,width:r.width};
      });
    },xs);
    const [raw]=await write([[200,310]]);
    assert.equal(raw.guide,undefined);
    const button=f.locator('.panf .pan-helpink');
    await button.tap();
    const dialog=f.locator('.pan-help');
    for(const name of ['guide','align','smooth']){
      const check=dialog.locator('[name='+name+']');
      assert.equal(await check.isChecked(),false);
      await check.tap();
    }
    await dialog.locator('button').tap();
    await dialog.waitFor({state:'detached'});
    const [first,next]=await write([[240,310],[270,313]]);
    assert.ok(first.guide>310&&Math.abs(next.guide-330)<1);
    await f.locator('.panf .pan-undo').tap();
    const flush=async()=>{
      const id=await f.evaluate(async()=>{await flushAll();return curId;});
      await indexed();await page.evaluate(()=>PALocalSave.syncNow());
      return id;
    };
    const id=await flush();
    assert.equal(journalStored().length,2);
    await f.locator('.panf .pan-redo').tap();
    await flush();
    const stored=journalStored();
    assert.equal(stored.length,3);
    const jitter=s=>(s[1][0]-s[0][0])*raw.width;
    assert.ok(Math.abs(jitter(stored[0])-2)<.2,'original stroke unchanged');
    assert.ok(Math.abs(jitter(stored[1])-1.2)<.2,'slight wobble softened');
    assert.equal(stored[1].at(-1)[1],stored[2].at(-1)[1],'nearby letters share one baseline');
    const reopened=await openJournal(page,{touch:true});
    await reopened.evaluate(id=>openEntry(id),id);
    await installPen(reopened);
    await reopened.waitForFunction(strokes=>{
      const ink=document.querySelector('.pan-ink');
      return strokes.every(s=>s.every(([x,y])=>__pen.inked(ink,x*ink.width,y*ink.width)));
    },stored);
    assert.equal(await reopened.locator('.pan-guide').count(),0);
    // Narrow viewports keep the same controls in More, accessible with a keyboard.
    await page.setViewportSize({width:390,height:844});
    await reopened.evaluate(()=>window.PATips?.dismiss());
    await reopened.locator('.panf-more').tap();
    await reopened.locator('.panf-menu [data-panf=handhelp]').tap();
    const guide=reopened.locator('.pan-help [name=guide]');
    await guide.waitFor();
    assert.equal(await guide.isChecked(),true,'the account keeps its choice on reopen');
    await guide.press('Space');
    assert.equal(await guide.isChecked(),false);
    await guide.press('Escape');
    await reopened.locator('.pan-help').waitFor({state:'detached'});
  }finally{await ctx.close();}
});

// A centered dialog and a pale active tile both passed functional checks in light mode.
test('[webkit-ci] Journal dark tablet keeps Handwriting help readable beside a moved bar',{skip,timeout:45000},async t=>{
  await setup({from:'workspace/apps/notes'});t.after(teardown);
  const ctx=await newContext({viewport:{width:834,height:1112},hasTouch:true,isMobile:true,colorScheme:'dark'});
  try{
    const page=await ctx.newPage();
    const f=await openJournal(page,{touch:true});
    await f.evaluate(()=>window.PATips?.dismiss());
    const button=f.locator('.panf .pan-helpink'), menu=f.locator('.pan-help');
    const gaps=[];
    for(const top of [false,true]){
      if(top){
        const b=await f.locator('.panf-mode').boundingBox();
        await page.mouse.move(b.x+22,b.y+22); await page.mouse.down();
        await page.mouse.move(b.x+22,b.y+6); await page.mouse.move(b.x+22,4,{steps:10}); await page.mouse.up();
      }
      await button.tap();
      const r=await button.boundingBox(), m=await menu.boundingBox();
      gaps.push(top?m.y-r.y-r.height:r.y-m.y-m.height);
      assert.ok(m.x>=0 && m.x+m.width<=834 && m.y>=0 && m.y+m.height<=1112);
      if(!top) await menu.locator('[name=guide]').tap();
      await menu.locator('button').tap();
      await menu.waitFor({state:'detached'});
    }
    const colors=await button.evaluate(b=>{
      const style=getComputedStyle(b), c=document.createElement('canvas').getContext('2d');
      return [style.color,style.backgroundColor].map(v=>{
        c.clearRect(0,0,1,1); c.fillStyle=v; c.fillRect(0,0,1,1);
        return [...c.getImageData(0,0,1,1).data];
      });
    });
    t.diagnostic(JSON.stringify({gaps,colors}));
    assert.ok(gaps.every(g=>g>=0&&g<=14),'next to the toolbar on either side');
    const [icon,tile]=colors;
    assert.ok(tile[3]<90||Math.max(...tile.slice(0,3))<150,'no bright active tile');
    assert.ok(Math.max(...icon.slice(0,3))>160,'visible icon');
  }finally{await ctx.close();}
});
