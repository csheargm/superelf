// The shaping proxy's own record (test/helpers-shape-proxy.mjs): `answers[].bytes` is the body the BROWSER was sent.
// Nightly review 2026-12-17: for a 'stall-body' answer it counted every byte the node sent, though the browser got one,
// so a test that reads the count for a stalled answer measured the node's body, not what crossed the link.
// No browser here: a plain HTTP client stands in for it, and a plain HTTP server for the node. Loopback only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startShapeProxy } from './helpers-shape-proxy.mjs';

const BODY = Buffer.alloc(5000, 'x');   // far more than the one byte a stalled answer lets through

test('answers[].bytes is what the client was sent: the whole body when passed through, one byte when the body stalls', { timeout: 30000 }, async () => {
  const node = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/plain' }); res.end(BODY); });
  await new Promise((ok) => node.listen(0, '127.0.0.1', ok));
  const proxy = await startShapeProxy(node.address().port);
  proxy.rule = (url) => (url === '/stall' ? 'stall-body' : 0);
  const get = (url) => http.get({ host: '127.0.0.1', port: proxy.port, path: url, agent: false });
  try {
    const full = await new Promise((ok, no) => { get('/full').on('error', no).on('response', (res) => { let n = 0; res.on('data', (c) => { n += c.length; }); res.on('end', () => ok(n)); }); });
    assert.equal(full, BODY.length, 'CONTROL: a passed-through answer arrives whole');
    assert.deepEqual(proxy.log.answers.map((a) => [a.key, a.status, a.bytes]), [['GET /full', 200, BODY.length]]);

    const req = get('/stall');
    const got = await new Promise((ok, no) => { req.on('error', no).on('response', (res) => res.once('data', (c) => ok(c.length))); });
    assert.equal(got, 1, 'CONTROL: the stalled answer gives the client one body byte');
    const stalled = proxy.log.answers[1];
    assert.equal(stalled.key, 'GET /stall');
    assert.equal(stalled.bytes, got, 'the record counts the byte the client was sent, not the body the node sent');
    req.destroy();
  } finally { await proxy.close(); node.closeAllConnections(); await new Promise((ok) => node.close(ok)); }
});
