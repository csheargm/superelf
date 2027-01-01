// [webkit-ci] Simulated OAuth clients, real server, app pages, save paths and shell.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {api,freePort,mkWebRoot,OWNER_TOKEN,startWeb,stopWeb,waitReady} from './helpers-web.mjs';
import {ROOT} from './helpers-app.mjs';
import {skip,chromium,showTopBar} from './helpers-note-link.mjs';
import {issuer,noteClients} from './helpers-note-oauth.mjs';
import {rmTemp} from './helpers-tmp.mjs';

test('Claude Journal → ChatGPT Bible reflection → both apps, retry, reopen and revoke',{skip,timeout:80000},async t=>{
  const port=await freePort(), root=mkWebRoot({port});
  fs.symlinkSync(path.join(ROOT,'bible-data'),path.join(root,'bible-data'));
  for(const slug of ['notes','bible']){
    const dst=path.join(root,'workspace/apps',slug);
    fs.mkdirSync(dst,{recursive:true});
    for(const file of ['index.html','meta.json']) fs.copyFileSync(path.join(ROOT,'workspace/apps',slug,file),path.join(dst,file));
  }
  process.env.SUPERELF_MCP_SHELL='https://shell.example';
  process.env.SUPERELF_MCP_ISSUER=issuer;
  const web=startWeb(root);
  t.after(async()=>{await stopWeb(web);rmTemp(root);});
  await waitReady(port);
  const login=await (await api(port,'/api/login',{method:'POST',body:JSON.stringify({token:OWNER_TOKEN})})).json();
  const manage=async body=>(await api(port,'/api/personal-assistant',{method:'POST',
    headers:{authorization:'Bearer '+login.token},body:JSON.stringify(body)})).json();
  const {connect,rpc}=noteClients(port,manage);
  const grants={journalRead:true,journalAppend:true,bibleRead:true,bibleAppend:true};
  const a=await connect('claude',{...grants,journal:true}), b=await connect('chatgpt',grants);
  const call=async(k,name,args={})=>{
    const r=await rpc(k,'tools/call',{name,arguments:args});
    assert.ok(r&&!r.isError,name+' '+JSON.stringify(r));
    return JSON.parse(r.content[0].text);
  };
  assert.ok((await call(a,'list_note_apps')).Bible.includes('append_bible_note'));
  const {id}=await call(a,'save_journal_entry',{text:'Morning walk along the lake'});
  const [found]=await call(b,'search_journal',{query:'along the lake'});
  assert.equal(found.id,id);
  const {revision}=await call(b,'read_journal_entry',{id});
  await call(b,'append_journal_entry',{id,revision,text:'Evening walk',requestId:'afternoon1'});
  const reference='Romans 7:15-20';
  const note=await call(b,'read_bible_note',{reference});
  const entry=await call(b,'read_journal_entry',{id});
  const args={reference,journalId:id,journalRevision:entry.revision,revision:note.revision,requestId:'chapter1',text:'Choosing patience on the trail.'};
  const partial=await rpc(b,'tools/call',{name:'append_bible_note',arguments:{...args,journalId:'missing'}});
  assert.ok(partial.isError);
  assert.match(partial.content[0].text,/Bible saved.*Journal link not saved/);
  const chapter=path.join(root,'workspace/data/bible/notes/45-7.json');
  assert.equal(JSON.parse(fs.readFileSync(chapter)).assistantLinks,undefined);
  const linked=await call(b,'append_bible_note',args);
  await call(b,'append_bible_note',args);
  const [match]=await call(a,'search_bible_notes',{reference:'Romans 7',query:'patience'});
  assert.equal(match.reference,reference);
  assert.equal((await call(a,'read_bible_note',{reference})).text,args.text);
  const after=await call(a,'read_journal_entry',{id});
  assert.match(after.text,/Morning walk[\s\S]+Evening walk[\s\S]+Romans 7/);
  assert.equal(after.text.split('Romans 7').length,2);
  await call(a,'append_journal_entry',{id,revision:after.revision,text:'After the link',requestId:'later-page'});
  await call(a,'save_journal_entry',{text:'Another unrelated journal'});
  const muse=await connect('muse',{...grants,journal:true});
  assert.equal((await call(muse,'read_bible_note',{reference})).text,args.text);
  assert.match((await call(muse,'read_journal_entry',{id})).text,/After the link/);
  const saved=await call(muse,'save_journal_entry',{text:'Morning study'});
  assert.equal((await call(b,'read_journal_entry',{id:saved.id})).text,'Morning study');
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const ctx=await browser.newContext({viewport:{width:1180,height:820},hasTouch:true});
  await ctx.addInitScript(t=>{try{localStorage.setItem('pa_session',t);}catch{}},OWNER_TOKEN);
  const p=await ctx.newPage();
  p.on('pageerror',e=>t.diagnostic(e.message));
  p.setDefaultTimeout(9000);
  const visit=async url=>{
    assert.equal(new URL(url).origin,'https://shell.example');
    await p.goto('http://127.0.0.1:'+port+'/'+new URL(url).hash);
  };
  const go=async(text,label)=>{
    const layer=p.frameLocator('#fr').locator('.pan-textlayer:visible').filter({hasText:text}).first();
    await layer.waitFor();
    const frame=await (await layer.elementHandle()).ownerFrame();
    await frame.evaluate(()=>window.PATips?.dismiss());
    await showTopBar(frame);
    await frame.locator('.pan-related:visible').filter({hasText:label}).first().click();
  };
  await visit(after.url);
  const last=p.frameLocator('#fr').locator('.pan-textlayer:visible').filter({hasText:'After the link'}).first();
  await last.waitFor();
  const journalFrame=await (await last.elementHandle()).ownerFrame();
  await journalFrame.evaluate(()=>pad.goPage(pad.inkBoxes().pages-2));
  await go('Romans 7','Bible');
  await go(args.text,'Journal');
  await p.frameLocator('#fr').getByText('Bible · Romans 7',{exact:false}).first().waitFor();
  await p.goto('about:blank');await visit(linked.bible.url);
  await go(args.text,'Journal');
  const grant=(await manage({op:'connections'})).connections.find(g=>g.assistant==='ChatGPT');
  assert.ok((await manage({op:'noteAccess',id:grant.id,bibleRead:false})).ok);
  assert.equal(await rpc(b,'tools/call',{name:'read_bible_note',arguments:{reference}}),undefined);
  assert.equal((await call(a,'read_bible_note',{reference})).text,args.text);
});
