// [webkit-ci] Stylus input on the real scrollable verse page.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {skip} from './helpers-note-link.mjs';
import {startBible,openBible} from './helpers-pen-replay.mjs';

async function checkInk(f){
  await f.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const result=await f.evaluate(()=>{
    const area=document.querySelector('.verse[data-n="1"] .bm-space').getBoundingClientRect();
    const list=document.getElementById('verses'),box=list.getBoundingClientRect();
    const placed=INK.placements().filter(p=>p.g.lang==='margin');
    return placed.map(({at,g})=>{
      const x=box.left+at.ox,y=box.top+at.oy-list.scrollTop;
      const canvas=INK.canvas,r=canvas.getBoundingClientRect();
      // PANote joins adjacent samples at their midpoint. Interior samples are Bézier
      // control points and can lie outside the ink, especially after a resize.
      const points=g.strokes[0].p;
      const joins=points.slice(1).map(([a,b],i)=>[(a+points[i][0])/2,(b+points[i][1])/2]);
      return {verse:g.verse,inArea:x>=area.left-1&&x+30*at.s<=area.right+1&&y>=area.top-1&&y<=area.bottom,
        painted:[points[0],...joins,points.at(-1)].every(([dx,dy])=>__pen.inked(canvas,(x+dx*at.s-r.left)*canvas.width/r.width,(y+dy*at.s-r.top)*canvas.height/r.height,4))};
    });
  });
  assert.deepEqual(result,[{verse:1,inArea:true,painted:true}]);
}

test('[webkit-ci] Bible writing stays inside the first verse across tablet rotation, compact view, undo and reload',{skip,timeout:90000},async()=>{
  const bib=await startBible();
  try{
    const ctx=await bib.browser.newContext({viewport:{width:1280,height:800},hasTouch:true});
    const {page,frame:f}=await openBible(bib,ctx);
    const area=await f.locator('.bm-space').first().boundingBox();
    assert.ok(area.width>=440&&area.height>=140);
    const shot=async name=>{if(process.env.BOOK_SHOT) await page.screenshot({path:process.env.BOOK_SHOT+'/'+name+'.png'});};
    await shot('Bible-live');
    await f.evaluate(async()=>{
      const r=document.querySelector('.bm-space').getBoundingClientRect(),x=r.right-66,y=r.top+45;
      await __pen.stroke({id:45,dt:12,pts:[[x,y],[x+8,y+16],[x+22,y-10],[x+30,y]]},(x,y)=>[x,y]);
    });
    await checkInk(f);
    await f.evaluate(()=>{INK.undo();if(INK.groups().length) throw Error('Undo failed');INK.redo();});
    await page.setViewportSize({width:820,height:1180});
    await checkInk(f);
    const growth=await f.evaluate(async()=>{
      const rect=()=>document.querySelector('.bm-space').getBoundingClientRect();
      const before=rect().height;
      for(let id=46;id<49;id++){
        const x=rect().left+20,y=rect().bottom-24;
        await __pen.stroke({id,dt:12,pts:[[x,y],[x+10,y+5]]},(x,y)=>[x,y]);
      }
      const delta=rect().height-before;
      if(INK.groups().length!==4) throw Error('Missing margin strokes');
      INK.undo();INK.undo();INK.undo();
      return delta;
    });
    assert.ok(growth<=1,'Writing inside the rotated margin grew it by '+growth);
    await f.evaluate(()=>document.getElementById('bm-write').click());
    await checkInk(f);
    await f.evaluate(()=>document.getElementById('bm-write').click());
    await page.setViewportSize({width:390,height:844});
    await checkInk(f);
    await shot('Bible-live-phone');
    await f.evaluate(()=>Promise.all([...inkSaves.values()].map(v=>v.run)));
    await page.close();
    const again=await openBible(bib,ctx);
    await checkInk(again.frame);
    await ctx.close();
  }finally{await bib.stop();}
});

test('[webkit-ci] Bible text-column handwriting stays clear of the new margin',{skip,timeout:90000},async()=>{
  const bib=await startBible();
  try{
    const ctx=await bib.browser.newContext({viewport:{width:1280,height:800},hasTouch:true});
    const {page,frame:f}=await openBible(bib,ctx);
    await page.setViewportSize({width:820,height:1180});
    const bounds=await f.evaluate(()=>{
      const toggle=document.getElementById('bm-write');
      toggle.click();
      const line=document.querySelector('.ven'),width=1190;
      INK.load([width-80,1].map(fx=>({verse:1,lang:'en',frame:'line',fx,fy:10,fw:width,
        strokes:[{p:[[0,0,.5],[55,5,.5]],w:2,c:'#000',t:'pen'}]})));
      toggle.click();
      const {at}=INK.placements()[0];
      return [document.getElementById('verses').getBoundingClientRect().left+at.ox+55*at.s,
        document.querySelector('.bm-space').getBoundingClientRect().left];
    });
    assert.ok(bounds[0]<bounds[1],'Old ink overlaps writing margin '+bounds);
    await ctx.close();
  }finally{await bib.stop();}
});
