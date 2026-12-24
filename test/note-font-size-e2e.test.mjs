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
