// [webkit-ci] Disposable private account. Only the final third-party redirect is intercepted.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {setup,teardown,port,newContext,notesDir,openJournal,textMode,skip} from './helpers-note-link.mjs';

const issuer='https://gateway.example';
before(async()=>{
  if (skip) return;
  process.env.SUPERELF_MCP_ISSUER=issuer;
  process.env.SUPERELF_MCP_SHELL='https://shell.example';
  await setup({from:'workspace/apps/notes'});
  const dir=notesDir();
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'entry-walk.json'),JSON.stringify({pages:[
    {id:'sunrise',pageHtml:'<p>Morning walk for 20 minutes.</p>'},
    {id:'sunset',pageHtml:'<p>Evening walk for 15 minutes.</p>'},
  ]}));
  fs.mkdirSync(path.resolve(dir,'../tasks'),{recursive:true});
  fs.writeFileSync(path.resolve(dir,'../tasks/tasks.md'),'- [ ] Stretch after walking\n- [ ] Unshared reminder\n');
});
after(teardown);

async function phone(t) {
  const ctx=await newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,locale:'en-US',serviceWorkers:'block'});
  t.after(async()=>{await ctx.unrouteAll({behavior:'wait'});await ctx.close();});
  const p=await ctx.newPage();
  p.setDefaultTimeout(10000);
  return p;
}
const base=()=>'http://127.0.0.1:'+port;
async function manage(p) {
  await p.goto(base());
  await p.waitForSelector('#dot.ok');
  await p.click('#hmore');
  await p.click('#elfMemory');
  await p.click('#elfPersonalOpen');
  await p.waitForSelector('#prAssistants:enabled');
  assert.equal(await p.evaluate(()=>performance.getEntriesByType('resource').some(r=>r.name.includes('assistant-panel'))),false);
  await p.click('#prAssistants');
  await p.waitForSelector('#apNew:enabled');
}
function tool(key,name,args={}) {
  return fetch(base()+'/mcp',{
    method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+key,accept:'application/json, text/event-stream'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}}),
  });
}
test('phone shares only reviewed excerpts and saves only approved suggestions', {skip,timeout:90000},async t=>{
  const p=await phone(t);
  await manage(p);
  await p.click('#apNew');
  await p.fill('#apName','Sample reader');
  assert.equal(await p.locator('#apJournal').count(),0);
  assert.equal(await p.locator('#apNotes').count(),0);
  assert.ok(await p.isDisabled('#apReview'));
  assert.ok(!await p.isChecked('#apWrite'));
  await p.selectOption('#apSource','notes');
  await p.click('#apFind');
  await p.locator('#apItems label').filter({hasText:'Morning walk'}).locator('input').check();
  await p.selectOption('#apSource','tasks');
  await p.fill('#apQuery','Stretch');
  await p.click('#apFind');
  await p.locator('#apItems label').filter({hasText:'Stretch'}).locator('input').check();
  assert.doesNotMatch(await p.innerText('#apItems'),/Unshared/);
  await p.check('#apWrite');
  await p.click('#apReview');
  const review=await p.innerText('#elfPersonal');
  assert.match(review,/Morning walk for 20 minutes/);
  assert.match(review,/Stretch after walking/);
  assert.doesNotMatch(review,/Evening|Unshared/);
  await p.getByRole('button',{name:'Edit',exact:true}).click();
  assert.ok(await p.isChecked('#apWrite'));
  await p.click('#apReview');
  await p.click('#apAllow');
  await p.waitForSelector('#prToken');
  assert.ok(await p.locator('#elfPersonal').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
  const token=await p.inputValue('#prToken');
  const search=async query=>JSON.parse((await (await tool(token,'search_summaries',{query})).json()).result.content[0].text);
  assert.deepEqual(await search('Evening'),[]);
  assert.deepEqual(await search('Unshared'),[]);
  const hits=await search('Morning');
  const excerpt=(await (await tool(token,'open_summary',{id:hits[0].id})).json()).result.content[0].text;
  assert.match(excerpt,/Morning walk for 20 minutes/);
  assert.doesNotMatch(excerpt,/Evening|Unshared/);
  const note='Plan a 20-minute walk. <img src=x onerror=alert(1)>';
  for (const text of [note,'Do not save this']) {
    const res=await tool(token,'propose_note',{text});
    assert.ok((await res.json()).result);
  }
  await manage(p);
  assert.equal(await p.locator('#prToken').count(),0);
  assert.doesNotMatch(await p.innerText('#apList'),/Journal saves/);
  assert.equal(await p.locator('#apInbox img').count(),0);
  const inbox=p.locator('#apInbox section');
  await inbox.filter({hasText:'Do not save this'}).getByRole('button',{name:'Reject'}).click();
  await inbox.filter({hasText:note}).getByRole('button',{name:'Save to My records'}).click();
  await p.waitForSelector('#apNew:enabled');
  assert.equal(await inbox.count(),0);
  await p.locator('#apList').getByRole('button',{name:'Disconnect'}).click();
  await p.waitForSelector('#apNew:enabled');
  assert.equal((await tool(token,'search_summaries')).status,401);
  await p.getByRole('button',{name:'Back',exact:true}).click();
  await p.waitForSelector('#prAdd:enabled');
  assert.equal(await p.locator('#prEntries button').count(),1);
  assert.ok((await p.innerText('#prEntries')).includes(note));
  await manage(p);
  assert.equal(await inbox.count(),0);
  assert.doesNotMatch(await p.innerText('#apList'),/Sample reader/);
});

async function authorize(p,name,choose) {
  const redirect_uri=name==='Claude'?'https://claude.ai/api/mcp/auth_callback':'https://chatgpt.com/connector_platform_oauth_redirect';
  const verifier='A'.repeat(43);
  const client_id='superelf-'+name.toLowerCase(), resource=issuer+'/mcp';
  const params=new URLSearchParams({client_id,redirect_uri,resource,scope:'mcp offline_access',state:'abcdef',response_type:'code',
    code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')});
  const start=await fetch(base()+'/oauth/authorize?'+params,{redirect:'manual'});
  assert.equal(start.status,302);
  const link=new URL(start.headers.get('location'));
  assert.equal(link.origin,'https://shell.example');
  await p.goto(base()+'/'+link.search);
  await p.waitForSelector('#apName');
  assert.equal(await p.inputValue('#apName'),name);
  assert.ok(await p.locator('#apName').evaluate(el=>el.readOnly));
  assert.equal(new URL(p.url()).search,'');
  assert.equal(await p.isChecked('#apWrite'),false);
  assert.equal(await p.isChecked('#apJournal'),false);
  if (!choose) {
    await p.locator('#apButtons').getByRole('button',{name:'Cancel'}).click();
    await p.waitForURL(url=>url.origin+url.pathname===redirect_uri);
    assert.equal(new URL(p.url()).searchParams.get('error'),'access_denied');
    return;
  }
  await choose();
  await p.click('#apAllow');
  await p.waitForURL(url=>url.origin+url.pathname===redirect_uri);
  const callback=new URL(p.url()).searchParams;
  assert.equal(callback.get('state'),'abcdef');
  const grant=await fetch(base()+'/oauth/token',{method:'POST',body:new URLSearchParams({
    grant_type:'authorization_code',client_id,redirect_uri,resource,code:callback.get('code'),code_verifier:verifier})});
  assert.equal(grant.status,200);
  const {access_token}=await grant.json();
  return access_token;
}

test('decline and then approve separate Claude and ChatGPT connections to just one task via PKCE', {skip,timeout:90000},async t=>{
  const p=await phone(t);
  await p.context().route(/^https:/,r=>r.fulfill({contentType:'text/html',body:'<p>Test callback</p>'}));
  const connected=new Map();
  await authorize(p,'Claude');
  for (const name of ['Claude','ChatGPT']) {
    const access_token=await authorize(p,name,async()=>{
      await p.selectOption('#apSource','tasks');
      await p.click('#apFind');
      await p.locator('#apItems label').filter({hasText:'Stretch'}).locator('input').check();
      await p.click('#apReview');
      assert.doesNotMatch(await p.innerText('#elfPersonal'),/Unshared/);
    });
    const records=await tool(access_token,'search_summaries');
    const text=(await records.json()).result.content[0].text;
    assert.match(text,/Stretch after walking/);
    assert.doesNotMatch(text,/Unshared|Morning walk/);
    connected.set(name,access_token);
  }
  await manage(p);
  assert.equal(await p.locator('#apList section').count(),2);
  for(const [name,access_token] of connected) {
    assert.equal((await tool(access_token,'search_summaries')).status,200);
    await p.locator('#apList section').filter({hasText:name}).getByRole('button',{name:'Disconnect'}).click();
    await p.waitForSelector('#apNew:enabled');
    assert.equal((await tool(access_token,'search_summaries')).status,401);
  }
});

test('Claude drafts stay private until shared with ChatGPT, shared notes can be withdrawn', {skip,timeout:90000},async t=>{
  const p=await phone(t);
  await p.context().route(/^https:/,r=>r.fulfill({contentType:'text/html',body:'<p>Test callback</p>'}));
  const source='Prefer window seats.', draft='Take the train on Friday.', other='Leave the key at home.';
  await manage(p);
  const back=()=>p.getByRole('button',{name:'Back',exact:true}).click();
  await back();
  await p.click('#prAdd');
  await p.selectOption('#prType','note');
  await p.fill('#prText',source);
  await p.click('#prReview');
  await p.click('#prSave');
  await p.waitForSelector('#prAdd:enabled');
  const writer=await authorize(p,'Claude',async()=>{
    assert.ok(await p.isHidden('#apCapture'));
    await p.check('#apWrite');
    assert.ok(!await p.isChecked('#apCapture'));
    await p.check('#apCapture');
    await p.uncheck('#apWrite');
    assert.ok(!await p.isChecked('#apCapture'));
    await p.check('#apWrite');
    await p.check('#apCapture');
    assert.ok(await p.locator('#elfPersonal').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
    await p.click('#apReview');
    assert.match(await p.innerText('#elfPersonal'),/may suggest.*sensitive details.*No read access/s);
  });
  const reader=await authorize(p,'ChatGPT',async()=>{
    assert.ok(!await p.isChecked('#apShared'));
    await p.check('#apShared');
    assert.ok(await p.isEnabled('#apReview'));
    await p.selectOption('#apSource','records');
    await p.fill('#apQuery','window');
    await p.click('#apFind');
    await p.locator('#apItems label').filter({hasText:source}).locator('input').check();
    await p.click('#apReview');
    assert.match(await p.innerText('#elfPersonal'),/Read all past and future.*Prefer window seats/s);
    assert.ok(await p.locator('#elfPersonal').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
  });
  const search=async()=>JSON.parse((await (await tool(reader,'search_summaries')).json()).result.content[0].text);
  const excerpts=async()=>(await search()).map(h=>h.excerpt).sort();
  for (const text of [draft,other]) assert.match((await (await tool(writer,'propose_note',{text})).json()).result.content[0].text,/Pending/);
  assert.deepEqual(await excerpts(),[source]);
  await manage(p);
  const inbox=p.locator('#apInbox section');
  assert.match(await p.innerText('#apList'),/Claude.*Proactive suggestions.*ChatGPT.*Shared notes/s);
  await inbox.filter({hasText:other}).getByRole('button',{name:'Save to My records'}).click();
  await inbox.filter({hasText:draft}).getByRole('button',{name:'Save & share'}).click();
  const confirmShare=p.getByRole('button',{name:'Confirm sharing'});
  await confirmShare.waitFor();
  assert.match(await p.innerText('#elfPersonal'),/Take the train.*ChatGPT/s);
  assert.doesNotMatch(await p.innerText('#elfPersonal'),/Claude/);
  assert.deepEqual(await excerpts(),[source]);
  await confirmShare.click();
  await p.waitForSelector('#apNew:enabled');
  assert.deepEqual(await excerpts(),[source,draft].sort());
  const id=(await search()).find(h=>h.excerpt===draft).id;
  const read=async()=>(await tool(reader,'open_summary',{id})).json();
  assert.equal((await read()).result.content[0].text,draft);
  await manage(p);
  await back();
  const entry=p.locator('#prEntries button').filter({hasText:draft});
  assert.match(await entry.innerText(),/Shared note/);
  await entry.click();
  await p.click('#prUnshare');
  await p.waitForSelector('#prAdd:enabled');
  assert.doesNotMatch(await entry.innerText(),/Shared note/);
  assert.deepEqual(await excerpts(),[source]);
  assert.ok((await read()).error);
  // A previously saved private note needs its own review. Never share a saved
  // note when the displayed text belongs to an unsaved edit.
  const previous=p.locator('#prEntries button').filter({hasText:other});
  await previous.click();
  await p.fill('#prText','Unsaved update');
  assert.ok(await p.isDisabled('#prShare'));
  await p.click('#prReview');
  await p.getByRole('button',{name:'Edit',exact:true}).click();
  assert.ok(await p.isHidden('#prShare'));
  await p.getByRole('button',{name:'Cancel',exact:true}).click();
  await previous.click();
  await p.click('#prShare');
  await confirmShare.waitFor();
  assert.match(await p.innerText('#elfPersonal'),/Leave the key.*ChatGPT/s);
  await p.getByRole('button',{name:'Cancel',exact:true}).click();
  assert.deepEqual(await excerpts(),[source]);
  await p.click('#prShare');
  await confirmShare.click();
  await p.waitForSelector('#prAdd:enabled');
  assert.deepEqual(await excerpts(),[source,other].sort());
  await manage(p);
  await back();
  assert.match(await previous.innerText(),/Shared note/);
  await previous.click();
  await p.click('#prUnshare');
  await p.waitForSelector('#prAdd:enabled');
  assert.deepEqual(await excerpts(),[source]);
});

test('direct Journal saves require separate consent and survive reopening after revocation', {skip,timeout:90000},async t=>{
  const p=await phone(t);
  await p.context().route(/^https:/,r=>r.fulfill({contentType:'text/html',body:'<p>Test callback</p>'}));
  const chat=await authorize(p,'ChatGPT',async()=>{
    await p.check('#apJournal');
    await p.click('#apReview');
    assert.match(await p.innerText('#elfPersonal'),/private Journal entries without Super Elf review/);
  });
  const claude=await authorize(p,'Claude',async()=>{
    await p.check('#apWrite');
    await p.click('#apReview');
  });
  const save=async(key,text)=>(await tool(key,'save_journal_entry',{text})).json();
  const first='Morning walk & tea.\n天晴 <b>outside</b>';
  const second='Saw a kestrel on the way home.';
  const checkJournal=async text=>{
    const f=await openJournal(p,{touch:true});
    const layer=f.locator('.pan-textlayer:not([aria-hidden="true"])');
    assert.equal((await layer.innerText()).trim(),text);
    return f;
  };
  assert.ok((await save(chat,first)).result);
  assert.ok((await (await tool(chat,'search_summaries')).json()).error);
  await checkJournal(first);
  await manage(p);
  const claudeCard=p.locator('#apList section').filter({hasText:'Claude'}).filter({hasText:'Can propose notes'});
  await claudeCard.getByText('Until revoked').waitFor();
  const enable=claudeCard.getByRole('button',{name:'Allow Journal saves'});
  await enable.click();
  await p.getByRole('button',{name:'Cancel',exact:true}).click();
  assert.ok((await save(claude,second)).error);
  await enable.click();
  await p.getByRole('button',{name:'Confirm access'}).click();
  const revoke=claudeCard.getByRole('button',{name:'Revoke Journal saves'});
  await revoke.waitFor();
  assert.ok((await save(claude,second)).result);
  await checkJournal(second);
  await manage(p);
  await revoke.click();
  await enable.waitFor();
  assert.ok((await save(claude,'Must not be saved')).error);
  const open=await checkJournal(second);
  const rows=()=>JSON.parse(fs.readFileSync(path.join(notesDir(),'journal.json'))).entries;
  assert.equal(rows().length,2);
  // A device editing an older copy of the list must not drop a new assistant entry.
  const third='An evening walk.';
  assert.ok((await save(chat,third)).result);
  const id=rows().find(e=>e.preview===third).id;
  await textMode(open);
  await open.locator('.pan-textlayer.pan-txted').fill('An edited reflection.');
  await open.evaluate(()=>flushAll());
  await p.evaluate(()=>PALocalSave.syncNow());
  assert.equal(rows().length,3);
  const reopened=await openJournal(p,{touch:true});
  await reopened.evaluate(id=>openEntry(id),id);
  assert.equal((await reopened.locator('.pan-textlayer:not([aria-hidden="true"])').innerText()).trim(),third);
  await reopened.evaluate(()=>drawer.open());
  const menu=reopened.locator('.pac-lmenu[data-menu="'+id+'"]');
  await menu.tap();
  await reopened.locator('.pac-mopt.del').tap();
  await reopened.locator('.pac-mok.pac-del').tap();
  await menu.waitFor({state:'detached'});
  assert.equal(rows().length,2);
  assert.ok(!rows().some(e=>e.id===id));
});

test('phone grants and revokes typed notes per app on an existing OAuth connection', {skip,timeout:90000},async t=>{
  const p=await phone(t);
  await p.context().route(/^https:/,r=>r.fulfill({contentType:'text/html',body:'<p>Test callback</p>'}));
  const token=await authorize(p,'ChatGPT',async()=>{
    await p.getByText('Journal & Bible access',{exact:true}).click();
    assert.equal(await p.locator('#apNotes input:checked').count(),0);
    await p.check('#ap-bibleRead');
    await p.click('#apReview');
    const review=await p.innerText('#elfPersonal');
    assert.match(review,/Read all typed Bible notes/);
    assert.doesNotMatch(review,/No read access|Read all typed Journal entries/);
  });
  const tools=async()=>{
    const r=await fetch(base()+'/mcp',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})});
    return (await r.json()).result.tools.map(t=>t.name).sort();
  };
  const bible=['list_note_apps','read_bible_note','search_bible_notes'];
  assert.deepEqual(await tools(),bible);
  const card=p.locator('#apList section').filter({hasText:'ChatGPT'}).filter({hasText:'Read all typed Bible notes'});
  const edit=()=>card.getByRole('button',{name:'Journal & Bible access'}).click();
  await manage(p);
  await edit();
  const save=p.getByRole('button',{name:'Save permissions'});
  assert.ok(await save.isDisabled());
  await p.check('#ap-journalRead');
  await p.getByRole('button',{name:'Cancel',exact:true}).click();
  assert.deepEqual(await tools(),bible);
  await edit();
  for(const scope of ['journalRead','journalInk','journalAppend','bibleAppend']) await p.check('#ap-'+scope);
  await save.click();
  await p.waitForSelector('#apNew:enabled');
  assert.deepEqual(await tools(),[...bible,'append_bible_note','search_journal','read_journal_entry','append_journal_entry'].sort());
  await manage(p);
  assert.ok(await p.locator('#elfPersonal').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
  await edit();
  for(const scope of ['journalRead','journalInk','journalAppend','bibleRead','bibleAppend']) assert.ok(await p.isChecked('#ap-'+scope));
  await p.uncheck('#ap-journalRead');
  assert.ok(await p.isDisabled('#ap-journalInk'));
  assert.equal(await p.isChecked('#ap-journalInk'),false);
  await p.uncheck('#ap-bibleRead');
  await save.click();
  await p.waitForSelector('#apNew:enabled');
  assert.deepEqual(await tools(),['append_bible_note','append_journal_entry','list_note_apps']);
  await p.locator('#apList section').filter({hasText:'ChatGPT'}).filter({hasText:'Add to Bible notes'})
    .getByRole('button',{name:'Journal & Bible access'}).click();
  await p.uncheck('#ap-journalAppend');
  await p.uncheck('#ap-bibleAppend');
  await save.click();
  await p.waitForSelector('#apNew:enabled');
  assert.deepEqual(await tools(),[]);
});
