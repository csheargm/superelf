// Exercise the real Research pipeline with offline search, extraction and model responses.
import http from 'node:http';
export async function researchServices(t) {
  const calls = [];
  const services = http.createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    if (!text) return res.writeHead(404).end();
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
  t.after(() => services.close());
  return { calls, base };
}
