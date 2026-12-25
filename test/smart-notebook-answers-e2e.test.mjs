// [webkit-ci] The notebook, page editor and chat are real. Only the model response is stubbed.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {snHarness,skip,OWNER_TOKEN,waitFor} from './helpers-sn-pdf-e2e.mjs';

const H=snHarness();
before(async()=>{if(!skip) await H.start();});
after(()=>H.stop());
test('[webkit-ci] student adds an answer once and resumes the edited notebook',{skip,timeout:60000},async()=>{
  const ctx=await H.browser.newContext({viewport:{width:834,height:1194},hasTouch:true,isMobile:true,locale:'en-US'});
  await ctx.addInitScript(token=>{
    try{localStorage.setItem('pa_session',token);}catch{}
    window.addEventListener('message',e=>{
      const m=e.data;
      if(m?.pa!=='req'||m.kind!=='chat') return;
      e.stopImmediatePropagation();
      const text='The derivative of **x²** is 2x.';
      e.source.postMessage({pa:'res',id:m.id,done:true,ok:true,ev:{type:'done',text}},'*');
    },true);
  },OWNER_TOKEN);
  const page=await ctx.newPage(), errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(8000);
  const shot=async name=>{if(process.env.STUDY_SHOT) await page.screenshot({path:process.env.STUDY_SHOT+'/'+name+'.png'});};
  try{
    const f=await H.enter(page);
    const click=s=>f.locator(s).first().click();
    await click('#starter'); await click('#make');
    await f.locator('#sheet.on').waitFor({state:'hidden'});
    await f.evaluate(()=>window.PATips?.dismiss());
    assert.equal(await f.locator('.shelfitem svg').count(),4);
    await shot('Portrait-books');
    const id=H.index().find(n=>n.course==='MATH 52').id;
    await click('#tab-lib'); await f.fill('#q','Calculus');
    await click('.cover[data-open="'+id+'"]');
    await f.waitForFunction(()=>pad.isOpen()&&!pad.loadState().locked);
    // Select as soon as editing is enabled, before the next frame places the default caret.
    await f.evaluate(()=>{
      const layer=document.querySelector('.pan-textlayer');
      const observer=new MutationObserver(()=>{
        if(!layer.isContentEditable) return;
        observer.disconnect();
        layer.focus();
        getSelection().selectAllChildren(layer);
      });
      observer.observe(layer,{attributes:true,attributeFilter:['contenteditable']});
    });
    await click('.panf-mode');
    const text=f.locator('.pan-textlayer[contenteditable=true]');
    await text.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>resolve())));
    assert.match(await f.evaluate(()=>String(getSelection())),/Study guide/);
    await page.keyboard.insertText('Power rule');
    assert.equal((await text.innerText()).trim(),'Power rule');
    await text.selectText();
    await click('.pan-hask');
    await f.fill('#sn-chat .pac-inp','Differentiate x².');
    await click('#sn-chat .pac-go');
    const add=f.locator('#sn-chat .pac-to-note');
    await add.waitFor();
    await shot('Portrait-answer');
    await add.click();
    assert.ok(await add.isDisabled());
    await click('#sn-close');
    assert.match(await text.innerText(),/Power rule\n+The derivative of x² is 2x\./);
    await click('.pan-hx');
    await waitFor(()=>H.notebook(id).pages[0].pageHtml?.includes('2x'),'saved the answer');
    const book=await H.enter(page);
    await book.locator('#tab-recent').click();
    await book.locator('.cont[data-open="'+id+'"]').click();
    await book.waitForFunction(()=>pad.isOpen()&&!pad.loadState().locked);
    const layer=book.locator('.pan-textlayer').first();
    assert.equal(await layer.locator('strong,b').innerText(),'x²');
    assert.equal((await layer.innerText()).match(/2x/g).length,1);
    await book.locator('.panf[data-mode=draw]').waitFor();
    await shot('Portrait-reopened');
    assert.ok(await book.locator('.panf').evaluate(el=>el.getBoundingClientRect().top>innerHeight/2));
    await book.locator('.pan-hask').click();
    await book.fill('#sn-chat .pac-inp','Check the power rule.');
    await book.locator('#sn-chat .pac-go').click();
    const answer=book.locator('#sn-chat .pac-to-note');
    await answer.waitFor();
    await book.locator('.panf-more').click();
    await book.locator('[data-panf=add]').click();
    await book.waitForFunction(()=>pad.scroll.info().cur===1&&!pad.turning());
    await answer.click();
    assert.match(await answer.innerText(),/Not added|未添加/);
    assert.doesNotMatch(await layer.innerText(),/2x/);
    await book.locator('.panf-more').click();
    await book.locator('[data-panf=prev]').click();
    await book.waitForFunction(()=>pad.scroll.info().cur===0&&!pad.turning());
    await answer.click();
    assert.ok(await answer.isDisabled());
    assert.equal((await layer.innerText()).match(/2x/g).length,2);
    assert.equal(await book.locator('.panf').getAttribute('data-mode'),'draw');
    assert.deepEqual(errors,[]);
  }finally{await shot('Portrait-last');await ctx.close();}
});
