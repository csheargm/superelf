// [webkit-ci] Ask Elf uses the real app bridge. Stop at the model boundary.
import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {setup,teardown,newContext,openJournal,notesDir,showTopBar,textMode,skip} from './helpers-note-link.mjs';
import {waitFor} from './helpers-web.mjs';
import {readNoteJson} from '../lib/page-store.mjs';

before(async()=>{if(!skip) await setup({from:'workspace/apps/notes'});});
after(teardown);
async function open(width){
  const dir=notesDir(), created=Date.now();
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(dir+'/journal.json',JSON.stringify({v:1,entries:[{id:'one',title:'Time to draw',created,updated:created}]}));
  const pages=['I found my sketchbook. Private ending.','Another page'].map((s,i)=>({id:'p'+i,pageHtml:'<div>'+s+'</div>',strokes:[],images:[]}));
  fs.writeFileSync(dir+'/entry-one.json',JSON.stringify({v:2,id:'entry1',template:'ruled',pages}));
  const ctx=await newContext({viewport:{width,height:820},hasTouch:true,isMobile:true,locale:'en-US'});
  await ctx.addInitScript(()=>{
    window.questions=[];
    window.addEventListener('message',e=>{
      const m=e.data;
      if(m?.pa!=='req'||m.kind!=='chat') return;
      e.stopImmediatePropagation();
      questions.push(m);
      const send=()=>e.source.postMessage({pa:'res',id:m.id,ok:true,done:true,ev:{type:'done',text:'I could draw again tomorrow.'}},'*');
      if(window.hold) window.answer=send; else send();
    },true);
  });
  const p=await ctx.newPage(); p.setDefaultTimeout(6000);
  const f=await openJournal(p,{touch:true});
  await f.evaluate(()=>PATips.dismiss());
  await textMode(f);await showTopBar(f);
  await f.evaluate(()=>{
    const layer=document.querySelector('.pan-textlayer'), node=layer.firstElementChild.firstChild;
    layer.focus();
    getSelection().collapse(node,node.data.indexOf(' Private'));
  });
  await f.locator('.pan-hask').tap();
  await f.locator('.pj-continue:visible').tap();
  return {ctx,p,f,card:f.locator('.pj-sentence:visible')};
}
for(const width of [1180,390]) test('[webkit-ci] Journal previews only text before the cursor, edits and inserts once at '+width,{skip,timeout:60000},async()=>{
  const {ctx,p,f,card}=await open(width);
  try{
    const field=card.locator('textarea');
    assert.equal(await field.inputValue(),'I found my sketchbook.');
    assert.deepEqual(await p.evaluate(()=>questions),[]);
    await card.locator('button').first().tap();
    await card.locator('textarea[aria-label="Sentence suggestion"]').waitFor();
    const sent=await p.evaluate(()=>questions);
    assert.equal(sent.length,1);
    assert.equal(sent[0].oneShot,true);
    assert.doesNotMatch(JSON.stringify(sent),/Private ending|Another page/);
    if(process.env.J_SHOT) await p.screenshot({path:process.env.J_SHOT+'/inline-'+process.env.PA_E2E_ENGINE+'-'+width+'.png'});
    await card.locator('button').nth(1).tap();
    await field.fill('I will sketch <one> tree.');
    await card.locator('button').first().tap();
    await card.waitFor({state:'hidden'});
    assert.ok((await f.evaluate(()=>pad.flush())).ok);
    await waitFor(()=>readNoteJson(notesDir()+'/entry-one.json').pages[0].pageHtml.includes('tree.'),'insert reaches disk');
    const saved=readNoteJson(notesDir()+'/entry-one.json');
    assert.match(saved.pages[0].pageHtml,/sketchbook\. I will sketch &lt;one&gt; tree\. Private ending\./);
    assert.doesNotMatch(saved.pages[1].pageHtml,/sketch/);
  }finally{await ctx.close();}
});
test('[webkit-ci] dismiss, late response and changed page cannot write into another entry',{skip,timeout:60000},async()=>{
  const {ctx,p,f,card}=await open(1180);
  try{
    await p.evaluate(()=>window.hold=true);
    await card.locator('button').first().click();
    await p.waitForFunction(()=>!!window.answer);
    await card.locator('button').last().click();
    await p.evaluate(()=>answer());
    assert.equal(await card.count(),0);
    await p.evaluate(()=>window.hold=false);
    await f.locator('.pj-continue:visible').tap();
    await card.locator('button').first().click();
    await card.locator('textarea[readonly][aria-label="Sentence suggestion"]').waitFor();
    await f.evaluate(()=>pad.goPage(1));
    await f.waitForFunction(()=>pad.scroll.info().cur===1&&!pad.turning());
    await card.locator('button').first().click();
    assert.match(await card.innerText(),/Page changed/);
    await f.evaluate(()=>pad.flush());
    assert.doesNotMatch(JSON.stringify(readNoteJson(notesDir()+'/entry-one.json')),/tomorrow/);
  }finally{await ctx.close();}
});
test('[webkit-ci] 取消后再续写仍在原光标处 · Continue after Dismiss keeps the cursor on a phone',{skip,timeout:60000},async()=>{
  const {ctx,f,card}=await open(390);
  try{
    const field=card.locator('textarea');
    assert.equal(await field.inputValue(),'I found my sketchbook.','control: the first preview ends at the cursor');
    await card.locator('button').last().tap();
    await card.waitFor({state:'hidden'});
    await f.locator('.pj-continue:visible').tap();
    assert.equal(await field.inputValue(),'I found my sketchbook.','the retry still ends at the cursor, not at the page end');
    // On another page the saved cursor is stale: Continue falls back to that page's end, as before.
    await card.locator('button').last().tap();
    await card.waitFor({state:'hidden'});
    await f.evaluate(()=>pad.goPage(1));
    await f.waitForFunction(()=>pad.scroll.info().cur===1&&!pad.turning());
    await f.locator('.pj-continue:visible').tap();
    assert.equal(await field.inputValue(),'Another page');
  }finally{await ctx.close();}
});
