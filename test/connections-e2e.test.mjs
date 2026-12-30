// [webkit-ci] Real shell → Journal typing → server save/index → reopen Tasks. No model/network fixtures.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { ROOT } from './helpers-app.mjs';
import { setup, teardown, port, newContext, notesDir, openJournal, textMode, skip } from './helpers-note-link.mjs';
import { OWNER_TOKEN, waitFor, shellAppFrame } from './helpers-web.mjs';

let model;
before(async()=>{
  if (skip) return;
  model = http.createServer((req,res)=>{
    req.resume();
    res.writeHead(200,{'content-type':'application/x-ndjson'});
    const content = JSON.stringify({source:'notes',tag:'next'});
    res.end(JSON.stringify({message:{role:'assistant',content},done:true})+'\n');
  });
  await new Promise(resolve=>model.listen(0,'127.0.0.1',resolve));
  await setup({from:'workspace/apps/notes',extraConfig:{
    ollama_url:'http://127.0.0.1:'+model.address().port,
    chat_models:[{id:'test',label:'Test model',provider:'ollama',model:'local'}],
    users:[
    {id:'owner',name:'Owner',role:'owner',token:OWNER_TOKEN,workspace:'workspace'},
    {id:'alice',name:'Alice',role:'member',token:'test-alice-token-0123456789abcdef',workspace:'workspace-alice',status:'active'},
  ]}});
  const ws = path.resolve(notesDir(),'../..');
  fs.cpSync(path.join(ROOT,'workspace/apps/tasks'),path.join(ws,'apps/tasks'),{recursive:true});
  const app = path.resolve(ws,'../workspace-alice/apps/notes');
  fs.mkdirSync(app,{recursive:true});
  fs.writeFileSync(path.join(app,'index.html'),'<!doctype html><title>Alice</title><p id="foreign">Other user</p>');
  fs.writeFileSync(path.join(app,'meta.json'),JSON.stringify({title:'Alice',shared:true}));
});
after(async()=>{model?.close();await teardown();});

test('opt-in from the shell, add a marked Journal task, verify in Tasks, undo and disable', {skip,timeout:90000},async t=>{
  const ctx = await newContext();
  t.after(()=>ctx.close());
  const page = await ctx.newPage();
  page.setDefaultTimeout(9000);
  async function connect() {
    await page.goto('http://127.0.0.1:'+port+'/');
    await page.waitForSelector('#dot.ok');
    assert.equal(await page.evaluate(()=>performance.getEntriesByType('resource').some(r=>r.name.endsWith('/connections.js'))),false);
    await page.click('#hmore');
    await page.click('#elfMemory');
    await page.click('#elfConnect');
    await page.waitForSelector('#elfConnections fieldset:enabled');
  }
  const dlg = page.locator('#elfConnections');
  await connect();
  assert.match(await dlg.locator('#linkExample').innerText(),/#task\[Buy milk\]/);
  await dlg.locator('#linkRequest').fill('Send #next tasks from Journal to Tasks');
  await dlg.locator('#linkPlan').click();
  await page.waitForFunction(()=>document.querySelector('#linkTag')?.value==='next');
  assert.match(await dlg.locator('#linkExample').innerText(),/#next\[Buy milk\]/);
  assert.equal(fs.existsSync(path.resolve(notesDir(),'../../elf-connections.json')),false);
  await dlg.locator('#linkEnable').click();
  await dlg.locator('[data-op=disable]').waitFor();
  await dlg.locator('#linkClose').click();
  const journal = await openJournal(page);
  await textMode(journal);
  await journal.locator('.pan-textlayer.pan-txted').click();
  await page.keyboard.insertText('Private words #next[Buy milk]');
  const file = path.join(notesDir('tasks'),'tasks.md');
  await waitFor(()=>fs.existsSync(file),'task appended from Journal',{timeoutMs:15000});
  assert.equal(fs.readFileSync(file,'utf8'),'- [ ] Buy milk\n');
  await page.reload();
  await page.waitForSelector('#dot.ok');
  await page.evaluate(()=>openApp(UID,'tasks','Tasks'));
  const tasks = await shellAppFrame(page);
  await tasks.getByText('Buy milk',{exact:true}).waitFor();
  await connect();
  await dlg.locator('[data-op=undo]').click();
  await dlg.locator('[data-op=undo]').waitFor({state:'detached'});
  assert.equal(fs.readFileSync(file,'utf8'),'');
  await dlg.locator('[data-op=disable]').click();
  await dlg.locator('[data-op=enable]').waitFor();
  await dlg.locator('#linkClose').click();

  // A family-shared app cannot write to the owner's Journal by reusing its slug.
  await page.evaluate(()=>openApp('alice','notes','Alice'));
  const foreign = await shellAppFrame(page);
  await foreign.locator('#foreign').waitFor();
  const result = await foreign.evaluate(()=>new Promise(resolve=>{
    addEventListener('message',e=>{if(e.data?.pa==='res' && e.data.id==='try') resolve(e.data);});
    parent.postMessage({pa:'req',id:'try',kind:'save-data',path:'entry-fake.json',data:{text:'#task[bad]'}},'*');
  }));
  assert.equal(result.ok,false);
  assert.equal(fs.existsSync(path.join(notesDir(),'entry-fake.json')),false);
});
