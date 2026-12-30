// [webkit-ci] Phone shell and real account API, disposable synthetic records only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { setup, teardown, port, newContext, notesDir, skip } from './helpers-note-link.mjs';
import { shellAppFrame } from './helpers-web.mjs';

before(async()=>{
  if (skip) return;
  await setup({from:'workspace/apps/notes'});
  fs.cpSync(path.join(ROOT,'workspace/apps/tasks'),path.resolve(notesDir(),'../../apps/tasks'),{recursive:true});
});
after(teardown);

async function phone(t) {
  const ctx=await newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,locale:'en-US',serviceWorkers:'block'});
  t.after(()=>ctx.close());
  const p=await ctx.newPage();
  p.setDefaultTimeout(8000);
  await p.goto('http://127.0.0.1:'+port+'/');
  await p.waitForSelector('#dot.ok');
  assert.equal(await p.evaluate(()=>performance.getEntriesByType('resource').some(r=>r.name.includes('personal-'))),false);
  return p;
}
async function open(p,history=false) {
  await p.click('#hmore');
  await p.click('#elfMemory');
  if (history) {
    await p.click('#emManage summary');
    await p.check('#emHistory');
    await p.waitForSelector('#emPause');
  }
  await p.click('#elfPersonalOpen');
  await p.waitForSelector('#prAdd:enabled');
  assert.ok(await p.locator('#elfPersonal').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
}
async function save(p,fields) {
  for (const [name,v] of Object.entries(fields)) await p.fill('#elfPersonal [name="'+name+'"]',String(v));
  await p.click('#prReview');
  await p.click('#prSave');
  await p.waitForSelector('#prAdd:enabled');
}
async function add(p,type,fields) {
  await p.click('#prAdd');
  await p.selectOption('#prType',type);
  await save(p,fields);
}
test('weekly entries, corrections, day details and a single approved task persist', {skip,timeout:90000},async t=>{
  const p=await phone(t);
  await open(p);
  assert.equal(await p.innerText('#prTotal'),'—');
  await p.click('#prVisit');
  assert.match(await p.innerText('#prSummary'),/Add a lab result or question/);
  assert.equal(await p.locator('#prChoose').count(),0);
  await p.click('#prBack');
  await p.click('#prGoal');
  await save(p,{minutes:150});
  for (const minutes of [20,30,15]) await add(p,'walk',{minutes});
  assert.equal(await p.innerText('#prTotal'),'65 min');
  assert.ok(await p.locator('#prDays').evaluate(grid=>grid.scrollWidth<=grid.clientWidth+1));
  await p.locator('#prDays button').filter({hasText:'65'}).click();
  assert.equal(await p.locator('#prWalks button').count(),3);
  await p.locator('#elfPersonal').getByRole('button',{name:'Back'}).click();
  await p.click('#prTotal');
  assert.equal(await p.locator('#prWalks button').count(),3);
  await p.locator('#prWalks button').filter({hasText:'30 min'}).click();
  await save(p,{minutes:25});
  assert.equal(await p.innerText('#prTotal'),'60 min');
  await p.locator('#prEntries button').filter({hasText:'15 min'}).click();
  p.once('dialog',d=>d.accept());
  await p.click('#elfPersonal .remove');
  await p.waitForSelector('#prAdd:enabled');
  assert.equal(await p.innerText('#prTotal'),'45 min');
  const next=new Date(await p.locator('#prDays button').first().getAttribute('title'));
  next.setUTCDate(next.getUTCDate()+7);
  await add(p,'walk',{date:next.toISOString().slice(0,10),minutes:90});
  assert.equal(await p.innerText('#prTotal'),'45 min','next week does not enter this week');
  await p.click('#prReviewWeek summary');
  assert.match(await p.innerText('#prWeekText'),/Remaining 105 min/);
  const task=await p.innerText('#prRecap');
  const file=path.resolve(notesDir(),'../tasks/tasks.md');
  assert.ok(!fs.existsSync(file));
  await p.click('#prTask');
  await p.waitForSelector('#prTask:disabled');
  await p.waitForSelector('#prAdd:enabled');
  await p.click('#prAskWeek');
  assert.match(await p.inputValue('#emActivity'),/Remaining 105 min/);
  await p.reload();
  await p.waitForSelector('#dot.ok');
  await open(p);
  assert.equal(await p.innerText('#prTotal'),'45 min');
  await p.click('#prReviewWeek summary');
  assert.ok(await p.isDisabled('#prTask'));
  assert.equal(fs.readFileSync(file,'utf8'),'- [ ] '+task+'\n');
  await p.click('#prClose');
  await p.evaluate(()=>openApp(UID,'tasks','Tasks'));
  const frame=await shellAppFrame(p);
  await frame.getByText(task,{exact:true}).waitFor();
});

test('review lab rows, correct a result, share one line only, revoke and open Ask Elf with reviewed text', {skip,timeout:90000},async t=>{
  const p=await phone(t);
  await open(p);
  const table='2026-11-04,Marker A,42,U/L,20-50\n2026-12-05,Marker A,39,U/L,20-50';
  await p.click('#prAdd');
  await p.selectOption('#prType','table');
  await p.fill('#prSource','Synthetic lab');
  await p.fill('textarea[name=table]',table);
  await p.click('#prReview');
  assert.match(await p.innerText('#elfPersonal p'),/2026-11-04.*42 U\/L/);
  await p.click('#prSave');
  await p.waitForSelector('#prAdd:enabled');
  await add(p,'table',{source:'Synthetic lab',table});
  assert.match(await p.innerText('#prStatus'),/duplicates.*2/);
  await add(p,'note',{text:'Private note · <img src=x onerror=alert(1)>'});
  await add(p,'question',{text:'When should I repeat the test?'});
  await p.click('#prVisit');
  await p.waitForSelector('#prChoose');
  const visit=await p.innerText('#prSummary');
  assert.match(visit,/Change: -3 U\/L/);
  assert.match(visit,/2026-12-05.*39 U\/L/);
  assert.match(visit,/When should I repeat the test/);
  assert.doesNotMatch(visit,/Private note|Synthetic lab/);
  await p.click('#prChoose');
  await p.locator('#elfPersonal').getByRole('button',{name:'Cancel'}).click();
  assert.equal(await p.locator('#prToken').count(),0);
  await p.click('#prChoose');
  await p.fill('#prAssistant','Test client');
  assert.ok(await p.isDisabled('#prConnect'));
  const selection=p.locator('#prLines label').filter({hasText:'2026-12-05'});
  await selection.locator('input').check();
  const selected=await selection.innerText();
  await p.click('#prConnect');
  await p.waitForSelector('#prToken');
  const key=await p.inputValue('#prToken');
  const search=()=>fetch('http://127.0.0.1:'+port+'/mcp',{
    method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+key,accept:'application/json, text/event-stream'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'search_summaries',arguments:{}}}),
  });
  const found=await (await search()).json();
  assert.equal(JSON.parse(found.result.content[0].text)[0].excerpt,selected);
  await p.reload();
  await p.waitForSelector('#dot.ok');
  await open(p);
  await p.click('#prVisit');
  await p.waitForSelector('#prDisconnect');
  assert.equal(await p.innerText('#prSummary'),visit);
  assert.equal(await p.locator('#prToken').count(),0);
  await p.click('#prDisconnect');
  await p.waitForSelector('#prChoose');
  assert.equal((await search()).status,401);
  const ref=/\[(\d+)\] 2026-12-05/.exec(visit)[1];
  await p.locator('#elfPersonal button').filter({hasText:'['+ref+'] Source'}).click();
  await save(p,{value:'43'});
  await p.click('#prVisit');
  await p.waitForSelector('#prChoose');
  const revised=await p.innerText('#prSummary');
  assert.match(revised,/Change: \+1 U\/L/);
  await p.click('#prClose');
  await open(p,true);
  await p.click('#prVisit');
  const calls=[];
  await p.route('**/api/elf-memory/ask',r=>{
    calls.push(r.request().postDataJSON());
    return r.fulfill({json:{ok:true,text:'The sample changed by 1 U/L.'}});
  });
  await p.click('#prAsk');
  await p.waitForSelector('#emActivity:visible');
  await p.waitForSelector('#emAsk:enabled');
  assert.equal(await p.inputValue('#emActivity'),revised);
  for (const sel of ['#emManage','#emBuild','#emTools']) assert.ok(await p.isHidden(sel));
  assert.equal(calls.length,0);
  await p.click('#emAsk');
  await p.waitForSelector('#emFollow');
  assert.equal(await p.innerText('#emAnswer'),'The sample changed by 1 U/L.');
  assert.equal(calls.length,1);
  const {memory}=calls[0];
  assert.equal(memory.activity,revised);
  assert.deepEqual(memory.ids||[],[]);
  assert.equal(memory.remember,undefined);
  assert.equal(memory.automatic,undefined);
  assert.equal(memory.sourceApp,'@records');
  assert.doesNotMatch(JSON.stringify(calls),/Private note|Synthetic lab/);
  await p.click('#emClose');
  await open(p);
  await p.click('#prReviewWeek summary');
  await p.click('#prBuild');
  await p.waitForSelector('#studioDraft:enabled');
  const request=await p.inputValue('#studioRequest');
  assert.match(request,/walking tracker/);
  assert.doesNotMatch(request,/Marker A|Private note|Synthetic lab|repeat the test/);
});

test('walking starter passes checks, installs and keeps independent weekly totals after reopening', {skip,timeout:90000},async t=>{
  const p=await phone(t);
  await open(p);
  await p.click('#prReviewWeek summary');
  await p.click('#prBuild');
  await p.click('#studioDraft');
  await p.click('#studioRun');
  await p.waitForSelector('#studioReport strong',{timeout:30000});
  assert.match(await p.innerText('#studioReport'),/5 passed · 0 failed/);
  await p.click('#studioInstall');
  await p.click('#studioOpen');
  const app=p.frameLocator('#fr');
  const total=n=>app.locator('#total').getByText(String(n),{exact:true}).waitFor();
  const add=async(minutes,expected)=>{
    await app.locator('#minutes').fill(String(minutes));
    await app.locator('#add').click();
    await total(expected);
  };
  await total(0);
  await app.locator('#date').fill('2026-03-01');
  await add(20,20);
  await add(30,50);
  await add(15,65);
  assert.equal(await app.locator('#remaining').innerText(),'85');
  await app.locator('.edit').nth(1).click();
  await app.locator('#minutes').fill('25');
  await app.locator('#save').click();
  await total(60);
  await app.locator('.delete').last().click();
  await total(45);
  await app.locator('#date').fill('2026-03-02');
  await add(172,172);
  assert.equal(await app.locator('#remaining').innerText(),'0');
  await p.reload();
  await p.waitForSelector('#dot.ok');
  await p.click('#hmore');
  await p.click('#elfMemory');
  await p.click('#elfStudio');
  await p.selectOption('#studioSource','walking-tracker');
  await p.click('#studioOpen');
  await total(172);
  await app.locator('#date').fill('2026-03-01');
  await total(45);
  assert.equal(await app.locator('article').count(),2);
});
