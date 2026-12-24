import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { elfMemory } from '../lib/elf-memory.mjs';
import { rmTemp } from './helpers-tmp.mjs';

test('hidden task stays hidden after it is checked off · 完成后隐藏的任务仍隐藏', () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'elf-task-hidden-'));
  try {
    const f = path.join(ws, 'data/tasks/tasks.md');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, '- [ ] Call Alice');
    const call = b => elfMemory(ws, b);
    let v = call({ op: 'list' }).version;
    v = call({ op: 'source', id: 'tasks', on: true, version: v }).version;
    const find = () => call({ op: 'search', query: 'Alice', version: v }).hits;
    const hits = find();
    assert.equal(hits.length, 1);
    v = call({ op: 'hide', id: hits[0].group, text: 'Call Alice', version: v }).version;
    assert.equal(find().length, 0);
    fs.writeFileSync(f, '- [x] Call Alice');
    assert.equal(find().length, 0);
  } finally { rmTemp(ws); }
});
