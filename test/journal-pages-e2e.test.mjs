// [webkit-ci] Journal title + page navigation on a real PANote. Compare persisted page identities after a drag.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {skip,setup,teardown,newContext,openJournal,routeJournal,showTopBar,notesDir} from './helpers-note-link.mjs';
import {readNoteJson} from '../lib/page-store.mjs';

test('[webkit-ci] Journal title, lazy thumbnails and reordering survive reopen',{skip,timeout:60000},async t=>{
  await setup({from:'workspace/apps/notes'});t.after(teardown);
  const dir=notesDir(),now=Date.now();
  fs.mkdirSync(dir,{recursive:true});
  const pages=Array.from({length:12},(_,i)=>({id:'p'+i,pageHtml:'<div><span style="font-family:Georgia;font-size:24px">Winter walk '+(i+1)+'</span></div><div><br></div><div>The trail was quiet after the rain. A patch of sunlight came through the branches just as we reached the bend.</div>',images:[],strokes:[]}));
  pages[0].strokes.push({id:'ink',p:[[0.04,0.116],[0.27,0.117]],w:0.002,c:'#184143'});
  fs.writeFileSync(dir+'/entry-walk.json',JSON.stringify({id:'walkbook',template:'ruled',pages}));
  fs.writeFileSync(dir+'/journal.json',JSON.stringify({v:1,entries:[{id:'walk',title:'Draft',created:now,updated:now}]}));
  const ctx=await newContext({viewport:{width:834,height:1194},hasTouch:true,locale:'en-US'});
  try{
    const p=await ctx.newPage();
    p.setDefaultTimeout(6000);
    const f=await openJournal(p);
    await f.evaluate(async()=>{await openEntry('walk');pad.goPage(0);});
    await showTopBar(f);
    await p.setViewportSize({width:1180,height:820});
    await f.locator('.pnsp-pic').waitFor();
    for(const [selector,input] of [['.pnsp-pic',p.touchscreen],['.pan-ink',p.mouse]]){
      await showTopBar(f);
      await f.locator('.pan-hist').tap();
      const list=f.locator('.pac-drawerhost.on .pac-list');
      await list.waitFor();
      await list.locator('.pac-q').tap();
      assert.ok(await list.isVisible());
      const box=await f.locator(selector).boundingBox();
      const point=[box.x+box.width*.45,box.y+box.height*.52];
      if(input===p.mouse) await input.click(...point);else await input.tap(...point);
      await list.waitFor({state:'hidden'});
      assert.equal(await f.evaluate(()=>pad.inkBoxes().strokes.length),1);
      assert.equal(await f.evaluate(()=>pad.scroll.info().cur),0);
    }
    assert.equal(await f.locator('.pj-card,.pj-near').count(),0);
    await f.locator('.pnb-count').tap();
    assert.equal(await f.locator('.pj-near canvas').count(),12,'the strip fills back from the first page');
    assert.equal(await f.locator('.pj-near [aria-current]').getAttribute('data-position'),'1');
    const control=f.locator('.pnb-range');
    await control.hover({position:{x:8,y:22}}); // wait for stable bounds after rotation and keyboard dismissal
    const slider=await control.boundingBox();
    await p.mouse.move(slider.x+8,slider.y+slider.height/2);
    await p.mouse.down();
    await p.mouse.move(slider.x+slider.width*.8,slider.y+slider.height/2,{steps:12});
    await p.mouse.up();
    const pick=f.locator('.pnb-sheet.on .pj-near');
    await f.waitForFunction(()=>document.querySelector('.pnb-range').valueAsNumber>=9);
    const target=Number(await control.inputValue());
    assert.equal(await pick.locator('input').inputValue(),String(target));
    assert.equal(await pick.locator('[aria-current]').getAttribute('data-position'),String(target));
    assert.equal(await f.evaluate(()=>pad.scroll.info().cur),0);
    await f.locator('.pnb-sheet .pnb-x').tap();
    await p.setViewportSize({width:834,height:1194});
    await f.locator('.pnsp-pic').waitFor({state:'hidden'});
    assert.equal(await f.evaluate(()=>pad.scroll.info().cur),0);
    await f.locator('.pnb-count').tap();
    await f.locator('.pj-near [data-position="3"]').tap();
    await f.waitForFunction(()=>pad.scroll.info().cur===2&&!pad.turning());
    await f.locator('.pnb-count').tap();
    await f.locator('.pj-near input').fill('1');
    await f.locator('.pj-near .pj-jump').tap();
    await f.waitForFunction(()=>pad.scroll.info().cur===0&&!pad.turning());
    await showTopBar(f);
    await f.locator('.pan-htitle').tap();
    await f.locator('.pj-edit input').fill('A winter walk');
    await f.locator('.pj-edit .pj-done').tap();
    await f.locator('.pj-edit').waitFor({state:'detached'});
    assert.equal(await f.locator('.pan-htitle').textContent(),'A winter walk');
    const show=async()=>{
      await showTopBar(f);
      await f.locator('.pj-grid').tap();
      await f.waitForFunction(()=>document.querySelector('.pj-card canvas')?.width>0,null,{timeout:5000});
    };
    await show();
    assert.equal(await f.locator('.pj-card canvas').last().getAttribute('width'),'0');
    if(process.env.JR_SHOTS) await p.screenshot({path:process.env.JR_SHOTS+'-pages.png'});
    await f.locator('[data-page="1"]').tap();
    assert.match(await f.locator('.pan-textlayer:not([aria-hidden])').textContent(),/^Winter walk 2The trail/);
    await show();
    const handle=await f.locator('.pj-card [data-grip]').first().boundingBox();
    const dest=await f.locator('[data-page="2"]').boundingBox();
    await p.mouse.move(handle.x+15,handle.y+15);
    await p.mouse.down();
    await p.mouse.move(dest.x+30,dest.y+25,{steps:6});
    // A second pointer (a finger while the mouse drags) lifts over another card: the drag is not its to end.
    await f.locator('[data-page="4"]').evaluate(card=>{
      const box=card.getBoundingClientRect(), at={clientX:box.x+30,clientY:box.y+25,pointerId:4242,isPrimary:true,pointerType:'touch',bubbles:true};
      for(const type of ['pointermove','pointerup']) card.dispatchEvent(new PointerEvent(type,at));
    });
    assert.equal(await f.locator('.pj-pages .pj-card[data-drag]').count(),1,'the drag is still held by its own pointer');
    assert.equal(await f.locator('.pj-card[data-after] [data-page]').getAttribute('data-page'),'2','the drop mark stays where the dragging pointer is');
    await p.mouse.up();
    await f.locator('.pan-flash.on').filter({hasText:/Page moved|页面已移动/}).waitFor();
    assert.match(await f.locator('.pan-textlayer:not([aria-hidden])').textContent(),/^Winter walk 1The trail/);
    await p.evaluate(()=>PALocalSave.syncNow());
    const saved=readNoteJson(dir+'/entry-walk.json').pages;
    assert.deepEqual(saved.map(page=>page.id),['p1','p2','p0',...pages.slice(3).map(page=>page.id)]);
    assert.equal(saved[2].strokes[0].id,'ink');
    const again=await openJournal(p);
    await again.evaluate(async()=>{await openEntry('walk');pad.goPage(2);});
    assert.equal(await again.locator('.pan-htitle').textContent(),'A winter walk');
    assert.match(await again.locator('.pan-textlayer:not([aria-hidden])').textContent(),/^Winter walk 1The trail/);
    await showTopBar(again);
    if(process.env.JR_SHOTS) await p.screenshot({path:process.env.JR_SHOTS+'-title.png'});
    await p.addInitScript(()=>{try{localStorage.setItem('pa_notescroll','1');}catch{}});
    const scroll=await openJournal(p);
    await scroll.evaluate(async()=>{await openEntry('walk');pad.goPage(0);});
    await scroll.waitForSelector('.pans-col');
    await scroll.locator('.pan-stage').evaluate(el=>{el.scrollTop=el.scrollHeight/2;});
    await scroll.waitForFunction(()=>pad.scroll.position()?.i>0);
    const visible=await scroll.evaluate(()=>pad.scroll.position().i);
    await scroll.locator('.pnb-count').tap();
    await scroll.locator('.pj-shortcuts button').last().tap();
    assert.equal(await scroll.locator('.pj-pages [aria-current]').getAttribute('data-page'),String(visible));
  }finally{await ctx.close();}
});

test('[webkit-ci] A title entered before the first line creates one journal entry',{skip,timeout:60000},async t=>{
  await setup({from:'workspace/apps/notes'});t.after(teardown);
  const ctx=await newContext({viewport:{width:390,height:844},hasTouch:true,locale:'en-US'});
  try{
    const page=await ctx.newPage();
    page.setDefaultTimeout(6000);
    const f=await openJournal(page);
    await f.locator('.pnb-count').tap();
    await f.locator('.pj-shortcuts button').first().tap();
    await f.locator('.pj-edit input').fill('Before breakfast');
    await f.locator('.pj-edit input').press('Enter');
    await f.locator('.pj-edit').waitFor({state:'detached'});
    await f.locator('.pnb-count').tap();
    await f.locator('.pj-shortcuts button').last().tap();
    await f.locator('.pj-pages .pj-done').tap();
    await showTopBar(f);
    if(process.env.JR_SHOTS) await page.screenshot({path:process.env.JR_SHOTS+'-phone.png'});
    await page.evaluate(()=>PALocalSave.syncNow());
    const {entries}=JSON.parse(fs.readFileSync(notesDir()+'/journal.json'));
    assert.equal(entries.length,1);
    assert.equal(entries[0].title,'Before breakfast');
    const again=await openJournal(page);
    await again.evaluate(id=>openEntry(id),entries[0].id);
    assert.equal(await again.locator('.pan-htitle').textContent(),'Before breakfast');
  }finally{await ctx.close();}
});

test('[webkit-ci] A title whose list save fails keeps the editor open with the reason, and saves on retry',{skip,timeout:60000},async t=>{
  await setup({from:'workspace/apps/notes'});t.after(teardown);
  const dir=notesDir(),now=Date.now();
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(dir+'/entry-walk.json',JSON.stringify({id:'walkbook',pages:[{id:'p0',pageHtml:'<div>Walk</div>',images:[],strokes:[]}]}));
  fs.writeFileSync(dir+'/journal.json',JSON.stringify({v:1,entries:[{id:'walk',title:'Draft',created:now,updated:now}]}));
  const ctx=await newContext({viewport:{width:390,height:844},hasTouch:true,locale:'en-US'});
  try{
    const p=await ctx.newPage();
    p.setDefaultTimeout(6000);
    const f=await openJournal(p);
    await f.evaluate(async()=>{await openEntry('walk');pad.goPage(0);});
    await showTopBar(f);
    await f.locator('.pan-htitle').tap();
    await f.locator('.pj-edit input').fill('A winter walk');
    // The journal list write is refused, as when the node is unreachable; every other write goes through.
    await f.evaluate(()=>{
      const write=DATA.write;
      window.listSaves=()=>{ DATA.write=write; };
      DATA.write=(path,text)=>path===IDX_PATH?Promise.resolve({ok:false,error:'list is down'}):write(path,text);
    });
    await f.locator('.pj-edit .pj-done').tap();
    await f.locator('.pj-edit [role=alert]').filter({hasText:'list is down'}).waitFor();
    assert.equal(await f.locator('.pj-edit').evaluate(d=>d.open&&!d.inert),true,'still open and usable');
    const alert=await f.locator('.pj-edit [role=alert]').boundingBox();
    assert.ok(alert.x>=0&&alert.x+alert.width<=390&&alert.height>0,'the reason is on screen');
    if(process.env.JR_SHOTS) await p.screenshot({path:process.env.JR_SHOTS+'-title-fail.png'});
    assert.equal(JSON.parse(fs.readFileSync(dir+'/journal.json')).entries[0].title,'Draft');
    await f.evaluate(()=>window.listSaves());
    await f.locator('.pj-edit .pj-done').tap();
    await f.locator('.pj-edit').waitFor({state:'detached'});
    assert.equal(await f.locator('.pan-htitle').textContent(),'A winter walk');
    await p.evaluate(()=>PALocalSave.syncNow());
    assert.equal(JSON.parse(fs.readFileSync(dir+'/journal.json')).entries[0].title,'A winter walk');
  }finally{await ctx.close();}
});

test('[webkit-ci] the last page fills the strip and previews never block opening',{skip,timeout:45000},async t=>{
  await setup({from:'workspace/apps/notes'});t.after(teardown);
  const dir=notesDir(),now=Date.now();
  fs.mkdirSync(dir,{recursive:true});
  const pages=Array.from({length:120},(_,i)=>({id:'p'+i,pageHtml:'<div>Page '+(i+1)+'</div>',images:[],strokes:[]}));
  pages[115].images.push({id:'red',path:'uploads/preview.png',x:.2,y:.2,w:.5,h:.5});
  fs.writeFileSync(dir+'/entry-last.json',JSON.stringify({id:'last',template:'ruled',pages}));
  fs.writeFileSync(dir+'/journal.json',JSON.stringify({v:1,entries:[{id:'last',title:'Book',created:now,updated:now,pc:120}]}));
  const ctx=await newContext({viewport:{width:834,height:1194},hasTouch:true});
  try{
    const p=await ctx.newPage();
    const red=await p.evaluate(()=>{
      const cv=document.createElement('canvas'),g=cv.getContext('2d');
      g.fillStyle='red';g.fillRect(0,0,cv.width,cv.height);
      return cv.toDataURL().split(',')[1];
    });
    fs.mkdirSync(dir+'/../../uploads',{recursive:true});
    fs.writeFileSync(dir+'/../../uploads/preview.png',Buffer.from(red,'base64'));
    await p.addInitScript(()=>{
      const fetch=window.fetch,gate=new Promise(resolve=>{window.releasePhoto=resolve;});
      window.fetch=async function(url,...args){
        if(String(url).includes('/api/data/uploads/preview.png')) await gate;
        return fetch.call(this,url,...args);
      };
    });
    const f=await openJournal(p);
    await f.evaluate(async()=>{await openEntry('last');pad.goPage(119);});
    await f.waitForFunction(()=>pad.scroll.info().cur===119);
    const result=await f.evaluate(()=>{
      const first=pad.printPage, drawn=window.__drawn=[];
      pad.printPage=(i,...args)=>{drawn.push(i);return first(i,...args);};
      document.querySelector('.pnb-count').click();
      const strip=document.querySelector('.pnb-sheet.on .pj-strip');
      return {drawn:drawn.length,pages:[...strip.children].map(t=>+t.dataset.position),
        gap:strip.getBoundingClientRect().right-strip.lastChild.getBoundingClientRect().right};
    });
    assert.equal(result.drawn,0);
    assert.ok(result.pages.length>=8&&Math.abs(result.gap)<2);
    assert.deepEqual(result.pages,result.pages.map((_,i)=>121-result.pages.length+i));
    await f.waitForFunction(()=>[...document.querySelectorAll('.pj-strip canvas')].every(cv=>cv.getContext('2d').getImageData(3,3,1,1).data[3]));
    await p.evaluate(()=>window.releasePhoto());
    await f.waitForFunction(()=>{
      const cv=document.querySelector('.pj-strip [data-position="116"] canvas');
      const [r,g,b]=cv.getContext('2d').getImageData(50,50,1,1).data;
      return r>220&&g<40&&b<40;
    },null,{timeout:5000});
    const slider=f.locator('.pnb-range');
    await slider.press('End');
    await f.evaluate(()=>{window.__drawn.length=0;});
    for(let i=0;i<4;i++) await slider.press('ArrowLeft');
    await f.waitForFunction(()=>document.querySelector('.pj-strip [data-position="112"] canvas')?.getContext('2d').getImageData(3,3,1,1).data[3]);
    assert.deepEqual(await f.evaluate(()=>window.__drawn),[111],'only the new thumbnail was drawn');
    await f.locator('.pj-strip [data-position="118"]').tap();
    await f.waitForFunction(()=>pad.scroll.info().cur===117&&!pad.turning());
  }finally{await ctx.close();}
});

test('[webkit-ci] cold strip shows older Journal entries when idle fill has not reached them',{skip,timeout:45000},async t=>{
  await setup({from:'workspace/apps/notes'});t.after(teardown);
  const dir=notesDir(),now=Date.now();
  fs.mkdirSync(dir,{recursive:true});
  const entries=Array.from({length:127},(_,i)=>{
    const id='day'+(i+1),created=now-(126-i)*1000;
    const pages=[{id:'p'+i,pageHtml:'<div>Entry '+id+'</div>',images:[],strokes:[]}];
    fs.writeFileSync(dir+'/entry-'+id+'.json',JSON.stringify({v:2,id,template:'ruled',pages}));
    return {id,title:id,created,updated:created,pc:1};
  });
  fs.writeFileSync(dir+'/journal.json',JSON.stringify({v:1,entries:entries.reverse()}));
  const ctx=await newContext({viewport:{width:834,height:1194},hasTouch:true});
  try{
    await routeJournal(ctx,html=>html.replace('function fillSoon(ms){','function fillSoon(ms){return;'));
    const p=await ctx.newPage(),f=await openJournal(p);
    await f.evaluate(async()=>{await openEntry('day127');document.querySelector('.pnb-count').click();});
    const start=Date.now();
    await f.locator('.pnb-range').fill('17');
    const tile='.pj-strip [data-position="17"]';
    await f.waitForFunction(s=>document.querySelector(s)?.hasAttribute('aria-current'),tile);
    await f.waitForFunction(()=>{
      const cards=[...document.querySelectorAll('.pj-strip button')];
      return cards.length===8&&cards.every(b=>b.querySelector('canvas')?.getContext('2d').getImageData(3,3,1,1).data[3]);
    },null,{timeout:5000});
    console.log('Cold strip painted in',Date.now()-start,'ms');
    assert.equal(await f.evaluate(()=>curId),'day127');
    const box=await f.locator(tile).boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2;
    if(ctx.browser().browserType().name()==='chromium'){
      const session=await ctx.newCDPSession(p);
      const touch=(type,offset)=>session.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x:x-offset,y}]});
      await touch('touchStart',0);
      for(let i=1;i<=10;i++) await touch('touchMove',i*16);
      await touch('touchEnd');
    }else{
      await p.mouse.move(x,y);await p.mouse.down();
      await p.mouse.move(x-160,y,{steps:10});await p.mouse.up();
    }
    await f.waitForFunction(()=>document.querySelector('.pj-strip [aria-current]')?.dataset.position==='19',null,{timeout:3000});
    assert.equal(await f.locator('.pnb-range').inputValue(),'19');
    assert.equal(await f.evaluate(()=>curId),'day127','browsing does not open a page');
    await f.evaluate(()=>{
      window.tileClicks=[];
      document.addEventListener('click',e=>window.tileClicks.push(e.target.closest('[data-position]')?.dataset.position),true);
    });
    await f.locator(tile).tap();
    await f.waitForFunction(()=>curId==='day17'&&document.querySelector('.pan-textlayer').textContent.includes('Entry day17'));
    assert.deepEqual(await f.evaluate(()=>window.tileClicks),['17'],'one activation and no click through to the paper');
  }finally{await ctx.close();}
});
