import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
const src = html.match(/let allConvos=\[\],convoListGeneration=0,convoListApplied=0;\nasync function loadConvos\(\)\{[\s\S]*?\n\}\n/)[0];

test('a failed newer convo-list request does not empty the list from an older success', async () => {
  const pending = [];
  const ctx = { rendered: [], api: () => new Promise((res, rej) => pending.push({ res, rej })), renderConvos() { ctx.painted = (ctx.painted || 0) + 1; } };
  vm.createContext(ctx);
  vm.runInContext(src + ';this.loadConvos=loadConvos;this.get=()=>allConvos;', ctx);
  const older = ctx.loadConvos();
  const newer = ctx.loadConvos();
  pending[1].rej(new Error('network'));
  await newer;
  pending[0].res({ json: async () => [{ id: 'a' }] });
  await older;
  assert.equal(ctx.get().length, 1, 'older success is kept');
  const bad = ctx.loadConvos();
  pending[2].rej(new Error('network'));
  await bad;
  assert.equal(ctx.get().length, 1, 'a later failure keeps the list');
  assert.equal(ctx.painted, 3, 'a failed request still repaints (the open chat highlight), a stale success does not');
});
