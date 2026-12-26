// [webkit-ci] Exercise PANote's shared controls in the real Journal and reopen the saved entry.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {skip,setup,teardown,newContext,openJournal,textMode,indexed} from './helpers-note-link.mjs';

test('[webkit-ci] paragraph controls preserve selected words, indentation, alignment and checked items',{skip,timeout:60000},async t=>{
  await setup({from:'workspace/apps/notes'});
  t.after(teardown);
  const ctx=await newContext({viewport:{width:1280,height:820},hasTouch:true});
  try{
    const page=await ctx.newPage();
    page.setDefaultTimeout(7000);
    const f=await openJournal(page,{touch:true});
    await f.evaluate(()=>window.PATips?.dismiss());
    await textMode(f);
    const layer=f.locator('.pan-textlayer.pan-txted'),bar=f.locator('.pan-fmt.on');
    await layer.fill('First line\nCheck supplies\nLast line');
    const select=async words=>layer.evaluate((el,words)=>{
      const w=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
      for(let n=w.nextNode();n;n=w.nextNode()) if(n.nodeValue===words){
        getSelection().setBaseAndExtent(n,0,n,n.length);
        return;
      }
      throw new Error('Missing '+words);
    },words);
    const press=async cmd=>bar.locator('[data-cmd="'+cmd+'"]').tap();
    const left=()=>f.evaluate(()=>getSelection().getRangeAt(0).getBoundingClientRect().left);
    await select('First line');
    const start=await left();
    await press('indent');
    assert.equal(await f.evaluate(()=>getSelection().toString()),'First line');
    assert.ok(await left()>start+20);
    await press('outdent');
    assert.ok(Math.abs(await left()-start)<1);
    await press('indent');
    await bar.locator('.pan-falign').tap();
    assert.ok(await left()>start+100);
    await select('Last line');
    await press('insertUnorderedList');
    assert.equal((await layer.locator('ul>li').innerText()).trim(),'Last line');
    await press('insertOrderedList');
    assert.equal((await layer.locator('ol>li').innerText()).trim(),'Last line');
    await select('Check supplies');
    await bar.locator('.pan-fcheck').tap();
    const item=layer.locator('ul[data-pan-check]>li');
    assert.equal((await item.innerText()).trim(),'Check supplies');
    const b=await item.boundingBox();
    await page.touchscreen.tap(b.x-12,b.y+b.height/2);
    assert.equal(await item.getAttribute('data-pan-done'),'');
    const id=await f.evaluate(async()=>{await flushAll();return curId;});
    await indexed();
    await page.evaluate(()=>PALocalSave.syncNow());
    const reopened=await openJournal(page,{touch:true});
    await reopened.evaluate(id=>openEntry(id),id);
    const saved=reopened.locator('.pan-textlayer').first();
    assert.equal((await saved.locator('li[data-pan-done]').innerText()).trim(),'Check supplies');
    assert.ok(Math.abs(await saved.locator('blockquote').evaluate(el=>parseFloat(getComputedStyle(el).marginLeft))-40)<0.5);
    assert.equal(await saved.locator('[style*="text-align: center"]').first().innerText(),'First line');
    assert.equal((await saved.locator('ol>li').innerText()).trim(),'Last line');
  }finally{await ctx.close();}
});
