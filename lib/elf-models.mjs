// The same private text model chooser and no-tools dispatch for Studio and Ask Elf.
// No user-controlled CLI arguments, provider addresses, chat history or app capabilities.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { demoOn } from './demo-quota.mjs';
import { laneArgs } from './agent-origin.mjs';
import { NO_TOOLS_ARGS } from './one-shot.mjs';
import { MEMBER_AI_LIMIT_TEXT, MEMBER_QUOTA_BROKEN_TEXT } from './member-quota.mjs';

const priority = lane => lane.provider === 'claude' ? 0 : lane.group === 'Deep' ? 1 : 2;

function lanes(user, { cfg, modelHealth, laneServed }) {
  if (!user?.id || user.demo || demoOn(cfg) || !['member', 'owner'].includes(user.role)) return [];
  const gone = modelHealth.gone();
  const list = (cfg.chat_models || []).filter(lane => lane.provider === 'claude' ||
    (lane.provider === 'ollama' && laneServed(lane, gone))).sort((a, b) => priority(a) - priority(b));
  const model = process.env.SUPERELF_OPENAI_MODEL?.trim();
  if (model && process.env.OPENAI_API_KEY?.trim() && !list.some(l => l.id === 'openai')) {
    list.push({ id: 'openai', label: 'OpenAI · ' + model, provider: 'openai', model });
  }
  return list;
}

export function elfModels(user, d) {
  return lanes(user, d).map(({ id, label }) => ({ id, label }));
}

// Safe for the UI. Provider errors (including response bodies and paths) never cross the boundary.
export class ElfModelError extends Error {
  constructor(code, message, status) { super(message); this.code = code; this.status = status; }
}

async function claude(user, lane, system, prompt, signal, timeoutMs, d) {
  // The confined lane even for an owner. Pass only fixed flags instead of configurable
  // agent settings that could load tools, plugins, sessions or another workspace.
  const base = [...NO_TOOLS_ARGS, '--no-session-persistence', '--disable-slash-commands', '--setting-sources='];
  if (lane.model) base.push('--model', lane.model);
  const extraArgs = laneArgs(user, base, [], { fromApp: true });
  return d.enqueue(async () => {
    signal.throwIfAborted();
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'elf-text-'));
    try {
      const result = await d.runClaude({ claudeCmd: d.cfg.claude_cmd, extraArgs, cwd, prompt, systemPrompt: system,
        timeoutMs, onChild: d.onChild });
      return result.ok ? result.text : '';
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
    }
  });
}

async function openAI(model, instructions, input, signal) {
  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST', redirect: 'error', signal,
    headers: { authorization: 'Bearer ' + process.env.OPENAI_API_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ model, instructions, input, store: false, tools: [] }),
  });
  if (!response.ok) return '';
  const data = await response.json();
  if (data.status !== 'completed') return '';
  return data.output.filter(item => item.type === 'message' && item.role === 'assistant')
    .flatMap(item => item.content).filter(part => part.type === 'output_text').map(part => part.text).join('');
}

export async function generate(user, { model, system, prompt, signal }, d) {
  const list = lanes(user, d);
  const lane = model ? list.find(l => l.id === model) : list[0];
  if (!lane || typeof system !== 'string' || typeof prompt !== 'string' || !prompt.trim()) {
    throw new ElfModelError('model_unavailable', 'Choose an available model · 请选择可用模型', 400);
  }
  if (user.role === 'member' && lane.provider !== 'ollama' && !signal?.aborted) {
    let quota;
    try { quota = d.consume(user); } catch { /* fail closed below */ }
    if (!quota?.ok) {
      if (quota?.status === 429) throw new ElfModelError('member_ai_user', MEMBER_AI_LIMIT_TEXT, 429);
      throw new ElfModelError('member_ai_quota_unreadable', MEMBER_QUOTA_BROKEN_TEXT, 503);
    }
  }
  try {
    const timeoutMs = (d.cfg.task_timeout_minutes || 5) * 60000;
    const deadline = AbortSignal.timeout(timeoutMs);
    signal = signal ? AbortSignal.any([signal, deadline]) : deadline;
    signal.throwIfAborted();
    let text;
    if (lane.provider === 'ollama') {
      const messages = [{ role: 'system', content: system }, { role: 'user', content: prompt }];
      text = await d.streamOllama({ url: d.cfg.ollama_url, model: lane.model, messages, signal, requireDone:true, onDelta: () => {} });
    } else if (lane.provider === 'claude') {
      text = await claude(user, lane, system, prompt, signal, timeoutMs, d);
    } else {
      const ask = () => openAI(lane.model, system, prompt, signal);
      text = d.aiLog ? await d.aiLog.timed('openai', lane.model, ask, Boolean) : await ask();
    }
    if (!signal.aborted && typeof text === 'string' && text.trim()) return text;
  } catch { /* Never relay a provider's raw diagnostic to the caller. */ }
  throw new ElfModelError('model_failed', 'No answer. Try again or switch models. · 未收到回答，请重试或更换模型', 502);
}
