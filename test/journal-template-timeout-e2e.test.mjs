// [webkit-ci] A slow optional template library must never obscure a failed note save.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setup,teardown,newContext,openJournal,skip} from './helpers-note-link.mjs';

test('[webkit-ci] Journal distinguishes a template read timeout from unsaved handwriting',{skip,timeout:60000},async t=>{
  await setup({from:'workspace/apps/notes'});t.after(teardown);
  const ctx=await newContext({viewport:{width:1180,height:820},hasTouch:true,locale:'en-US'});
  try{
    const page=await ctx.newPage();
    // Simulate the shell read deadline at the fetch boundary so both engines exercise relayNetFail.
    await page.addInitScript(()=>{
      const original=window.fetch;
      window.fetch=async function(url,...args){
        if(String(url?.url||url).includes('templates/index.json')){
          throw Object.assign(new Error('读取超时 · Read timed out (10000 ms)'),{code:'timeout'});
        }
        return original.call(this,url,...args);
      };
    });
    const f=await openJournal(page);
    const banner=f.locator('.pa-notice.on');
    await banner.waitFor({timeout:23000});

    assert.ok(await banner.evaluate(e=>e.classList.contains('info')));
    assert.match(await banner.innerText(),/templates.*unavailable/i);
    await f.evaluate(()=>paNotice(PANote.NOT_SAVED,'','entry-test.json'));
    await f.waitForFunction(()=>!document.querySelector('.pa-notice.info'));
    assert.match(await banner.innerText(),/Not saved/);
    await banner.tap();
    assert.match(await banner.innerText(),/templates.*unavailable/i);
    await banner.tap();
    await banner.waitFor({state:'hidden'});
  }finally{await ctx.close();}
});
