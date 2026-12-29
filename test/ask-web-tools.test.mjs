// An app's Ask AI may use the web (WebSearch, WebFetch) and nothing else new · 应用「问 AI」可上网，别无新增权限
import test from 'node:test';
import assert from 'node:assert/strict';
import { laneArgs, withAskWeb, ASK_WEB_TOOLS, CONFINED_DENY_ARGS } from '../lib/agent-origin.mjs';

test('the ask lane gains only the two read-only web tools', () => {
  const args = withAskWeb(laneArgs({ role: 'owner' }, [], [], { fromApp: true }));
  assert.ok(args.includes('--allowedTools=WebSearch,WebFetch'));
  assert.deepEqual([...ASK_WEB_TOOLS], ['WebSearch', 'WebFetch']);
  assert.ok(args.includes('Bash'), 'Bash stays denied');
  assert.ok(CONFINED_DENY_ARGS.every((a) => args.includes(a)));
  assert.ok(!args.includes('--dangerously-skip-permissions'));
  assert.ok(!args.some((a) => /Edit|Write/.test(a) && a.startsWith('--allowedTools')));
});
