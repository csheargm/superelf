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
    // Both ends in flowing text with a whole box between them: the box must not be carried into the styled run.
    await write(layer,'<p>Flow start</p><div data-pan-box="10,120">Boxed</div><p>Flow end</p>');
    await layer.evaluate(el=>{
      el.focus();
      const [a,b]=[...el.querySelectorAll('p')].map(p=>p.firstChild);
      getSelection().setBaseAndExtent(a,5,b,4);
    });
    await font.dispatchEvent('pointerdown'); await font.selectOption('Georgia');
    const around=await layer.evaluate(el=>({nested:el.querySelectorAll('span [data-pan-box]').length,
      paragraphs:[...el.querySelectorAll('p')].map(p=>p.textContent),
      boxes:[...el.querySelectorAll('[data-pan-box]')].map(box=>[box.dataset.panBox,box.textContent]),
      georgia:/Georgia/.test(getComputedStyle(el.querySelector('[data-pan-box]').firstElementChild||el.querySelector('[data-pan-box]')).fontFamily)}));
    assert.equal(around.nested,0,'a box inside the selection stays out of the styled run');
    assert.deepEqual(around.paragraphs,['Flow start','Flow end'],'the paragraphs around the box are not split');
    assert.deepEqual(around.boxes,[['10,120','Boxed']],'the box is still one box');
    assert.ok(around.georgia,'control: the boxed words took the font');
  }finally{await ctx.close();}
});

test('[webkit-ci] 页面图片里不透明文本框盖住下面的字 · an opaque text box hides the writing under it in the page picture',{skip,timeout:60000},async t=>{
  await setup({from:'workspace/apps/notes'}); t.after(teardown);
  const ctx=await newContext({viewport:{width:820,height:1180}});
  try{
    const page=await ctx.newPage();
    const f=await openJournal(page);
    page.setDefaultTimeout(10000);
    await textMode(f);
    const layer=f.locator('.pan-textlayer.pan-txted');
    // Red words in the flowing text and in an earlier box; a later solid box lies over the left part of both.
    const red='<span style="color:#ff0000"><b>'+'MMMM '.repeat(12)+'</b></span>';
    await write(layer,('<div>'+red+'</div>').repeat(4)+
      '<div data-pan-box="1,300" data-pan-width="90">'+red+'</div>'+
      '<div data-pan-box="1,0" data-pan-width="40" style="background-color:#a3c9fb">Top<br><br><br><br><br><br><br><br><br><br><br><br><br><br>End</div>');
    await drawMode(f);
    await f.evaluate(()=>flushAll());
    const seen=await f.evaluate(()=>{
      const cv=document.createElement('canvas'); cv.width=1100; cv.height=1600;
      const c=cv.getContext('2d');
      pad.printPage(0,c,1,cv.height,null,null);
      const data=c.getImageData(0,0,cv.width,cv.height).data;
      const at=(x,y)=>{ const i=4*(y*cv.width+x); return [data[i],data[i+1],data[i+2]]; };
      const fill=([r,g,b])=>r===163&&g===201&&b===251, isRed=([r,g,b])=>r>200&&g<90&&b<90;
      // The box's rectangle, read back from its own fill colour.
      let x0=cv.width,y0=cv.height,x1=-1,y1=-1;
      for(let y=0;y<cv.height;y++) for(let x=0;x<cv.width;x++) if(fill(at(x,y))){ x0=Math.min(x0,x); x1=Math.max(x1,x); y0=Math.min(y0,y); y1=Math.max(y1,y); }
      let inside=0,outside=0,upper=0,lower=0;
      for(let y=0;y<cv.height;y++) for(let x=0;x<cv.width;x++){
        if(!isRed(at(x,y))) continue;
        if(x>=x0&&x<=x1&&y>=y0&&y<=y1) inside++;
        else{ outside++; if(x>x1&&y>=y0&&y<=y1){ if(y<300) upper++; else lower++; } }
      }
      return {box:[x0,y0,x1,y1],inside,outside,upper,lower};
    });
    assert.ok(seen.box[2]>seen.box[0]&&seen.box[3]-seen.box[1]>350,'the solid box is in the picture and reaches past both red blocks: '+seen.box);
    assert.ok(seen.upper>200&&seen.lower>200,'control: the red words beside the box (flowing text and the earlier box) are drawn: '+JSON.stringify(seen));
    assert.equal(seen.inside,0,'no red word shows through the solid box');
  }finally{await ctx.close();}
});

test('[webkit-ci] 文本框再多，页面图片也只遍历一次文字 · the page picture walks the writing once, however many text boxes',{skip,timeout:60000},async t=>{
  await setup({from:'workspace/apps/notes'}); t.after(teardown);
  const ctx=await newContext({viewport:{width:820,height:1180}});
  try{
    const page=await ctx.newPage();
    const f=await openJournal(page);
    page.setDefaultTimeout(10000);
    const walks=async boxes=>{
      await textMode(f);
      await write(f.locator('.pan-textlayer.pan-txted'),'<div>Flow</div>'+Array.from({length:boxes},(_,i)=>'<div data-pan-box="'+(1+i%4*24)+','+(60+i*40)+'" data-pan-width="20">Box '+i+'</div>').join(''));
      await drawMode(f);
      await f.evaluate(()=>flushAll());
      return f.evaluate(()=>{
        const make=document.createTreeWalker; let made=0;
        document.createTreeWalker=function(...a){ made++; return make.apply(this,a); };
        try{
          const cv=document.createElement('canvas'); cv.width=1100; cv.height=1600;
          const c=cv.getContext('2d'); let words=0; const fill=c.fillText; c.fillText=function(...a){ words++; return fill.apply(this,a); };
          pad.printPage(0,c,1,cv.height,null,null);
          return {made,words};
        }finally{ document.createTreeWalker=make; }
      });
    };
    const few=await walks(2), many=await walks(16);
    assert.ok(few.words>=5&&many.words>=33,'control: every box is drawn: '+JSON.stringify([few,many]));
    assert.ok(few.made>0,'control: the picture reads the writing with a tree walk');
    assert.equal(many.made,few.made,'the number of walks does not grow with the number of boxes');
  }finally{await ctx.close();}
});
