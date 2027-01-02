// [webkit-ci] Use the shipped assistant writer, Journal and mobile PDF generator.
// Only the OS share sheet is replaced. The example is synthetic.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {saveJournal} from '../lib/assistant-journal.mjs';
import {setup,teardown,notesDir,newContext,openJournal,textMode,skip} from './helpers-note-link.mjs';

const text=['年度回顾 & <test>',...Array.from({length:21},(_,i)=>
  (i+1)+'. '+(i%4===1?'': '今天在山间散步，经过一座小桥，看见清澈的河水与远处的山峰。 A quiet afternoon.')),'FINAL Mountain 831'].join('\n');
before(async()=>{
  if(skip) return;
  await setup({from:'workspace/apps/notes'});
  assert.ok(saveJournal({workspace:path.resolve(notesDir(),'../..'),status:'active',role:'owner'},{text}).ok);
});
after(teardown);

test('a long assistant Journal entry opens, turns and prints through its final line on a phone',{skip},async t=>{
  const ctx=await newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'en-US'});
  t.after(()=>ctx.close());
  await ctx.addInitScript(()=>{
    if(window!==top) return;
    Object.defineProperty(navigator,'maxTouchPoints',{value:5,configurable:true});
    Object.defineProperty(navigator,'canShare',{value:()=>true,configurable:true});
    Object.defineProperty(navigator,'share',{configurable:true,value:async({files})=>{
      const pdf=new TextDecoder('latin1').decode(await files[0].arrayBuffer());
      window.sheets=(pdf.match(/\/Type \/Page /g)||[]).length;
    }});
  });
  const p=await ctx.newPage();
  async function openEntry(){
    const frame=await openJournal(p,{touch:true});
    await frame.waitForFunction(()=>document.querySelector('.pan-textlayer:not([aria-hidden="true"])')?.textContent.length>0);
    return frame;
  }
  const fr=await openEntry();
  // On a warm launch the copy can pick a note and fetch its body before the live index arrives.
  const early=await fr.evaluate(async html=>{
    const entries=S.entries;
    try{
      S.entries=[];
      const at=await LAUNCH_HOOKS.pick(entries);
      return migrateEntry({id:at.id,pages:[{id:'early',pageHtml:html}]}).pages.length;
    }finally{ S.entries=entries; S.launchImport=null; }
  },text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('\n','<br>'));
  assert.ok(early>1,'the early read also paginates before the server index arrives');
  const checks=await fr.evaluate(()=>{
    const pageHtml='山🌲河流'.repeat(900);
    const raw={pages:[{id:'original',pageHtml}]};
    const pages=PANote.importText(raw).pages;
    const ink={pages:[{pageHtml,strokes:[{p:[1,2]}]}]};
    const short={pages:[{pageHtml:'Short entry'}]};
    return [pages.length>1,pages.map(pg=>pg.pageHtml).join('')===pageHtml,
      pages.every(pg=>!/[\uD800-\uDBFF]$/.test(pg.pageHtml)),
      PANote.importText(ink)===ink,PANote.importText(short)===short,raw.pages.length===1];
  });
  assert.deepEqual(checks,[true,true,true,true,true,true]);
  const info=await fr.evaluate(()=>{
    const layer=document.querySelector('.pan-textlayer:not([aria-hidden="true"])');
    const n=pad.printInfo().pages.length, pages=[];
    for(let i=0;i<n;i++){
      pad.goPage(i);
      pages.push({html:layer.innerHTML,overflow:layer.scrollHeight-layer.clientHeight});
    }
    const original=CanvasRenderingContext2D.prototype.fillText;
    window.printed=[];
    CanvasRenderingContext2D.prototype.fillText=function(s,x,y,...args){
      const m=this.getTransform(),pos={y:m.b*x+m.d*y+m.f};
      if(pos.y>0&&pos.y<this.canvas.height) window.printed.push(s);
      return original.call(this,s,x,y,...args);
    };
    document.querySelector('.pan-hprint').click();
    return pages;
  });
  await p.waitForFunction(()=>window.sheets,null,{timeout:15000});
  const sheets=await p.evaluate(()=>window.sheets);
  const tail=await fr.evaluate(()=>printed.join('').includes('831'));
  t.diagnostic(JSON.stringify({overflow:info.map(x=>x.overflow),sheets,tail}));
  assert.ok(info.length>1);
  assert.ok(info.every(x=>x.overflow<=1));
  assert.match(info[0].html,/^<strong>年度回顾 &amp; &lt;test&gt;<\/strong>/);
  assert.equal(await fr.locator('.pan-textlayer:not([aria-hidden="true"])').getAttribute('data-pnf'),'sunrise');
  assert.equal(info.map(x=>x.html).join('').replace(/<\/?strong>/g,''),text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('\n','<br>'));
  assert.equal(sheets,info.length);
  assert.ok(tail);
  const reopened=await openEntry();
  assert.equal(await reopened.evaluate(()=>pad.goPage(-1)),info.length-1);
  assert.match(await reopened.locator('.pan-textlayer:not([aria-hidden="true"])').innerText(),/FINAL Mountain 831/);
  await textMode(reopened);
  await reopened.locator('.pan-textlayer.pan-txted').fill('Edited final page');
  await reopened.evaluate(()=>flushAll());
  await p.evaluate(()=>PALocalSave.syncNow());
  const saved=await openEntry();
  assert.equal(await saved.evaluate(()=>pad.printInfo().pages.length),info.length);
  const layer=saved.locator('.pan-textlayer:not([aria-hidden="true"])');
  await saved.evaluate(()=>pad.goPage(0));
  assert.equal(await layer.innerHTML(),info[0].html);
  await saved.evaluate(()=>pad.goPage(-1));
  assert.equal(await layer.innerText(),'Edited final page');
});
