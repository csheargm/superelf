// [webkit-ci] Real shell, throwaway accounts, deterministic model only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { skip, chromium } from './helpers-note-link.mjs';
import { freePort, mkWebRoot, startWeb, stopWeb, waitReady, OWNER_TOKEN } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';

const token = 'kid-token-abcdefghijkl';
const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body><h1>Practice timer</h1><button id="begin">Begin</button>
<script>const b = document.getElementById('begin');b.textContent='Ready';b.onclick=()=>b.textContent='Running';</script></body></html>`;
const reply = (json, page = '') => '```json\n' + JSON.stringify(json) + '\n```' + (page ? '\n```html\n' + page + '\n```' : '');
const patch = (find, replace, expect = 'Running') => reply({changes:[{find, replace}],
  checks:[{name:'Start timer',steps:[{click:'#begin'},{expect}]}]});

test('member drafts, revises, installs, runs, edits and restores a private app on a phone', {skip, timeout:90000}, async t => {
  const replies = [
    reply({question:'What should the timer be called?'}),
    reply({slug:'practice', title:'Practice', icon:'⏱', desc:'Study timer'}, html),
    patch('Practice timer', 'Study timer'),
    patch('Study timer', 'Quiz timer', 'Not running'),
    patch('Quiz timer','Exam timer'),
    patch('Practice timer', 'My timer'),
  ];
  const server = http.createServer((req,res) => {
    req.resume();
    res.writeHead(200, {'content-type':'application/x-ndjson'});
    res.end(JSON.stringify({message:{role:'assistant', content:replies.shift()}, done:true}) + '\n');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.close(); });
  const port = await freePort(), url = 'http://127.0.0.1:' + port;
  const root = mkWebRoot({port, extraConfig:{
    ollama_url:'http://127.0.0.1:' + server.address().port,
    chat_models:[{id:'studio',label:'Studio',provider:'ollama',model:'studio'}],
    users:[
      {id:'owner',name:'Owner',role:'owner',token:OWNER_TOKEN,workspace:'workspace'},
      {id:'kid',name:'Kid',role:'member',token,workspace:'ws-kid'},
    ],
  }});
  const apps = path.join(root,'ws-kid','apps');
  fs.mkdirSync(path.join(apps,'tasks'), {recursive:true});
  fs.writeFileSync(path.join(apps,'tasks','index.html'), html);
  const web = startWeb(root);
  t.after(async () => { await stopWeb(web); rmTemp(root); });
  await waitReady(port);
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); });
  const ctx = await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const page = await ctx.newPage();
  await page.addInitScript(value => { if (window === top) localStorage.setItem('pa_session',value); }, token);
  page.setDefaultTimeout(8000);
  const requests = [];
  page.on('request', r => requests.push(new URL(r.url()).pathname));
  if (process.env.DBG) {
    page.on('pageerror', e => console.log(e.message));
    page.on('response', async r => { if (r.url().endsWith('/api/studio')) console.log((await r.text()).slice(0,150)); });
  }
  async function launch() {
    await page.goto(url);
    await page.waitForFunction(() => typeof UID === 'string' && UID === 'kid' && document.querySelector('#dot.ok'));
    await page.click('#hmore'); await page.click('#elfMemory');
    await page.click('#elfStudio');
    await page.waitForSelector('#studioSource:enabled');
  }
  const send = async text => {
    await page.fill('#studioRequest', text);
    await page.click('#studioDraft');
  };
  const preview = page.frameLocator('#studioStatic');
  const app = page.frameLocator('#fr');
  const install = async () => {
    await page.click('#studioInstall');
    await page.waitForSelector('#studioOpen:enabled');
    return page.inputValue('#studioSource');
  };
  await page.goto(url);
  await page.waitForSelector('#dot.ok');
  assert.ok(!requests.some(p => ['/studio.js','/api/studio'].includes(p)));
  const request = 'Create a practice timer app';
  await page.fill('#box', request);
  await page.press('#box', 'Enter');
  await page.waitForSelector('#elfStudioPanel[open]');
  assert.equal(await page.inputValue('#studioRequest'), request);
  assert.equal(await page.inputValue('#studioSource'), '');
  assert.ok(!requests.includes('/api/chat'));
  await page.click('#studioClose');
  await page.waitForSelector('#elfStudioPanel', {state:'detached'});
  await launch();
  await page.selectOption('#studioModel','studio');
  await send('Make a timer');
  await page.getByText('What should the timer be called?').waitFor();
  assert.equal(await page.inputValue('#studioRequest'), 'Make a timer');
  await send('Make a Practice timer');
  await preview.getByText('Practice timer').waitFor();
  assert.match(await page.innerText('#studioChecks'), /No automated checks|没有自动检查/);
  assert.equal(await preview.locator('#begin').textContent(), 'Begin', 'no script runs in draft');
  assert.equal(await page.getAttribute('#studioStatic','sandbox'), '');
  assert.ok(!fs.existsSync(path.join(apps,'practice')));
  const response = page.waitForResponse(r => r.url().endsWith('/api/studio'));
  await send('Rename the heading to Study timer');
  await preview.getByText('Study timer').waitFor();
  const {draft} = await (await response).json();
  assert.ok(draft);
  const crossAccount = await fetch(url+'/api/studio',{method:'POST',
    headers:{authorization:'Bearer '+OWNER_TOKEN, 'content-type':'application/json'},
    body:JSON.stringify({action:'install',draft})});
  assert.equal((await crossAccount.json()).ok, false);
  await page.click('#studioRun');
  await page.locator('#studioReport').filter({hasText:/1 passed/}).waitFor();
  const slug = await install();
  assert.ok(slug);
  await page.click('#studioOpen');
  await app.getByText('Study timer').waitFor();
  await app.getByText('Ready',{exact:true}).click();
  await app.getByText('Running',{exact:true}).waitFor();
  await launch();
  await page.selectOption('#studioSource',slug);
  await send('Change to Quiz timer');
  await preview.getByText('Quiz timer').waitFor();
  await page.click('#studioRun');
  await page.locator('#studioReport').filter({hasText:/1 failed/}).waitFor();
  let warning;
  page.once('dialog', async dialog => {
    warning = dialog.message();
    await dialog.dismiss();
  });
  await page.click('#studioInstall');
  assert.match(warning, /Sample checks failed|示例检查未通过/);
  assert.ok(await page.isVisible('#studioPreview'));
  await send('Change to Exam timer and expect Running');
  await preview.getByText('Exam timer').waitFor();
  assert.equal(await page.getAttribute('#studioChecks','data-failed'), null);
  await page.click('#studioRun');
  await page.locator('#studioReport').filter({hasText:/1 passed/}).waitFor();
  assert.equal(await install(),slug);
  await page.click('#studioOpen');
  await app.getByText('Exam timer').waitFor();
  await launch();
  await page.selectOption('#studioSource',slug);
  await page.click('#studioUndo');
  await page.waitForSelector('#studioUndo',{state:'hidden'});
  await page.click('#studioOpen');
  await app.getByText('Study timer').waitFor();
  await launch();
  await page.selectOption('#studioSource','tasks');
  assert.equal(await page.isChecked('#studioFork'),true);
  assert.equal(await page.isDisabled('#studioFork'),true);
  await send('Make a copy for me called My timer');
  await preview.getByText('My timer').waitFor();
  const copy = await install();
  assert.notEqual(copy,'tasks');
  assert.equal(fs.readFileSync(path.join(apps,'tasks','index.html'),'utf8'), html);
  assert.ok(!fs.existsSync(path.join(root,'workspace','apps',slug)));
  assert.ok(!fs.existsSync(path.join(root,'workspace','apps',copy)));
  await page.click('#studioOpen');
  await app.getByText('My timer').waitFor();
});

test('sample checks distinguish correct totals from stale, hidden or numerically different results', {skip, timeout:30000},async t=>{
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.setContent('<main></main>');
  await page.addScriptTag({type:'module',content:fs.readFileSync(new URL('../web/studio-checks.js',import.meta.url),'utf8')+'\nwindow.mountChecks=mountChecks;'});
  await page.waitForFunction(()=>!!window.mountChecks);
  await page.evaluate(()=>{
    const html='<input id="amount" type="number"><button id="add">Add tax</button><output></output><p>Rate 20%</p><span hidden>Secret</span>'+
      '<script>document.querySelector("button").onclick=()=>document.querySelector("output").textContent="Total "+Number(document.querySelector("input").value)*1.2;</script>';
    const checks=['Total 120','Total 12','Rate 20%','Secret'].map(expect=>({name:expect,steps:[
      {fill:'#amount',value:'100'},{click:'#add'},{expect}]}));
    window.mountChecks(document.querySelector('main'),{html,checks});
  });
  await page.click('#studioRun');
  await page.locator('#studioReport strong').waitFor();
  assert.match(await page.innerText('#studioReport'),/1 passed · 3 failed/);
  assert.match(await page.innerText('#studioReport'),/Total 120 — Passed/);
  assert.equal(await page.locator('iframe').count(),0);
});
