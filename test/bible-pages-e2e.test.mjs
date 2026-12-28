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

async function checkChapterTop(frame,n){
  const visible=await frame.evaluate(()=>{
    const wrap=document.querySelector('#verses'), box=wrap.getBoundingClientRect();
    const heading=wrap.querySelector('.bm-heading'), first=wrap.querySelector('.verse[data-n="1"] .vnum');
    const top=Math.max(box.top,document.querySelector('#nav').getBoundingClientRect().bottom);
    const inside=el=>el.getBoundingClientRect().top>=top-1&&el.getBoundingClientRect().bottom<=box.bottom+1;
    return {chapter,scroll:wrap.scrollTop,heading:inside(heading),verseOne:inside(first)};
  });
  assert.deepEqual(visible,{chapter:n,scroll:0,heading:true,verseOne:true});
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
  await checkChapterTop(frame,4);
  // Delayed annotations must not move the reader from the chapter heading.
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
  await checkChapterTop(frame,3);
  await frame.evaluate(()=>PAAppBar.hold(true));
  await frame.locator('#bm-pages').click();
  await frame.evaluate(()=>PAAppPrefs.whenIdle());
  await frame.evaluate(()=>{document.querySelector('#verses').scrollTop=600;});
  await swipe(frame,1);
  await chapterReady(frame,4);
  await settled(frame);
  await checkChapterTop(frame,4);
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

test('[webkit-ci] Bible landscape spreads preserve order, pen anchors and preference across rotation',{skip,timeout:90000},async()=>{
  const ctx=await bible.browser.newContext({viewport:{width:1180,height:820},hasTouch:true});
  try{
    const {page,frame}=await openBible(bible,ctx);
    await frame.evaluate(()=>PAAppBar.hold(true));
    await frame.locator('#bm-spread').click();
    await frame.waitForSelector('#verses.bm-spread');
    const result=await frame.evaluate(async()=>{
      const list=document.querySelector('#verses'),mid=list.getBoundingClientRect().left+list.clientWidth/2;
      const rows=[...list.querySelectorAll('.verse')];
      const right=rows.find(v=>v.getBoundingClientRect().left>mid);
      const r=right.querySelector('.ven').getBoundingClientRect();
      const y=r.top+12;
      await __pen.stroke({id:46,pts:[[r.left-10,y],[r.left+55,y+2],[r.left+85,y]],dt:12},(a,b)=>[a,b]);
      const boxes=rows.map(v=>v.getBoundingClientRect());
      return {verse:+right.dataset.n,ink:INK.groups().at(-1)?.verse,
        aligned:Math.abs(boxes[0].top-right.getBoundingClientRect().top)<2,
        overlap:boxes.some((a,i)=>boxes.slice(i+1).some(b=>b.top<a.bottom&&b.bottom>a.top&&b.left<a.right&&b.right>a.left))};
    });
    assert.equal(result.aligned,true);
    assert.equal(result.overlap,false);
    assert.equal(result.ink,result.verse);
    await frame.locator('#bm-pages').click();
    await frame.evaluate(()=>PAAppPrefs.whenIdle());
    await frame.waitForFunction(()=>!palmGuard());
    const pager=frame.locator('#bm-pager');
    assert.ok(Number((await pager.locator('span').innerText()).split('/')[1])>1);
    await pager.locator('button').last().click();
    assert.match(await pager.locator('span').innerText(),/^2 \/ /);
    await settled(frame);
    await pager.locator('button').first().click();
    await settled(frame);
    assert.equal(await frame.evaluate(()=>document.querySelector('#verses').scrollTop),0);
    // Simulate layout blocking the first frame past the original animation deadline.
    // A DOM layer alone does not prove that any intermediate fold made it to the screen.
    const visible=await frame.evaluate(async()=>{
      const raf=window.requestAnimationFrame;
      try {
        window.requestAnimationFrame=fn=>raf.call(window,time=>fn(time+350));
        document.querySelector('#bm-pager button:last-child').click();
        await new Promise(resolve=>raf.call(window,resolve));
        const paper=document.querySelector('.pbf-turn .pbf-paper');
        const fold=paper&&JSON.parse(paper.dataset.fold);
        const drawn=fold&&fold.d>0&&fold.d<2&&getComputedStyle(document.querySelector('.pbf-turn .pnc-back')).visibility==='visible';
        while(document.querySelector('.pbf-turn')) await new Promise(resolve=>raf.call(window,resolve));
        return drawn;
      } finally { window.requestAnimationFrame=raf; }
    });
    assert.ok(visible,'a delayed first frame still shows the turning page');
    await pager.locator('button').first().click();
    await settled(frame);
    const next=await swipe(frame,1);
    assert.ok(next.y>0&&next.verse>result.verse,JSON.stringify(next));
    await settled(frame);
    const inView=n=>frame.evaluate(n=>{
      const w=document.querySelector('#verses'),r=w.querySelector('.verse[data-n="'+n+'"]').getBoundingClientRect();
      return r.bottom>w.getBoundingClientRect().top+parseFloat(getComputedStyle(w).paddingTop)&&r.top<w.getBoundingClientRect().bottom;
    },n);
    await page.setViewportSize({width:820,height:1180});
    await frame.waitForSelector('#verses:not(.bm-spread)');
    assert.equal(await frame.locator('#bm-spread').count(),0);
    assert.ok(await inView(next.verse),'portrait retains the first verse of the spread');
    await page.setViewportSize({width:1180,height:820});
    await frame.waitForSelector('#verses.bm-spread');
    assert.ok(await inView(next.verse),'landscape retains the verse');
    await frame.locator('#bm-spread').click();
    await frame.evaluate(()=>{
      const w=document.querySelector('#verses'),v=w.querySelector('.verse[data-n="21"]');
      w.scrollTop+=v.getBoundingClientRect().top-w.getBoundingClientRect().top-parseFloat(getComputedStyle(w).paddingTop);
    });
    await frame.locator('#bm-spread').click();
    assert.ok(await inView(21),'two pages opens at the current verse');
    await frame.evaluate(()=>PAAppPrefs.whenIdle());
    await frame.evaluate(()=>Promise.all([...inkSaves.values()].map(v=>v.run)));
    await page.close();
    const again=await openBible(bible,ctx);
    await again.frame.waitForSelector('#verses.bm-spread');
    await again.frame.evaluate(()=>PAAppBar.hold(true));
    await again.frame.locator('#bm-spread').click();
    await again.frame.waitForSelector('#verses:not(.bm-spread)');
    await again.frame.locator('#bm-pages').click();
    await again.frame.evaluate(()=>PAAppPrefs.whenIdle());
  }finally{await ctx.close();}
});

test('[webkit-ci] Bible curl tracks the finger before release and cancels without navigation',{skip,timeout:90000},async()=>{
  const ctx=await bible.browser.newContext({viewport:{width:1180,height:820},hasTouch:true,reducedMotion:'no-preference'});
  try{
    const {frame}=await openBible(bible,ctx);
    await frame.evaluate(()=>PAAppBar.hold(true));
    await frame.locator('#bm-spread').click();
    const state=await frame.evaluate(()=>{
      const list=document.querySelector('#verses'),before=chapter;
      function send(type,x,y=330){
        const e=new Event(type,{bubbles:true,cancelable:true});
        const t={clientX:x,clientY:y,touchType:'direct',target:list,identifier:1};
        Object.assign(e,{touches:type==='touchend'?[]:[t],changedTouches:[t]});
        list.dispatchEvent(e);
        return document.querySelector('.pbf-turn .pbf-paper')?.dataset.fold;
      }
      send('touchstart',960);
      const drift=send('touchmove',952),early=send('touchmove',926),later=send('touchmove',860);
      const live=list.querySelector('.ven').getBoundingClientRect();
      const clone=document.querySelector('.pbf-turn .pbf-paper .ven').getBoundingClientRect();
      const aligned=Math.abs(live.width-clone.width)<1&&Math.abs(live.height-clone.height)<1;
      const cancelled=send('touchcancel',860);
      send('touchstart',960);
      const vertical=send('touchmove',959,360);
      send('touchend',959,380);
      send('touchstart',960);
      send('touchmove',930);
      const short=send('touchend',930);
      const stayed=before===chapter;
      send('touchstart',960);
      send('touchmove',810);
      const layer=document.querySelector('.pbf-turn');
      send('touchend',800);
      return {drift,early,later,aligned,cancelled,vertical,short,stayed,same:!!layer&&layer.isConnected,before};
    });
    assert.ok(state.aligned,'line wrapping stays aligned with ink during the curl');
    assert.ok(!state.drift,'an 8px shift of a resting finger must not show a curl');
    assert.ok(state.early);
    assert.notEqual(state.early,state.later);
    assert.ok(!state.cancelled&&!state.vertical&&!state.short&&state.stayed&&state.same,JSON.stringify(state));
    await chapterReady(frame,state.before+1);
    await settled(frame);
    await swipe(frame,-1);
    await chapterReady(frame,state.before);
    await settled(frame);
  }finally{await ctx.close();}
});

test('[webkit-ci] Bible 8px drift waits on portrait tablets and follows a phone thumb',{skip,timeout:30000},async()=>{
  for(const width of [820,390]){
    const ctx=await bible.browser.newContext({viewport:{width,height:1180},hasTouch:true,reducedMotion:'no-preference'});
    try{
      const {frame}=await openBible(bible,ctx);
      const preview=await frame.evaluate(()=>{
        const list=document.querySelector('#verses');
        for(const [type,clientX] of [['touchstart',310],['touchmove',302]]){
          const t={clientX,clientY:330,touchType:'direct',target:list,identifier:1};
          const e=new Event(type,{bubbles:true,cancelable:true});
          Object.assign(e,{touches:[t],changedTouches:[t]});
          list.dispatchEvent(e);
        }
        return !!document.querySelector('.pbf-turn');
      });
      assert.equal(preview,width===390,'curl preview at width '+width);
    }finally{await ctx.close();}
  }
});

test('[webkit-ci] Bible verse Curl follows the saved Settings choice over Reduce Motion',{skip,timeout:90000},async()=>{
  const ctx=await bible.browser.newContext({viewport:{width:1180,height:820},hasTouch:true,reducedMotion:'reduce'});
  try{
    const {page,frame}=await openBible(bible,ctx);
    await frame.evaluate(()=>PAAppBar.hold(true));
    for(const id of ['#bm-spread','#bm-pages']){
      const toggle=frame.locator(id);
      if(await toggle.getAttribute('aria-pressed')!=='true') await toggle.click();
    }
    await frame.locator('.pag-gear').click();
    const curl=frame.locator('.pag-ov.on .pag-dev-pageTurn');
    assert.equal(await curl.isChecked(),false);
    await curl.check();
    await frame.locator('.pag-ov.on .pag-btn:not(.pag-go)').click();
    await frame.evaluate(()=>PAAppPrefs.whenIdle());
    await page.close();
    const again=await openBible(bible,ctx);
    await again.frame.waitForSelector('#verses.bm-spread');
    const next=await swipe(again.frame,1);
    assert.ok(next.y>0);
    assert.equal(next.curl,true,'explicit Curl survives reopening with Reduce Motion on');
    await settled(again.frame);
    await again.frame.evaluate(()=>PAAppBar.hold(true));
    await again.frame.locator('.pag-gear').click();
    assert.ok(await again.frame.locator('.pag-ov.on .pag-dev-pageTurn').isChecked());
    await again.frame.locator('.pag-ov.on .pag-dev-pageTurn').uncheck();
    await again.frame.locator('.pag-ov.on .pag-btn:not(.pag-go)').click();
    await again.page.emulateMedia({reducedMotion:'no-preference'});
    assert.equal((await swipe(again.frame,-1)).curl,false,'explicit Slide still wins when Reduce Motion is off');
  }finally{await ctx.close();}
});

test('[webkit-ci] Bible spread follows slow swipes through an uneven start and turns both ways',{skip,timeout:90000},async()=>{
  // Isolate this reader from the saved Slide and spread choices in the settings tests.
  const reader=await startBible();
  const ctx=await reader.browser.newContext({viewport:{width:1180,height:820},hasTouch:true,reducedMotion:'no-preference'});
  try{
    const {frame}=await openBible(reader,ctx);
    await frame.evaluate(()=>PAAppBar.hold(true));
    await frame.locator('#bm-pages').click();
    await frame.locator('#bm-spread').click();
    await frame.waitForFunction(()=>document.querySelector('#verses.bm-spread'));
    const drag=(dir,reverse=false)=>frame.evaluate(async({dir,reverse})=>{
      const list=document.querySelector('#verses'),row=list.querySelector('.verse');
      function send(type,x,y){
        const t={clientX:(dir>0?950:210)-dir*x,clientY:330+y,touchType:'direct',target:row,identifier:1};
        const e=new Event(type,{bubbles:true,cancelable:true});
        Object.assign(e,{touches:type==='touchend'?[]:[t],changedTouches:[t]});
        row.dispatchEvent(e);
      }
      send('touchstart',0,0);
      send('touchmove',5,6);
      for(let i=1;i<=16;i++){
        await new Promise(r=>setTimeout(r,40));
        send('touchmove',10*i,6*i);
      }
      const folding=!!document.querySelector('.pbf-paper[data-fold]');
      if(reverse) send('touchmove',8,1);
      send('touchend',reverse?8:160,reverse?1:96);
      return {folding,top:list.scrollTop,chapter};
    },{dir,reverse});
    const next=await drag(1);
    assert.ok(next.folding,'the curl follows the finger before lift');
    assert.ok(next.top>0&&next.chapter===3,'one spread forward');
    await settled(frame);
    assert.equal((await drag(-1,true)).top,next.top,'returning to the start cancels the turn');
    await settled(frame);
    const back=await drag(-1);
    assert.ok(back.folding&&back.top===0&&back.chapter===3,'back to the first spread');
  }finally{await reader.stop();}
});

test('[webkit-ci] landscape Bible with its own toolbar opens both chapters at their headings',{skip,timeout:60000},async()=>{
  const reader=await startBible();
  try{
    for(const file of ['index.html','meta.json']) await copyFile(new URL('../workspace/apps/bible/'+file,import.meta.url),
      join(reader.root,'workspace','apps','bible',file));
    const ctx=await reader.browser.newContext({viewport:{width:1194,height:834},hasTouch:true,isMobile:true});
    const {frame}=await openBible(reader,ctx);
    await frame.waitForSelector('.paab-home');
    await frame.locator('#bm-spread').click();
    await frame.locator('#bm-pages').click();
    await frame.waitForSelector('#verses.bm-spread');
    await frame.evaluate(()=>{
      PAAppBar.hide();
      const w=document.querySelector('#verses');
      w.scrollTop=w.scrollHeight;
    });
    await swipe(frame,1);
    await chapterReady(frame,4);
    await settled(frame);
    await checkChapterTop(frame,4);
    await frame.evaluate(()=>PAAppBar.show());
    await swipe(frame,-1);
    await chapterReady(frame,3);
    await settled(frame);
    await checkChapterTop(frame,3);
  }finally{await reader.stop();}
});

test('[webkit-ci] verse handwriting stays on the same line across reading modes, appearance and reload',{skip,timeout:90000},async()=>{
  const reader=await startBible(), wide={width:1180,height:820};
  const ctx=await reader.browser.newContext({viewport:wide,hasTouch:true,colorScheme:'light'});
  try{
    let {page,frame}=await openBible(reader,ctx);
    await frame.evaluate(()=>PAAppBar.hold(true));
    await frame.locator('#bm-spread').click();
    await frame.waitForSelector('#verses.bm-spread');
    const record=await frame.evaluate(async()=>{
      const list=document.querySelector('#verses'), mid=list.getBoundingClientRect().left+list.clientWidth/2;
      const row=[...list.querySelectorAll('.verse')].find(v=>v.getBoundingClientRect().left>mid);
      const {left:x,top:y}=row.querySelector('.ven').getBoundingClientRect();
      INK.setPen({c:'#000000',w:5,t:'pen'});
      await __pen.stroke({id:88,pts:[[x+10,y+10],[x+50,y+10],[x+90,y+10]],dt:12},(a,b)=>[a,b]);
      return INK.groups().at(-1);
    });
    assert.equal(record.strokes[0].c,'#000000');
    async function check(label,dark=false){
      await frame.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
      const state=await frame.evaluate(()=>{
        const {g,at,orphan}=INK.placements().at(-1), cv=INK.canvas;
        const row=document.querySelector('.verse[data-n="'+g.verse+'"] .ven').getBoundingClientRect();
        const rect=cv.getBoundingClientRect(), [dx,dy]=g.strokes[0].p[1], x=at.ox+dx*at.s,y=at.oy+dy*at.s;
        const pixel=cv.getContext('2d').getImageData(x*cv.width/rect.width,y*cv.height/rect.height,1,1).data;
        return {g,orphan,inside:x+rect.left>=row.left&&x+rect.left<=row.right&&y+rect.top>=row.top&&y+rect.top<=row.bottom,pixel:[...pixel]};
      });
      assert.deepEqual(state.g,record,label);
      assert.ok(!state.orphan&&state.inside,label+' stays inside the original verse line');
      assert.ok(state.pixel[3]>120&&(dark?state.pixel[0]>=130:state.pixel[0]===0),label+' ink pixel '+state.pixel);
    }
    await check('two pages, continuous');
    await frame.locator('#bm-pages').click();
    await check('two pages, paged');
    await page.setViewportSize({width:820,height:1180});
    await frame.waitForSelector('#verses:not(.bm-spread)');
    await check('portrait');
    await page.setViewportSize(wide);
    await frame.waitForSelector('#verses.bm-spread');
    await frame.locator('#bm-spread').click();
    await check('single page');
    await frame.locator('#bm-pages').click();
    await check('single page, continuous');
    await page.emulateMedia({colorScheme:'dark'});
    await check('night',true);
    await frame.evaluate(()=>Promise.all([...inkSaves.values()].map(v=>v.run)));
    await page.close();
    ({page,frame}=await openBible(reader,ctx));
    await check('reopened in daylight');
  }finally{await ctx.close();await reader.stop();}
});

test('[webkit-ci] resting fingers and Pencil takeover never leave a Bible curl over the writing',{skip,timeout:60000},async()=>{
  // The settings tests above save Slide. Use a fresh reader with Curl enabled.
  const reader=await startBible();
  const ctx=await reader.browser.newContext({viewport:{width:1180,height:820},hasTouch:true,reducedMotion:'no-preference'});
  try{
    const {frame}=await openBible(reader,ctx);
    await frame.evaluate(()=>PAAppBar.hold(true));
    await frame.locator('#bm-pages').click();
    const result=await frame.evaluate(async()=>{
      const list=document.querySelector('#verses'), before=chapter,top=list.scrollTop;
      const fold=()=>!!document.querySelector('.pbf-turn');
      function send(type,x,ms,radiusX=8){
        const t={clientX:x,clientY:330,touchType:'direct',target:list,identifier:1,radiusX};
        const e=new Event(type,{bubbles:true,cancelable:true});
        Object.defineProperty(e,'timeStamp',{value:ms});
        Object.assign(e,{touches:type==='touchend'?[]:[t],changedTouches:[t]});
        list.dispatchEvent(e);
        return fold();
      }
      send('touchstart',960,100);
      const drift=send('touchmove',948,200);
      const rested=send('touchmove',869,600);
      send('touchend',869,620);
      send('touchstart',960,700);
      const large=send('touchmove',910,720,65);
      send('touchcancel',940,725);
      send('touchstart',960,800);
      const early=send('touchmove',920,820);
      const r=document.querySelector('.verse .ven').getBoundingClientRect(), y=r.top+12;
      const n=INK.groups().length;
      await __pen.stroke({id:76,pts:[[r.left+12,y],[r.left+60,y+1],[r.left+90,y]],dt:12},(a,b)=>[a,b]);
      const afterPen=fold();
      send('touchend',800,930);
      await new Promise(resolve=>setTimeout(resolve,700));
      send('touchstart',960,1700);
      const writing=send('touchmove',920,1720);
      send('touchcancel',950,1730);
      return {drift,rested,large,early,afterPen,writing,ink:INK.groups().length-n,stayed:chapter===before&&list.scrollTop===top};
    });
    assert.deepEqual(result,{drift:false,rested:false,large:false,early:true,afterPen:false,writing:false,ink:1,stayed:true});
    await frame.waitForTimeout(450);
    await frame.evaluate(()=>Promise.all([...inkSaves.values()].map(v=>v.run)));
    const landing=await frame.evaluate(async()=>{
      const list=document.querySelector('#verses'),before=INK.groups().length;
      PABiblePages.turn(list,1,INK);
      const top=list.scrollTop, curling=!!document.querySelector('.pbf-turn');
      const stroke=__pen.stroke({id:77,pts:[[330,320],[360,322],[390,320]],dt:12},(a,b)=>[a,b]);
      const covered=!!document.querySelector('.pbf-turn');
      await stroke;
      return {turned:top>0,curling,covered,stayed:list.scrollTop===top,ink:INK.groups().length-before};
    });
    assert.deepEqual(landing,{turned:true,curling:true,covered:false,stayed:true,ink:1});
  }finally{await reader.stop();}
});
