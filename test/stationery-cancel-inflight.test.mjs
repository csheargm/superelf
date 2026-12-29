// 取消后，进行中的后台刷新不再保存已取消的设计 · A refresh already in flight must not save a design the user cancelled.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadStationery, loadStudio } from './helpers-stationery.mjs';

test('background(): cancel(id) stops an in-flight refresh from keeping that job', async () => {
  let release; const gate = new Promise((r) => { release = r; });
  const job = { id: 'j1', convoId: 'c1', name: 'x', state: 'done', answer: 0 };
  const chat = { templateJobs: async () => ({ ok: true, convos: [job] }),
    templateAnswer: async () => { await gate; return { ok: true, data: { messages: [{ role: 'md', text: '<svg/>' }] } }; },
    finishTemplate: async () => ({ ok: true }) };
  const doc = { addEventListener() {} };
  const ST = loadStudio(loadStationery(), { win: { PAChat: chat, addEventListener() {} }, document: doc });
  let kept = 0;
  const store = new Proxy({}, { get: () => () => { kept++; return { ok: true }; } });
  const bg = ST.background(store, () => true, () => {});
  const p = bg.refresh();
  await new Promise((r) => setImmediate(r));
  bg.cancel('j1');
  release(); await p;
  assert.equal(kept, 0, 'the cancelled design is not saved');
});
