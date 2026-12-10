// GPT review (v5574): PANoteFloat.attach added window / visualViewport listeners (resize, pa-keyboard, message) that
// nothing removed, so the Bible, which rebuilds its pad on every rail <-> full-screen swap, piled them up on dead bars.
// Runs the REAL component in a vm over a minimal DOM stub and counts the live global listeners (FLOAT_DETACH).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT } from './helpers-app.mjs';

const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const JS = /<script[^>]*>([\s\S]*?)<\/script>/.exec(read('web', 'note-float.inline.html'))[1];

function target() { const m = new Map(); return { m,
  addEventListener(t, f) { m.set(t, (m.get(t) || 0) + 1); }, removeEventListener(t) { m.set(t, (m.get(t) || 0) - 1); },
  live() { let n = 0; for (const v of m.values()) n += v; return n; } }; }
function el() { const e = { ...target(), style: {}, dataset: {}, children: [], classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  setAttribute() {}, getAttribute: () => null, append(...c) { this.children.push(...c); }, appendChild(c) { this.children.push(c); return c; }, remove() {},
  querySelector: () => el(), querySelectorAll: () => [], getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 }),
  contains: () => false, offsetWidth: 100, offsetHeight: 40, clientWidth: 800, innerHTML: '', textContent: '' };
  return e; }

test('detach() removes every window and visualViewport listener the floating bar added', () => {
  const win = Object.assign(target(), { innerWidth: 800, innerHeight: 600, PANote: { palette: { ico: () => '' } } });
  win.visualViewport = Object.assign(target(), { offsetTop: 0, height: 600 });
  const Obs = class { observe() {} disconnect() {} };
  vm.runInNewContext(JS, { window: win, Math, String, Number, Error, setTimeout, parent: {}, document: { createElement: el, body: el(), addEventListener() {}, removeEventListener() {} },
    MutationObserver: Obs, ResizeObserver: Obs, requestAnimationFrame: () => 0, getComputedStyle: () => ({}), matchMedia: () => ({ matches: false, addEventListener() {} }) });
  const pad = { el: el() };
  const before = win.live() + win.visualViewport.live();
  const bar = win.PANoteFloat.attach({ pad });
  assert.ok(win.live() + win.visualViewport.live() > before, 'attach listens on the window (not a vacuous pass)');
  assert.equal(typeof bar.detach, 'function', 'the bar can be detached');
  bar.detach();
  assert.equal(win.live() + win.visualViewport.live(), before, 'no global listener left behind');
});

test('the Bible detaches its floating bar with the pad, in every copy', () => {
  for (const rel of [['workspace', 'apps', 'bible'], ['shared-apps', 'bible'], ['workspace.example', 'apps', 'bible']]) {
    const s = read(...rel, 'index.html');
    assert.match(s, /floatBar=PANoteFloat\.attach\(\{pad:drawPad\}\)/, rel.join('/'));
    const un = s.slice(s.indexOf('async function unmountHost(){'), s.indexOf('async function swapHost('));
    assert.match(un, /if\(floatBar\)\{ floatBar\.detach\(\); floatBar=null; \}/, `${rel.join('/')}: unmountHost detaches it`);
  }
});
