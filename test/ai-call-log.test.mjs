// The AI call log (lib/ai-call-log.mjs): one line per model call with time, feature, provider, model,
// outcome and ms, never content; rotation by size; the owner's 7-day summary. The end-to-end part runs
// a real node against an Ollama stub and reads the file the node wrote.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { createAiCallLog, withAiFeature, markAiFeature, summarizeAiCalls, featureForPath, featureForJob, AI_CALL_LOG_FILENAME } from '../lib/ai-call-log.mjs';
import { freePort, mkWebRoot, startWeb, stopWeb, waitReady, api, waitFor, OWNER_TOKEN } from './helpers-web.mjs';
import { localDateStr } from '../lib/schedule.mjs';
import { rmTemp } from './helpers-tmp.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pa-ailog-'));
const lines = (f) => fs.readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l));

test('a call logs time, feature, provider, model, outcome and ms, and nothing else', async () => {
  const dir = tmp(); const file = path.join(dir, AI_CALL_LOG_FILENAME);
  const log = createAiCallLog({ file });
  await withAiFeature('chat', () => log.timed('ollama', 'glm-5.3:cloud', async () => 'SECRET-REPLY'));
  await assert.rejects(withAiFeature('health', () => log.timed('ollama', 'kimi', async () => { throw new Error('boom'); })));
  await withAiFeature('app', () => log.timed('claude', null, async () => ({ ok: false }), (r) => r.ok !== false));
  const [a, b, c] = lines(file);
  assert.deepEqual(Object.keys(a).sort(), ['feature', 'model', 'ms', 'outcome', 'provider', 't']);
  assert.equal(a.feature, 'chat'); assert.equal(a.provider, 'ollama'); assert.equal(a.model, 'glm-5.3:cloud'); assert.equal(a.outcome, 'ok');
  assert.ok(Number.isInteger(a.ms) && a.ms >= 0); assert.ok(Number.isFinite(Date.parse(a.t)));
  assert.equal(b.outcome, 'error'); assert.equal(b.feature, 'health');
  assert.equal(c.outcome, 'error', 'a resolved {ok:false} is an error, not a pass (R14)'); assert.equal(c.model, 'default');
  assert.ok(!fs.readFileSync(file, 'utf8').includes('SECRET'), 'no reply text');
  rmTemp(dir);
});

test('a fallback call logs as fallback; markAiFeature outside a context changes nothing', async () => {
  const dir = tmp(); const file = path.join(dir, AI_CALL_LOG_FILENAME);
  const log = createAiCallLog({ file });
  await withAiFeature('chat', async () => {
    markAiFeature('app');
    await log.timed('ollama', 'm', async () => '');
    markAiFeature('app', { fallback: true });
    await log.timed('claude', null, async () => ({ ok: true }));
  });
  markAiFeature('leak');
  await log.timed('codex', null, async () => ({ ok: true }));
  assert.deepEqual(lines(file).map((l) => `${l.feature}/${l.provider}/${l.outcome}`), ['app/ollama/ok', 'app/claude/fallback', 'other/codex/ok']);
  rmTemp(dir);
});

test('the file rotates at the size cap and the summary reads both files, last 7 days only', async () => {
  const dir = tmp(); const file = path.join(dir, AI_CALL_LOG_FILENAME);
  let clock = new Date('2026-12-01T00:00:00Z');
  const log = createAiCallLog({ file, maxBytes: 300, now: () => clock });
  log.record({ provider: 'ollama', model: 'old', outcome: 'ok', ms: 5 });   // 12 days before "now": outside the window
  clock = new Date('2026-12-10T00:00:00Z');
  for (let i = 0; i < 6; i++) log.record({ provider: i % 2 ? 'claude' : 'ollama', model: 'm', outcome: i === 5 ? 'error' : 'ok', ms: 100 });
  assert.ok(fs.existsSync(`${file}.1`), 'rotated'); assert.ok(fs.statSync(file).size < 300 + 200);
  fs.appendFileSync(file, '{"torn');   // a line cut mid-append is skipped
  const s = summarizeAiCalls(file, { now: Date.parse('2026-12-13T00:00:00Z') });
  const by = Object.fromEntries(s.map((r) => [r.provider, r]));
  const total = s.reduce((n, r) => n + r.calls, 0);
  assert.ok(total >= 3 && total <= 6, 'recent lines from the kept files; the 12-day-old line is excluded');
  assert.ok(!s.some((r) => r.avgMs !== 100), 'the old 5 ms line is not counted');
  assert.equal(by.claude.error, 1);
  rmTemp(dir);
});

test('features by path and job', () => {
  assert.equal(featureForPath('/api/chat'), 'chat');
  assert.equal(featureForPath('/api/chat', true), 'demo');
  assert.equal(featureForPath('/api/meals/ingest'), 'health');
  assert.equal(featureForJob('health-brief'), 'health');
  assert.equal(featureForJob('model-review'), 'job:model-review');
});

// ── End to end: a real node, a real Ollama stub over HTTP.
const MEMBER_TOKEN = 'test-member-token-ai-call-log-0001';
let port, root, web, stub;
before(async () => {
  stub = http.createServer((req, res) => {
    req.resume(); req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      res.end(JSON.stringify({ message: { role: 'assistant', content: 'REPLY-TEXT-XYZ' }, done: true }) + '\n');
    });
  });
  await new Promise((r) => stub.listen(0, '127.0.0.1', r));
  port = await freePort();
  root = mkWebRoot({ port, extraConfig: {
    chat_models: [{ id: 'fast', label: 'Fast', group: 'Fast', provider: 'ollama', model: 'fast-one:cloud' }, { id: 'claude', label: 'Claude', group: 'Agent', provider: 'claude', model: null }],
    ollama_url: `http://127.0.0.1:${stub.address().port}`,
    users: [
      { id: 'owner', name: 'Owner', role: 'owner', token: OWNER_TOKEN, workspace: 'workspace' },
      { id: 'kid', name: 'Kid', role: 'member', token: MEMBER_TOKEN, workspace: 'workspace-kid' },
    ] } });
  fs.writeFileSync(path.join(root, 'workspace', 'job-runs.json'), JSON.stringify({ 'model-check': localDateStr(new Date()), 'model-review': localDateStr(new Date()) }));
  web = startWeb(root);
  await waitReady(port);
});
after(async () => {
  if (web) await stopWeb(web);
  if (stub) stub.close();
  if (root) rmTemp(root);
});

test('e2e: a chat turn and an app turn each write one line; the owner sees the summary, a member does not', async () => {
  const file = path.join(root, AI_CALL_LOG_FILENAME);
  for (const body of [{ message: 'PROMPT-TEXT-ABC', model: 'fast' }, { message: 'PROMPT-TEXT-ABC', model: 'fast', app: 'bible' }]) {
    const r = await api(port, '/api/chat', { method: 'POST', body: JSON.stringify(body) });
    assert.equal(r.status, 200); assert.match(await r.text(), /REPLY-TEXT-XYZ/, 'R14 control: the stub really answered');
  }
  await waitFor(() => fs.existsSync(file) && lines(file).length >= 2, 'two log lines');
  const got = lines(file);
  assert.deepEqual(got.map((l) => `${l.feature}/${l.provider}/${l.model}/${l.outcome}`), ['chat/ollama/fast-one:cloud/ok', 'app/ollama/fast-one:cloud/ok']);
  const raw = fs.readFileSync(file, 'utf8');
  assert.ok(!raw.includes('PROMPT-TEXT') && !raw.includes('REPLY-TEXT') && !raw.includes('owner'), 'no prompt, reply or user');
  const s = await (await api(port, '/api/ai-calls')).json();
  assert.deepEqual(s.map((r) => [r.provider, r.calls, r.ok]), [['ollama', 2, 2]]);
  const kid = await api(port, '/api/ai-calls', { headers: { authorization: `Bearer ${MEMBER_TOKEN}` } });
  assert.equal(kid.status, 404, 'owner only');
});

// Nightly review 2026-12-13: a crash mid-append leaves text with no newline, and the next call is appended to it.
test('the first call logged after a torn append is counted (only the torn text is skipped)', () => {
  const dir = tmp(); const file = path.join(dir, AI_CALL_LOG_FILENAME);
  const clock = new Date('2026-12-10T00:00:00Z'), now = Date.parse('2026-12-11T00:00:00Z');
  const log = createAiCallLog({ file, now: () => clock });
  log.record({ provider: 'claude', model: 'm', outcome: 'ok', ms: 100 });
  fs.appendFileSync(file, '{"t":"2026-12-10T00:00:00.000Z","feature":"ch');   // cut by a crash: no newline
  log.record({ provider: 'claude', model: 'm', outcome: 'ok', ms: 300 });
  log.record({ provider: 'claude', model: 'm', outcome: 'error', ms: 200 });
  assert.equal(fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).length, 3, 'CONTROL: the torn text and the next call share one line');
  assert.deepEqual(summarizeAiCalls(file, { now }), [{ provider: 'claude', calls: 3, ok: 2, fallback: 0, error: 1, avgMs: 200 }]);
  rmTemp(dir);
});

// GPT review 2026-12-13: a crash that cut only the newline leaves two whole calls on one line; both count.
test('two whole calls on one line (only the newline was cut) are both counted', () => {
  const dir = tmp(); const file = path.join(dir, AI_CALL_LOG_FILENAME);
  const clock = new Date('2026-12-10T00:00:00Z'), now = Date.parse('2026-12-11T00:00:00Z');
  const log = createAiCallLog({ file, now: () => clock });
  log.record({ provider: 'claude', model: 'm', outcome: 'ok', ms: 100 });
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/\n$/, ''));   // the newline never reached the disk
  log.record({ provider: 'claude', model: 'm', outcome: 'error', ms: 300 });
  assert.equal(fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).length, 1, 'CONTROL: both calls share one line');
  assert.deepEqual(summarizeAiCalls(file, { now }), [{ provider: 'claude', calls: 2, ok: 1, fallback: 0, error: 1, avgMs: 200 }]);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/\n$/, ''));   // cut again: a third call joins the line
  log.record({ provider: 'claude', model: 'm', outcome: 'ok', ms: 200 });
  assert.equal(fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).length, 1, 'CONTROL: three calls share one line');
  assert.deepEqual(summarizeAiCalls(file, { now }), [{ provider: 'claude', calls: 3, ok: 2, fallback: 0, error: 1, avgMs: 200 }]);
  rmTemp(dir);
});
