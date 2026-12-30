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
const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>button{width:100%;margin-bottom:16px}</style></head>
<body><h1 id="heading">Practice log</h1><button id="begin" disabled>Add session</button><p id="count"></p>
<script>
const b=document.querySelector('#begin'), output=document.querySelector('#count'), f=PAStore.file('sessions.json');
let total=0;
function render(){output.textContent=String(total)}
f.load().then(r=>{ if(r.state==='failed')return; if(r.state==='ok')total=r.value.total;render();b.disabled=false; });
b.onclick=async()=>{ total+=1; if(!await f.save({total}))render(); };
</script></body></html>`;
const reply = (json, page = '') => '```json\n' + JSON.stringify(json) + '\n```' + (page ? '\n```html\n' + page + '\n```' : '');
const steps=[{click:'#begin'},{expect:'1',target:'#count'},{reload:true},{expect:'1',target:'#count'}];
const plan=heading=>reply({checks:[{name:'Check title, count one session and reopen',steps:[{expect:heading,target:'#heading'},...steps]}]});
const patch = (find, replace) => reply({changes:[{find,replace}]});

test('member drafts, revises, installs, runs, edits and restores a private app on a phone', {skip, timeout:90000}, async t => {
  const replies = [
    reply({question:'What should each tap record?'}),
    plan('Practice log'), reply({slug:'practice', title:'Practice', icon:'⏱', desc:'Practice log'}, html),
    plan('Study log'), patch('Practice log', 'Study log'),
    plan('Quiz log'), reply({changes:[{find:'Study log',replace:'Quiz log'},{find:'total+=1',replace:'total+=10'}],
      checks:[{name:'Writer cannot weaken the plan',steps:[{click:'#begin'},{expect:'10'}]}]}),
    patch('total+=10','total+=1'),
    plan('My log'), patch('Practice log', 'My log'),
    plan('My log'), patch('total+=1','total+=7'),
    patch('absent text','bad repair'),
  ];
  const calls=[];
  const server = http.createServer(async (req,res) => {
    let body='';
    for await (const chunk of req) body+=chunk;
    calls.push(JSON.parse(JSON.parse(body).messages.at(-1).content));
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
  await send('Make a practice log');
  await page.getByText('What should each tap record?').waitFor();
  assert.equal(await page.inputValue('#studioRequest'), 'Make a practice log');
  await page.fill('#studioAnswer','Count one session and save it');
  const drafted = page.waitForResponse(async r => r.url().endsWith('/api/studio') && r.request().method() === 'POST' && !!(await r.json()).html);
  await page.click('#studioDraft');
  await preview.getByText('Practice log').waitFor();
  // The preview carries the parts an installed app page gets (nightly review 2026-12-30: it had only two of them).
  const served = (await (await drafted).json()).html;
  for (const part of ['<style id="pa-theme">', '<script id="pa-lang-script">', '<script id="pa-net-script">']) assert.ok(served.includes(part), part);
  assert.match(calls[1].request,/Make a practice log.*Count one session/s);
  assert.ok(await page.isDisabled('#studioInstall'));
  assert.ok(await preview.locator('#begin').isDisabled(),'no script runs in the static preview');
  assert.equal(await page.getAttribute('#studioStatic','sandbox'), '');
  assert.ok(!fs.existsSync(path.join(apps,'practice')));
  const response = page.waitForResponse(r => r.url().endsWith('/api/studio'));
  await send('Rename the heading to Study log');
  await preview.getByText('Study log').waitFor();
  const {draft} = await (await response).json();
  assert.ok(draft);
  const crossAccount = await fetch(url+'/api/studio',{method:'POST',
    headers:{authorization:'Bearer '+OWNER_TOKEN, 'content-type':'application/json'},
    body:JSON.stringify({action:'install',draft,passed:1})});
  assert.equal((await crossAccount.json()).ok, false);
  await page.click('#studioRun');
  await page.locator('#studioReport').filter({hasText:/1 passed/}).waitFor();
  assert.equal(fs.existsSync(path.join(root,'ws-kid','data','practice','sessions.json')),false);
  const slug = await install();
  assert.ok(slug);
  await page.click('#studioOpen');
  await app.getByText('Study log').waitFor();
  await app.getByText('0',{exact:true}).waitFor();
  const add=app.locator('#begin');
  const ask=app.locator('#pa-askai');
  assert.ok((await ask.boundingBox()).width < (await add.boundingBox()).width,'Ask AI does not inherit full-width button styles');
  await add.click();
  await app.getByText('1',{exact:true}).waitFor();
  await add.click();
  await app.getByText('2',{exact:true}).waitFor();
  await launch();
  await page.selectOption('#studioSource',slug);
  await send('Change to Quiz log');
  await preview.getByText('Quiz log').waitFor();
  await page.click('#studioRun');
  await page.locator('#studioReport').filter({hasText:/1 failed/}).waitFor();
  assert.ok(await page.isDisabled('#studioInstall'));
  assert.match(await page.innerText('#studioReport'),/10/);
  const planBefore=await page.innerText('#studioChecks ol');
  await page.click('#studioRepair');
  await page.locator('#studioReport').filter({hasText:/1 passed/}).waitFor();
  assert.equal(await page.innerText('#studioChecks ol'),planBefore);
  assert.equal(calls.at(-1).failures[0].actual,'10');
  assert.equal(await install(),slug);
  await page.click('#studioOpen');
  await app.getByText('Quiz log').waitFor();
  await app.getByText('2',{exact:true}).waitFor();
  await launch();
  await page.selectOption('#studioSource',slug);
  await page.click('#studioUndo');
  await page.waitForSelector('#studioUndo',{state:'hidden'});
  await page.click('#studioOpen');
  await app.getByText('Study log').waitFor();
  await app.getByText('2',{exact:true}).waitFor();
  await launch();
  await page.selectOption('#studioSource','tasks');
  assert.equal(await page.isChecked('#studioFork'),true);
  assert.equal(await page.isDisabled('#studioFork'),true);
  await send('Make a copy for me called My log');
  await preview.getByText('My log').waitFor();
  await page.click('#studioRun');
  const copy = await install();
  assert.notEqual(copy,'tasks');
  assert.equal(fs.readFileSync(path.join(apps,'tasks','index.html'),'utf8'), html);
  assert.ok(!fs.existsSync(path.join(root,'workspace','apps',slug)));
  assert.ok(!fs.existsSync(path.join(root,'workspace','apps',copy)));
  await page.click('#studioOpen');
  await app.getByText('My log').waitFor();
  await app.getByText('0',{exact:true}).waitFor();
  await launch();
  await page.selectOption('#studioSource',copy);
  await send('Keep counting by one and adjust the style');
  await page.click('#studioRun');
  await page.click('#studioRepair');
  await page.locator('#studioOutcome').filter({hasText:/Repair incomplete|修复未完成/}).waitFor();
  assert.ok(await page.isHidden('#studioRepair'));
  assert.ok(await page.isDisabled('#studioInstall'));
  assert.equal(replies.length,0);
});

test('sample checks distinguish correct totals from stale, hidden or numerically different results', {skip, timeout:30000},async t=>{
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.setContent('<main></main>');
  await page.addScriptTag({type:'module',content:fs.readFileSync(new URL('../web/studio-checks.js',import.meta.url),'utf8')+'\nwindow.mountChecks=mountChecks;'});
  await page.waitForFunction(()=>!!window.mountChecks);
  await page.evaluate(()=>{
    const html='<input id="amount" type="number"><button id="add">Add tax</button><progress id="chart" max="100" value="0"></progress><output id="price">Total 0</output><p>Rate 20%</p><span hidden>Secret</span>'+
      '<script>document.querySelector("button").onclick=()=>{document.querySelector("progress").value=Number(document.querySelector("input").value);document.querySelector("output").textContent="Total "+Number(document.querySelector("input").value)*1.2};</script>';
    const checks=['Total 120','Total 12','Rate 20%','Secret'].map(expect=>({name:expect,steps:[
      {fill:'#amount',value:'100'},{click:'#add'},{expect}]}));
    checks.push({name:'Zero recomputed',steps:[{fill:'#amount',value:'0'},{click:'#add'},{expect:'Total 0',target:'#price'}]});
    checks.push({name:'Chart',steps:[{fill:'#amount',value:'23'},{click:'#add'},{expect:'23',target:'#chart'}]});
    window.mountChecks(document.querySelector('main'),{html,checks});
  });
  await page.click('#studioRun');
  await page.locator('#studioReport strong').waitFor();
  assert.match(await page.innerText('#studioReport'),/3 passed · 3 failed/);
  assert.match(await page.innerText('#studioReport'),/Total 120 — Passed/);
  assert.equal(await page.locator('iframe').count(),0);
});
