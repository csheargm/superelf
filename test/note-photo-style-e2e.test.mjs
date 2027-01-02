// [webkit-ci] A real upload, styled on the page, then opened again from disk.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { skip, setup, teardown, newContext, openJournal, notesDir, drawMode } from './helpers-note-link.mjs';
import { waitFor } from './helpers-web.mjs';
import { readNoteJson } from '../lib/page-store.mjs';

before(async()=>{if(!skip) await setup({from:path.join('workspace','apps','notes')});});
after(teardown);

function saved(){
  if(!fs.existsSync(notesDir())) return;
  for(const file of fs.readdirSync(notesDir()).filter(f=>/^entry-.*\.json$/.test(f))){
    try{
      const images=readNoteJson(path.join(notesDir(),file)).pages[0].images;
      if(images.length) return images;
    }catch{ /* wait for the save to finish */ }
  }
}
async function upload(page,f){
  const png=await page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=400;c.height=300;
    const x=c.getContext('2d');
    x.fillStyle='#ce5134';x.fillRect(0,0,400,300);
    x.fillStyle='#35728a';x.fillRect(0,0,400,72);
    return c.toDataURL().split(',')[1];
  });
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),f.locator('.panf-photo').tap()]);
  assert.ok(chooser.isMultiple());
  assert.equal(await f.locator('.pan-photopop').isVisible(),false);
  await chooser.setFiles({name:'scene.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await f.getByText('原图',{exact:true}).click();
  await waitFor(()=>saved()?.[0],'uploaded photo saved',{timeoutMs:15000});
}
async function select(f,im){
  await drawMode(f);
  await f.evaluate(async()=>{PATips.dismiss();await pad.printPrime(4000);});
  const select=f.locator('.pan-tool[data-tool=select]');
  if(await select.isVisible()) await select.tap();
  else{
    await f.locator('.panf-more').tap();
    await f.locator('.panf-menu [data-panf=select]').tap();
  }
  const r=await f.locator('.pan-ink').boundingBox();
  const tap=(x,y)=>f.page().touchscreen.tap(r.x+x*r.width,r.y+y*r.width);
  await tap(im.x+im.w/2,im.y+im.h/2);
  await tap(im.x+im.w,im.y);
  await f.locator('.pan-imgpop.on [data-img=style]').tap();
  return f.locator('.pan-photo-style[open]');
}
async function pixels(f,im){
  return f.evaluate(im=>{
    const sample=c=>[...c.getContext('2d').getImageData(c.width*(im.x+im.w/2),c.width*(im.y+im.h/2),1,1).data];
    const cv=document.createElement('canvas'), info=pad.printInfo();
    cv.width=info.width; cv.height=info.sheetH;
    pad.printPage(0,cv.getContext('2d'),1,cv.height);
    return [sample(document.querySelector('.pan-ink')),sample(cv)];
  },im);
}

test('Journal photo style preserves the original and survives reopening, printing and reset',{skip,timeout:90000},async()=>{
  const ctx=await newContext({viewport:{width:820,height:1180},hasTouch:true,isMobile:true});
  try{
    const errors=[];
    const newPage=async()=>{
      const tab=await ctx.newPage();
      tab.setDefaultTimeout(9000);
      tab.on('pageerror',e=>errors.push(e.message));
      return tab;
    };
    let page=await newPage();
    let f=await openJournal(page);
    await upload(page,f);
    const im=saved()[0];
    let d=await select(f,im);
    await d.locator('[name=frame]').selectOption('instant');
    await d.locator('[name=edge]').selectOption('tape');
    await d.locator('[name=filter]').selectOption('mono');
    await d.locator('[name=shadow]').check();
    await d.locator('[name=angle]').fill('-7');
    await d.locator('[name=caption]').fill('Sunset!');
    await d.locator('[name=caption]').press('Backspace');
    const shot=async name=>{if(process.env.PHOTO_SHOT) await page.screenshot({path:path.join(process.env.PHOTO_SHOT,'journal-photo-'+name+'-'+process.env.PA_E2E_ENGINE+'.png')});};
    await shot('style');
    await d.locator('[value=apply]').click();
    await waitFor(()=>saved()?.[0]?.photoStyle,'style saved without a new upload');
    const styled=saved()[0];
    assert.deepEqual(styled.photoStyle,{frame:'instant',edge:'tape',filter:'mono',angle:-7,shadow:true,caption:'Sunset'});
    for(const k of ['path','w','h','x','y']) assert.equal(styled[k],im[k]);
    await f.evaluate(async()=>{await flushAll();await PAAppPrefs.whenIdle();});
    // Reopen on the same device without navigating over WebKit's in-flight offline prefetch.
    await page.close();
    page=await newPage();
    await page.setViewportSize({width:390,height:844});
    let downloads=0;
    page.on('request',r=>{if(new URL(r.url()).pathname==='/api/data/'+im.path) downloads++;});
    f=await openJournal(page);
    await f.waitForFunction(()=>pad.printInfo().pages[0]?.images===1);
    await f.evaluate(()=>pad.printPrime(4000));
    await shot('reopened');
    for(const [r,g,b,a] of await pixels(f,im)){
      assert.equal(a,255);
      assert.ok(r>60&&r<170&&r===g&&g===b,'both page and print show the gray photo');
    }
    d=await select(f,im);
    assert.equal(await d.locator('[name=caption]').inputValue(),'Sunset');
    await d.locator('[name=frame]').selectOption('round');
    await d.locator('[name=edge]').selectOption('corners');
    await d.locator('[name=filter]').selectOption('vintage');
    const preview=await d.locator('canvas').evaluate(c=>
      [...c.getContext('2d').getImageData(c.width/2,c.height/2,1,1).data]);
    assert.ok(preview[0]>preview[2],'vintage tone shown in the preview');
    assert.ok(await d.evaluate(el=>el.scrollWidth<=el.clientWidth),'the phone dialog has no horizontal overflow');
    await shot('phone');
    await d.locator('[value=cancel]').click();
    await f.evaluate(()=>flushAll());
    assert.deepEqual(saved()[0],styled,'cancel keeps the saved style');
    d=await select(f,im);
    await d.locator('[value=reset]').click();
    await d.locator('[value=apply]').click();
    await waitFor(()=>saved()?.[0]?.id!==styled.id&&saved()?.[0]?.path===im.path,'restored original placement');
    assert.equal(saved()[0].photoStyle,undefined);
    for(const [r,g,b] of await pixels(f,im)) assert.ok(r>g+60&&r>b+60,'original color restored');
    await f.evaluate(()=>pad.addPage());
    await f.waitForFunction(()=>pad.scroll.info().cur===1&&!pad.turning());
    for(const i of [0,1,0]){
      await f.evaluate(n=>pad.goPage(n),i);
      await f.waitForFunction(n=>pad.scroll.info().cur===n&&!pad.turning(),i);
      if(!i)for(const [r,g,b] of await pixels(f,im)) assert.ok(r>g+60&&r>b+60,'cached photo painted on return');
    }
    assert.equal(downloads,0,'reopening and returning to the page use the device copy');
    // Phone at fit width. A tap on ⋯ still opens the menu, a drag resizes.
    await drawMode(f);
    await f.evaluate(()=>{PATips.dismiss();document.querySelector('.pan-tool[data-tool=select]').click();});
    const box=await f.locator('.pan-ink').boundingBox();
    await page.touchscreen.tap(box.x+(im.x+im.w/2)*box.width,box.y+(im.y+im.h/2)*box.width);
    for(const [sx,sy] of [[-1,-1],[1,-1],[-1,1],[1,1]]){
      const old=saved()[0];
      await f.evaluate(({old,sx,sy})=>{
        const ink=document.querySelector('.pan-ink'),r=ink.getBoundingClientRect();
        // Check actual blue pixels well outside the old 7 page-pixel radius.
        const px=(old.x+(sx>0?old.w:0))*r.width-sx*7;
        const py=(old.y+(sy>0?old.h:0))*r.width-sy*4;
        const [red,green,blue]=ink.getContext('2d').getImageData(px*ink.width/r.width,py*ink.height/r.height,1,1).data;
        if(!(blue>190&&red<100&&green<165)) throw Error('missing enlarged blue handle');
        const x=r.left+(old.x+(sx>0?old.w:0))*r.width-sx*14;
        const y=r.top+(old.y+(sy>0?old.h:0))*r.width-sy*8;
        for(const [type,k] of [['pointerdown',0],['pointermove',1],['pointerup',1]]){
          ink.dispatchEvent(new PointerEvent(type,{pointerId:31,pointerType:'touch',isPrimary:true,bubbles:true,cancelable:true,
            buttons:type==='pointerup'?0:1,clientX:x-k*sx*12,clientY:y-k*sy*12*old.h/old.w}));
        }
      },{old,sx,sy});
      await waitFor(()=>saved()?.[0]?.w<old.w-.01,'corner shrank photo '+sx+','+sy);
      const next=saved()[0];
      assert.ok(Math.abs(next.h/next.w-old.h/old.w)<.003);
      for(const [sign,a,b] of [[sx,'x','w'],[sy,'y','h']])
        assert.ok(Math.abs(next[a]-old[a]+(sign<0?next[b]-old[b]:0))<.001,'opposite corner fixed');
      assert.equal(await f.locator('.pan-imgpop.on').count(),0);
    }
    assert.deepEqual(errors,[]);
  }finally{await ctx.close();}
});

test('phone: one photo tap in either mode, Scan in More, old photos leave the toolbar',{skip,timeout:60000},async()=>{
  const ctx=await newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  try{
    const page=await ctx.newPage();
    page.setDefaultTimeout(7000);
    await page.addInitScript(()=>localStorage.setItem('pa_inkclip',JSON.stringify({img:{path:'old.png',w:.2,h:.2}})));
    const f=await openJournal(page);
    await f.evaluate(()=>PAAppPrefs.patch({tipsSeen:PATips.registered().map(t=>t.id)}));
    await drawMode(f);
    assert.equal(await f.locator('.panf .pan-pastebtn').isVisible(),false);
    const pick=async(selector,multiple)=>{
      const [chooser]=await Promise.all([page.waitForEvent('filechooser'),f.locator(selector).tap()]);
      assert.equal(chooser.isMultiple(),multiple);
      assert.equal(await f.locator('.pan-photopop').isVisible(),false);
      await chooser.setFiles([]);
    };
    await f.locator('.panf-more').tap();
    await f.locator('.panf-menu [data-panf=highlighter]').tap();
    await f.locator('.pan-tool[data-tool=highlighter].on').waitFor({state:'attached'});
    for(const mode of ['draw','text']){
      if(mode==='text') await f.locator('.panf-mode').tap();
      await f.locator('.panf[data-mode='+mode+']').waitFor();
      assert.ok((await f.locator('.panf').boundingBox()).height<=56,'one row');
      await pick('.panf-photo',true);
    }
    await page.setViewportSize({width:820,height:1180});
    await f.waitForFunction(()=>innerWidth===820);
    for(const mode of ['text','draw']){
      if(mode==='draw') await drawMode(f);
      assert.ok((await f.locator('.panf').boundingBox()).height<=56,'one tablet row in '+mode);
    }
    for(const source of ['camera','scan']){
      await f.locator('.panf-more').tap();
      await pick('.panf-menu [data-panf='+source+']',false);
    }
  }finally{await ctx.close();}
});
