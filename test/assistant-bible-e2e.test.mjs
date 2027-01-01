// [webkit-ci] Use the actual Bible, PANote and app-data routes on a disposable account.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {skip,textMode} from './helpers-note-link.mjs';
import {startBible,openBible} from './helpers-pen-replay.mjs';
import {rmTemp} from './helpers-tmp.mjs';
import {api} from './helpers-web.mjs';
import {appendBible,readBible} from '../lib/assistant-bible.mjs';
import {readNoteJson} from '../lib/page-store.mjs';

test('A Bible note saved by an assistant is editable, with its links intact across reopening',{skip,timeout:90000},async t=>{
  const bib=await startBible();
  t.after(async()=>{ await bib.stop(); rmTemp(bib.root); });
  const user={workspace:path.join(bib.root,'workspace'),role:'owner',status:'active'};
  const rel='data/bible/notes/43-3.json', reference='John 3:1';
  const args={reference,text:'Morning reflection\n今天的笔记',requestId:'verse-roundtrip'};
  appendBible(user,args,{journalId:'example'});
  const first=readBible(user,args);
  for(const [route,key] of [['save-pages','skel'],['save-data','data']]){
    const r=await api(bib.port,'/api/'+route,{method:'POST',body:JSON.stringify({path:rel,[key]:'{"draws":{}}'})});
    assert.equal(r.status,400);
    assert.equal((await r.json()).code,'bad_data');
  }
  const open=async()=>{
    const {ctx,page,frame}=await openBible(bib);
    page.setDefaultTimeout(8000);
    await frame.evaluate(()=>PAAppBar.hold(true));
    await frame.locator('.verse[data-n="1"] .ven').click();
    await frame.locator('#top-note').click();
    const layer=frame.locator('.pan-textlayer:visible');
    await layer.filter({hasText:'今天的笔记'}).waitFor();
    return {ctx,page,frame,layer};
  };
  const {ctx,page,frame,layer}=await open();
  assert.match(await layer.innerText(),/Morning reflection\s+今天的笔记/);
  await textMode(frame);
  await layer.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' in-app edit');
  assert.ok((await frame.evaluate(()=>drawPad.flush())).ok);
  await page.evaluate(()=>PALocalSave.syncNow());
  await ctx.close();
  const saved=readNoteJson(path.join(user.workspace,rel));
  assert.deepEqual(saved.assistantLinks.v1,['example']);
  assert.ok(saved.assistantVersion);
  assert.match(readBible(user,args).text,/in-app edit/);
  assert.throws(()=>appendBible(user,{...args,requestId:'outdated',revision:first.revision}));
  const back=await open();
  assert.match(await back.layer.innerText(),/in-app edit/);
  assert.deepEqual(await back.frame.evaluate(()=>ANN.assistantLinks.v1),['example']);
});
