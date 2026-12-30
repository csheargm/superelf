// [webkit-ci] Shared writing tools in the real Journal and trusted shell.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {skip,setup,teardown,newContext,openJournal,textMode} from './helpers-note-link.mjs';

before(async()=>{ if(!skip) await setup(); });
after(teardown);

for(const width of [1180,390]) test('[webkit-ci] inline Ask Elf keeps text private until review at '+width,{skip,timeout:40000},async()=>{
  const ctx=await newContext({viewport:{width,height:820},locale:'en-US',hasTouch:true});
  const requests=[],assets=[];
  try{
    const page=await ctx.newPage();
    page.setDefaultTimeout(7000);
    page.on('request',r=>{if(/elf-tools|public-query|elf-memory/.test(r.url()))assets.push(r.url());});
    await page.addInitScript(()=>{
      if(window!==top)return;
      const original=window.fetch;
      window.fetch=async(url,o)=>{
        if(String(url).includes('/api/elf-memory/ask')){
          const body=JSON.parse(o.body);
          (window.calls??=[]).push(body);
          return Response.json(body.mode==='research'
            ?{ok:true,text:'First result [1].',sources:[{n:1,url:'https://example.org/study'}]}
            :{ok:true,text:'Consider this trade-off.'});
        }
        return original(url,o);
      };
    });
    const f=await openJournal(page,{touch:true});
    await f.evaluate(()=>window.PATips?.dismiss());
    assert.deepEqual(assets,[]);
    await textMode(f);
    // PANote sets the initial caret on the next frame. Select only after that initialization.
    await f.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>resolve())));

    const text='Is cycling helpful? Contact alex@example.org';
    await f.evaluate(t=>{
      const el=document.querySelector('.pan-textlayer');
      el.focus();document.execCommand('insertText',false,t);
      const range=document.createRange();range.selectNodeContents(el);
      const s=getSelection();s.removeAllRanges();s.addRange(range);
    },text);
    await f.locator('.pan-felf:visible').first().click();
    const dlg=page.locator('#elf-recall');
    await dlg.waitFor();
    assert.equal(await dlg.evaluate(el=>el.matches(':modal')),false);
    assert.equal(await page.locator('#emQuestion').inputValue(),text);
    await page.click('#emSuggest');
    const reflection=await page.inputValue('#emQuestion');
    assert.match(reflection,/reflect on this entry/i);
    assert.ok(reflection.endsWith(text));
    assert.equal(await page.evaluate(()=>window.calls),undefined);
    await page.fill('#emQuestion',text);
    // Simulate the top-level viewport shrinking without changing iframe layout.
    const fits=await dlg.evaluate(el=>{
      const vv=window.visualViewport;
      Object.defineProperty(vv,'height',{configurable:true,value:360});
      vv.dispatchEvent(new Event('resize'));
      const r=el.getBoundingClientRect();
      delete vv.height;
      vv.dispatchEvent(new Event('resize'));
      return r.top>=0 && r.bottom<=360 && el.getBoundingClientRect().bottom>360;
    });
    assert.ok(fits,'inline tools stay above the keyboard and return on dismissal');
    await dlg.locator('[data-mode="research"]').click();
    const field=page.locator('#emPublic');
    assert.doesNotMatch(await field.inputValue(),/alex|example/);
    assert.equal(await page.evaluate(()=>window.calls),undefined);
    await field.fill('How does sleep work? a@example.org');
    await dlg.locator('[data-mode="research"]').click();
    assert.equal(await field.inputValue(),'How does sleep work? a@example.org');
    await page.locator('#emSearch').click();
    assert.equal(await page.evaluate(()=>window.calls),undefined);
    assert.equal(await field.inputValue(),'How does sleep work?');
    await page.locator('#emSearch').click();
    const link=page.locator('#emAnswer a');await link.waitFor();
    assert.equal(await link.getAttribute('href'),'https://example.org/study');
    assert.deepEqual(await page.evaluate(()=>window.calls),[{mode:'research',confirmed:true,message:'How does sleep work?'}]);
    for(const mode of ['challenge','improve']){
      await dlg.locator('[data-mode="'+mode+'"]').click();
      await page.locator('#emAsk').click();
      await page.locator('#emFollow').waitFor();
      requests.push(await page.evaluate(()=>window.calls.at(-1).mode));
    }
    assert.deepEqual(requests,['challenge','improve']);
    assert.ok(await dlg.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    page.once('dialog',dialog=>dialog.dismiss());
    await page.evaluate(()=>showElfMemory('Unwanted request','Different page',null,'research'));
    assert.equal(await page.locator('#emQuestion').inputValue(),text);
    assert.ok(await page.locator('#emAnswer').textContent());
    page.once('dialog',dialog=>dialog.accept());
    await page.evaluate(()=>showElfMemory('Different selection','Next page',null,'research'));
    await page.locator('#emPublic').waitFor();
    assert.equal(await page.locator('#emPublic').inputValue(),'Different selection');
    assert.equal(await page.locator('#emActivity').inputValue(),'Next page');
    assert.equal(await page.locator('#emAnswer').textContent(),'');
    await page.locator('#emClose').click();
    assert.ok((await f.locator('.pan-textlayer').first().textContent()).includes(text));
  }finally{await ctx.close();}
});
