// [webkit-ci] The browser regains a network before the node responds. No further tap or visibility change.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {skip,setup,teardown,newContext,openJournal,showTopBar,notesDir} from './helpers-note-link.mjs';
import {waitFor} from './helpers-web.mjs';

test('[webkit-ci] Journal drains an offline title edit after a failed reconnect probe without losing another device’s entry',{skip,timeout:45000},async t=>{
  await setup({from:'workspace/apps/notes'});
  t.after(teardown);
  const dir=notesDir(), file=dir+'/journal.json', now=Date.now();
  fs.mkdirSync(dir,{recursive:true});
  const original={id:'walk',title:'Draft',created:now,updated:now};
  const disk=()=>JSON.parse(fs.readFileSync(file,'utf8')).entries;
  const save=entries=>fs.writeFileSync(file,JSON.stringify({v:1,entries}));
  save([original]);
  fs.writeFileSync(dir+'/entry-walk.json',JSON.stringify({id:'walk',pages:[{id:'p1',pageHtml:'<div>A walk</div>',strokes:[],images:[]}]}));
  const ctx=await newContext({viewport:{width:1180,height:820},hasTouch:true,serviceWorkers:'block'});
  try{
    const p=await ctx.newPage();
    p.setDefaultTimeout(7000);
    const f=await openJournal(p,{touch:true});
    await f.evaluate(async()=>{window.PATips?.dismiss();await openEntry('walk');});
    await showTopBar(f);
    await ctx.setOffline(true);
    await p.waitForFunction(()=>PAOffline.offline());
    await f.locator('.pan-htitle').tap();
    await f.locator('.pj-edit input').fill('Morning walk');
    await f.locator('.pj-edit .pj-done').tap();
    await f.locator('.pj-edit').waitFor({state:'detached'});
    assert.equal(await f.locator('.pan-htitle').textContent(),'Morning walk');
    await p.waitForFunction(()=>PAOffline.status().pending>0);
    assert.equal(disk()[0].title,'Draft');
    save([original,{id:'other',title:'Other device',created:now-1,updated:now-1}]);
    let missed=0,ready=false;
    await p.route('**/api/build*',route=>{
      if(ready) return route.continue();
      missed++; return route.abort();
    });
    await ctx.setOffline(false);
    await waitFor(()=>missed>0,'initial reconnect probe');
    await p.waitForFunction(()=>!PASync.inFlight());
    assert.equal(disk()[0].title,'Draft');
    const start=Date.now();
    ready=true;
    await waitFor(()=>disk().find(e=>e.id==='walk')?.title==='Morning walk','offline edit on node',{timeoutMs:6000});
    console.log('Journal reconnect to disk (ms)',Date.now()-start);
    await p.waitForFunction(()=>PAOffline.status().pending===0);
    assert.deepEqual(disk().map(e=>e.title).sort(),['Morning walk','Other device']);
    const again=await openJournal(p,{touch:true});
    await again.evaluate(()=>openEntry('walk'));
    assert.equal(await again.locator('.pan-htitle').textContent(),'Morning walk');
  }finally{await ctx.close();}
});
