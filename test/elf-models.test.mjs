import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { elfModels, generate, ElfModelError } from '../lib/elf-models.mjs';

const member = { id: 'student', role: 'member' }, owner = { id: 'owner', role: 'owner' };
const ask = { system: 'System', prompt: 'Prompt' };
function setup(t) {
  for (const key of ['SUPERELF_OPENAI_MODEL', 'OPENAI_API_KEY', 'SUPERELF_DEMO']) {
    const old = process.env[key];
    delete process.env[key];
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
  return {
    cfg: { claude_cmd: 'claude', claude_args: ['--dangerously-skip-permissions'], member_args: ['--tools', 'Bash'],
      ollama_url: 'http://localhost:11434', chat_models: [
        { id: 'quick', provider: 'ollama', label: 'Fast', model: 'quick' },
        { id: 'codex', provider: 'codex', label: 'Agent' },
        { id: 'lost', provider: 'ollama', label: 'Not served', model: 'gone' },
        { id: 'deep', provider: 'ollama', label: 'Deep', group: 'Deep', model: 'smart' },
        { id: 'claude', provider: 'claude', label: 'Claude' },
      ] },
    laneServed: (lane, gone) => !gone[lane.model], modelHealth: { gone: () => ({ gone: true }) },
    enqueue: run => run(), consume: () => ({ ok: true }),
  };
}

test('only private members and owners, no Codex, missing Ollama or arbitrary model fallback', async t => {
  const d = setup(t);
  const choices = elfModels(member, d);
  assert.deepEqual(choices, [{ id: 'claude', label: 'Claude' }, { id: 'deep', label: 'Deep' }, { id: 'quick', label: 'Fast' }]);
  assert.deepEqual(elfModels(owner, d), choices);
  for (const model of ['codex', 'lost', 'openai', 'unknown']) {
    await assert.rejects(generate(member, { ...ask, model }, d), { code: 'model_unavailable' });
  }
  for (const user of [null, { ...owner, demo: true }, { ...member, role: 'guest' }]) {
    assert.deepEqual(elfModels(user, d), []);
    await assert.rejects(generate(user, ask, d), { code: 'model_unavailable' });
  }
  d.cfg.demo = { enabled: true };
  assert.deepEqual(elfModels(member, d), []);
  await assert.rejects(generate(owner, ask, d), { code: 'model_unavailable' });
});

test('Claude is stateless, no tools, confined even for owners, private empty temporary directory per call', async t => {
  const d = setup(t), calls = [], charged = [];
  d.consume = u => { charged.push(u.id); return { ok: true }; };
  d.runClaude = async options => {
    calls.push({ ...options, files: fs.readdirSync(options.cwd) });
    return { ok: true, text: 'hello' };
  };
  for (const user of [member, owner]) assert.equal(await generate(user, ask, d), 'hello');
  assert.deepEqual(charged, ['student']);
  assert.notEqual(calls[0].cwd, calls[1].cwd);
  for (const call of calls) {
    assert.deepEqual(call.files, []);
    assert.equal(fs.existsSync(call.cwd), false);
    assert.equal(call.prompt, ask.prompt);
    assert.equal(call.systemPrompt, ask.system);
    assert.equal(call.resumeId, undefined);
    for (const flag of ['--tools=', '--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands', '--setting-sources=']) {
      assert.ok(call.extraArgs.includes(flag));
    }
    assert.ok(!call.extraArgs.includes('--dangerously-skip-permissions') && !call.extraArgs.includes('--tools'));
  }
});

test('paid requests fail closed on quota and cancellation, no provider output in errors', async t => {
  const d = setup(t);
  let count = 0;
  d.runClaude = async () => { count++; return { ok: false, text: 'private' }; };
  d.consume = () => ({ ok: false, status: 429 });
  await assert.rejects(generate(member, ask, d), { status: 429 });
  d.consume = () => undefined;
  await assert.rejects(generate(member, ask, d), { status: 503 });
  await assert.rejects(generate(owner, { ...ask, signal: AbortSignal.abort() }, d), ElfModelError);
  assert.equal(count, 0);
  await assert.rejects(generate(owner, ask, d), e => e.status === 502 && !e.message.includes('private'));
  assert.equal(count, 1);
});

test('Ollama selects healthy Deep when no Claude, no paid quota or history', async t => {
  const d = setup(t);
  d.cfg.chat_models.pop();
  d.consume = () => assert.fail('charged Ollama');
  let sent;
  d.streamOllama = async opts => { sent = opts; return 'ok'; };
  assert.equal(await generate(member, ask, d), 'ok');
  assert.equal(sent.model, 'smart');
  assert.equal(sent.url, d.cfg.ollama_url);
  assert.equal(sent.requireDone, true);
  assert.deepEqual(sent.messages, [{ role: 'system', content: 'System' }, { role: 'user', content: 'Prompt' }]);
});

test('OpenAI explicit model AND key required, responses text only, no tools, no storage, no redirects', async t => {
  const d = setup(t);
  process.env.SUPERELF_OPENAI_MODEL = 'my-model';
  assert.equal(elfModels(owner, d).length, 3);
  process.env.OPENAI_API_KEY = 'test-only';
  assert.deepEqual(elfModels(member, d).at(-1), { id: 'openai', label: 'OpenAI · my-model' });
  let request;
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    request = { url, opts };
    return { ok: true, json: async () => ({ status: 'completed', output: [
      { type: 'reasoning', content: [{ type: 'output_text', text: 'hidden' }] },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'answer' }] },
    ] }) };
  });
  const openai = { ...ask, model: 'openai' };
  d.consume = () => ({ ok: false, status: 429 });
  await assert.rejects(generate(member, openai, d), { status: 429 });
  assert.equal(request, undefined);
  assert.equal(await generate(owner, openai, d), 'answer');
  assert.equal(request.url, 'https://api.openai.com/v1/responses');
  assert.equal(request.opts.redirect, 'error');
  assert.deepEqual(JSON.parse(request.opts.body), { model: 'my-model', instructions: 'System', input: 'Prompt', tools: [], store: false });
});
