// save-node after its POST left (docs/adr/0064 point 2): only a node verdict made BEFORE its commit is answered as a
// plain refusal; a proxy's 5xx after the node committed, or an answer with a code nobody knows, carries sent:true so
// the move names the possible copy. The real web.mjs behind a proxy, the shell's broker AS SERVED.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { freePort, mkWebRoot, startWeb, stopWeb, waitReady, OWNER_TOKEN } from './helpers-web.mjs';
import { rmTemp } from './helpers-tmp.mjs';
import { loadShellBroker } from './helpers-shell-broker.mjs';
import { fakeIndexedDB, settle } from './helpers-offline.mjs';
import { fakeClock } from './helpers-sandbox-app.mjs';
import { SAVE_PAGES_PATH } from '../lib/page-store.mjs';
import { notebook } from './page-store.test.mjs';

let web, root, port, proxy, mode = 'pass', hits = [], ids = 0;
before(async () => {
  port = await freePort(); root = mkWebRoot({ port }); web = startWeb(root); await waitReady(port);
  proxy = http.createServer((req, res) => {   // the tunnel in front of the node
    const fwd = (done) => { const up = http.request({ port, path: req.url, method: req.method, headers: req.headers }, done); req.pipe(up); };
    if (req.url !== SAVE_PAGES_PATH || mode === 'pass') return fwd((r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    if (mode === 'mystery') { req.resume(); res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"ok":false,"code":"mystery","error":"?"}'); }
    fwd((r) => { let b = ''; r.on('data', (c) => { b += c; }); r.on('end', () => {   // the node answered (and committed); the tunnel says 502
      hits.push({ status: r.statusCode, body: b }); res.writeHead(502, { 'content-type': 'text/html' }); res.end('<html>Bad gateway</html>'); }); });
  });
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
});
after(async () => { proxy.close(); await stopWeb(web); rmTemp(root); });

const shell = (idb) => loadShellBroker(`http://127.0.0.1:${proxy.address().port}`, { token: OWNER_TOKEN, timers: fakeClock(), offline: { lsIdb: idb, tab: 't1' } });
async function ask(sh, m) { const id = 'r' + (++ids); await sh.post({ id, ...m }); await settle(); return sh.reply(id); }
const file = (p) => path.join(root, 'workspace', 'data', 'journal', p);

test('a 502 from the tunnel after the node committed: sent (the move names the copy); the file really changed', async () => {
  const sh = shell(fakeIndexedDB().idb), nb = notebook(1);
  await ask(sh, { kind: 'save-data', path: 'entry-502.json', data: JSON.stringify(nb) }); assert.equal(await sh.localSave.syncNow(), 'ok');
  const before = fs.readFileSync(file('entry-502.json'), 'utf8');
  nb.pages[0].pageHtml = 'moved in'; mode = '502';
  const r = await ask(sh, { kind: 'save-node', path: 'entry-502.json', data: JSON.stringify(nb) });
  mode = 'pass';
  assert.equal(hits.length, 1, 'the 502 replaced a real node answer'); assert.equal(hits[0].status, 200, hits[0].body);
  assert.notEqual(fs.readFileSync(file('entry-502.json'), 'utf8'), before, 'the node holds the write');
  assert.equal(r.ok, false); assert.equal(r.code, 'server-error', JSON.stringify(r)); assert.equal(r.status, 502);
  assert.equal(r.sent, true, 'a 5xx after the POST left is never a plain refusal');
});
test('an answer with an unknown code after the POST: sent; a node verdict before its commit (409 note_deleted): not sent', async () => {
  const sh = shell(fakeIndexedDB().idb), nb = notebook(1);
  mode = 'mystery';
  const r = await ask(sh, { kind: 'save-node', path: 'entry-myst.json', data: JSON.stringify(nb) });
  mode = 'pass';
  assert.equal(r.ok, false); assert.equal(r.code, 'mystery', JSON.stringify(r)); assert.equal(r.sent, true);
  await ask(sh, { kind: 'save-data', path: 'entry-gone.json', data: JSON.stringify(nb) }); assert.equal(await sh.localSave.syncNow(), 'ok');
  await ask(sh, { kind: 'save-data', path: 'entry-gone.json', data: '{"deleted":true}' });
  const g = await ask(sh, { kind: 'save-node', path: 'entry-gone.json', data: JSON.stringify(nb) });
  assert.equal(g.code, 'note_deleted', JSON.stringify(g)); assert.ok(!g.sent, 'CONTROL: the node refused before writing; the plain text is true');
});
