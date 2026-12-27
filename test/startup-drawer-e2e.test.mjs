// [webkit-ci] The drawer can be slow or unopened for the entire visit.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {skip,setup,teardown,newContext,port} from './helpers-note-link.mjs';

test('[webkit-ci] Home opens Journal before drawer replies and a late chat list cannot replace a newer one',{skip,timeout:45000},async t=>{
  await setup({from:'workspace/apps/notes'});t.after(teardown);
  const ctx=await newContext({viewport:{width:1180,height:820},hasTouch:true,serviceWorkers:'block'});
  const release=Promise.withResolvers(), login=Promise.withResolvers();
  try{
    const page=await ctx.newPage();
    page.setDefaultTimeout(10000);
    const waiting=new Set(), reads=[];
    await page.route('**/api/ping',async route=>{ await login.promise; await route.continue(); });
    const homeReads=['apps','models','profile'].map(name=>page.waitForResponse(r=>r.url().endsWith('/api/'+name)));
    page.on('request',r=>{ if(r.method()==='GET'&&/\/api\/(apps|models|profile)$/.test(r.url())) reads.push(r.url()); });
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
    await Promise.all(homeReads);
    assert.equal(await page.locator('#emptyState .ecard[data-es]').count(),0,'no account tiles before sign-in');
    login.resolve();
    const journal=page.locator('#emptyState .ecard[data-es="notes"]');
    await journal.waitFor();
    assert.equal(reads.length,3,'one request per Home resource');
    await journal.tap();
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
  }finally{login.resolve();release.resolve();await ctx.close();}
});
