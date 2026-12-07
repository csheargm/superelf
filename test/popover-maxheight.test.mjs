// 回归：placeMenu 给菜单设 maxHeight 与 overflowY，过高的菜单可滚动。
// Regression: placeMenu caps the menu's height to the window and lets it scroll.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const SRC = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'web', 'popover.js'), 'utf8');

test('placeMenu sets maxHeight and overflowY before measuring', () => {
  const body = SRC.slice(SRC.indexOf('function placeMenu('), SRC.indexOf('// Leaving or changing the app'));
  const fn = body.slice(0, body.length);
  const ctx = { innerWidth: 400, innerHeight: 300, getComputedStyle: () => ({ position: 'fixed' }), ResizeObserver: undefined };
  vm.createContext(ctx);
  vm.runInContext('const MENU_GAP=6, MENU_EDGE=8, CHIP_MENU_EDGE=16;\n' + fn + '\nthis.placeMenu=placeMenu;', ctx);
  const m = { style: {}, getBoundingClientRect: () => ({ top: 0, left: 0, right: 200, bottom: 900, width: 200, height: 900 }) };
  const a = { getBoundingClientRect: () => ({ top: 100, left: 10, right: 40, bottom: 120 }) };
  ctx.placeMenu(m, a);
  assert.equal(m.style.maxHeight, '284px');
  assert.equal(m.style.overflowY, 'auto');
});
