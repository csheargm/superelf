// A shaping proxy for real-browser tests of slow and stuck links (ADR 0060): the browser talks only to this, and
// each request is held, hung or dropped by a rule the test sets. Only loopback, only a throwaway node behind it.
// rule(path, method) → 0 (pass through), a number of ms to wait first, 'hang' (never answered), 'stall-body' (the
// node's status, headers and first body byte, then nothing), 'drop' (the connection is cut, as a node that is down) or
// {status, body} (answered here with that status: a refusal the node gave). log: every request in arrival order, and the ones the browser
// closed before an answer (an aborted read: `closed`); `answers`: each passed-through answer {key, status, bytes, tag}
// (tag = the request's If-None-Match, ADR 0060 P5; bytes = the body bytes the browser was sent); `done`: {key, at} for each
// answer the browser was sent in full, at = Date.now() then (when the ping answered, test/bible-open-device-e2e.test.mjs).
import http from 'node:http';

export async function startShapeProxy(nodePort) {
  const log = { seen: [], closed: [], answers: [], done: [] }, open = new Set();
  const me = { rule: () => 0, log };
  const srv = http.createServer(async (req, res) => {
    const key = `${req.method} ${req.url}`; log.seen.push(key);
    let answered = false;
    res.on('finish', () => { answered = true; log.done.push({ key, at: Date.now() }); });
    req.socket.on('close', () => { if (!answered) log.closed.push(key); });
    const r = me.rule(req.url, req.method);
    if (r === 'drop') { req.socket.destroy(); return; }
    if (r && typeof r === 'object' && Number.isInteger(r.status)) {   // {status, body}: the node's refusal, as a real node sends it (a 500 on a save)
      req.resume(); res.writeHead(r.status, { 'content-type': 'application/json' }); res.end(JSON.stringify(r.body || { error: 'refused' })); return; }
    if (r === 'hang') { open.add(res); return; }
    if (r > 0) await new Promise((ok) => setTimeout(ok, r));
    if (req.socket.destroyed) return;
    const up = http.request({ host: '127.0.0.1', port: nodePort, method: req.method, path: req.url, headers: req.headers }, (ur) => {
      res.writeHead(ur.statusCode, ur.headers);
      const ans = { key, status: ur.statusCode, bytes: 0, tag: req.headers['if-none-match'] || '' }; log.answers.push(ans);
      // The answer starts and its body stalls: one byte, then nothing (WebKit holds back fetch() until a body byte arrives).
      // Only that byte is counted: the rest of the node's body never reaches the browser.
      if (r === 'stall-body') { open.add(res); ur.once('data', (c) => { const one = c.subarray(0, 1); ans.bytes += one.length; res.write(one); }); ur.resume(); return; }
      ur.on('data', (c) => { ans.bytes += c.length; });
      ur.pipe(res);
    });
    up.on('error', () => { try { res.destroy(); } catch { /* the browser already left */ } });
    req.pipe(up);
  });
  srv.keepAliveTimeout = 1000;
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  me.port = srv.address().port;
  me.close = () => { for (const r of open) { try { r.destroy(); } catch { /* gone */ } } srv.closeAllConnections(); return new Promise((ok) => srv.close(ok)); };
  return me;
}
