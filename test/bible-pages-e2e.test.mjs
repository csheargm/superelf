// [webkit-ci] The real Bible, chapter reader, account preferences and ink surface.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {copyFile} from 'node:fs/promises';
import {join} from 'node:path';
import {skip} from './helpers-note-link.mjs';
import {startBible,openBible} from './helpers-pen-replay.mjs';

let bible;
before(async()=>{ if(!skip) bible=await startBible(); });
after(async()=>{ if(bible) await bible.stop(); });

// macOS WebKit has no Touch constructor. Supply the same touch fields as bible-reader-e2e.
function swipe(frame,dir,touchType='direct'){
  return frame.evaluate(([d,kind])=>{
    const el=document.querySelector('#verses');
    for(const [type,x] of [['touchstart',180],['touchend',180-d*120]]){
      const t={clientX:x,clientY:320,touchType:kind,target:el,identifier:1};
      const e=new Event(type,{bubbles:true,cancelable:true});
      Object.defineProperties(e,{touches:{value:type==='touchstart'?[t]:[]},changedTouches:{value:[t]}});
      el.dispatchEvent(e);
    }
    const top=el.getBoundingClientRect().top+el.clientTop+parseFloat(getComputedStyle(el).paddingTop);
    const aligned=[...el.querySelectorAll('.verse')].find(v=>Math.abs(v.getBoundingClientRect().top-top)<2);
    return {y:el.scrollTop,chapter,curl:!!document.querySelector('.pbf-turn'),verse:+aligned?.dataset.n};
  },[dir,touchType]);
}
const settled=f=>f.waitForFunction(()=>!document.querySelector('.pbf-turn'),null,{timeout:5000});
const chapterReady=(f,n)=>f.waitForFunction(n=>chapter===n&&!ANN_LOADING&&!!document.querySelector('.verse'),n,{timeout:12000});

async function checkTallVerse(frame){
  await frame.evaluate(()=>{document.querySelector('.verse').style.minHeight='210vh';});
  const first=await swipe(frame,1);
  assert.ok(first.y>0&&first.y<await frame.evaluate(()=>document.querySelector('#verses').clientHeight),
    'a tall verse turns by less than a screen so a line cannot be skipped');
  await settled(frame);
  assert.equal((await swipe(frame,-1)).y,0);
  await settled(frame);
  await frame.evaluate(()=>{document.querySelector('.verse').style.minHeight='';});
}

async function checkTurns(frame,animate){
  await frame.evaluate(()=>PAAppBar.hold(true));
  const toggle=frame.locator('#bm-pages');
  assert.equal(await toggle.getAttribute('aria-pressed'),'false');
  await toggle.click();
  await frame.evaluate(()=>PAAppPrefs.whenIdle());
  assert.equal(await toggle.getAttribute('aria-pressed'),'true');
  assert.equal((await swipe(frame,1,'stylus')).y,0);
  const next=await swipe(frame,1);
  assert.ok(next.y>0&&next.verse>1,'the new page begins at a verse');
  assert.equal(next.chapter,3);
  assert.equal(next.curl,animate);
  await settled(frame);
  const back=await swipe(frame,-1);
  assert.equal(back.y,0);
  assert.equal(back.chapter,3);
  await settled(frame);
  await checkTallVerse(frame);
  const count=await frame.evaluate(async()=>{
    const before=INK.groups().length;
    const r=document.querySelector('.verse .ven').getBoundingClientRect(), y=r.top+12;
    await __pen.stroke({id:37,pts:[[r.left+14,y],[r.left+85,y+2],[r.left+150,y]],dt:12},(a,b)=>[a,b]);
    return INK.groups().length-before;
  });
  assert.equal(count,1,'a horizontal stylus mark writes on the verse');
  assert.equal(await frame.evaluate(()=>document.querySelector('#verses').scrollTop),0);
  await frame.evaluate(()=>Promise.all([...inkSaves.values()].map(v=>v.run)));
}

async function checkBoundary(frame){
  await frame.waitForFunction(()=>document.querySelector('#bm-pages').getAttribute('aria-pressed')==='true',null,{timeout:8000});
  await frame.evaluate(()=>{ const w=document.querySelector('#verses'); w.scrollTop=w.scrollHeight; });
  // Hold the real chapter request until another swipe arrives in the empty viewport.
  await frame.evaluate(()=>{
    const read=paBible;
    paBible=(...args)=>new Promise(resolve=>{
      paBible=read;
      window.resumeChapter=()=>resolve(read(...args));
    });
  });
  await swipe(frame,1);
  await frame.waitForFunction(()=>window.resumeChapter&&!document.querySelector('#verses .verse'));
  const seq=await frame.evaluate(()=>_navSeq);
  await swipe(frame,1);
  assert.equal(await frame.evaluate(()=>_navSeq),seq,'a second swipe during loading cannot skip a chapter');
  await frame.evaluate(()=>window.resumeChapter());
  await chapterReady(frame,4);
  await settled(frame);
  // The previous chapter's final page is positioned only after its notes arrive.
  await frame.evaluate(()=>{
    const read=DATA.read;
    PABibleFirst.on=()=>true;
    DATA.read=(path,...args)=>{
      if(path!==annPath()) return read(path,...args);
      DATA.read=read;
      return new Promise(resolve=>{window.resumeNotes=()=>resolve(read(path,...args));});
    };
  });
  await swipe(frame,-1);
  await frame.waitForFunction(()=>window.resumeNotes&&notesWait()&&document.querySelector('#ch-end'),null,{timeout:5000});
  const back=await frame.evaluate(()=>_navSeq);
  await swipe(frame,-1);
  assert.equal(await frame.evaluate(()=>_navSeq),back,'a backward swipe during the annotation read cannot skip John 3');
  await frame.evaluate(()=>window.resumeNotes());
  await chapterReady(frame,3);
  await settled(frame);
  const bottom=await frame.evaluate(()=>{
    const wrap=document.querySelector('#verses'), rows=wrap.querySelectorAll('.verse');
    return wrap.scrollTop>0&&rows[rows.length-1].getBoundingClientRect().bottom<=wrap.getBoundingClientRect().bottom+1;
  });
  assert.ok(bottom,'swiping back across a chapter boundary returns to its last page');
  await frame.evaluate(()=>PAAppBar.hold(true));
  await frame.locator('#bm-pages').click();
  await frame.evaluate(()=>PAAppPrefs.whenIdle());
  await frame.evaluate(()=>{document.querySelector('#verses').scrollTop=0;});
  await swipe(frame,1);
  await chapterReady(frame,4);
}

for(const [width,height,animate] of [[1180,820,true],[390,844,false]]){
  test(`[webkit-ci] Bible ${width}px — finger paging, pen ink, reload and chapter boundaries`,{skip,timeout:90000},async()=>{
    const ctx=await bible.browser.newContext({viewport:{width,height},hasTouch:true,reducedMotion:animate?'no-preference':'reduce'});
    try{
      const {page,frame}=await openBible(bible,ctx);
      await frame.evaluate(async()=>{chapter=3; await load();});
      await chapterReady(frame,3);
      await checkTurns(frame,animate);
      await page.close();
      const again=await openBible(bible,ctx);
      await checkBoundary(again.frame);
    }finally{await ctx.close();}
  });
}

test('[webkit-ci] Bible workspace template can turn pages without a pending chapter target',{skip,timeout:90000},async()=>{
  const template=await startBible();
  try{
    await copyFile(new URL('../workspace.example/apps/bible/index.html',import.meta.url),
      join(template.root,'workspace','apps','bible','index.html'));
    const {frame}=await openBible(template);
    await frame.evaluate(()=>PAAppBar.hold(true));
    await frame.locator('#bm-pages').click();
    const next=await swipe(frame,1);
    assert.ok(next.y>0&&next.verse>1,'template advances by a page within John 3');
    assert.equal(next.chapter,3);
    await frame.evaluate(()=>PAAppPrefs.whenIdle());
  }finally{await template.stop();}
});
