// [webkit-ci] Positioned text boxes · 定位文本框: formatting across boxes and the page picture's paint order (nightly 2026-12-25).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setup,teardown,newContext,openJournal,textMode,drawMode,skip} from './helpers-note-link.mjs';

// The layer's writing replaced by `html`, with every box placed the way a saved note places it.
const write=(layer,html)=>layer.evaluate((el,h)=>{
  el.innerHTML=h;
  for(const box of el.querySelectorAll('[data-pan-box]')) PANoteWriting.position(box,box.dataset.panBox,box.dataset.panWidth);
  el.dispatchEvent(new Event('input',{bubbles:true}));
},html);

test('[webkit-ci] 跨文本框的部分选区改字体不复制文本框 · a font change on a selection across text boxes copies no box',{skip,timeout:60000},async t=>{
  await setup({from:'workspace/apps/notes'}); t.after(teardown);
  const ctx=await newContext({viewport:{width:1280,height:900}});
  try{
    const page=await ctx.newPage();
    const f=await openJournal(page);
    page.setDefaultTimeout(10000);
    await textMode(f);
    const layer=f.locator('.pan-textlayer.pan-txted');
    const font=f.locator('.pan-font');
    if(!await font.isVisible()){ await f.locator('.panf-more').click(); await f.locator('[data-panf="fmt"]').click(); }
    await write(layer,'<div data-pan-box="10,120">Alpha One</div><div data-pan-box="50,260">Beta Two</div>');
    // From the middle of the first box to the middle of the second: "One" … "Beta".
    await layer.evaluate(el=>{
      el.focus();
      const [a,b]=[...el.querySelectorAll('[data-pan-box]')].map(box=>box.firstChild);
      getSelection().setBaseAndExtent(a,6,b,4);
    });
    await font.dispatchEvent('pointerdown'); await font.selectOption('Georgia');
    const after=await layer.evaluate(el=>{
      const family=word=>{
        const walk=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
        for(let n;(n=walk.nextNode());) if(n.nodeValue.includes(word)) return getComputedStyle(n.parentElement).fontFamily;
        return '';
      };
      return {boxes:[...el.querySelectorAll('[data-pan-box]')].map(box=>[box.dataset.panBox,box.textContent]),
        nested:el.querySelectorAll('[data-pan-box] [data-pan-box],span [data-pan-box]').length,
        georgia:['Alpha','One','Beta','Two'].map(word=>/Georgia/.test(family(word)))};
    });
    assert.deepEqual(after.boxes,[['10,120','Alpha One'],['50,260','Beta Two']],'each box is still one box with its own words');
    assert.equal(after.nested,0,'no box was moved inside the styled run');
    assert.deepEqual(after.georgia,[false,true,true,false],'only the selected words changed font');
    // Bold and colour go through the browser's own command: the same selection must leave two boxes as well.
    await layer.evaluate(el=>{
      el.focus();
      const boxes=[...el.querySelectorAll('[data-pan-box]')];
      getSelection().setBaseAndExtent(boxes[0].firstChild,2,boxes[1].lastChild,2);
    });
    await f.locator('.pan-fmtbtn[data-cmd="bold"]:visible').first().click();
    assert.deepEqual(await layer.evaluate(el=>[...el.querySelectorAll('[data-pan-box]')].map(box=>[box.dataset.panBox,box.textContent])),
      after.boxes,'bold across the boxes keeps each box whole');
    assert.ok(await layer.locator('[data-pan-box] b').count()>0,'control: the bold was applied');
  }finally{await ctx.close();}
});
