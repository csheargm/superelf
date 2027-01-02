// [webkit-ci] Only the AI reply is simulated. Use Journal's real import, preview, save and reload.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {saveJournal} from '../lib/assistant-journal.mjs';
import {setup,teardown,notesDir,newContext,openJournal,showTopBar,skip} from './helpers-note-link.mjs';

test('Design for me previews three distinct layouts, saves only the chosen one and isolates artwork',{skip,timeout:60000},async t=>{
  await setup({from:'workspace/apps/notes'});
  t.after(teardown);
  const user={workspace:path.resolve(notesDir(),'../..'),status:'active',role:'owner'};
  assert.ok(saveJournal(user,{text:'Unrelated secret 8731'}).ok);
  assert.ok(saveJournal(user,{text:'Winter diary\n雪中的列车 & paper snowflakes 6215'}).ok);
  const ctx=await newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'en-US'});
  t.after(()=>ctx.close());
  const page=await ctx.newPage();
  const open=async()=>{
    const f=await openJournal(page,{touch:true});
    await f.evaluate(()=>PATips.dismiss());
    await f.locator('.pan-textlayer').filter({hasText:'6215'}).first().waitFor();
    await showTopBar(f);
    await f.locator('.pan-hmore').click();
    await f.locator('[data-ovf="format"]').click();
    return f;
  };
  const f=await open();
  await f.evaluate(()=>{
    window.queries=[];
    const rows=[
      {id:'winter',title:'Snowfall',font:'book',space:'airy'},
      {id:'light',title:'Paper stars',font:'modern',space:'compact'},
      {id:'travel',title:'Snow train',motif:'a distant train',font:'kai',space:'normal'}
    ];
    PAChat.complete=async message=>{
      queries.push(message);
      const data=queries.length===1?[rows[0],rows[0],rows[0]]:rows;
      return {ok:true,text:JSON.stringify(data)};
    };
  });
  const button=f.locator('[data-suggest]');
  await button.click();
  await f.locator('[data-hint]').filter({hasText:'unavailable'}).waitFor();
  assert.equal(await f.locator('[data-preset]').count(),6);
  await button.click();
  const cards=f.locator('[data-choice]');
  await cards.first().waitFor();
  assert.deepEqual(await cards.allTextContents(),['Snowfall','Paper stars','Snow train']);
  const messages=await f.evaluate(()=>queries);
  assert.equal(messages.length,2);
  assert.match(messages[0],/雪中的列车 & paper snowflakes/);
  assert.doesNotMatch(messages[0],/8731|<br>/);
  const previews=new Set();
  for(let i=0;i<3;i++){
    await cards.nth(i).click();
    await f.locator('[data-format-apply]:enabled').waitFor();
    previews.add(await f.locator('.pnf figure canvas').evaluate(c=>c.toDataURL()));
  }
  assert.equal(previews.size,3);
  assert.equal(await f.locator('.pan-textlayer').first().getAttribute('data-pnf'),'winter','preview leaves the automatic design unchanged');
  await f.locator('[data-format-ai]').click();
  const brief=await f.locator('.pnfa-brief').inputValue();
  assert.match(brief,/travel.*a distant train/);
  assert.doesNotMatch(brief,/6215|snowflakes|Snow train/);
  await button.click();
  assert.equal(await f.evaluate(()=>queries.length),2);
  assert.equal(await cards.last().getAttribute('aria-pressed'),'true');
  await f.locator('[data-format-apply]').click();
  await f.locator('dialog.pnf').waitFor({state:'detached'});
  await f.evaluate(()=>flushAll());
  await page.evaluate(()=>PALocalSave.syncNow());
  const back=await open();
  assert.equal(await back.locator('.pan-textlayer').first().getAttribute('data-pnf'),'travel');
  assert.equal(await back.locator('[data-font]').inputValue(),'kai');
  assert.equal(await back.locator('[data-space]').inputValue(),'normal');
  assert.match(await back.locator('.pan-textlayer').first().innerText(),/雪中的列车 & paper snowflakes 6215/);
});

test('[webkit-ci] Design for me avoids a third sheet when tighter spacing fits two', {skip,timeout:60000}, async t=>{
  await setup({from:'workspace/apps/notes'});
  t.after(teardown);
  const user={workspace:path.resolve(notesDir(),'../..'),status:'active',role:'owner'};
  const text=['Winter journal',...Array.from({length:43},(_,i)=>'Walk '+i+'  晨间散步')].join('\n');
  assert.ok(saveJournal(user,{text}).ok);
  const ctx=await newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'en-US'});
  t.after(()=>ctx.close());
  const page=await ctx.newPage(), f=await openJournal(page,{touch:true});
  await f.evaluate(()=>{
    PATips.dismiss();
    PAChat.complete=async()=>({ok:true,text:JSON.stringify(['winter','ink','travel'].map(id=>({id,title:id,font:'book',space:'airy'})))});
  });
  await showTopBar(f);
  await f.locator('.pan-hmore').click();
  await f.locator('[data-ovf="format"]').click();
  await f.locator('[data-suggest]').click();
  await f.locator('[data-choice]').first().waitFor({timeout:5000});
  await f.locator('[data-format-apply]:enabled').waitFor();
  assert.equal(await f.locator('.pnf [data-page]').textContent(),'1 / 2');
  await f.locator('[data-format-apply]').click();
  await f.locator('.pnf').waitFor({state:'detached'});
  await f.evaluate(()=>flushAll());
  await page.evaluate(()=>PALocalSave.syncNow());
  const back=await openJournal(page,{touch:true});
  const html=await back.evaluate(()=>pad.printInfo().pages.map((_,i)=>{
    pad.goPage(i);
    return document.querySelector('.pan-textlayer:not([aria-hidden="true"])').innerHTML;
  }));
  assert.equal(html.length,2);
  assert.equal(html.join('').replaceAll('<br>','\n').replace(/<\/?strong>/g,''),text);
});
