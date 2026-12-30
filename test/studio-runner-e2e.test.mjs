// [webkit-ci] Run shipped PAStore + PA.req inside the real opaque preview frame.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { skip, chromium } from './helpers-note-link.mjs';

const read=name=>fs.readFileSync(new URL('../web/'+name,import.meta.url),'utf8');
const html=read('store.inline.html')+read('broker.inline.html')+`
  <input id="hours" type="number"><button id="add" disabled>Add study time</button>
  <button id="clear">Reset</button><button id="nothing">No effect</button>
  <output id="total">0</output><span id="other">0</span><div style="opacity:0"><span>Invisible</span></div>
  <script>
  const store=PAStore.file('study.json');
  const total=document.querySelector('#total');
  async function change(n) {
    total.textContent=n;
    if (await store.save({hours:n})) throw Error();
  }
  store.load().then(async first=>{
    if (first.state==='ok') total.textContent=first.value.hours;
    document.querySelector('#add').disabled=false;
    document.querySelector('#add').onclick=()=>change(+total.textContent + +document.querySelector('#hours').value);
    document.querySelector('#clear').onclick=()=>change(0);
    const invalid=await PA.req('save-data',{path:'study notes.md',data:'no'});
    if (invalid.ok) throw Error();
    const result=await PA.req('ask',{message:'Disabled'});
    if (result.ok) throw Error();
    document.querySelector('#other').textContent='2';
  });
  </script>`;

test('Study counter saves and reopens using only sample files and checks the requested output', {skip,timeout:30000}, async t=>{
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  const requests=[];
  page.on('request',r=>requests.push(r.url()));
  await page.setContent('<main></main>');
  await page.addScriptTag({type:'module',content:read('studio-checks.js')+'\nwindow.mountChecks=mountChecks;'});
  await page.waitForFunction(()=>!!window.mountChecks);
  const fill={fill:'#hours',value:'2'}, add={click:'#add'}, reopen={reload:true};
  const shows=expect=>({target:'#total',expect});
  const checks=[
    {name:'Study sessions',steps:[fill,add,shows('2'),reopen,shows('2'),fill,add,shows('4'),{click:'#clear'},shows('0')]},
    {name:'Fresh data',steps:[fill,add,shows('2')]},
    {name:'Failure on reopen',steps:[fill,add,reopen,shows('20')]},
    {name:'Stale output',steps:[fill,add,shows('2'),{expect:'2',target:'#other'}]},
    {name:'Hidden text',steps:[fill,add,{expect:'Invisible'}]},
    {name:'No storage',steps:[{click:'#nothing'},reopen,shows('0')]},
    {name:'Wrong target',steps:[{click:'#nothing'},shows('2')]},
  ];
  await page.evaluate(opts=>{
    window.mountChecks(document.querySelector('main'),opts,{
      onStart(){window.started=true;},
      onFinish(failures){window.failed=failures;},
    });
  },{html,checks});
  await page.click('#studioRun');
  await page.waitForFunction(()=>window.failed);
  const report=await page.innerText('#studioReport');
  assert.match(report,/2 passed · 5 failed/);
  assert.match(report,/Study sessions — Passed/);
  assert.match(report,/Fresh data — Passed/);
  assert.equal(await page.evaluate(()=>window.started),true);
  assert.deepEqual(await page.evaluate(()=>window.failed),[
    {check:2,step:3,actual:'2'},
    {check:3,step:3,actual:'Already displayed before this action: 2'},
    {check:4,step:2,actual:'Add study time Reset No effect 2 2'},
    {check:5,step:1,actual:'No sample data saved'},
    {check:6,step:1,actual:'0'},
  ]);
  assert.deepEqual(requests,[]);
  assert.equal(await page.locator('iframe').count(),0);
});
