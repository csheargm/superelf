// [webkit-ci] Format keeps what the user added to a page: their own bold, and the Bible link on every sheet.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {saveJournal} from '../lib/assistant-journal.mjs';
import {readNoteJson} from '../lib/page-store.mjs';
import {setup,teardown,notesDir,newContext,openJournal,showTopBar,skip} from './helpers-note-link.mjs';

const link='b44c7:v15.16';
test('Format keeps user bold and the Bible link, and shows what Design for me sends on both tabs',{skip,timeout:60000},async t=>{
  await setup({from:'workspace/apps/notes'});
  t.after(teardown);
  const user={workspace:path.resolve(notesDir(),'../..'),status:'active',role:'owner'};
  const {id}=saveJournal(user,{text:'Walk notes'},{includeId:true});
  const file=path.join(notesDir(),'entry-'+id+'.json'), nb=readNoteJson(file), now=Date.now();
  const long=['Walk notes',...Array.from({length:34},(_,i)=>(i+1)+'. 走过小桥，远处的群山像一幅画。 A river and a quiet afternoon by the lake.')];
  const page=(pid,more)=>({id:pid,created:now,updated:now,strokes:[],images:[],...more});
  const formatted={template:'plain',bgColor:'#fcf8ee',stationery:{source:'bundled',id:'review-ink'},format:'ink:book:normal'};
  nb.pages=[page('linked',{pageHtml:long.join('<br>'),bibleLink:link}),
    page('styled',{pageHtml:'<b>【家庭】</b><br>I <b>really</b> mean it<br><strong>Not a title here</strong>',paper:formatted,fitSheet:true})];
  fs.writeFileSync(file,JSON.stringify(nb));
  const ctx=await newContext({viewport:{width:1180,height:820},isMobile:true,hasTouch:true,locale:'en-US'});
  t.after(()=>ctx.close());
  const p=await ctx.newPage();
  p.setDefaultTimeout(6000);
  p.on('pageerror',e=>t.diagnostic(e.message));
  const f=await openJournal(p,{touch:true});
  await f.evaluate(()=>PATips.dismiss());
  await f.waitForFunction(()=>document.querySelector('.pan-textlayer')?.textContent.length);
  await showTopBar(f);
  await f.locator('.pan-format').click();
  await f.locator('[data-format-apply]:enabled').waitFor();
  // Design for me is offered on both tabs, so the notice of what it sends to AI is shown on both.
  const notice=/Sends a typed excerpt from the selected scope to AI/;
  for(const tab of ['format-ai','format-styles']){
    await f.locator('[data-'+tab+']').click();
    assert.ok(await f.locator('.pnf [data-suggest]').isVisible(),tab);
    assert.ok(await f.locator('.pnf [data-hint]').isVisible(),tab);
    assert.match(await f.locator('.pnf [data-hint]').textContent(),notice,tab);
  }
  await f.locator('[data-preset="review-garden"]').click();
  await f.locator('[data-space]').selectOption('airy');
  await f.locator('[data-format-apply]:enabled').click();
  await f.locator('dialog.pnf').waitFor({state:'detached'});
  await f.evaluate(()=>flushAll()); await p.evaluate(()=>PALocalSave.syncNow());
  const saved=readNoteJson(file).pages, styled=saved.find(pg=>pg.id==='styled'), sheets=saved.filter(pg=>pg!==styled);
  assert.ok(sheets.length>=2,'the linked page ran onto '+sheets.length+' sheet(s)');
  assert.deepEqual(sheets.map(pg=>pg.bibleLink),sheets.map(()=>link));
  assert.equal(sheets.map(pg=>pg.pageHtml.replace(/<\/?(?:b|strong)>/g,'')).join(''),long.join('<br>'),'each sheet keeps its own line break');
  assert.equal(styled.paper.format,'garden:book:airy');
  assert.equal(styled.bibleLink,undefined);
  // Bold inside a line and a <strong> that is no first-line title are the user's own. The page keeps its markup.
  assert.equal(styled.pageHtml,'<b>【家庭】</b><br>I <b>really</b> mean it<br><strong>Not a title here</strong>');
});
