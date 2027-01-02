// [webkit-ci] MCP's Journal adapter and PANote on a touch phone. Verify actual
// rendered text, its printable bounds, editing and a retry after pagination.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {saveJournal} from '../lib/assistant-journal.mjs';
import {appendJournal,readJournal} from '../lib/assistant-entries.mjs';
import {readNoteJson} from '../lib/page-store.mjs';
import {setup,teardown,notesDir,newContext,openJournal,textMode,skip} from './helpers-note-link.mjs';

test('Journal reopens and prints an appended long reflection, preserving the original, link and last line',{skip,timeout:60000},async t=>{
  await setup({from:'workspace/apps/notes'});
  t.after(teardown);
  const user={workspace:path.resolve(notesDir(),'../..'),status:'active',role:'owner'};
  const first='First thought';
  const {id}=saveJournal(user,{text:first},{includeId:true});
  const text=Array.from({length:60},(_,i)=>(i+1)+'. 感恩 & joy after a long journey.').join('\n')+'\nFinal line 923';
  const args={id,text,requestId:'reflection_987',revision:readJournal(user,{id}).revision};
  appendJournal(user,args);
  const link='Bible · Romans 7:15-16';
  appendJournal(user,{id,text:link,requestId:'link_page_87'},{bible:'b44c7:v15.16'});
  const ctx=await newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'en-US'});
  t.after(()=>ctx.close());
  const p=await ctx.newPage();
  async function inspect(){
    const frame=await openJournal(p,{touch:true});
    await frame.waitForFunction(()=>document.querySelector('.pan-textlayer:not([aria-hidden="true"])')?.textContent.length);
    const pages=await frame.evaluate(async()=>{
      const cv=document.createElement('canvas'); cv.width=816;cv.height=1056;
      const ctx=cv.getContext('2d'),draw=ctx.fillText.bind(ctx);
      let printed='';
      ctx.fillText=(s,x,y,...args)=>{
        const m=ctx.getTransform(),at=m.b*x+m.d*y+m.f;
        if(at>0&&at<cv.height) printed+=s;
        draw(s,x,y,...args);
      };
      await pad.printPrime();
      return pad.printInfo().pages.map((_,i)=>{
        pad.goPage(i); printed='';
        const layer=document.querySelector('.pan-textlayer:not([aria-hidden="true"])');
        pad.printPage(i,ctx,1,1056,'#fff');
        return {style:layer.dataset.pnf,html:layer.innerHTML,overflow:layer.scrollHeight-layer.clientHeight,printed};
      });
    });
    assert.ok(pages.length>3);
    assert.equal(pages[0].html,'<strong>'+first+'</strong>');
    assert.match(pages[0].printed,/\d{4}/,'the first sheet prints the journal date even after appending');
    assert.ok(pages.slice(0,-1).every(pg=>pg.style==='light'),'appends keep the first design');
    assert.equal(pages.slice(1,-1).map(pg=>pg.html).join(''),text.replaceAll('&','&amp;').replaceAll('\n','<br>'));
    assert.ok(pages.every(pg=>pg.overflow<=1));
    assert.match(pages.at(-2).printed,/923/);
    assert.match(pages.at(-1).printed,/Romans/);
    return {frame,pages};
  }
  const {frame,pages}=await inspect();
  await textMode(frame);
  await frame.locator('.pan-textlayer.pan-txted').fill(link+' notes');
  await frame.evaluate(()=>flushAll());
  await p.evaluate(()=>PALocalSave.syncNow());
  const saved=readNoteJson(path.join(notesDir(),'entry-'+id+'.json'));
  assert.equal(saved.assistantVersion,saved.pages.at(-1).id);
  assert.equal(saved.pages.at(-1).bibleLink,'b44c7:v15.16');
  appendJournal(user,args);
  const reopened=await inspect();
  assert.equal(reopened.pages.length,pages.length);
  assert.match(reopened.pages.at(-1).html,/notes/);

  // After an edit, the saved sheets own their format. A later append must
  // skip the unstyled linked sheet and keep the existing design on reopen.
  const title='【Part 2】Winter garden';
  const part=[title,'【Evening】',...Array.from({length:48},(_,i)=>'Family story '+i),'Good night'].join('\n');
  const next={id,text:part,requestId:'second_part_87',revision:readJournal(user,{id}).revision};
  appendJournal(user,next);
  const check=async(expected)=>{
    const fresh=await newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    t.after(()=>fresh.close());
    const tab=await fresh.newPage();
    const f=await openJournal(tab,{touch:true});
    await f.waitForFunction(n=>pad.printInfo().pages.length>n,pages.length);
    const sheets=await f.evaluate(n=>pad.printInfo().pages.map((_,i)=>{
      pad.goPage(i);
      const el=document.querySelector('.pan-textlayer:not([aria-hidden="true"])');
      return {theme:el.dataset.pnf,html:el.innerHTML,overflow:el.scrollHeight-el.clientHeight};
    }).slice(n),pages.length);
    assert.ok(sheets.length>1&&sheets.every(s=>s.theme==='light'&&s.overflow<=1),'inherit saved design on every sheet');
    assert.ok(sheets[0].html.startsWith('<strong>'+title+'</strong><br><b>【Evening】</b>'));
    assert.equal(sheets.map(s=>s.html).join('').replace(/<\/?(strong|b)>/g,'').replaceAll('<br>','\n'),expected);
    return {f,tab};
  };
  const {f,tab}=await check(part);
  await textMode(f);
  await f.locator('.pan-textlayer.pan-txted').evaluate(el=>{
    el.focus();
    getSelection().collapse(el,el.childNodes.length);
  });
  await tab.keyboard.type('!');
  await f.evaluate(()=>flushAll());
  await tab.evaluate(()=>PALocalSave.syncNow());
  const edited=readNoteJson(path.join(notesDir(),'entry-'+id+'.json'));
  assert.ok(edited.pages.at(-1).pageHtml.endsWith('Good night!'));
  assert.ok(edited.pages.slice(pages.length).every(pg=>pg.paper?.format==='light:book:compact'&&!pg.assistantImport));
  await check(part+'!');
});
