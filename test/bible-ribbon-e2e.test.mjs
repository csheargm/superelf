// [webkit-ci] Real Bible drawer, account storage, and two independent screen layouts.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {OWNER_TOKEN} from './helpers-web.mjs';
import {N, OTHER_TOKEN, useRig, ctxOf, until, skip} from './helpers-bible-open.mjs';

useRig();
async function reader(ctx,uid,width,height){
  const p=await ctx.newPage();
  await p.setViewportSize({width,height});
  await p.goto(N.url);
  await p.evaluate(t=>localStorage.setItem('pa_session',t),uid==='owner'?OWNER_TOKEN:OTHER_TOKEN);
  await p.reload();
  await p.waitForFunction(()=>document.querySelector('#dot.ok'));
  await p.evaluate(id=>openApp(id,'bible','bible'),uid);
  const {f}=await until(p,s=>s.verses&&s.loading===false,30000,'reader ready');
  await f.evaluate(()=>{ PATips.dismiss(); PAAppBar.hold(true); });
  return f;
}
async function drawer(f){
  await f.locator('#log-btn').tap();
  await f.locator('.pac-drawerhost.on [data-t="bookmarks"]').tap();
  return f.locator('.pac-drawerhost.on .pac-lrow[data-id^="ribbon-"]');
}
const pressed=(f,on)=>f.waitForSelector('#bm-ribbon[aria-pressed="'+on+'"]:enabled',{timeout:6000});
test('[webkit-ci] Bible bookmarks follow a later page to another device and stay private',{skip,timeout:100000},async()=>{
  N.reset(); N.proxy.rule=()=>0;
  const phone=await ctxOf(), tablet=await ctxOf(), member=await ctxOf();
  try{
    const a=await reader(phone,'owner',390,844);
    await a.locator('#bm-pages').tap();
    await pressed(a,false);
    await a.locator('#bm-pager button').last().tap();
    await a.waitForFunction(()=>!document.querySelector('.pbf-turn')&&document.querySelector('#bm-pager span').textContent.startsWith('2 /'));
    await a.locator('#bm-ribbon').tap();
    await pressed(a,true);
    const first=await drawer(a);
    await first.first().waitFor({timeout:6000});
    assert.ok(await a.locator('.pac-drawerhost.on [data-t="bookmarks"]').evaluate(el=>el.scrollWidth<=el.clientWidth));
    const key=await first.first().getAttribute('data-id');
    const verse=Number(key.split('-').at(-1));
    assert.ok(verse>1,key);
    const b=await reader(tablet,'owner',1180,820);
    await b.locator('#ch-label').selectOption('9');
    await b.waitForFunction(()=>VERSES_AT==='44.9'&&!ANN_LOADING);
    await b.locator('#bm-spread').tap();
    const saved=await drawer(b);
    await saved.first().waitFor({timeout:6000});
    assert.equal(await saved.first().getAttribute('data-id'),key);
    await saved.first().tap();
    await b.waitForFunction(()=>VERSES_AT==='44.8'&&!ANN_LOADING);
    await pressed(b,true);
    await b.waitForFunction(n=>{
      const v=document.querySelector('.verse[data-n="'+n+'"]').getBoundingClientRect();
      const r=document.querySelector('#verses').getBoundingClientRect();
      return v.bottom>r.top&&v.top<r.bottom;
    },verse,{timeout:5000});
    const other=await reader(member,'other',390,844);
    const privateRows=await drawer(other);
    await other.locator('.pac-drawerhost.on .pac-lempty').waitFor({timeout:6000});
    assert.equal(await privateRows.count(),0);
    await b.locator('#bm-ribbon').tap();
    await pressed(b,false);
    await a.locator('.pac-drawerhost.on .pac-dtitle').tap();
    await drawer(a);
    await a.locator('.pac-drawerhost.on .pac-lempty').waitFor({timeout:6000});
    await pressed(a,false);
  }finally{ await Promise.all([phone.close(),tablet.close(),member.close()]); }
});

test('[webkit-ci] Continuous Bible reader toggles its ribbon and never replaces unreadable bookmarks',{skip,timeout:60000},async()=>{
  const ctx=await ctxOf();
  try{
    const f=await reader(ctx,'other',390,844);
    await pressed(f,false);
    const button=f.locator('#bm-ribbon');
    await button.tap();
    await pressed(f,true);
    await f.evaluate(()=>{
      const read=DATA.read;
      window.restoreRead=()=>{DATA.read=read;};
      DATA.read=(path,...args)=>path==='verse-bookmarks.json'?Promise.resolve({status:DATA.ST.failed}):read(path,...args);
    });
    await button.tap();
    await f.waitForFunction(()=>paNoticeHas('verse-bookmarks.json'));
    await pressed(f,true);
    await f.evaluate(()=>window.restoreRead());
    await button.tap();
    await pressed(f,false);
    assert.equal(await f.evaluate(()=>paNoticeHas('verse-bookmarks.json')),false);
  }finally{await ctx.close();}
});
