// [webkit-ci] Journal in the shell, exercising PANote's one movable toolbar.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {skip,setup,teardown,newContext,openJournal,textMode,indexed,notesDir} from './helpers-note-link.mjs';
import {readNoteJson} from '../lib/page-store.mjs';
import {installPen} from './helpers-pen-replay.mjs';

async function toolbarSetting(frame,{cancel=false,checked=false,touch=true}={}){
  const press=loc=>touch?loc.tap():loc.click();
  await press(frame.locator('.panf-more'));
  assert.equal(await frame.locator('[data-panf=pin]').count(),0);
  await press(frame.locator('[data-panf=settings]'));
  const settings=frame.locator('.pag-ov.on');
  const box=settings.locator('.pag-chk',{hasText:/书写时保留工具栏|Keep toolbar visible while writing/}).locator('input');
  await settings.locator('.pag-go:enabled').waitFor();
  assert.equal(await box.isChecked(),checked);
  await press(box);
  await press(settings.locator(cancel?'.pag-ft .pag-btn:not(.pag-go)':'.pag-go'));
  await settings.waitFor({state:'hidden'});
  assert.equal(await frame.locator('.panf[data-pinned]').count(),Number(cancel?checked:!checked));
}

test('[webkit-ci] writing clears the toolbar and selecting text brings the same controls beside it',{skip,timeout:60000},async t=>{
  await setup({from:'workspace/apps/notes'});
  t.after(teardown);
  const ctx=await newContext({viewport:{width:834,height:1112},hasTouch:true,isMobile:true});
  try{
    const page=await ctx.newPage();
    page.setDefaultTimeout(7000);
    const f=await openJournal(page,{touch:true});
    await f.evaluate(()=>window.PATips?.dismiss());
    const bar=f.locator('.panf');
    assert.equal(await bar.count(),1);
    await bar.locator('[data-tool=pen]').tap();
    await installPen(f);
    const before=await bar.boundingBox();
    const clear=await f.evaluate(()=>{
      const r=document.querySelector('.panf').getBoundingClientRect();
      const x=r.left+r.width/2, y=r.top+r.height/2;
      const target=__pen.send('pointerdown',x,y-110);
      __pen.send('pointermove',x,y-80,{target});
      const clear=!document.elementFromPoint(x,y).closest('.panf');
      __pen.send('pointermove',x,y,{target});
      __pen.send('pointerup',x,y,{target});
      return clear;
    });
    assert.equal(clear,true,'the writing area extends through the old toolbar position');
    await page.waitForTimeout(1050);
    assert.equal(await bar.isVisible(),false,'still hidden during a pause between words');
    await f.evaluate(()=>{
      const target=__pen.send('pointerdown',400,350);
      __pen.send('pointerup',410,360,{target});
    });
    await page.waitForTimeout(1150);
    assert.equal(await bar.isVisible(),false,'another stroke restarted the pause');
    await bar.waitFor({state:'visible'});
    assert.deepEqual(await bar.boundingBox(),before);
    await toolbarSetting(f,{cancel:true});
    await toolbarSetting(f);
    await f.evaluate(()=>{
      __pen.send('pointerdown',420,350);
      __pen.send('pointercancel',420,350,{buttons:0});
    });
    assert.ok(await bar.isVisible(),'pinned toolbar stays visible through another stroke');
    await textMode(f);
    const layer=f.locator('.pan-textlayer.pan-txted');
    await layer.fill('A quiet day');
    await layer.selectText();
    const family=bar.locator('.pan-font');
    await family.waitFor();
    assert.ok(await bar.locator('.pan-fbox').isVisible());
    const gap=await f.evaluate(()=>{
      const s=getSelection().getRangeAt(0).getBoundingClientRect(), b=document.querySelector('.panf').getBoundingClientRect();
      return Math.max(s.top-b.bottom,b.top-s.bottom);
    });
    assert.ok(gap>=12&&gap<=30,'toolbar clears the selected line by '+gap+'px');
    await family.tap();
    await family.selectOption('Georgia');
    assert.equal(await layer.innerText(),'A quiet day');
    assert.match(await layer.locator('span').first().evaluate(el=>getComputedStyle(el).fontFamily),/Georgia/);
    await layer.evaluate(el=>getSelection().collapse(el,0));
    await family.waitFor({state:'hidden'});
    const id=await f.evaluate(async()=>{await flushAll();return curId;});
    await indexed();
    await page.evaluate(()=>PALocalSave.syncNow());
    const saved=readNoteJson(notesDir()+'/entry-'+id+'.json').pages[0];
    assert.ok(saved.strokes[0].p.at(-1)[1]>saved.strokes[0].p[0][1],'the pen stroke was saved');
    const reopened=await openJournal(page,{touch:true});
    await reopened.locator('.panf[data-pinned]').waitFor();
    await reopened.evaluate(id=>openEntry(id),id);
    const styled=reopened.locator('.pan-textlayer span').first();
    assert.equal(await styled.innerText(),'A quiet day');
    assert.match(await styled.evaluate(el=>getComputedStyle(el).fontFamily),/Georgia/);
  }finally{await ctx.close();}
});

test('[webkit-ci] tablet toolbar choices follow the same account on a clean desktop without the position',{skip,timeout:60000},async t=>{
  await setup({from:'workspace/apps/notes'});
  t.after(teardown);
  const tablet=await newContext({viewport:{width:1024,height:768},hasTouch:true});
  const desktop=await newContext({viewport:{width:1440,height:900}});
  try{
    const f=await openJournal(await tablet.newPage(),{touch:true});
    await f.evaluate(()=>window.PATips?.dismiss());
    await toolbarSetting(f);
    const swatch=f.locator('.panf .pan-quick').last();
    const tint=await swatch.getAttribute('data-ink');
    await swatch.tap();
    await f.locator('.pan-width').tap();
    await f.locator('.pan-sizerange').press('ArrowRight');
    const size=await f.locator('.pan-sizerange').inputValue();
    assert.notEqual(size,'2');
    await f.locator('.pan-width').tap();
    await f.locator('.panf .pan-helpink').tap();
    await f.locator('.pan-help [name=guide]').tap();
    await f.locator('.pan-help button').tap();
    await f.locator('.pan-help').waitFor({state:'detached'});
    await textMode(f);
    await f.locator('.panf-more').tap();
    await f.locator('[data-panf=fmt]').tap();
    await f.locator('.panf-grip').tap();
    await f.evaluate(()=>PAAppPrefs.whenIdle());
    const page=await desktop.newPage();
    const d=await openJournal(page);
    await d.locator('.panf.panf-min[data-pinned]').waitFor({timeout:7000});
    assert.equal(await page.evaluate(()=>localStorage.getItem('pa_floatbar')),null);
    await d.locator('.panf-grip').click();
    await d.locator('.pan-helpink[aria-pressed=true]').waitFor();
    assert.equal(await d.locator('.pan-quick[aria-pressed=true]').getAttribute('data-ink'),tint);
    assert.equal(await d.locator('.pan-sizerange').inputValue(),size);
    await textMode(d);
    await d.locator('.panf.panf-all').waitFor();
    await toolbarSetting(d,{touch:false,checked:true});
    await d.evaluate(()=>PAAppPrefs.whenIdle());
  }finally{await tablet.close();await desktop.close();}
});
