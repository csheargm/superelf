// 圣经：章末按钮上抬起的手指不应减少其它手指的计数 · A finger lifted from a chapter-end button must not decrement the live-finger count
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../shared-apps/bible/index.html', import.meta.url), 'utf8');

test('pointerup only decrements _fingers for a finger counted on press', () => {
  assert.ok(src.includes("if(e.pointerType==='touch'&&liveFingers.delete(e.pointerId)) _fingers=Math.max(0,_fingers-1);"));
  assert.ok(!src.includes("if(e.pointerType==='touch'){ _fingers=Math.max(0,_fingers-1); liveFingers.delete(e.pointerId); }"));
});
