// [webkit-ci] The shared PANote picker, through Journal's real save and reload path.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setup,teardown,newContext,openJournal,textMode,skip} from './helpers-note-link.mjs';

test('[webkit-ci] PANote keeps intermediate font sizes after reopening', {skip,timeout:60000},async t=>{
  await setup();
  t.after(teardown);
  const ctx=await newContext({viewport:{width:1280,height:900}});
  try{
    const page=await ctx.newPage();
    const frame=await openJournal(page);
    await textMode(frame);
    const picker=frame.locator('.pan-fmtsize:visible').first();
    await picker.waitFor();
    assert.deepEqual(await picker.evaluate(e=>Array.from(e.options,o=>+o.value)),[14,15,16,17,18,24,32,48]);
    await frame.evaluate(()=>{
      const el=document.querySelector('.pan-textlayer.pan-txted');
      el.focus();
      document.execCommand('insertHTML',false,'<div>small</div><div>medium</div><div>large</div>');
    });
    for(const [index,size] of [15,16,17].entries()){
      await frame.evaluate(i=>{
        const el=document.querySelector('.pan-textlayer.pan-txted');
        el.focus();
        const range=document.createRange();
        range.selectNodeContents(el.children[i]);
        const sel=getSelection();sel.removeAllRanges();sel.addRange(range);
      },index);
      await picker.dispatchEvent('pointerdown');
      await picker.selectOption(String(size));
    }
    const id=await frame.evaluate(async()=>{await flushAll();return curId;});
    assert.ok(id);
    const again=await openJournal(page);
    await again.evaluate(id=>openEntry(id),id);
    await textMode(again);
    const sizes=await again.evaluate(()=>Array.from(document.querySelectorAll('.pan-textlayer.pan-txted span'),e=>getComputedStyle(e).fontSize));
    assert.deepEqual(sizes,['15px','16px','17px']);
  }finally{await ctx.close();}
});

test('[webkit-ci] Select All changes mixed font sizes without splitting the heading or list',{skip,timeout:60000},async t=>{
  await setup({from:'workspace/apps/notes'});
  t.after(teardown);
  const ctx=await newContext({viewport:{width:820,height:1024}});
  try{
    const page=await ctx.newPage();
    const frame=await openJournal(page);
    await textMode(frame);
    const text=frame.locator('.pan-textlayer.pan-txted');
    await text.click();
    await text.evaluate(el=>{
      el.innerHTML='<h2>Plan</h2><div style="font-size:32px"><b><span style="font-size:24px;color:red">1. Work</span></b></div><ul><li style="font-size:16px">Sample</li></ul>';
      el.dispatchEvent(new InputEvent('input',{bubbles:true}));
    });
    const change=async step=>frame.locator('.panf [data-step="'+step+'"]').click();
    const sizes=()=>text.locator('h2,b span,li').evaluateAll(nodes=>nodes.map(n=>Math.round(parseFloat(getComputedStyle(n).fontSize)*10)));
    await text.evaluate(el=>getSelection().collapse(el,0));
    const before=await sizes();
    await change(1);
    assert.deepEqual(await sizes(),before.map(n=>n+10),'no selection grows the whole page by one pixel');
    await change(-1);
    assert.deepEqual(await sizes(),before);
    await text.evaluate(el=>getSelection().selectAllChildren(el.querySelector('b')));
    await change(-1);
    assert.deepEqual(await sizes(),[before[0],230,160],'only the selection shrinks');
    await page.keyboard.press('ControlOrMeta+a');
    assert.match(await frame.evaluate(()=>String(getSelection())),/Plan[\s\S]*Work[\s\S]*Sample/);
    const picker=frame.locator('.pan-fmtsize');
    if(!await picker.isVisible()){
      await frame.locator('.panf-more').click();
      await frame.locator('[data-panf=fmt]').click();
    }
    const check=async(f,size)=>{
      const runs=await f.locator('.pan-textlayer h2,.pan-textlayer b span,.pan-textlayer li').evaluateAll(nodes=>
        nodes.map(n=>[n.textContent,getComputedStyle(n).fontSize]));
      assert.deepEqual(runs,['Plan','1. Work','Sample'].map(s=>[s,size+'px']));
    };
    for(const size of [15,17]){
      await picker.dispatchEvent('pointerdown');
      await picker.selectOption(String(size));
      await check(frame,size);
    }
    const id=await frame.evaluate(async()=>{await flushAll();return curId;});
    await page.evaluate(()=>PALocalSave.syncNow());
    const again=await openJournal(page);
    await again.evaluate(id=>openEntry(id),id);
    await check(again,17);
  }finally{await ctx.close();}
});
