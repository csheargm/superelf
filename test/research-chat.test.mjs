// Run the shared Ask Elf composer all the way to its postMessage boundary.
import test from 'node:test';
import http from 'node:http';
import { api, freePort, mkWebRoot, startWeb, stopWeb, waitReady, OWNER_TOKEN } from './helpers-web.mjs';
import { loadShellBroker } from './helpers-shell-broker.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import assert from 'node:assert/strict';
import { loadChatUi } from './helpers-stationery.mjs';

function composer() {
  const listeners = [], posted = [];
  const parent = { postMessage: m => posted.push(m) };
  const { PAChat, body } = loadChatUi({ parent, win: { addEventListener(t, fn) { if (t === 'message') listeners.push(fn); } } });
  const reply = data => listeners.forEach(fn => fn({ data, source: parent }));
  const chat = PAChat.mount(body, { contextPrefix: q => 'PRIVATE ' + q, system: 'PRIVATE' });
  const prefs = () => reply({ pa: 'prefs', models: [{ id: 'research', provider: 'research', label: 'Research' }] });
  return { chat, prefs, posted, reply, input: body.querySelector('.pac-inp') };
}

test('a late Research preference sends only the typed question, never the page', async () => {
  const { chat, prefs, posted, reply } = composer();
  chat.prefill('What evidence?');
  const turn = chat.send();
  prefs();
  await new Promise(resolve => setImmediate(resolve));
  const req = posted.find(m => m.kind === 'elf-memory');
  assert.ok(req);
  assert.equal(await turn,false);
  assert.equal(req.mode,'research');
  assert.equal(req.question,'What evidence?');
  assert.equal(posted.some(m=>m.kind==='chat'),false);
  reply({pa:'res',id:req.id,ok:true});
  assert.doesNotMatch(JSON.stringify(req), /PRIVATE/);
});

test('automatic prompts, scoped drafts and attachments stay out of web searches', async () => {
  const { chat, prefs, posted, reply } = composer();
  prefs();
  async function refused(turn) {
    const req = posted.find(m => m.kind === 'chat');
    if (req) reply({ pa: 'res', id: req.id, done: true, ok: true, text: 'ok' });
    assert.equal(await turn, false);
    assert.equal(req, undefined);
  }
  await refused(chat.send('PRIVATE'));
  chat.scopeDraft();
  chat.prefill('PRIVATE');
  await refused(chat.send());
  chat.releaseDraft();
  chat.attach({ name: 'PRIVATE', path: 'uploads/file.png' });
  await refused(chat.send());
  assert.equal(chat.attachments().length, 1);
});

test('a late Research choice refuses a scoped draft with chips before clearing the composer', async () => {
  const { chat, prefs, posted, input } = composer();
  chat.prefill('original');
  chat.scopeDraft();
  chat.prefill('private draft');
  chat.attach({ name: 'PRIVATE', path: 'uploads/file.png' });
  const turn = chat.send();
  assert.equal(await chat.send(), false);
  prefs();
  assert.equal(await turn, false);
  assert.equal(posted.some(m => m.kind === 'chat'), false);
  assert.equal(chat.attachments().length, 1);
  assert.equal(input.value, 'private draft');
  chat.releaseDraft();
  assert.equal(input.value, 'original');
});

// The actual shell relay and web.mjs, with the three external services on loopback.
test('the server refuses a stale app and publishes only checked answers from Research', async t => {
  const calls = [];
  const services = http.createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    const body = JSON.parse(text);
    calls.push({ path: req.url, body });
    if (req.url === '/search') res.end(JSON.stringify({ results: [{ url: 'https://example.org/doc' }] }));
    else if (req.url === '/read') res.end(JSON.stringify({ success: true, data: { markdown: 'Actual text' } }));
    else if (req.url === '/api/chat') {
      res.write(JSON.stringify({ message: { role: 'assistant', content: 'Point [1].\nFake [4].' }, done: false }) + '\n');
      res.end(JSON.stringify({ done: true }) + '\n');
    } else res.writeHead(404).end();
  });
  await new Promise(resolve => services.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + services.address().port;
  const port = await freePort();
  const root = mkWebRoot({ port, extraConfig: {
    assess_models:['fast'], claude_cmd:'/usr/bin/false', tavily_key: 'fake-test', firecrawl_key: 'fake-test', ollama_url: base,
    chat_models: [{ id: 'fast', label: 'Fast', group: 'Fast', model: 'test', provider: 'ollama' }],
    research: { tavily_url: base + '/search', firecrawl_url: base + '/read' },
  } });
  const web = startWeb(root);
  t.after(async () => { await stopWeb(web); services.close(); rmTemp(root); });
  await waitReady(port);
  const broker = loadShellBroker('http://127.0.0.1:' + port, { token: OWNER_TOKEN, app: 'bible' });
  async function ask(fields) {
    const events = [];
    await broker.route({ pa: 'req', id: fields.message, kind: 'chat', model: 'research', ...fields }, msg => {
      if (msg.ev) events.push(msg.ev);
    });
    return events;
  }
  const stale = await ask({ message: 'PRIVATE page', assess: true });
  assert.equal(stale.some(e => e.type === 'assess'), false);
  assert.ok(stale.some(e => e.type === 'done' && e.ok === false && /Reopen/.test(e.text)), JSON.stringify(stale));
  const direct = await api(port, '/api/chat', { method: 'POST', headers: { authorization: 'Bearer ' + OWNER_TOKEN },
    body: JSON.stringify({ model: 'research', message: 'q\n\n<attachment name="file.txt">PRIVATE</attachment>' }) });
  assert.match(await direct.text(), /typed questions/);
  const binary = await api(port, '/api/chat', { method: 'POST', headers: { authorization: 'Bearer ' + OWNER_TOKEN },
    body: JSON.stringify({ model: 'research', attachments: [], message: 'q\n\n[Attached file: PRIVATE — saved to workspace/uploads/test.png. Use the Read tool to view it.]' }) });
  assert.match(await binary.text(), /typed questions/);
  const forged = await ask({message:'public question', publicQuestion:true,confirmed:true});
  assert.ok(forged.some(e=>e.type==='done'&&e.ok===false),'app relay cannot confirm for the person');
  const legacy = async message=>api(port,'/api/chat',{method:'POST',body:JSON.stringify({model:'research',message,confirmed:true})});
  assert.match(await (await legacy('Private weather user@example.org')).text(),/typed questions/);
  const inline = (fields,headers={})=>api(port,'/api/elf-memory/ask',{method:'POST',headers,body:JSON.stringify({mode:'research',...fields})});
  const approved={confirmed:true,message:'public weather'};
  assert.equal((await inline(approved,{'x-superelf-origin':'app'})).status,403);
  for(const fields of [{confirmed:'true'},{confirmed:false},{deep:'private'},{message:'private user@example.org'},{message:' '}]){
    const r=await inline({...approved,...fields});
    assert.equal(r.status,400);
    assert.equal((await r.json()).ok,false);
  }
  assert.equal(calls.length,0);
  const response=await inline({...approved,memory:{preview:'PRIVATE',activity:'PRIVATE'},history:'PRIVATE',system:'PRIVATE'});
  assert.deepEqual(await response.json(),{ok:true,text:'- Point [1].',sources:[{n:1,title:'example.org',url:'https://example.org/doc'}]});
  assert.deepEqual(calls.map(c=>c.path),['/search','/read','/api/chat']);
  assert.equal(calls[0].body.query,approved.message);
  assert.doesNotMatch(JSON.stringify(calls), /PRIVATE/);
  calls.length=0;
  const convoId=stale.find(e=>e.type==='convo').id;
  const result=await api(port,'/api/chat',{method:'POST',headers:{'x-superelf-origin':'app'},
    body:JSON.stringify({convoId, model:'research', app:'bible', assess:true, message:'question', confirmed:true, publicQuestion:true, system:'PRIVATE', label:'PRIVATE'})});
  const fresh=(await result.text()).trim().split('\n').map(JSON.parse);
  assert.ok(fresh.some(e => e.type === 'done' && /Point \[1\]/.test(e.text)), JSON.stringify(fresh));
  assert.doesNotMatch(JSON.stringify(fresh), /Fake/);
  assert.ok(fresh.some(e=>e.type==='assess'));
  for(let i=0;i<100&&calls.filter(c=>c.path==='/api/chat').length<2;i++) await new Promise(resolve=>setTimeout(resolve,20));
  const turns=calls.filter(c=>c.path==='/api/chat');
  assert.equal(turns.length,2);
  assert.deepEqual(turns[1].body.messages,[{role:'user',content:'question'}]);
  assert.doesNotMatch(JSON.stringify(calls), /PRIVATE/);
  assert.deepEqual(calls.filter(c => c.path === '/search').map(c => c.body.query), ['question']);
});
