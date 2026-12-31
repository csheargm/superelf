// [webkit-ci] An imported bilingual Journal entry, through preview, saved style, reopening and printing.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {saveJournal} from '../lib/assistant-journal.mjs';
import {setup,teardown,notesDir,newContext,openJournal,showTopBar,skip} from './helpers-note-link.mjs';

test('Format keeps the whole entry in print and on screen, without contacting AI',{skip,timeout:60000},async t=>{
  await setup({from:'workspace/apps/notes'});
  t.after(teardown);
  const text=['2026 年度回顾','【家庭】',...Array.from({length:23},(_,i)=>
    (i+1)+'. 走过小桥，远处的群山像一幅画。 A river & a quiet afternoon. '),'【工作】','Final milestone 831'].join('\n');
  assert.ok(saveJournal({workspace:path.resolve(notesDir(),'../..'),status:'active',role:'owner'},{text}).ok);
  const ctx=await newContext({viewport:{width:1180,height:820},isMobile:true,hasTouch:true,locale:'en-US'});
  t.after(()=>ctx.close());
  const p=await ctx.newPage();
  p.setDefaultTimeout(6000);
  const chat=[];
  p.on('request',r=>{if(r.url().includes('/api/chat'))chat.push(r.url());});
  p.on('pageerror',e=>t.diagnostic(e.message));
  const open=async()=>{
    const f=await openJournal(p,{touch:true});
    await f.evaluate(()=>PATips.dismiss());
    await f.waitForFunction(()=>document.querySelector('.pan-textlayer')?.textContent.length);
    return f;
  };
  const format=async f=>{
    await showTopBar(f);
    await f.locator('.pan-format').evaluate(b=>b.addEventListener('click',()=>{window.pnfStart=performance.now();},{capture:true,once:true}));
    await f.locator('.pan-format').click();
    await f.locator('[data-format-apply]:enabled').waitFor();
    t.diagnostic('Preview '+await f.evaluate(()=>Math.round(performance.now()-pnfStart))+'ms');
  };
  const f=await open();
  await format(f);
  if(process.env.FORMAT_SHOT) await p.screenshot({path:process.env.FORMAT_SHOT});
  assert.equal(await f.locator('[data-preset][aria-pressed=true]').getAttribute('data-preset'),'review-sunrise');
  await f.locator('[data-preset="review-ink"]').click();
  await f.locator('[data-space]').selectOption('airy');
  await f.locator('[data-next]').click();
  await f.locator('[data-save]').click();
  await f.locator('[data-reuse]').waitFor();
  await f.locator('[data-format-apply]').click();
  await f.locator('dialog.pnf').waitFor({state:'detached'});
  await f.evaluate(()=>flushAll()); await p.evaluate(()=>PALocalSave.syncNow());
  const reopened=await open();
  const result=await reopened.evaluate(async()=>{
    const layer=document.querySelector('.pan-textlayer:not([aria-hidden="true"])');
    const pages=pad.printInfo().pages;
    const sizes=[];let html='',printed='',inside=true;
    const cv=document.createElement('canvas');cv.width=816;cv.height=1056;
    const ctx=cv.getContext('2d'), fill=ctx.fillText.bind(ctx);
    ctx.fillText=(s,x,y,...args)=>{ if(y>0&&y<1056) printed+=s; fill(s,x,y,...args); };
    await pad.printPrime();
    for(let i=0;i<pages.length;i++){
      pad.goPage(i);
      html+=layer.innerHTML;
      sizes.push([layer.scrollHeight,layer.clientHeight,layer.dataset.pnf,layer.innerHTML.slice(0,15)]);
      inside&&=layer.scrollHeight<=layer.clientHeight+1&&layer.dataset.pnf==='ink';
      pad.printPage(i,ctx,1,1056,'#fff');
    }
    return {sizes,html,inside,printed,count:pages.length};
  });
  assert.ok(result.count>=2); assert.ok(result.inside,JSON.stringify(result.sizes));
  assert.match(result.html,/<strong>2026 年度回顾<\/strong>/);
  assert.match(result.html,/<b>【家庭】<\/b>/);
  assert.equal(result.html.replace(/<\/?(b|strong)>/g,'').replaceAll('<br>','\n').replaceAll('&amp;','&'),text);
  assert.match(result.printed,/831/);
  await format(reopened);
  await reopened.locator('[data-preset="review-winter"]').click();
  await reopened.locator('[data-reuse]').click();
  assert.equal(await reopened.locator('[data-space]').inputValue(),'airy');
  await reopened.locator('[data-close]').click();
  await p.setViewportSize({width:700,height:850});
  const narrow=await open();
  await showTopBar(narrow);
  await narrow.locator('.pan-hmore').click();
  await narrow.locator('.pan-format-row').click();
  await narrow.locator('[data-format-apply]:enabled').waitFor();
  await narrow.locator('.pnf [data-close]').click();
  await p.setViewportSize({width:390,height:844});
  const phone=await open();
  const phoneFormat=async()=>{
    await showTopBar(phone);
    await phone.locator('.pan-hmore').click();
    await phone.locator('[data-ovf="format"]').click();
    await phone.locator('[data-format-apply]:enabled').waitFor();
  };
  await phone.evaluate(()=>pad.goPage(0));
  await phoneFormat();
  if(process.env.FORMAT_SHOT) await p.screenshot({path:process.env.FORMAT_SHOT+'.phone.png'});
  await phone.locator('[data-scope]').selectOption('one');
  await phone.locator('[data-preset="review-travel"]').click();
  await phone.locator('[data-format-apply]').click();
  const live=phone.locator('.pan-textlayer:not([aria-hidden="true"])');
  await phone.waitForFunction(()=>document.querySelector('.pan-textlayer').dataset.pnf==='travel');
  await phone.evaluate(()=>pad.goPage(1));
  assert.equal(await live.getAttribute('data-pnf'),'ink');
  await phone.evaluate(()=>pad.goPage(0));
  await phoneFormat();
  await phone.locator('[data-undo]').click();
  await phone.waitForFunction(()=>document.querySelector('.pan-textlayer').dataset.pnf==='ink');
  assert.equal(await phone.evaluate(()=>pad.printInfo().pages.length),result.count);
  assert.deepEqual(chat,[]);
});
