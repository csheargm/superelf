// [webkit-ci] Shared writing controls through the live Journal editor and its real save path.
import {readNoteJson} from '../lib/page-store.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {setup,teardown,newContext,openJournal,textMode,drawMode,wordAt,pageCmd,notesDir,skip} from './helpers-note-link.mjs';

test('[webkit-ci] PANote fonts, free text, draw-to-type and advanced pages survive reload',{skip,timeout:60000},async t=>{
  await setup({from:'workspace/apps/notes'}); t.after(teardown);
  const ctx=await newContext({viewport:{width:1280,height:900}});
  try{
    const page=await ctx.newPage();
    const f=await openJournal(page);
    page.setDefaultTimeout(10000);
    await textMode(f);
    const text=f.locator('.pan-textlayer.pan-txted');
    const pick=async key=>{
      await f.locator('.panf-more').click();
      await f.locator('[data-panf="'+key+'"]').click();
    };
    const action=async (name,at)=>{
      await pageCmd(f,'advanced');
      const d=f.locator('.pan-page-dialog');
      if(at) await d.locator('input').fill(String(at));
      await d.locator('button[value="'+name+'"]').click();
      await d.waitFor({state:'detached'});
      await f.evaluate(()=>flushAll());
    };
    const font=f.locator('.pan-font');
    if(!await font.isVisible()) await pick('fmt');
    await text.click({position:{x:80,y:26}});
    await font.dispatchEvent('pointerdown'); await font.selectOption('Courier');
    await page.keyboard.type('First');
    assert.match(await text.evaluate(el=>getComputedStyle(getSelection().anchorNode.parentElement).fontFamily),/Courier/);
    await text.evaluate(el=>{
      el.replaceChildren();
      el.focus(); document.execCommand('insertHTML',false,'<div>Original</div>');
      getSelection().selectAllChildren(el.firstChild);
    });
    await font.dispatchEvent('pointerdown'); await font.selectOption('Georgia');
    await f.locator('.pan-fbox').click();
    await text.click({position:{x:220,y:230}});
    await page.keyboard.type('Floating');
    const box=text.locator('[data-pan-box]');
    assert.equal(await box.textContent(),'Floating');
    const drag=async(label,dx,dy)=>{
      const r=await f.getByRole('button',{name:label,exact:true}).boundingBox();
      await page.mouse.move(r.x+22,r.y+22); await page.mouse.down();
      await page.mouse.move(r.x+22+dx,r.y+22+dy,{steps:5}); await page.mouse.up();
    };
    const before=await box.boundingBox();
    await drag('Move text box',60,55);
    const moved=await box.boundingBox();
    assert.ok(Math.abs(moved.x-before.x-60)<10&&Math.abs(moved.y-before.y-55)<3,'follows the drag');
    await text.click({position:{x:36,y:168}});
    await box.click();
    await drag('Resize text box',86,0);
    assert.ok((await box.boundingBox()).width>moved.width+65,'dragging the corner widens the box');
    const coords=await box.getAttribute('data-pan-box');
    const width=await box.getAttribute('data-pan-width');
    assert.ok(+width>40);
    await drawMode(f);
    const gestures=await f.evaluate(()=>{
      const target=document.createElement('div');
      let edits=0;
      PANoteWriting.doubleTap(target,()=>true,()=>edits++,350);
      const fire=(type,x=5)=>target.dispatchEvent(new PointerEvent('pointer'+type,{pointerType:'touch',isPrimary:true,pointerId:1,clientX:x}));
      fire('down'); fire('cancel'); fire('down'); fire('up');
      fire('down'); fire('move',40); fire('up'); fire('down'); fire('up');
      const before=edits;
      fire('down'); fire('up');
      return [before,edits];
    });
    assert.deepEqual(gestures,[0,1]);
    const dot=await wordAt(page,f,'Original');
    await page.mouse.click(dot.x,dot.y);
    await f.locator('.pan-undo:visible').first().click();
    const point=await wordAt(page,f,'Floating');
    await page.mouse.dblclick(point.x,point.y);
    await text.waitFor();
    assert.ok(await box.evaluate(el=>el.contains(getSelection().anchorNode)));
    await drawMode(f);
    await f.locator('.pan-redo:visible').first().click();
    await textMode(f);
    await action('duplicate');
    assert.equal(await box.textContent(),'Floating');
    await action('copy'); await action('paste',1);
    await action('insert',1);
    assert.equal(await text.textContent(),'');
    await action('cut');
    await action('paste',5);
    const id=await f.evaluate(async()=>{await flushAll();return curId;});
    await page.evaluate(()=>PALocalSave.syncNow());
    const pages=readNoteJson(notesDir()+'/entry-'+id+'.json').pages;
    assert.equal(pages.length,4);
    assert.equal(new Set(pages.map(p=>p.id)).size,4);
    assert.deepEqual(pages.map(p=>p.strokes.length),[1,1,1,0],'single dot survives, double-click leaves none, cut moves blank page last');
    assert.equal(new Set(pages.slice(0,3).map(p=>p.strokes[0].id)).size,3);
    const again=await openJournal(page);
    await again.evaluate(id=>openEntry(id),id);
    await textMode(again);
    const saved=again.locator('.pan-textlayer.pan-txted');
    assert.equal(await saved.locator('[data-pan-box]').getAttribute('data-pan-box'),coords);
    assert.equal(await saved.locator('[data-pan-box]').getAttribute('data-pan-width'),width);
    assert.match(await saved.locator('span').first().evaluate(el=>getComputedStyle(el).fontFamily),/Georgia/);
  }finally{await ctx.close();}
});

for(const scroll of [false,true]){
  test('[webkit-ci] Journal desktop double-click edits the clicked word in '+(scroll?'scroll':'single-page')+' mode',{skip,timeout:30000},async t=>{
    await setup({from:'workspace/apps/notes'}); t.after(teardown);
    const ctx=await newContext({viewport:{width:820,height:970}});
    t.after(()=>ctx.close());
    const page=await ctx.newPage();
    if(scroll) await page.addInitScript(()=>{try{localStorage.setItem('pa_notescroll','1');}catch{}});
    const f=await openJournal(page);
    if(scroll) await f.waitForSelector('.pans-col');
    await textMode(f);
    const text=f.locator('.pan-textlayer.pan-txted');
    await text.fill('Original');
    await drawMode(f);
    // Desktop Draw includes Select and Eraser. Both must switch tools and focus the clicked word.
    for(const tool of ['select','erase']){
      await f.locator('.pan-tool[data-tool="'+tool+'"]:visible').first().click();
      const word=await wordAt(page,f,'Original');
      await page.mouse.dblclick(word.x,word.y);
      assert.ok(await text.isVisible(),tool+' double-click switches to text');
      await page.keyboard.type('X');
      assert.match(await text.textContent(),/^Ori(?:Xg|gX)inal$/,tool+' types inside the word');
      await page.keyboard.press('Backspace');
      assert.equal(await text.textContent(),'Original');
      await drawMode(f);
    }
  });
}

test('[webkit-ci] Journal shows formatted text on duplicated and pasted pages, including after reopen',{skip,timeout:60000},async t=>{
  await setup({from:'workspace/apps/notes'}); t.after(teardown);
  const ctx=await newContext({viewport:{width:820,height:835}});
  try{
    const page=await ctx.newPage();
    const f=await openJournal(page);
    await textMode(f);
    const text=f.locator('.pan-textlayer.pan-txted');
    await text.click({position:{x:70,y:50}});
    // The clipboard's plain representation also looks like Markdown. Keep the styled version.
    await text.evaluate(el=>{
      const data=new DataTransfer();
      data.setData('text/plain','Plan\n1. Work');
      data.setData('text/html','<h2>Plan</h2><div><b><span style="font-family:Georgia, serif;font-size:24px;color:red">1. Work</span></b></div>');
      el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
    });
    const check=async frame=>{
      const word=frame.locator('.pan-textlayer b span').filter({hasText:'1. Work'});
      await word.waitFor({timeout:3000});
      assert.deepEqual(await word.evaluate(el=>{
        const r=el.getBoundingClientRect(),s=getComputedStyle(el);
        return [r.top>=0&&r.bottom<=innerHeight,s.fontFamily.includes('Georgia'),s.fontSize,s.color];
      }),[true,true,'24px','rgb(255, 0, 0)']);
      assert.equal(await frame.locator('.pan-textlayer h2').innerText(),'Plan');
    };
    const action=async name=>{
      await pageCmd(f,'advanced');
      const d=f.locator('.pan-page-dialog');
      const button=d.locator('button[value="'+name+'"]');
      assert.ok(await button.isEnabled(),name);
      const notice=f.locator('.pan-flash.on');
      await button.click();
      await d.waitFor({state:'detached'});
      if(name==='duplicate') await notice.filter({hasText:/Page duplicated|已创建副本/}).waitFor({timeout:5000});
      if(name==='paste') await notice.filter({hasText:/Page pasted|已粘贴页面/}).waitFor({timeout:5000});
    };
    await check(f);
    await action('duplicate');
    await check(f);
    await action('paste');
    await check(f);
    await action('copy');
    await action('insert');
    assert.equal(await text.textContent(),'');
    assert.ok(await f.locator('.pan-stage').evaluate(el=>{el.scrollTop=el.scrollHeight;return el.scrollTop>100;}));
    await action('paste');
    await check(f);
    const id=await f.evaluate(async()=>{await flushAll();return curId;});
    await page.evaluate(()=>PALocalSave.syncNow());
    const again=await openJournal(page);
    await again.evaluate(async id=>{await openEntry(id);pad.goPage(4);},id);
    assert.equal(await again.locator('.pan-lbl').getAttribute('data-page'),'5 / 5');
    await check(again);
  }finally{await ctx.close();}
});

test('[webkit-ci] Duplicate, insert and paste keep the source paper on screen and after reopening',{skip,timeout:60000},async t=>{
  await setup({from:'workspace/apps/notes'}); t.after(teardown);
  const dir=notesDir(),file=dir+'/entry-trip.json',now=Date.now();
  fs.mkdirSync(dir,{recursive:true});
  const pages=['Sky','Snow'].map(id=>({id,created:now,updated:now,pageHtml:'<div>'+id+'</div>',images:[],strokes:[]}));
  pages[0].paper={template:'plain',bgColor:'#eaf2fb'};
  fs.writeFileSync(file,JSON.stringify({id:'trip',v:2,template:'plain',bgColor:'#fdfdfb',created:now,updated:now,pages}));
  fs.writeFileSync(dir+'/journal.json',JSON.stringify({v:1,entries:[{id:'trip',title:'Trip',created:now,updated:now,pc:2}]}));
  const ctx=await newContext({viewport:{width:820,height:1180},hasTouch:true,locale:'en-US'});
  try{
    const page=await ctx.newPage();
    page.setDefaultTimeout(8000);
    const check=async(frame,i,color,word)=>{
      await frame.waitForFunction(n=>pad.scroll.info().cur===n&&!pad.turning(),i);
      assert.deepEqual(await frame.locator('.pan-bg').evaluate(cv=>[...cv.getContext('2d').getImageData(80,100,1,1).data]),color);
      assert.equal(await frame.locator('.pan-textlayer').textContent(),word);
    };
    const blue=[234,242,251,255],white=[253,253,251,255];
    const f=await openJournal(page,{touch:true});
    await f.evaluate(()=>{window.PATips?.dismiss();pad.goPage(0);});
    const action=async name=>{
      await pageCmd(f,'advanced');
      const d=f.locator('.pan-page-dialog');
      await d.locator('button[value="'+name+'"]').tap();
      await d.waitFor({state:'detached'});
    };
    await check(f,0,blue,'Sky');
    await action('duplicate');
    await check(f,1,blue,'Sky');
    await action('copy');
    await pageCmd(f,'next');
    await check(f,2,white,'Snow');
    await action('insert');
    await check(f,3,white,'');
    await action('paste');
    await check(f,4,blue,'Sky');
    await f.evaluate(()=>flushAll());
    await page.evaluate(()=>PALocalSave.syncNow());
    const saved=readNoteJson(file);
    assert.deepEqual(saved.pages.map(p=>p.paper?.bgColor||saved.bgColor),['#eaf2fb','#eaf2fb','#fdfdfb','#fdfdfb','#eaf2fb']);
    const again=await openJournal(page,{touch:true});
    await again.evaluate(()=>pad.goPage(4));
    await check(again,4,blue,'Sky');
  }finally{await ctx.close();}
});

test('[webkit-ci] Journal text box fill replaces a pasted dark background and survives reopen',{skip,timeout:60000},async t=>{
  await setup({from:'workspace/apps/notes'}); t.after(teardown);
  const ctx=await newContext({viewport:{width:820,height:1180},hasTouch:true,colorScheme:'dark'});
  try{
    const page=await ctx.newPage();
    const f=await openJournal(page);
    page.setDefaultTimeout(5000);
    await textMode(f);
    const layer=f.locator('.pan-textlayer.pan-txted');
    await f.locator('.pan-fbox').tap();
    await layer.tap({position:{x:160,y:250}});
    const box=layer.locator('[data-pan-box]');
    await box.evaluate(el=>{
      el.innerHTML='<div style="background:#141414;color:white"><b>写给明年</b><br>Keep <span style="color:#1e40af">blue</span></div>';
      el.dispatchEvent(new Event('input',{bubbles:true}));
    });
    const bg=el=>el.evaluate(n=>getComputedStyle(n).backgroundColor);
    const fg=el=>el.evaluate(n=>getComputedStyle(n).color);
    assert.equal(await bg(box.locator('div')),'rgb(20, 20, 20)');
    const fill=async color=>{
      await box.locator('b').tap();
      await f.getByRole('button',{name:'Text box background'}).tap();
      await f.locator('[data-fill="'+color+'"]:visible').tap();
    };
    await fill('none');
    for(const el of [box,box.locator('div')]) assert.equal(await bg(el),'rgba(0, 0, 0, 0)');
    assert.equal(await fg(box.locator('b')),'rgb(20, 20, 20)');
    assert.equal(await fg(box.locator('span')),'rgb(30, 64, 175)');
    await fill('#141414');
    assert.equal(await fg(box.locator('b')),'rgb(255, 255, 255)');
    await fill('#a3c9fb');
    assert.equal(await bg(box),'rgb(163, 201, 251)');
    await drawMode(f);
    const id=await f.evaluate(async()=>{await flushAll();return curId;});
    await page.evaluate(()=>PALocalSave.syncNow());
    const again=await openJournal(page);
    await again.evaluate(id=>openEntry(id),id);
    await textMode(again);
    const saved=again.locator('.pan-textlayer.pan-txted [data-pan-box]');
    assert.equal(await bg(saved),'rgb(163, 201, 251)');
    assert.equal(await saved.locator('b').textContent(),'写给明年');
    const fillPixels=await again.evaluate(()=>{
      const cv=document.createElement('canvas'); cv.width=1100; cv.height=1600;
      const ctx=cv.getContext('2d');
      pad.printPage(0,ctx,1,cv.height,null,null);
      const data=ctx.getImageData(0,0,cv.width,cv.height).data;
      let count=0;
      for(let i=0;i<data.length;i+=4) if(data[i]===163&&data[i+1]===201&&data[i+2]===251) count++;
      return count;
    });
    assert.ok(fillPixels>5000,'the page picture includes the filled rectangle behind the words');
    assert.equal(await fg(saved.locator('b')),'rgb(20, 20, 20)');
  }finally{await ctx.close();}
});
