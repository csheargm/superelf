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

// A REAL listener registry, as the DOM keeps it (nightly review 2026-12-10: a mock that only counted calls passed
// when detach handed removeEventListener a different callback). A listener is (type, function, capture):
// add stores it once, remove deletes ONLY the exact match, and a remove that matches nothing is recorded as a miss.
const capture = (o) => !!(o && typeof o === 'object' ? o.capture : o);
function target() { const reg = [], misses = [];
  const at = (t, f, o) => reg.findIndex((l) => l.type === t && l.fn === f && l.capture === capture(o));
  return { reg, misses,
    addEventListener(t, f, o) { if (typeof f === 'function' && at(t, f, o) < 0) reg.push({ type: t, fn: f, capture: capture(o) }); },
    removeEventListener(t, f, o) { const i = at(t, f, o); if (i < 0) misses.push(t); else reg.splice(i, 1); },
    live() { return reg.length; }, types() { return reg.map((l) => l.type).sort(); } }; }
function el() { const e = { ...target(), style: {}, dataset: {}, children: [], classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  setAttribute() {}, getAttribute: () => null, append(...c) { this.children.push(...c); }, appendChild(c) { this.children.push(c); return c; }, remove() {},
  querySelector: () => el(), querySelectorAll: () => [], getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 }),
  contains: () => false, offsetWidth: 100, offsetHeight: 40, clientWidth: 800, innerHTML: '', textContent: '' };
  return e; }

test('detach() removes every window and visualViewport listener the floating bar added', () => {
  // window.matchMedia as a browser has it: each call a new list with its own listener registry (the PC check listens on one).
  const lists = [];
  const win = Object.assign(target(), { innerWidth: 800, innerHeight: 600, PANote: { palette: { ico: () => '' } },
    matchMedia: (q) => { const l = Object.assign(target(), { media: q, matches: false }); lists.push(l); return l; } });
  win.visualViewport = Object.assign(target(), { offsetTop: 0, height: 600 });
  const Obs = class { observe() {} disconnect() {} };
  vm.runInNewContext(JS, { window: win, Math, String, Number, Error, setTimeout, parent: {}, document: { createElement: el, body: el(), addEventListener() {}, removeEventListener() {} },
    MutationObserver: Obs, ResizeObserver: Obs, requestAnimationFrame: () => 0, getComputedStyle: () => ({}), matchMedia: () => ({ matches: false, addEventListener() {} }) });
  const pad = { el: el() };
  const before = win.live() + win.visualViewport.live();
  const bar = win.PANoteFloat.attach({ pad });
  assert.ok(win.live() + win.visualViewport.live() > before, 'attach listens on the window (not a vacuous pass)');
  for (const t of ['resize', 'pa-keyboard', 'message']) assert.ok(win.types().includes(t), `CONTROL: attach listens for "${t}" on the window`);
  assert.deepEqual(win.visualViewport.types(), ['resize'], 'CONTROL: attach listens for resize on the visualViewport');
  assert.ok(lists.some((l) => l.types().includes('change')), 'CONTROL: attach listens for a pointer change on a media list');
  assert.equal(typeof bar.detach, 'function', 'the bar can be detached');
  bar.detach();
  assert.deepEqual([win.types(), win.visualViewport.types()], [[], []], 'every listener was removed by its own type, function and capture flag');
  assert.deepEqual([win.misses, win.visualViewport.misses], [[], []], 'no removeEventListener call named a listener that was never added');
  assert.deepEqual(lists.map((l) => [l.types(), l.misses]).filter(([t, m]) => t.length || m.length), [], 'every media-list listener was removed, with no misses');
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
