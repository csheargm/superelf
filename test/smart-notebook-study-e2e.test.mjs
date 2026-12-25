// [webkit-ci] Exercise the real sandbox, the shell broker and persistence on a tablet.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {snHarness,skip,OWNER_TOKEN,waitFor} from './helpers-sn-pdf-e2e.mjs';
import {installPen} from './helpers-pen-replay.mjs';
import {threePages} from './helpers-pdf-fixture.mjs';

const H=snHarness();
before(async()=>{if(!skip) await H.start();});
after(()=>H.stop());
test('[webkit-ci] tablet study — spring starter, resume, Ask Elf, cards and PDF reference',{skip,timeout:90000},async()=>{
  const ctx=await H.browser.newContext({viewport:{width:1280,height:800},hasTouch:true,isMobile:true,locale:'en-US'});
  await ctx.addInitScript(t=>{try{localStorage.setItem('pa_session',t);}catch{}},OWNER_TOKEN);
  // Capture the actual broker payload before it can reach a model.
  await ctx.addInitScript(()=>{
    window.questions=[];
    window.addEventListener('message',e=>{
      const m=e.data;
      if(m?.kind==='elf-memory') window.memoryPage=m.anchor;
      if(m?.pa!=='req'||m.kind!=='chat') return;
      e.stopImmediatePropagation();
      questions.push(m.message);
      e.source.postMessage({pa:'res',id:m.id,done:true,ok:true},'*');
    },true);
  });
  const page=await ctx.newPage(), errors=[];
  page.setDefaultTimeout(6000);
  page.on('pageerror',e=>{errors.push(e.message);console.log(e.message);});
  const shot=async name=>{if(process.env.STUDY_SHOT) await page.screenshot({path:process.env.STUDY_SHOT+'/'+name+'.png'});};
  try{
    const {id,book}=await starter(page,shot);
    const f=await H.enter(page);
    const click=s=>f.locator(s).first().click();
    await click(book);
    await f.waitForFunction(()=>pad.scroll.info().cur===1);
    await f.getByText('Page two',{exact:true}).first().waitFor();
    await checkAssistant(f,click,page,id,shot);
    await checkStudy(f,click,page,book);
    await checkDelete(f,click,id);
    assert.deepEqual(errors,[]);
  }finally{await shot('Tablet-last');await ctx.close();}
});

async function starter(page,shot){
  const f=await H.enter(page);
  const click=s=>f.locator(s).first().click();
  for(let i=0;i<2;i++){
    await click('#starter');
    assert.equal(await f.locator('#f-term').inputValue(),'Spring 2027');
    await f.locator('#choices select').selectOption('CHEM 4B');
    await click('#make');
    await f.locator('#sheet.on').waitFor({state:'hidden'});
    assert.deepEqual(H.index().map(n=>n.course),['CHEM 4B','MATH 52','PHYSICS 7A','H/SS']);
  }
  for(const n of H.index()){
    const [p]=H.notebook(n.id).pages;
    assert.ok(p.pageHtml.includes('How to study')&&p.pageHtml.includes('Try it yourself'),n.course);
  }
  await f.evaluate(()=>window.PATips?.dismiss());
  await shot('Tablet-shelf');
  await page.setViewportSize({width:390,height:844});
  await f.locator('#course-pick').selectOption('MATH 52');
  await f.locator('.cont').waitFor();
  assert.ok(await f.evaluate(()=>['#semester','#course-pick','#starter'].every(s=>{
    const r=document.querySelector(s).getBoundingClientRect();
    return r.width>=44&&r.left>=0&&r.right<=innerWidth;
  })));
  await shot('Phone-courses');
  await f.locator('#course-pick').selectOption('');
  await page.setViewportSize({width:1280,height:800});
  const id=H.index()[1].id,book='[data-open="'+id+'"]';
  // Hold the actual read. The Add control must not edit the opening placeholder.
  await f.evaluate(id=>{
    const req=PA.req;
    PA.req=async(kind,o)=>{
      if(kind==='data'&&o.path===path(id)){
        PA.req=req;
        await new Promise(resolve=>{window.releaseRead=resolve;});
      }
      return req(kind,o);
    };
  },id);
  await click(book);
  await f.waitForFunction(()=>!!window.releaseRead);
  assert.ok(await f.locator('.pan-add').isDisabled());
  await f.evaluate(()=>window.releaseRead());
  await f.waitForFunction(id=>curId===id&&!pad.loadState().locked,id);
  const guide=f.locator('.pan-textlayer:visible').first();
  await guide.getByText('MATH 52 · Study guide').waitFor();
  assert.match(await guide.innerText(),/Differential equations/);
  assert.match(await guide.innerText(),/Try it yourself/);
  await checkDiagram(f);
  await shot('MSE-calculus');
  assert.equal(await f.locator('.panf').count(),1);
  assert.equal(await f.locator('.panf > :is(.pan-tools,.pan-pages,.pan-fmt)').count(),3);
  const add=f.locator('.panf .pan-add');
  const hit=await add.boundingBox();
  assert.ok(hit&&hit.width>=44&&hit.height>=44,'one-tap Add page on a tablet');
  await add.tap();
  await f.waitForFunction(()=>pad.scroll.info().cur===1&&!pad.turning());
  await f.locator('.panf-mode').tap();
  await f.locator('.pan-textlayer[contenteditable=true]').fill('Page two');
  await f.locator('.panf-mode').tap();
  await click('.pan-hx');
  await f.evaluate(()=>PAAppPrefs.whenIdle());
  await waitFor(()=>H.index().find(n=>n.id===id)?.pages===2,'two pages saved');
  assert.equal(H.index().find(n=>n.id===id).last,undefined);
  return {id,book};
}

async function checkAssistant(f,click,page,id,shot){
  await click('.pan-hask');
  await f.locator('#sn-chat').waitFor();
  assert.equal(await f.locator('#sn-source').inputValue(),'page');
  await click('#sn-chat .pac-memory');
  await page.locator('#emClose').click();
  assert.deepEqual(await page.evaluate(()=>window.memoryPage),{path:'nb/'+id+'.json',page:1,pageId:H.notebook(id).pages[1].id});
  let sent=0;
  const send=async()=>{
    await f.fill('#sn-chat .pac-inp','Explain momentum');
    await click('#sn-chat .pac-go');
    await page.waitForFunction(n=>questions.length===n,++sent,{timeout:8000});
    await f.locator('#sn-chat .pac-go:enabled').waitFor();
  };
  await send();
  assert.match(await page.evaluate(()=>questions[0]),/Notebook: Calculus II/);
  await f.evaluate(()=>{
    const upload=PAPhoto.upload;
    PAPhoto.upload=()=>new Promise(resolve=>{
      window.finishUpload=()=>{PAPhoto.upload=upload;resolve({ok:true,path:'private.png'});};
    });
  });
  await f.locator('#sn-chat .pac-file').setInputFiles({name:'private.png',mimeType:'image/png',buffer:Buffer.from('test')});
  await click('#sn-chat .pac-newC');
  await f.evaluate(()=>finishUpload());
  assert.equal(await f.locator('#sn-chat .pac-chip').count(),0);
  assert.equal(await f.locator('#sn-source').inputValue(),'general');
  await f.locator('#sn-chat').waitFor();
  await shot('Tablet-study');
  await send();
  assert.equal(await page.evaluate(()=>questions[1]),'Explain momentum');
  assert.ok(await f.evaluate(()=>pad.el.getBoundingClientRect().right<=document.querySelector('#sn-side').getBoundingClientRect().left+1));
  await click('#sn-focus');
  assert.ok(await f.evaluate(()=>pad.el.clientWidth>=innerWidth-1));
  await installPen(f);
  await f.evaluate(async()=>{
    await __pen.stroke({pts:[[380,300],[400,318],[421,290],[444,312]],id:45,dt:12},(a,b)=>[a,b]);
    await pad.flush();
  });
  await click('#sn-focus');
  await f.locator('#sn-chat').waitFor();
  await waitFor(()=>H.notebook(id).pages[1].strokes.length===1,'ink on the resumed page');
  await click('#sn-close');
  await checkPageChanged(f,click,page);
}

async function checkPageChanged(f,click,page){
  await click('.pan-hask');
  await f.evaluate(()=>{
    const req=PA.req;
    PA.req=(kind,o)=>{
      if(kind!=='note-text') return req(kind,o);
      PA.req=req;
      return Promise.resolve({ok:true,pages:[{page:1,pageId:'other',src:{typed:'Private text'}}]});
    };
  });
  await f.fill('#sn-chat .pac-inp','This must stay on the tablet');
  await click('#sn-chat .pac-go');
  await f.locator('#status.on').waitFor();
  assert.match(await f.locator('#status').innerText(),/Page changed|页面已更改/);
  assert.equal(await page.evaluate(()=>questions.length),2);
  await click('#status');await click('#sn-close');
}

async function checkStudy(f,click,page,book){
  const action=k=>click('[data-action="'+k+'"]');
  await click('.sn-hstudy');await action('review');await action('manual');
  await f.fill('#sn-q','Derivative of x²?');await f.fill('#sn-a','2x');
  await action('save');await action('answer');await action('hard');
  await f.locator('[data-action=weak]').waitFor();
  await click('dialog[open] .sn-close');await click('.pan-hx');
  await H.pickPdf(page,f,threePages());
  await f.locator('.pan-fs.on').waitFor({timeout:45000});
  await click('.pan-hx');await click(book);
  await click('.sn-hstudy');await action('slides');
  await f.locator('#sn-slip canvas').waitFor();
  await click('#sn-options button:last-child');
  await f.locator('#sn-slip canvas').waitFor();
  assert.equal(await f.locator('#sn-options select').inputValue(),'1');
  await click('#sn-close');await click('.sn-hstudy');await action('review');await action('weak');
  assert.match(await f.locator('dialog[open]').innerText(),/2x/);
  await click('dialog[open] .sn-close');await click('.pan-hx');
}

async function checkDelete(f,click,id){
  await f.evaluate(()=>{
    const req=PA.req;
    PA.req=(kind,o)=>{
      if(kind==='save-data'&&!o.path.endsWith('.cards.json')&&o.what==='note'&&!window.failedPrimary){
        window.failedPrimary=true;
        return Promise.resolve({ok:false,text:'Primary deletion failed'});
      }
      if(kind==='save-data'&&o.path.endsWith('.cards.json')){
        PA.req=req;
        return Promise.resolve({ok:false,text:'Retry deletion'});
      }
      return req(kind,o);
    };
  });
  await click('[data-edit="'+id+'"]');await click('#f-del');await click('#f-del');
  await f.locator('#status.on').waitFor();
  const deck=await f.evaluate(async id=>JSON.parse((await PA.req('data',{path:PAStudyReview.cardPath(id)})).text),id);
  assert.equal(deck.cards[0].a,'2x');
  await click('#status');await click('#f-del');await click('#f-del');
  await f.locator('#status.on').waitFor();
  assert.ok(H.index().some(n=>n.id===id));
  await click('#status');await click('#f-del');await click('#f-del');
  await waitFor(()=>!H.index().some(n=>n.id===id),'notebook removed');
  const deleted=await f.evaluate(async id=>JSON.parse((await PA.req('data',{path:PAStudyReview.cardPath(id)})).text),id);
  assert.deepEqual(deleted,{deleted:true});
}

test('[webkit-ci] MSE guides cover both terms and upgrade only untouched sample pages',{skip,timeout:90000},async()=>{
  const {ctx,page,frame:f}=await H.openApp();
  try{
    page.setDefaultTimeout(8000);
    await f.evaluate(()=>window.PATips?.dismiss());
    // Recreate the previous starter with a blank first page, using the real creation and read paths.
    await f.locator('#starter').click();
    const id=await f.evaluate(async()=>{
      const nb=await create('General Chemistry','CHEM 1B','college',[newPage()]);
      await flushIdx(); closeSheet(); render();
      return nb.id;
    });
    const old=H.notebook(id).pages[0];
    assert.equal(old.pageHtml,'');
    await f.locator('[data-open="'+id+'"]').first().click();
    const guide=f.locator('.pan-textlayer:visible').first();
    await guide.getByText('CHEM 1B · Study guide').waitFor();
    assert.match(await guide.innerText(),/Electrochemistry/);
    await checkDiagram(f);
    assert.equal(await f.evaluate(()=>pad.pageId(0)),old.id);
    await f.locator('.pan-hx').click();
    assert.equal(H.notebook(id).pages[0].pageHtml,'','opening alone is read-only');
    const guards=await f.evaluate(id=>{
      const n=find(id), original={id,created:1,updated:1,pages:[newPage()]};
      return [{pageHtml:'My notes'},{strokes:[{}]},{images:[{}]},{updated:123}].every(p=>{
        const read=PANote.LOAD.loaded({...original,pages:[{...original.pages[0],...p}]});
        return PAStudy.withGuide(n,read)===read;
      });
    },id);
    assert.ok(guards);
    for(const chem of ['CHEM 1A + 1AL','CHEM 4A']){
      await f.locator('#starter').click();
      await f.locator('#f-term').selectOption('Fall 2026');
      await f.locator('#choices select').selectOption(chem);
      await f.locator('#make').click();
      await f.locator('#sheet.on').waitFor({state:'hidden'});
    }
    const rows=H.index().filter(n=>n.semester==='Fall 2026');
    assert.equal(rows.length,6);
    for(const n of rows){
      const html=H.notebook(n.id).pages[0].pageHtml;
      assert.ok(html.includes(n.course.replace('&','&amp;')+' · Study guide'),n.course);
      assert.equal((html.match(/<b /g)||[]).length,4);
    }
  }finally{await ctx.close();}
});

async function checkDiagram(frame){
  const result=await frame.evaluate(async()=>{
    await pad.printPrime(3000);
    const cv=document.createElement('canvas'); cv.width=816; cv.height=1056;
    const ctx=cv.getContext('2d');
    pad.printPage(0,ctx,1,1056,null,null);
    const pixels=ctx.getImageData(40,620,730,240).data;
    let teal=0;
    for(let i=0;i<pixels.length;i+=4) if(pixels[i]<30&&pixels[i+1]>100&&pixels[i+2]>90) teal++;
    return {teal,unknown:PAStudyDiagram('study-guide:v1/unknown')};
  });
  assert.ok(result.teal>200,'the actual diagram reaches the page picture');
  assert.equal(result.unknown,null);
}

test('[webkit-ci] slow course saves keep taps off the shelf and let the user stop after one book',{skip,timeout:60000},async()=>{
  const {ctx,page,frame:f}=await H.openApp({width:1280,height:800});
  try{
    page.setDefaultTimeout(6000);
    await f.evaluate(async()=>{
      window.PATips?.dismiss();
      await create('Existing guide','Existing','college',[newPage()]);
      await flushIdx(); render();
      // Hold the first write until the user has interacted with the busy dialog.
      const save=create;
      create=async(...args)=>{
        await new Promise(resolve=>window.resumeCourse=resolve);
        create=save;
        return save(...args);
      };
    });
    const count=H.index().length;
    await f.locator('#starter').click();
    await f.locator('#f-term').evaluate(el=>el.options[0].value='Test semester');
    await f.locator('#make').click();
    await f.waitForFunction(()=>!!window.resumeCourse);
    const book=f.locator('#scroll [data-open]').first();
    const box=await book.boundingBox();
    await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
    assert.equal(await f.evaluate(()=>pad.isOpen()),false,'tap reached a notebook behind the picker');
    assert.match(await f.locator('#make').innerText(),/1.*4/);
    await f.locator('#cancel').click();
    assert.match(await f.locator('#cancel').innerText(),/Stopping/);
    await f.evaluate(()=>window.resumeCourse());
    await f.locator('#sheet.on').waitFor({state:'hidden'});
    assert.equal(H.index().length,count+1);
    assert.equal(H.index().at(-1).semester,'Test semester');
    await f.locator('#scroll [data-open]').first().click();
    await f.waitForFunction(()=>pad.isOpen());
  }finally{await ctx.close();}
});
