// [webkit-ci] Real Journal, isolated account, photo upload and cover reload through the shell.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {waitFor} from './helpers-web.mjs';
import {skip,setup,teardown,newContext,openJournal,notesDir,showTopBar} from './helpers-note-link.mjs';

const year=String(new Date().getFullYear());
const designs=()=>JSON.parse(fs.readFileSync(path.join(notesDir(),'covers.json'),'utf8')).books;
before(async()=>{
  if(skip) return;
  await setup({from:path.join('workspace','apps','notes')});
  fs.mkdirSync(notesDir(),{recursive:true});
  fs.writeFileSync(path.join(notesDir(),'journal.json'),JSON.stringify({v:1,entries:[],journals:['Ideas & travel','Gratitude','Family']}));
});
after(teardown);
test('Journal cover artwork and photo survive reopening, Cancel and failed reads leave content alone',{skip,timeout:60000},async()=>{
  const ctx=await newContext({viewport:{width:820,height:1180},hasTouch:true,locale:'en-US'});
  const page=await ctx.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(8000);
  const shot=async name=>{
    if(process.env.COVER_SHOTS) await page.screenshot({path:path.join(process.env.COVER_SHOTS,name+'-'+process.env.PA_E2E_ENGINE+'.png')});
  };
  try{
    let f;
    const reopen=async()=>{
      f=await openJournal(page,{touch:true});
      assert.equal(await f.evaluate(()=>DATA.isKnown('covers.json')),false,'cover data is deferred until the shelf opens');
      await showTopBar(f);
      await shot('journal-edges');
      await f.locator('.pj-books').tap();
      await f.locator('[data-edit-cover="'+year+'"]').waitFor();
    };
    const select=key=>f.locator('[data-edit-cover="'+key+'"]').tap();
    const save=async()=>{
      await f.locator('.pj-custom [data-save]').tap();
      await f.locator('.pj-custom').waitFor({state:'detached'});
    };
    await reopen();
    await select(year);
    await f.locator('.pj-custom [data-color="1"]').tap();
    await f.locator('.pj-custom [data-art="stars"]').tap();
    await shot('cover-editor');
    await save();
    await waitFor(()=>fs.existsSync(path.join(notesDir(),'covers.json'))&&designs()[year].art==='stars','saved annual cover');
    await select('j:ideas & travel');
    const [picker]=await Promise.all([page.waitForEvent('filechooser'),f.locator('.pj-custom [data-cover-photo]').tap()]);
    const png=await page.evaluate(()=>{
      const c=document.createElement('canvas'),g=c.getContext('2d');
      c.width=920;c.height=1080;
      const sky=g.createLinearGradient(0,0,0,1080);
      sky.addColorStop(0,'#204061');sky.addColorStop(.46,'#ffbd78');sky.addColorStop(.52,'#226889');sky.addColorStop(1,'#1b332e');
      g.fillStyle=sky;g.fillRect(0,0,920,1080);g.fillStyle='#ffdd8a';g.beginPath();g.arc(500,300,80,0,Math.PI*2);g.fill();
      return c.toDataURL().split(',')[1];
    });
    await picker.setFiles({name:'sunset.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
    await f.locator('.pj-custom .cover img').waitFor();
    await save();
    await waitFor(()=>designs()['j:ideas & travel']?.path,'saved custom cover');
    await select('j:gratitude');
    await f.locator('[data-style=oat]').tap();
    await f.locator('.pj-custom input[name=title]').fill('Joy & peace');
    await f.locator('.pj-custom input[name=subtitle]').fill('One day at a time');
    await save();
    await select('j:family');
    await f.locator('[data-style=night]').tap();
    await shot('linen-editor');
    await save();
    const saved=designs();
    assert.match(saved['j:ideas & travel'].path,/^uploads\//);
    await reopen();
    const gratitude=f.locator('.cover[data-open="j:Gratitude"]');
    assert.equal(await gratitude.locator('.t').textContent(),'Joy & peace');
    assert.equal(await gratitude.locator('.pj-sub').textContent(),'One day at a time');
    assert.equal(await f.locator('.cover[data-open="j:Family"] .t').textContent(),'Nightly Notes');
    const photo=f.locator('.cover[data-open="j:Ideas & travel"] img');
    await photo.waitFor();
    assert.equal(await photo.evaluate(async e=>{await e.decode();return e.naturalHeight;}),600);
    const annual=f.locator('.cover[data-open="'+year+'"]');
    assert.equal(await annual.locator('.pj-art').count(),1);
    assert.equal(await annual.evaluate(el=>el.style.background),await f.evaluate(()=>{const d=document.createElement('div');d.style.background=PABookshelf.grad(1);return d.style.background;}));
    await shot('journal-shelf');
    await select('j:ideas & travel');
    await f.locator('.pj-custom [data-clear]').tap();
    await f.locator('.pj-custom [data-cancel]').tap();
    await f.locator(".pj-custom").waitFor({state:"detached"});
    assert.ok(await photo.isVisible());
    assert.deepEqual(designs(),saved);
    assert.equal(JSON.parse(fs.readFileSync(path.join(notesDir(),'journal.json'))).entries.length,0);
    await page.setViewportSize({width:390,height:844});
    assert.ok(await f.locator('.pj-library').evaluate(el=>el.scrollWidth<=el.clientWidth));
    await shot('journal-shelf-phone');
    await select(year);
    await f.locator('.pj-custom [data-art="sprig"]').tap();
    await f.evaluate(()=>{
      const write=DATA.write;
      DATA.write=(path,...args)=>{
        if(path!=='covers.json') return write(path,...args);
        DATA.write=write;
        return Promise.resolve({ok:false,error:'Cover write failed'});
      };
    });
    await f.locator('.pj-custom [data-save]').tap();
    await f.getByText('Cover write failed').waitFor();
    assert.deepEqual(designs(),saved);
    await f.locator('.pj-custom [data-cancel]').tap();
    await f.locator(".pj-custom").waitFor({state:"detached"});
    await f.locator('.pj-library header [data-close]').tap();
    await f.evaluate(()=>{const read=DATA.read;DATA.read=p=>p==='covers.json'?Promise.resolve({ok:false,error:'Cannot read covers'}):read(p);});
    await showTopBar(f);
    await f.locator('.pj-books').tap();
    await f.getByText('Cannot read covers').waitFor();
    assert.equal(await f.locator('[data-edit-cover]').count(),0);
    assert.deepEqual(designs(),saved);
    await f.locator('.cover[data-open="j:Gratitude"]').tap();
    await f.locator('.pj-library[open]').waitFor({state:'hidden'});
    assert.deepEqual(errors,[]);
  }finally{await ctx.close();}
});
