// [webkit-ci] The drawer can be slow or unopened for the entire visit.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {skip,setup,teardown,newContext,port} from './helpers-note-link.mjs';

test('[webkit-ci] Home opens Journal before drawer replies and a late chat list cannot replace a newer one',{skip,timeout:45000},async t=>{
  await setup({from:'workspace/apps/notes'});t.after(teardown);
  const ctx=await newContext({viewport:{width:1180,height:820},hasTouch:true,serviceWorkers:'block'});
  const release=Promise.withResolvers();
  try{
    const page=await ctx.newPage();
    page.setDefaultTimeout(10000);
    const waiting=new Set();
    await page.route(/\/api\/(family-apps|convos)$/,async route=>{
      const family=route.request().url().endsWith('/family-apps');
      const first=!waiting.has(family);
      waiting.add(family);
      if(first) await release.promise;
      const json=family?[{slug:'art',uid:'member',title:'Art',desc:'',author:'Member'}]:
        [{id:first?'old':'new',title:'Notes',updated:Date.now()}];
      await route.fulfill({json});
    });
    await page.goto('http://127.0.0.1:'+port+'/');
    await page.locator('#emptyState .ecard[data-es="notes"]').tap();
    await page.frameLocator('#fr').locator('.pan-stage').waitFor();
    assert.equal(waiting.size,2,'both drawer reads are still pending');
    await page.evaluate(()=>loadConvos());
    await page.locator('#convos [data-id="new"]').waitFor({state:'attached'});
    const old=page.waitForResponse(r=>r.url().endsWith('/api/convos'));
    release.resolve();
    await (await old).finished();
    await page.locator('#dFamily [data-fopen][data-fslug="art"]').waitFor({state:'attached'});
    assert.equal(await page.locator('#convos .convo').getAttribute('data-id'),'new');
    assert.ok(await page.frameLocator('#fr').locator('.pan-stage').isVisible());
  }finally{release.resolve();await ctx.close();}
});
