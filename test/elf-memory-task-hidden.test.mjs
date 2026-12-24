// Nightly review 2026-12-24: a hidden task stays hidden when its tick changes (the line is the hide key).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { elfMemory } from '../lib/elf-memory.mjs';
import { rmTemp } from './helpers-tmp.mjs';

const OPEN = '- [ ] Call Alice', DONE = '- [x] Call Alice';
for (const [name, first, then] of [['ticked as done', OPEN, DONE], ['unticked again', DONE, OPEN]])
  test(`a hidden task stays hidden once it is ${name} · 隐藏的任务改变勾选后仍隐藏`, () => {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'elf-task-hidden-'));
    try {
      const f = path.join(ws, 'data/tasks/tasks.md');
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, first + '\n- [ ] Call Alice back');
      const call = (b) => elfMemory(ws, b);
      let v = call({ op: 'list' }).version;
      v = call({ op: 'source', id: 'tasks', on: true, version: v }).version;
      const find = () => call({ op: 'search', query: 'Alice', version: v }).hits.map((h) => h.excerpt).sort();
      const hit = call({ op: 'search', query: 'Alice', version: v }).hits.find((h) => h.excerpt === first);
      assert.ok(hit, 'CONTROL (R14): the task is found before it is hidden');
      v = call({ op: 'hide', id: hit.group, text: 'Call Alice', version: v }).version;
      assert.deepEqual(find(), ['- [ ] Call Alice back'], 'CONTROL: hidden now, the other task still found');
      fs.writeFileSync(f, then + '\n- [ ] Call Alice back');
      assert.deepEqual(find(), ['- [ ] Call Alice back'], 'still hidden after the tick changed');
      v = call({ op: 'restore', id: hit.group, version: v }).version;
      assert.deepEqual(find(), ['- [ ] Call Alice back', then].sort(), 'restore brings it back in either tick state');
    } finally { rmTemp(ws); }
  });
